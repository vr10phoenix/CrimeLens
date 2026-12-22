# Analytics/routers/overview_trends.py
from datetime import date
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from core.database import build_case_filters, run_query, run_query_one

router = APIRouter(prefix="/api/analytics", tags=["Overview & Trends"])

# Update if your `casestatus` lookup table maps closed/disposed states differently
CLOSED_STATUS_IDS = (2, 3, 5)
_CLOSED_IDS_SQL = ", ".join(str(i) for i in CLOSED_STATUS_IDS)

_DISTRICT_SORT_MAP = {
    "case_count": "case_count DESC",
    "heinous_pct": "heinous_pct DESC, case_count DESC",
    "closure_rate_pct": "closure_rate_pct DESC, case_count DESC",
    "trend_30d_pct": "trend_30d_pct DESC NULLS LAST, case_count DESC",
    "districtname": "districtname ASC",
}


# ---------------------------------------------------------------------------
# Reusable Global Filter Dependency & Helpers
# ---------------------------------------------------------------------------
class CaseFilterParams:
    """Shared Palantir-style global filter parameters across overview routes."""

    def __init__(
        self,
        start_date: Optional[date] = Query(
            None, description="Inclusive start date (YYYY-MM-DD) on crimeregistereddate"
        ),
        end_date: Optional[date] = Query(
            None, description="Inclusive end date (YYYY-MM-DD) on crimeregistereddate"
        ),
        district_id: Optional[int] = Query(None, gt=0, description="Filter by districtid"),
        station_id: Optional[int] = Query(None, gt=0, description="Filter by policestationid"),
        crime_head_id: Optional[int] = Query(
            None, gt=0, description="Filter by crimemajorheadid"
        ),
        case_status_id: Optional[int] = Query(None, gt=0, description="Filter by casestatusid"),
        gravity_id: Optional[int] = Query(None, gt=0, description="Filter by gravityoffenceid"),
    ) -> None:
        if start_date and end_date and start_date > end_date:
            raise HTTPException(
                status_code=400,
                detail="start_date cannot be later than end_date.",
            )
        self.start_date = start_date
        self.end_date = end_date
        self.district_id = district_id
        self.station_id = station_id
        self.crime_head_id = crime_head_id
        self.case_status_id = case_status_id
        self.gravity_id = gravity_id

    def to_sql(self, cm_alias: str = "cm") -> tuple[str, dict[str, Any]]:
        return build_case_filters(
            cm_alias=cm_alias,
            start_date=self.start_date,
            end_date=self.end_date,
            district_id=self.district_id,
            station_id=self.station_id,
            crime_head_id=self.crime_head_id,
            case_status_id=self.case_status_id,
            gravity_id=self.gravity_id,
        )


def _and_where(where_sql: str, extra_condition: str) -> str:
    return f"{where_sql} AND {extra_condition}" if where_sql else f"WHERE {extra_condition}"


def _fetch_monthly_trend(
    years: int, filters: CaseFilterParams
) -> list[dict[str, Any]]:
    where_sql, params = filters.to_sql("cm")
    params["years"] = years

    # Anchor range to latest registered FIR date so historical dumps never render blank
    case_where = _and_where(
        where_sql,
        "cm.crimeregistereddate BETWEEN b.min_dt AND b.max_dt",
    )

    query = f"""
        WITH bounds AS (
            SELECT
                COALESCE(
                    CAST(:start_date AS date),
                    (SELECT MAX(crimeregistereddate) FROM casemaster)
                        - make_interval(years => :years)
                )::date AS min_dt,
                COALESCE(
                    CAST(:end_date AS date),
                    (SELECT MAX(crimeregistereddate) FROM casemaster)
                )::date AS max_dt
        ),
        month_spine AS (
            SELECT DATE_TRUNC('month', gs)::date AS month_start
            FROM bounds b,
                 GENERATE_SERIES(
                     DATE_TRUNC('month', b.min_dt),
                     DATE_TRUNC('month', b.max_dt),
                     INTERVAL '1 month'
                 ) AS gs
            WHERE b.min_dt IS NOT NULL AND b.max_dt IS NOT NULL
        ),
        monthly_agg AS (
            SELECT
                DATE_TRUNC('month', cm.crimeregistereddate)::date AS month_start,
                COUNT(*)::int AS cases,
                COUNT(*) FILTER (
                    WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous'
                )::int AS heinous_cases,
                COUNT(*) FILTER (
                    WHERE cm.casestatusid IN ({_CLOSED_IDS_SQL})
                )::int AS closed_cases
            FROM casemaster cm
            CROSS JOIN bounds b
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {case_where}
            GROUP BY 1
        ),
        series AS (
            SELECT
                ms.month_start,
                COALESCE(ma.cases, 0)::int AS cases,
                COALESCE(ma.heinous_cases, 0)::int AS heinous_cases,
                COALESCE(ma.closed_cases, 0)::int AS closed_cases
            FROM month_spine ms
            LEFT JOIN monthly_agg ma ON ms.month_start = ma.month_start
        ),
        windowed AS (
            SELECT
                month_start,
                cases,
                heinous_cases,
                closed_cases,
                AVG(cases) OVER (
                    ORDER BY month_start ROWS BETWEEN 2 PRECEDING AND CURRENT ROW
                ) AS ma_3m,
                AVG(cases) OVER (
                    ORDER BY month_start ROWS BETWEEN 5 PRECEDING AND CURRENT ROW
                ) AS ma_6m,
                STDDEV_SAMP(cases) OVER (
                    ORDER BY month_start ROWS BETWEEN 5 PRECEDING AND CURRENT ROW
                ) AS std_6m,
                COUNT(*) OVER (
                    ORDER BY month_start ROWS BETWEEN 5 PRECEDING AND CURRENT ROW
                ) AS win_n,
                LAG(cases, 1) OVER (ORDER BY month_start) AS prev_month_cases,
                LAG(cases, 12) OVER (ORDER BY month_start) AS prev_year_cases,
                SUM(cases) OVER (ORDER BY month_start)::int AS cumulative_cases
            FROM series
        )
        SELECT
            TO_CHAR(month_start, 'YYYY-MM') AS month,
            cases,
            heinous_cases,
            closed_cases,
            ROUND((closed_cases * 100.0 / NULLIF(cases, 0))::numeric, 2)::double precision
                AS closure_rate_pct,
            ROUND(ma_3m::numeric, 1)::double precision AS moving_avg_3m,
            prev_month_cases,
            ROUND(((cases - prev_month_cases) * 100.0 / NULLIF(prev_month_cases, 0))::numeric, 2)::double precision
                AS mom_change_pct,
            ROUND(((cases - prev_year_cases) * 100.0 / NULLIF(prev_year_cases, 0))::numeric, 2)::double precision
                AS yoy_change_pct,
            cumulative_cases,
            ROUND(((cases - ma_6m) / NULLIF(std_6m, 0))::numeric, 2)::double precision AS z_score,
            CASE
                WHEN win_n >= 3 AND std_6m > 0 AND cases > (ma_6m + 1.5 * std_6m)
                THEN TRUE
                ELSE FALSE
            END AS anomaly_flag
        FROM windowed
        ORDER BY month_start ASC
    """
    params.setdefault("start_date", filters.start_date)
    params.setdefault("end_date", filters.end_date)
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 1. Enhanced Macro Command KPIs (CTE-Isolated to Prevent Join Fan-Out)
# ---------------------------------------------------------------------------
@router.get("/stats/enhanced")
def enhanced_stats(
    filters: CaseFilterParams = Depends(),
) -> dict[str, Any]:
    """
    Command-deck KPI summary. Preserves all legacy keys (`total_firs`,
    `closure_rate_pct`, `avg_days_to_first_arrest`, etc.) and adds heinous
    volume, reporting lag, geospatial coverage, police victim flags, and 30-day delta.
    """
    where_sql, params = filters.to_sql("cm")

    query = f"""
        WITH filtered_cases AS (
            SELECT
                cm.casemasterid,
                cm.crimeregistereddate,
                cm.policestationid,
                cm.casestatusid,
                cm.incidentfromdate,
                cm.inforeceivedpsdate,
                cm.latitude,
                cm.longitude,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM casemaster cm
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
        ),
        anchor AS (
            SELECT MAX(crimeregistereddate) AS max_dt FROM filtered_cases
        ),
        case_metrics AS (
            SELECT
                COUNT(*)::int AS total_firs,
                COUNT(*) FILTER (WHERE casestatusid IN ({_CLOSED_IDS_SQL}))::int AS cases_closed,
                COUNT(*) FILTER (WHERE is_heinous)::int AS heinous_cases,
                COUNT(*) FILTER (
                    WHERE latitude IS NOT NULL AND longitude IS NOT NULL
                      AND latitude <> 0 AND longitude <> 0
                )::int AS geolocated_firs,
                COUNT(DISTINCT policestationid)::int AS active_stations,
                MIN(crimeregistereddate) AS min_date,
                MAX(crimeregistereddate) AS max_date,
                ROUND(
                    AVG(EXTRACT(EPOCH FROM (inforeceivedpsdate - incidentfromdate)) / 3600.0)
                    FILTER (
                        WHERE inforeceivedpsdate IS NOT NULL
                          AND incidentfromdate IS NOT NULL
                          AND inforeceivedpsdate >= incidentfromdate
                          AND (inforeceivedpsdate - incidentfromdate) <= INTERVAL '365 days'
                    )::numeric,
                    2
                )::double precision AS avg_reporting_lag_hours,
                ROUND(
                    AVG(EXTRACT(EPOCH FROM (crimeregistereddate::timestamp - inforeceivedpsdate)) / 3600.0)
                    FILTER (
                        WHERE inforeceivedpsdate IS NOT NULL
                          AND crimeregistereddate::timestamp >= inforeceivedpsdate
                          AND (crimeregistereddate::timestamp - inforeceivedpsdate) <= INTERVAL '365 days'
                    )::numeric,
                    2
                )::double precision AS avg_fir_delay_hours,
                COUNT(*) FILTER (
                    WHERE crimeregistereddate BETWEEN (SELECT max_dt - 29 FROM anchor)
                                                  AND (SELECT max_dt FROM anchor)
                )::int AS last_30d_firs,
                COUNT(*) FILTER (
                    WHERE crimeregistereddate BETWEEN (SELECT max_dt - 59 FROM anchor)
                                                  AND (SELECT max_dt - 30 FROM anchor)
                )::int AS prev_30d_firs
            FROM filtered_cases
        ),
        accused_metrics AS (
            SELECT
                COUNT(*)::int AS total_accused,
                COUNT(DISTINCT a.personid) FILTER (WHERE a.personid IS NOT NULL)::int
                    AS unique_linked_offenders
            FROM accused a
            JOIN filtered_cases fc ON a.casemasterid = fc.casemasterid
        ),
        victim_metrics AS (
            SELECT
                COUNT(*)::int AS total_victims,
                COUNT(DISTINCT v.casemasterid) FILTER (WHERE v.victimpolice IS TRUE)::int
                    AS police_victim_cases
            FROM victim v
            JOIN filtered_cases fc ON v.casemasterid = fc.casemasterid
        ),
        arrest_metrics AS (
            SELECT
                ROUND(AVG(days_to_arrest)::numeric, 1)::double precision AS avg_days_to_first_arrest
            FROM (
                SELECT
                    MIN(ar.arrestsurrenderrdate) - fc.crimeregistereddate AS days_to_arrest
                FROM filtered_cases fc
                JOIN arrestsurrender ar ON fc.casemasterid = ar.casemasterid
                WHERE ar.arrestsurrenderrdate IS NOT NULL
                GROUP BY fc.casemasterid, fc.crimeregistereddate
            ) sub
            WHERE days_to_arrest >= 0
        ),
        district_metrics AS (
            SELECT COUNT(DISTINCT ps.districtid)::int AS active_districts
            FROM filtered_cases fc
            JOIN policestation ps ON fc.policestationid = ps.policestationid
        ),
        ext_metrics AS (
            SELECT
                (SELECT COUNT(*)::int FROM ext_gang) AS total_gangs,
                (SELECT COUNT(*)::int FROM ext_financialaccount) AS total_accounts,
                (SELECT COUNT(*)::int FROM ext_transaction) AS total_transactions,
                (SELECT COALESCE(SUM(amount), 0)::double precision FROM ext_transaction)
                    AS total_tx_volume,
                (SELECT COUNT(*)::int FROM ext_phonecall) AS total_calls
        )
        SELECT
            cm.total_firs,
            am.total_accused,
            am.unique_linked_offenders,
            vm.total_victims,
            vm.police_victim_cases,
            em.total_gangs,
            em.total_accounts,
            em.total_transactions,
            em.total_tx_volume,
            em.total_calls,
            cm.cases_closed,
            ROUND((cm.cases_closed * 100.0 / NULLIF(cm.total_firs, 0))::numeric, 2)::double precision
                AS closure_rate_pct,
            cm.heinous_cases,
            ROUND((cm.heinous_cases * 100.0 / NULLIF(cm.total_firs, 0))::numeric, 2)::double precision
                AS heinous_pct,
            ar.avg_days_to_first_arrest,
            cm.avg_reporting_lag_hours,
            cm.avg_fir_delay_hours,
            cm.geolocated_firs,
            ROUND((cm.geolocated_firs * 100.0 / NULLIF(cm.total_firs, 0))::numeric, 2)::double precision
                AS geo_coverage_pct,
            dm.active_districts,
            cm.active_stations,
            cm.last_30d_firs,
            cm.prev_30d_firs,
            ROUND(
                ((cm.last_30d_firs - cm.prev_30d_firs) * 100.0 / NULLIF(cm.prev_30d_firs, 0))::numeric,
                2
            )::double precision AS mom_30d_delta_pct,
            cm.min_date,
            cm.max_date
        FROM case_metrics cm
        CROSS JOIN accused_metrics am
        CROSS JOIN victim_metrics vm
        CROSS JOIN arrest_metrics ar
        CROSS JOIN district_metrics dm
        CROSS JOIN ext_metrics em
    """
    return run_query_one(query, params) or {}


# ---------------------------------------------------------------------------
# 2. Temporal Trends (Zero-Filled Spines + Rolling Averages + Anomaly Flags)
# ---------------------------------------------------------------------------
@router.get("/hourly_heatmap")
def hourly_heatmap(
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """24-hour incident distribution (0..23) zero-filled with heinous share & time bands."""
    where_sql, params = filters.to_sql("cm")
    case_where = _and_where(where_sql, "cm.incidentfromdate IS NOT NULL")

    query = f"""
        WITH hours AS (
            SELECT GENERATE_SERIES(0, 23)::int AS hour
        ),
        agg AS (
            SELECT
                EXTRACT(HOUR FROM cm.incidentfromdate)::int AS hour,
                COUNT(*)::int AS cases,
                COUNT(*) FILTER (
                    WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous'
                )::int AS heinous_cases
            FROM casemaster cm
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {case_where}
            GROUP BY 1
        )
        SELECT
            h.hour,
            COALESCE(a.cases, 0)::int AS cases,
            COALESCE(a.heinous_cases, 0)::int AS heinous_cases,
            ROUND(
                (COALESCE(a.cases, 0) * 100.0 / NULLIF(SUM(COALESCE(a.cases, 0)) OVER (), 0))::numeric,
                2
            )::double precision AS pct_of_total,
            ROUND(
                (COALESCE(a.heinous_cases, 0) * 100.0 / NULLIF(COALESCE(a.cases, 0), 0))::numeric,
                2
            )::double precision AS heinous_pct,
            CASE
                WHEN h.hour BETWEEN 0 AND 5 THEN 'Late Night'
                WHEN h.hour BETWEEN 6 AND 11 THEN 'Morning'
                WHEN h.hour BETWEEN 12 AND 17 THEN 'Afternoon'
                ELSE 'Evening'
            END AS time_band
        FROM hours h
        LEFT JOIN agg a ON h.hour = a.hour
        ORDER BY h.hour ASC
    """
    return run_query(query, params)


@router.get("/day_of_week")
def day_of_week(
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """Day-of-week distribution (Sun=0..Sat=6) with trimmed names and weekend flags."""
    where_sql, params = filters.to_sql("cm")

    query = f"""
        WITH dow_spine AS (
            SELECT
                d.dow_num,
                (ARRAY['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'])[d.dow_num + 1]
                    AS day_name,
                (ARRAY['Sun','Mon','Tue','Wed','Thu','Fri','Sat'])[d.dow_num + 1]
                    AS short_day,
                d.dow_num IN (0, 6) AS is_weekend
            FROM GENERATE_SERIES(0, 6) AS d(dow_num)
        ),
        agg AS (
            SELECT
                EXTRACT(DOW FROM cm.crimeregistereddate)::int AS dow_num,
                COUNT(*)::int AS cases,
                COUNT(*) FILTER (
                    WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous'
                )::int AS heinous_cases
            FROM casemaster cm
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
            GROUP BY 1
        )
        SELECT
            ds.day_name,
            ds.short_day,
            ds.dow_num,
            ds.is_weekend,
            COALESCE(a.cases, 0)::int AS cases,
            COALESCE(a.heinous_cases, 0)::int AS heinous_cases,
            ROUND(
                (COALESCE(a.cases, 0) * 100.0 / NULLIF(SUM(COALESCE(a.cases, 0)) OVER (), 0))::numeric,
                2
            )::double precision AS pct_of_total
        FROM dow_spine ds
        LEFT JOIN agg a ON ds.dow_num = a.dow_num
        ORDER BY ds.dow_num ASC
    """
    return run_query(query, params)


@router.get("/temporal_matrix")
def temporal_matrix(
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """NEW: Complete 7x24 Day-of-Week x Hour heatmap matrix (168 cells, zero-filled)."""
    where_sql, params = filters.to_sql("cm")
    case_where = _and_where(where_sql, "cm.incidentfromdate IS NOT NULL")

    query = f"""
        WITH spine AS (
            SELECT
                d.dow_num,
                (ARRAY['Sun','Mon','Tue','Wed','Thu','Fri','Sat'])[d.dow_num + 1] AS short_day,
                h.hour
            FROM GENERATE_SERIES(0, 6) AS d(dow_num)
            CROSS JOIN GENERATE_SERIES(0, 23) AS h(hour)
        ),
        agg AS (
            SELECT
                EXTRACT(DOW FROM cm.incidentfromdate)::int AS dow_num,
                EXTRACT(HOUR FROM cm.incidentfromdate)::int AS hour,
                COUNT(*)::int AS cases,
                COUNT(*) FILTER (
                    WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous'
                )::int AS heinous_cases
            FROM casemaster cm
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {case_where}
            GROUP BY 1, 2
        )
        SELECT
            s.dow_num,
            s.short_day,
            s.hour,
            COALESCE(a.cases, 0)::int AS cases,
            COALESCE(a.heinous_cases, 0)::int AS heinous_cases
        FROM spine s
        LEFT JOIN agg a ON s.dow_num = a.dow_num AND s.hour = a.hour
        ORDER BY s.dow_num ASC, s.hour ASC
    """
    return run_query(query, params)


@router.get("/monthly_trend")
def monthly_trend(
    years: int = Query(2, ge=1, le=20),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """Monthly FIR trend (default 2 years) with 3M rolling average, MoM/YoY deltas & spikes."""
    return _fetch_monthly_trend(years=years, filters=filters)


@router.get("/monthly_trend_extended")
def monthly_trend_extended(
    years: int = Query(5, ge=1, le=20),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """Extended monthly FIR trend (default 5 years) with 3M rolling average & anomaly z-score."""
    return _fetch_monthly_trend(years=years, filters=filters)


# ---------------------------------------------------------------------------
# 3. District Intelligence, Matrix & Severity Index
# ---------------------------------------------------------------------------
@router.get("/district_crimes")
def district_crimes(
    sort_by: Literal[
        "case_count", "heinous_pct", "closure_rate_pct", "trend_30d_pct", "districtname"
    ] = Query("case_count"),
    limit: Optional[int] = Query(None, ge=1, le=200),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    District-level crime volume & velocity. Preserves `districtname` and `case_count`
    while adding heinous share, closure rate, 30-day momentum, and drill-down `districtid`.
    """
    where_sql, params = filters.to_sql("cm")
    order_sql = _DISTRICT_SORT_MAP[sort_by]
    limit_sql = "LIMIT :limit" if limit is not None else ""
    if limit is not None:
        params["limit"] = limit

    query = f"""
        WITH filtered AS (
            SELECT
                d.districtid,
                d.districtname,
                cm.policestationid,
                cm.casestatusid,
                cm.crimeregistereddate,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM casemaster cm
            JOIN policestation ps ON cm.policestationid = ps.policestationid
            JOIN district d ON ps.districtid = d.districtid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
        ),
        anchor AS (
            SELECT MAX(crimeregistereddate) AS max_dt FROM filtered
        ),
        stats AS (
            SELECT
                districtid,
                districtname,
                COUNT(*)::int AS case_count,
                COUNT(DISTINCT policestationid)::int AS station_count,
                COUNT(*) FILTER (WHERE is_heinous)::int AS heinous_count,
                COUNT(*) FILTER (WHERE casestatusid IN ({_CLOSED_IDS_SQL}))::int AS closed_count,
                COUNT(*) FILTER (
                    WHERE crimeregistereddate BETWEEN (SELECT max_dt - 29 FROM anchor)
                                                  AND (SELECT max_dt FROM anchor)
                )::int AS recent_30d_cases,
                COUNT(*) FILTER (
                    WHERE crimeregistereddate BETWEEN (SELECT max_dt - 59 FROM anchor)
                                                  AND (SELECT max_dt - 30 FROM anchor)
                )::int AS prior_30d_cases
            FROM filtered
            GROUP BY districtid, districtname
        ),
        enriched AS (
            SELECT
                districtid,
                districtname,
                case_count,
                station_count,
                heinous_count,
                ROUND((heinous_count * 100.0 / NULLIF(case_count, 0))::numeric, 2)::double precision
                    AS heinous_pct,
                closed_count,
                ROUND((closed_count * 100.0 / NULLIF(case_count, 0))::numeric, 2)::double precision
                    AS closure_rate_pct,
                ROUND((case_count * 100.0 / NULLIF(SUM(case_count) OVER (), 0))::numeric, 2)::double precision
                    AS share_pct,
                recent_30d_cases,
                prior_30d_cases,
                ROUND(
                    ((recent_30d_cases - prior_30d_cases) * 100.0 / NULLIF(prior_30d_cases, 0))::numeric,
                    2
                )::double precision AS trend_30d_pct,
                RANK() OVER (ORDER BY case_count DESC)::int AS rank
            FROM stats
        )
        SELECT *
        FROM enriched
        ORDER BY {order_sql}
        {limit_sql}
    """
    return run_query(query, params)


@router.get("/district_crime_matrix")
def district_crime_matrix(
    top_n: int = Query(5, ge=1, le=20),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """Top-N crime heads per district with share percentages."""
    where_sql, params = filters.to_sql("cm")
    params["top_n"] = top_n

    query = f"""
        WITH crime_counts AS (
            SELECT
                d.districtid,
                d.districtname,
                ch.crimeheadid,
                ch.crimeheadname,
                COUNT(*)::int AS cnt,
                SUM(COUNT(*)) OVER (PARTITION BY d.districtid)::int AS district_total,
                ROW_NUMBER() OVER (PARTITION BY d.districtid ORDER BY COUNT(*) DESC, ch.crimeheadname) AS rn
            FROM casemaster cm
            JOIN policestation ps ON cm.policestationid = ps.policestationid
            JOIN district d ON ps.districtid = d.districtid
            JOIN crimehead ch ON cm.crimemajorheadid = ch.crimeheadid
            {where_sql}
            GROUP BY d.districtid, d.districtname, ch.crimeheadid, ch.crimeheadname
        )
        SELECT
            districtid,
            districtname,
            MAX(district_total)::int AS total_cases,
            json_agg(
                json_build_object(
                    'crime_head_id', crimeheadid,
                    'crime', crimeheadname,
                    'count', cnt,
                    'share_pct', ROUND((cnt * 100.0 / NULLIF(district_total, 0))::numeric, 2)::double precision
                )
                ORDER BY rn
            ) AS top_crimes
        FROM crime_counts
        WHERE rn <= :top_n
        GROUP BY districtid, districtname
        ORDER BY total_cases DESC, districtname ASC
    """
    return run_query(query, params)


@router.get("/crime_severity_index")
def crime_severity_index(
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    Composite severity ranking per district using the `gravityoffence` table directly.
    `severity_index` (0..100) weights heinous ratio (70%) + open-case backlog (30%).
    """
    where_sql, params = filters.to_sql("cm")

    query = f"""
        WITH filtered AS (
            SELECT
                cm.casemasterid,
                cm.casestatusid,
                d.districtid,
                d.districtname,
                COALESCE(NULLIF(TRIM(g.offencetype), ''), 'Unclassified') AS offencetype
            FROM casemaster cm
            JOIN policestation ps ON cm.policestationid = ps.policestationid
            JOIN district d ON ps.districtid = d.districtid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
        ),
        district_base AS (
            SELECT
                f.districtid,
                f.districtname,
                COUNT(*)::int AS total_cases,
                COUNT(*) FILTER (WHERE LOWER(f.offencetype) = 'heinous')::int AS heinous_count,
                COUNT(*) FILTER (WHERE LOWER(f.offencetype) = 'non-heinous')::int AS non_heinous_count,
                COUNT(*) FILTER (WHERE f.offencetype = 'Unclassified')::int AS unclassified_count,
                COUNT(*) FILTER (WHERE f.casestatusid IN ({_CLOSED_IDS_SQL}))::int AS closed_count,
                COUNT(*) FILTER (
                    WHERE EXISTS (
                        SELECT 1 FROM victim v
                        WHERE v.casemasterid = f.casemasterid AND v.victimpolice IS TRUE
                    )
                )::int AS police_victim_cases
            FROM filtered f
            GROUP BY f.districtid, f.districtname
        ),
        offence_counts AS (
            SELECT districtid, offencetype, COUNT(*)::int AS cnt
            FROM filtered
            GROUP BY districtid, offencetype
        ),
        offence_json AS (
            SELECT districtid, jsonb_object_agg(offencetype, cnt) AS offence_breakdown
            FROM offence_counts
            GROUP BY districtid
        ),
        scored AS (
            SELECT
                db.districtid,
                db.districtname,
                db.total_cases,
                db.heinous_count,
                db.non_heinous_count,
                db.unclassified_count,
                db.police_victim_cases,
                ROUND((db.heinous_count * 100.0 / NULLIF(db.total_cases, 0))::numeric, 2)::double precision
                    AS heinous_pct,
                ROUND((db.closed_count * 100.0 / NULLIF(db.total_cases, 0))::numeric, 2)::double precision
                    AS closure_rate_pct,
                COALESCE(oj.offence_breakdown, '{{}}'::jsonb) AS offence_breakdown
            FROM district_base db
            LEFT JOIN offence_json oj ON db.districtid = oj.districtid
        )
        SELECT
            districtid,
            districtname,
            total_cases,
            heinous_count,
            non_heinous_count,
            unclassified_count,
            police_victim_cases,
            heinous_pct,
            closure_rate_pct,
            ROUND(
                LEAST(
                    100.0,
                    (COALESCE(heinous_pct, 0) * 0.70)
                    + ((100.0 - COALESCE(closure_rate_pct, 0)) * 0.30)
                )::numeric,
                2
            )::double precision AS severity_index,
            offence_breakdown,
            RANK() OVER (ORDER BY heinous_pct DESC, total_cases DESC)::int AS rank
        FROM scored
        ORDER BY severity_index DESC, heinous_pct DESC
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 4. Crime Taxonomy & Drill-Down Hierarchy
# ---------------------------------------------------------------------------
@router.get("/crime_types")
def crime_types(
    limit: Optional[int] = Query(None, ge=1, le=200),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """Crime breakdown by major head with share %, severity %, closure rate & statutory codes."""
    where_sql, params = filters.to_sql("cm")
    limit_sql = "LIMIT :limit" if limit is not None else ""
    if limit is not None:
        params["limit"] = limit

    query = f"""
        SELECT
            ch.crimeheadid,
            ch.crimeheadname,
            ch.actcode,
            ch.sectioncode,
            ch.level,
            COUNT(*)::int AS count,
            ROUND((COUNT(*) * 100.0 / NULLIF(SUM(COUNT(*)) OVER (), 0))::numeric, 2)::double precision
                AS share_pct,
            COUNT(*) FILTER (
                WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous'
            )::int AS heinous_count,
            ROUND(
                (COUNT(*) FILTER (WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous') * 100.0
                    / NULLIF(COUNT(*), 0))::numeric,
                2
            )::double precision AS heinous_pct,
            COUNT(*) FILTER (WHERE cm.casestatusid IN ({_CLOSED_IDS_SQL}))::int AS closed_count,
            ROUND(
                (COUNT(*) FILTER (WHERE cm.casestatusid IN ({_CLOSED_IDS_SQL})) * 100.0
                    / NULLIF(COUNT(*), 0))::numeric,
                2
            )::double precision AS closure_rate_pct,
            COUNT(DISTINCT ps.districtid)::int AS districts_affected
        FROM casemaster cm
        JOIN crimehead ch ON cm.crimemajorheadid = ch.crimeheadid
        LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
        LEFT JOIN policestation ps ON cm.policestationid = ps.policestationid
        {where_sql}
        GROUP BY ch.crimeheadid, ch.crimeheadname, ch.actcode, ch.sectioncode, ch.level
        ORDER BY count DESC
        {limit_sql}
    """
    return run_query(query, params)


@router.get("/crime_head_hierarchy")
def crime_head_hierarchy(
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """NEW: Major -> Minor crime-head hierarchy for sunbursts, treemaps, and legal drill-downs."""
    where_sql, params = filters.to_sql("cm")

    query = f"""
        WITH pair_counts AS (
            SELECT
                maj.crimeheadid AS major_id,
                maj.crimeheadname AS major_name,
                maj.actcode AS major_act,
                maj.sectioncode AS major_section,
                COALESCE(min_ch.crimeheadid, 0) AS minor_id,
                COALESCE(min_ch.crimeheadname, 'Unspecified') AS minor_name,
                min_ch.actcode AS minor_act,
                min_ch.sectioncode AS minor_section,
                COUNT(*)::int AS cases,
                COUNT(*) FILTER (
                    WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous'
                )::int AS heinous_cases
            FROM casemaster cm
            JOIN crimehead maj ON cm.crimemajorheadid = maj.crimeheadid
            LEFT JOIN crimehead min_ch ON cm.crimeminorheadid = min_ch.crimeheadid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
            GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
        )
        SELECT
            major_id,
            major_name,
            major_act,
            major_section,
            SUM(cases)::int AS total_cases,
            SUM(heinous_cases)::int AS heinous_cases,
            json_agg(
                json_build_object(
                    'minor_id', minor_id,
                    'minor_name', minor_name,
                    'actcode', minor_act,
                    'sectioncode', minor_section,
                    'cases', cases,
                    'heinous_cases', heinous_cases
                )
                ORDER BY cases DESC
            ) AS minor_heads
        FROM pair_counts
        GROUP BY major_id, major_name, major_act, major_section
        ORDER BY total_cases DESC
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 5. Geospatial Hotspot Intelligence (Uses casemaster.latitude / longitude)
# ---------------------------------------------------------------------------
@router.get("/geo_hotspots")
def geo_hotspots(
    mode: Literal["cluster", "points"] = Query("cluster"),
    precision: int = Query(
        3, ge=1, le=5, description="Grid rounding decimals (2≈1.1km, 3≈110m, 4≈11m)"
    ),
    min_lat: Optional[float] = Query(None, ge=-90, le=90),
    max_lat: Optional[float] = Query(None, ge=-90, le=90),
    min_lng: Optional[float] = Query(None, ge=-180, le=180),
    max_lng: Optional[float] = Query(None, ge=-180, le=180),
    limit: int = Query(500, ge=1, le=5000),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """NEW: Spatial crime clusters or raw FIR pins from casemaster coordinates."""
    if min_lat is not None and max_lat is not None and min_lat > max_lat:
        raise HTTPException(status_code=400, detail="min_lat cannot exceed max_lat.")
    if min_lng is not None and max_lng is not None and min_lng > max_lng:
        raise HTTPException(status_code=400, detail="min_lng cannot exceed max_lng.")

    where_sql, params = filters.to_sql("cm")
    geo_clauses = [
        "cm.latitude IS NOT NULL",
        "cm.longitude IS NOT NULL",
        "cm.latitude BETWEEN -90 AND 90",
        "cm.longitude BETWEEN -180 AND 180",
        "cm.latitude <> 0",
        "cm.longitude <> 0",
    ]
    if min_lat is not None:
        geo_clauses.append("cm.latitude >= :min_lat")
        params["min_lat"] = min_lat
    if max_lat is not None:
        geo_clauses.append("cm.latitude <= :max_lat")
        params["max_lat"] = max_lat
    if min_lng is not None:
        geo_clauses.append("cm.longitude >= :min_lng")
        params["min_lng"] = min_lng
    if max_lng is not None:
        geo_clauses.append("cm.longitude <= :max_lng")
        params["max_lng"] = max_lng

    final_where = _and_where(where_sql, " AND ".join(geo_clauses))
    params["limit"] = limit

    if mode == "points":
        query = f"""
            SELECT
                cm.casemasterid,
                cm.crimeno,
                cm.caseno,
                cm.latitude::double precision AS lat,
                cm.longitude::double precision AS lng,
                cm.crimeregistereddate,
                ch.crimeheadname AS crime_head,
                g.offencetype AS offence_type,
                cs.statusname AS status,
                ps.stationname AS station_name,
                d.districtname AS district_name
            FROM casemaster cm
            LEFT JOIN crimehead ch ON cm.crimemajorheadid = ch.crimeheadid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            LEFT JOIN casestatus cs ON cm.casestatusid = cs.casestatusid
            LEFT JOIN policestation ps ON cm.policestationid = ps.policestationid
            LEFT JOIN district d ON ps.districtid = d.districtid
            {final_where}
            ORDER BY cm.crimeregistereddate DESC
            LIMIT :limit
        """
        return run_query(query, params)

    params["precision"] = precision
    query = f"""
        SELECT
            ROUND(cm.latitude::numeric, :precision)::double precision AS lat,
            ROUND(cm.longitude::numeric, :precision)::double precision AS lng,
            COUNT(*)::int AS case_count,
            COUNT(*) FILTER (
                WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous'
            )::int AS heinous_count,
            ROUND(
                (COUNT(*) FILTER (WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous') * 100.0
                    / NULLIF(COUNT(*), 0))::numeric,
                2
            )::double precision AS heinous_pct,
            MODE() WITHIN GROUP (ORDER BY ch.crimeheadname) AS dominant_crime,
            MODE() WITHIN GROUP (ORDER BY d.districtname) AS district_name
        FROM casemaster cm
        LEFT JOIN crimehead ch ON cm.crimemajorheadid = ch.crimeheadid
        LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
        LEFT JOIN policestation ps ON cm.policestationid = ps.policestationid
        LEFT JOIN district d ON ps.districtid = d.districtid
        {final_where}
        GROUP BY 1, 2
        ORDER BY case_count DESC
        LIMIT :limit
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 6. Global Filter Catalog (Populates Command-Deck Dropdowns in 1 Request)
# ---------------------------------------------------------------------------
@router.get("/filters/options")
def filter_options() -> dict[str, Any]:
    """NEW: Returns active lookup catalogs and date bounds for global UI filters."""
    return {
        "date_bounds": run_query_one(
            """
            SELECT
                MIN(crimeregistereddate) AS min_date,
                MAX(crimeregistereddate) AS max_date
            FROM casemaster
            """
        )
        or {"min_date": None, "max_date": None},
        "districts": run_query(
            """
            SELECT districtid, districtname, stateid
            FROM district
            WHERE active IS DISTINCT FROM FALSE
            ORDER BY districtname ASC
            """
        ),
        "police_stations": run_query(
            """
            SELECT policestationid, stationname, districtid
            FROM policestation
            WHERE active IS DISTINCT FROM FALSE
            ORDER BY stationname ASC
            """
        ),
        "crime_heads": run_query(
            """
            SELECT crimeheadid, crimeheadname, level, parentheadid, actcode, sectioncode
            FROM crimehead
            ORDER BY crimeheadname ASC
            """
        ),
        "case_statuses": run_query(
            """
            SELECT casestatusid, statusname
            FROM casestatus
            ORDER BY casestatusid ASC
            """
        ),
        "case_categories": run_query(
            """
            SELECT casecategoryid, categoryname
            FROM casecategory
            ORDER BY categoryname ASC
            """
        ),
        "gravity_offences": run_query(
            """
            SELECT gravityoffenceid, offencetype
            FROM gravityoffence
            ORDER BY gravityoffenceid ASC
            """
        ),
    }
