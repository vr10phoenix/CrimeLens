# Analytics/routers/operations.py
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, Query

from core.database import run_query, run_query_one
from routers.overview_trends import CLOSED_STATUS_IDS, CaseFilterParams

router = APIRouter(prefix="/api/analytics", tags=["Operations"])

_CLOSED_IDS_SQL = ", ".join(str(i) for i in CLOSED_STATUS_IDS)

_STATION_SORT_MAP = {
    "cases_registered": "cases_registered DESC, stationname ASC",
    "closure_rate_pct": "closure_rate_pct DESC NULLS LAST, cases_registered DESC",
    "avg_days_to_arrest": "avg_days_to_arrest ASC NULLS LAST, cases_registered DESC",
    "efficiency_score": "efficiency_score DESC NULLS LAST, cases_registered DESC",
    "heinous_cases": "heinous_cases DESC, cases_registered DESC",
}

_IO_SORT_MAP = {
    "assigned_cases": "assigned_cases DESC, officer_name ASC",
    "active_cases": "active_cases DESC, assigned_cases DESC",
    "closure_rate_pct": "closure_rate_pct DESC NULLS LAST, assigned_cases DESC",
    "arrests_made": "arrests_made DESC, assigned_cases DESC",
    "heinous_cases": "heinous_cases DESC, assigned_cases DESC",
}


def _and_where(where_sql: str, extra_condition: str) -> str:
    return f"{where_sql} AND {extra_condition}" if where_sql else f"WHERE {extra_condition}"


# ---------------------------------------------------------------------------
# 1. Police Station Operational Performance
# ---------------------------------------------------------------------------
@router.get("/police_station_performance")
def police_station_performance(
    sort_by: Literal[
        "cases_registered",
        "closure_rate_pct",
        "avg_days_to_arrest",
        "efficiency_score",
        "heinous_cases",
    ] = Query("cases_registered"),
    limit: Optional[int] = Query(None, ge=1, le=500),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    Station-level throughput, arrest velocity, clearance rate, officer ratio,
    and composite operational efficiency score (0..100).
    """
    where_sql, params = filters.to_sql("cm")
    order_sql = _STATION_SORT_MAP[sort_by]
    limit_sql = "LIMIT :limit" if limit is not None else ""
    if limit is not None:
        params["limit"] = limit

    station_filter_sql = ""
    if filters.district_id is not None:
        station_filter_sql = "AND ps.districtid = :district_id"
    if filters.station_id is not None:
        station_filter_sql += " AND ps.policestationid = :station_id"

    query = f"""
        WITH filtered_cases AS (
            SELECT
                cm.casemasterid,
                cm.policestationid,
                cm.casestatusid,
                cm.crimeregistereddate,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM casemaster cm
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
        ),
        case_arrests AS (
            SELECT
                fc.casemasterid,
                COUNT(*)::int AS arrest_count,
                CASE
                    WHEN MIN(ars.arrestsurrenderrdate) >= fc.crimeregistereddate
                    THEN (MIN(ars.arrestsurrenderrdate) - fc.crimeregistereddate)::double precision
                    ELSE NULL
                END AS days_to_first_arrest
            FROM filtered_cases fc
            JOIN arrestsurrender ars ON ars.casemasterid = fc.casemasterid
            WHERE ars.isaccused IS TRUE
              AND ars.arrestsurrenderrdate IS NOT NULL
            GROUP BY fc.casemasterid, fc.crimeregistereddate
        ),
        station_officers AS (
            SELECT
                policestationid,
                COUNT(*)::int AS officer_count
            FROM policeperson
            GROUP BY policestationid
        ),
        agg AS (
            SELECT
                ps.policestationid,
                ps.stationname,
                d.districtid,
                d.districtname,
                COUNT(fc.casemasterid)::int AS cases_registered,
                COUNT(fc.casemasterid) FILTER (WHERE fc.is_heinous)::int AS heinous_cases,
                COUNT(fc.casemasterid) FILTER (
                    WHERE fc.casestatusid IN ({_CLOSED_IDS_SQL})
                )::int AS closed_cases,
                COUNT(ca.casemasterid)::int AS cases_with_arrest,
                COALESCE(SUM(ca.arrest_count), 0)::int AS total_arrests,
                ROUND(AVG(ca.days_to_first_arrest)::numeric, 1)::double precision
                    AS avg_days_to_arrest,
                ROUND(
                    (
                        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ca.days_to_first_arrest)
                        FILTER (WHERE ca.days_to_first_arrest IS NOT NULL)
                    )::numeric,
                    1
                )::double precision AS median_days_to_arrest,
                COALESCE(so.officer_count, 0)::int AS officer_count
            FROM policestation ps
            LEFT JOIN district d ON ps.districtid = d.districtid
            LEFT JOIN filtered_cases fc ON ps.policestationid = fc.policestationid
            LEFT JOIN case_arrests ca ON fc.casemasterid = ca.casemasterid
            LEFT JOIN station_officers so ON ps.policestationid = so.policestationid
            WHERE ps.active IS DISTINCT FROM FALSE
            {station_filter_sql}
            GROUP BY ps.policestationid, ps.stationname, d.districtid, d.districtname, so.officer_count
        ),
        scored AS (
            SELECT
                *,
                ROUND((heinous_cases * 100.0 / NULLIF(cases_registered, 0))::numeric, 2)::double precision
                    AS heinous_pct,
                ROUND((closed_cases * 100.0 / NULLIF(cases_registered, 0))::numeric, 2)::double precision
                    AS closure_rate_pct,
                ROUND((cases_with_arrest * 100.0 / NULLIF(cases_registered, 0))::numeric, 2)::double precision
                    AS arrest_conversion_pct,
                ROUND((cases_registered::numeric / NULLIF(officer_count, 0)), 1)::double precision
                    AS cases_per_officer
            FROM agg
        )
        SELECT
            policestationid,
            stationname,
            districtid,
            districtname,
            cases_registered,
            heinous_cases,
            heinous_pct,
            closed_cases,
            closure_rate_pct,
            cases_with_arrest,
            total_arrests,
            arrest_conversion_pct,
            avg_days_to_arrest,
            median_days_to_arrest,
            officer_count,
            cases_per_officer,
            -- Weighted operational score: 50% clearance + 30% arrest conversion + 20% arrest speed
            ROUND(
                LEAST(
                    100.0,
                    (COALESCE(closure_rate_pct, 0) * 0.50)
                    + (COALESCE(arrest_conversion_pct, 0) * 0.30)
                    + (
                        CASE
                            WHEN avg_days_to_arrest IS NULL THEN 0.0
                            ELSE GREATEST(0.0, 100.0 - (avg_days_to_arrest * 1.5))
                        END * 0.20
                    )
                )::numeric,
                1
            )::double precision AS efficiency_score
        FROM scored
        ORDER BY {order_sql}
        {limit_sql}
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 2. Court Pendency & Judicial Backlog
# ---------------------------------------------------------------------------
@router.get("/court_pendency")
def court_pendency(
    limit: Optional[int] = Query(None, ge=1, le=300),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    Court-wise case backlog, disposal rate, average case age, heinous pendency,
    and dynamic status breakdown. Preserves legacy keys including `commited_to_court`.
    """
    where_sql, params = filters.to_sql("cm")
    limit_sql = "LIMIT :limit" if limit is not None else ""
    if limit is not None:
        params["limit"] = limit

    query = f"""
        WITH filtered AS (
            SELECT
                c.courtid,
                c.courtname,
                d.districtid,
                d.districtname,
                cm.casemasterid,
                cm.casestatusid,
                cm.crimeregistereddate,
                COALESCE(NULLIF(TRIM(cs.statusname), ''), 'Unknown') AS statusname,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM court c
            JOIN casemaster cm ON c.courtid = cm.courtid
            LEFT JOIN casestatus cs ON cm.casestatusid = cs.casestatusid
            LEFT JOIN district d ON c.districtid = d.districtid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
        ),
        anchor AS (
            SELECT COALESCE(MAX(crimeregistereddate), CURRENT_DATE) AS ref_date FROM filtered
        ),
        status_counts AS (
            SELECT courtid, statusname, COUNT(*)::int AS cnt
            FROM filtered
            GROUP BY courtid, statusname
        ),
        status_json AS (
            SELECT courtid, jsonb_object_agg(statusname, cnt) AS status_breakdown
            FROM status_counts
            GROUP BY courtid
        ),
        court_agg AS (
            SELECT
                f.courtid,
                f.courtname,
                f.districtid,
                f.districtname,
                COUNT(f.casemasterid)::int AS total_cases,
                COUNT(*) FILTER (WHERE LOWER(f.statusname) = 'under investigation')::int
                    AS under_investigation,
                COUNT(*) FILTER (WHERE LOWER(f.statusname) = 'charge sheeted')::int
                    AS charge_sheeted,
                COUNT(*) FILTER (WHERE LOWER(f.statusname) = 'committed to court')::int
                    AS committed_to_court,
                COUNT(*) FILTER (
                    WHERE LOWER(f.statusname) IN ('final report false', 'untraced')
                )::int AS closed_untraced,
                COUNT(*) FILTER (WHERE f.casestatusid IN ({_CLOSED_IDS_SQL}))::int
                    AS disposed_cases,
                COUNT(*) FILTER (
                    WHERE f.is_heinous AND f.casestatusid NOT IN ({_CLOSED_IDS_SQL})
                )::int AS heinous_pending,
                ROUND(
                    AVG((a.ref_date - f.crimeregistereddate))
                    FILTER (WHERE f.casestatusid NOT IN ({_CLOSED_IDS_SQL}))::numeric,
                    1
                )::double precision AS avg_pending_age_days
            FROM filtered f
            CROSS JOIN anchor a
            GROUP BY f.courtid, f.courtname, f.districtid, f.districtname
        )
        SELECT
            ca.courtid,
            ca.courtname,
            ca.districtid,
            ca.districtname,
            ca.total_cases,
            ca.under_investigation,
            ca.charge_sheeted,
            ca.committed_to_court,
            ca.committed_to_court AS commited_to_court,  -- Legacy key preserved
            ca.closed_untraced,
            ca.disposed_cases,
            (ca.total_cases - ca.disposed_cases)::int AS pending_cases,
            ca.heinous_pending,
            ROUND((ca.disposed_cases * 100.0 / NULLIF(ca.total_cases, 0))::numeric, 2)::double precision
                AS disposal_rate_pct,
            ROUND(
                ((ca.total_cases - ca.disposed_cases) * 100.0 / NULLIF(ca.total_cases, 0))::numeric,
                2
            )::double precision AS backlog_pct,
            ca.avg_pending_age_days,
            COALESCE(sj.status_breakdown, '{{}}'::jsonb) AS status_breakdown
        FROM court_agg ca
        LEFT JOIN status_json sj ON ca.courtid = sj.courtid
        ORDER BY ca.total_cases DESC, ca.courtname ASC
        {limit_sql}
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 3. Arrest vs. Surrender Ratio (Schema-Verified, Zero-Filled Monthly Series)
# ---------------------------------------------------------------------------
@router.get("/arrest_surrender_ratio")
def arrest_surrender_ratio(
    years: Optional[int] = Query(
        None, ge=1, le=20, description="Optional trailing years anchored to latest arrest date"
    ),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    Monthly breakdown of arrests (`arrestsurrenderrtypeid = 1`) vs surrenders (`= 2`)
    with arrest-to-surrender ratio, unique cases, and accused counts.
    """
    where_sql, params = filters.to_sql("cm")
    extra_clauses = ["ars.arrestsurrenderrdate IS NOT NULL"]
    if years is not None:
        params["years"] = years
        extra_clauses.append(
            "ars.arrestsurrenderrdate >= "
            "(SELECT MAX(arrestsurrenderrdate) FROM arrestsurrender) - make_interval(years => :years)"
        )
    final_where = _and_where(where_sql, " AND ".join(extra_clauses))

    query = f"""
        WITH scoped AS (
            SELECT
                DATE_TRUNC('month', ars.arrestsurrenderrdate)::date AS month_start,
                ars.arrestsurrenderrtypeid,
                ars.casemasterid,
                ars.accusedmasterid
            FROM arrestsurrender ars
            LEFT JOIN casemaster cm ON ars.casemasterid = cm.casemasterid
            {final_where}
        ),
        bounds AS (
            SELECT MIN(month_start) AS min_m, MAX(month_start) AS max_m FROM scoped
        ),
        spine AS (
            SELECT gs::date AS month_start
            FROM bounds b,
                 GENERATE_SERIES(b.min_m, b.max_m, INTERVAL '1 month') AS gs
            WHERE b.min_m IS NOT NULL AND b.max_m IS NOT NULL
        ),
        monthly AS (
            SELECT
                month_start,
                COUNT(*) FILTER (WHERE arrestsurrenderrtypeid = 1)::int AS arrests,
                COUNT(*) FILTER (WHERE arrestsurrenderrtypeid = 2)::int AS surrenders,
                COUNT(*) FILTER (
                    WHERE arrestsurrenderrtypeid IS NULL OR arrestsurrenderrtypeid NOT IN (1, 2)
                )::int AS other_actions,
                COUNT(DISTINCT casemasterid)::int AS unique_cases,
                COUNT(DISTINCT accusedmasterid)::int AS unique_accused
            FROM scoped
            GROUP BY month_start
        )
        SELECT
            TO_CHAR(s.month_start, 'YYYY-MM') AS month,
            COALESCE(m.arrests, 0)::int AS arrests,
            COALESCE(m.surrenders, 0)::int AS surrenders,
            COALESCE(m.other_actions, 0)::int AS other_actions,
            (COALESCE(m.arrests, 0) + COALESCE(m.surrenders, 0) + COALESCE(m.other_actions, 0))::int
                AS total_actions,
            ROUND(
                (COALESCE(m.arrests, 0) * 100.0
                    / NULLIF(COALESCE(m.arrests, 0) + COALESCE(m.surrenders, 0), 0))::numeric,
                2
            )::double precision AS arrest_share_pct,
            ROUND(
                (COALESCE(m.arrests, 0)::numeric / NULLIF(COALESCE(m.surrenders, 0), 0)),
                2
            )::double precision AS arrest_to_surrender_ratio,
            COALESCE(m.unique_cases, 0)::int AS unique_cases,
            COALESCE(m.unique_accused, 0)::int AS unique_accused
        FROM spine s
        LEFT JOIN monthly m ON s.month_start = m.month_start
        ORDER BY s.month_start ASC
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 4. Predictive Tactical Patrol Deployment
# ---------------------------------------------------------------------------
@router.get("/predictive_deployment")
def predictive_deployment(
    months: int = Query(6, ge=1, le=36, description="Lookback window in months"),
    patrol_multiplier: float = Query(
        1.1, ge=0.5, le=3.0, description="Hours-per-severity-unit deployment multiplier"
    ),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    Tactical patrol allocation by district anchored to latest FIR date.
    Combines gravity weighting (Heinous x2, Non-Heinous x1), 30-day momentum,
    and peak incident hour to recommend shift coverage and patrol units.
    """
    where_sql, params = filters.to_sql("cm")
    params["months"] = months
    params["patrol_multiplier"] = patrol_multiplier

    case_where = _and_where(
        where_sql,
        "cm.crimeregistereddate >= (a.max_dt - make_interval(months => :months))::date",
    )

    query = f"""
        WITH anchor AS (
            SELECT COALESCE(MAX(crimeregistereddate), CURRENT_DATE) AS max_dt
            FROM casemaster
        ),
        recent AS (
            SELECT
                d.districtid,
                d.districtname,
                cm.casemasterid,
                cm.crimeregistereddate,
                cm.incidentfromdate,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM casemaster cm
            CROSS JOIN anchor a
            JOIN policestation ps ON cm.policestationid = ps.policestationid
            JOIN district d ON ps.districtid = d.districtid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {case_where}
        ),
        district_stats AS (
            SELECT
                r.districtid,
                r.districtname,
                COUNT(r.casemasterid)::int AS cases,
                COUNT(*) FILTER (WHERE r.is_heinous)::int AS heinous_cases,
                COUNT(*) FILTER (WHERE NOT r.is_heinous)::int AS non_heinous_cases,
                (
                    COUNT(*) FILTER (WHERE r.is_heinous) * 2
                    + COUNT(*) FILTER (WHERE NOT r.is_heinous)
                )::int AS severity_weight,
                COUNT(*) FILTER (
                    WHERE r.crimeregistereddate BETWEEN (a.max_dt - 29) AND a.max_dt
                )::int AS recent_30d_cases,
                COUNT(*) FILTER (
                    WHERE r.crimeregistereddate BETWEEN (a.max_dt - 59) AND (a.max_dt - 30)
                )::int AS prior_30d_cases,
                MODE() WITHIN GROUP (
                    ORDER BY EXTRACT(HOUR FROM r.incidentfromdate)::int
                ) FILTER (WHERE r.incidentfromdate IS NOT NULL) AS peak_hour
            FROM recent r
            CROSS JOIN anchor a
            GROUP BY r.districtid, r.districtname
        ),
        ranked AS (
            SELECT
                districtid,
                districtname,
                cases,
                heinous_cases,
                non_heinous_cases,
                severity_weight,
                ROUND((severity_weight * :patrol_multiplier)::numeric)::int AS suggested_patrol_hours,
                GREATEST(1, CEIL((severity_weight * :patrol_multiplier) / 160.0))::int
                    AS suggested_patrol_units,
                recent_30d_cases,
                prior_30d_cases,
                ROUND(
                    ((recent_30d_cases - prior_30d_cases) * 100.0 / NULLIF(prior_30d_cases, 0))::numeric,
                    2
                )::double precision AS momentum_30d_pct,
                peak_hour,
                CASE
                    WHEN peak_hour IS NULL THEN 'All-Day Balanced'
                    WHEN peak_hour BETWEEN 0 AND 5 THEN 'Late Night (00:00-06:00)'
                    WHEN peak_hour BETWEEN 6 AND 11 THEN 'Morning (06:00-12:00)'
                    WHEN peak_hour BETWEEN 12 AND 17 THEN 'Afternoon (12:00-18:00)'
                    ELSE 'Evening (18:00-24:00)'
                END AS recommended_shift,
                PERCENT_RANK() OVER (ORDER BY severity_weight ASC) AS pct_rank
            FROM district_stats
        )
        SELECT
            districtid,
            districtname,
            cases,
            heinous_cases,
            non_heinous_cases,
            severity_weight,
            suggested_patrol_hours,
            suggested_patrol_units,
            recent_30d_cases,
            prior_30d_cases,
            momentum_30d_pct,
            peak_hour,
            recommended_shift,
            CASE
                WHEN pct_rank >= 0.85 THEN 'CRITICAL'
                WHEN pct_rank >= 0.60 THEN 'HIGH'
                WHEN pct_rank >= 0.30 THEN 'MODERATE'
                ELSE 'BASELINE'
            END AS priority_tier
        FROM ranked
        ORDER BY suggested_patrol_hours DESC, cases DESC
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 5. Case Resolution Funnel (Syntax Fixed + Dynamic Status Breakdown)
# ---------------------------------------------------------------------------
@router.get("/case_resolution_funnel")
def case_resolution_funnel(
    filters: CaseFilterParams = Depends(),
) -> dict[str, Any]:
    """
    End-to-end FIR lifecycle funnel with stage conversion rates and a dynamic
    breakdown across all `casestatus` lookup values.
    """
    where_sql, params = filters.to_sql("cm")

    summary_query = f"""
        WITH filtered AS (
            SELECT
                cm.casemasterid,
                cm.casestatusid
            FROM casemaster cm
            {where_sql}
        ),
        arrest_cases AS (
            SELECT COUNT(DISTINCT ars.casemasterid)::int AS cases_with_arrest
            FROM arrestsurrender ars
            JOIN filtered f ON ars.casemasterid = f.casemasterid
            WHERE ars.isaccused IS TRUE
        )
        SELECT
            COUNT(*)::int AS registered,
            ac.cases_with_arrest,
            COUNT(*) FILTER (WHERE f.casestatusid = 1)::int AS under_investigation,
            COUNT(*) FILTER (WHERE f.casestatusid = 2)::int AS committed_to_court,
            COUNT(*) FILTER (WHERE f.casestatusid = 2)::int AS commmited_to_court,  -- Legacy key
            COUNT(*) FILTER (WHERE f.casestatusid = 3)::int AS closed_untraced,
            COUNT(*) FILTER (WHERE f.casestatusid IN ({_CLOSED_IDS_SQL}))::int AS total_closed,
            ROUND(
                (ac.cases_with_arrest * 100.0 / NULLIF(COUNT(*), 0))::numeric, 2
            )::double precision AS arrest_conversion_pct,
            ROUND(
                (COUNT(*) FILTER (WHERE f.casestatusid IN ({_CLOSED_IDS_SQL})) * 100.0
                    / NULLIF(COUNT(*), 0))::numeric,
                2
            )::double precision AS closure_rate_pct
        FROM filtered f
        CROSS JOIN arrest_cases ac
        GROUP BY ac.cases_with_arrest
    """

    stages_query = f"""
        SELECT
            cm.casestatusid,
            COALESCE(NULLIF(TRIM(cs.statusname), ''), 'Unassigned') AS status_name,
            COUNT(*)::int AS count,
            ROUND((COUNT(*) * 100.0 / NULLIF(SUM(COUNT(*)) OVER (), 0))::numeric, 2)::double precision
                AS pct_of_total
        FROM casemaster cm
        LEFT JOIN casestatus cs ON cm.casestatusid = cs.casestatusid
        {where_sql}
        GROUP BY cm.casestatusid, cs.statusname
        ORDER BY count DESC
    """

    summary = run_query_one(summary_query, params) or {
        "registered": 0,
        "cases_with_arrest": 0,
        "under_investigation": 0,
        "committed_to_court": 0,
        "commmited_to_court": 0,
        "closed_untraced": 0,
        "total_closed": 0,
        "arrest_conversion_pct": 0.0,
        "closure_rate_pct": 0.0,
    }
    summary["stages"] = run_query(stages_query, params)
    return summary


# ---------------------------------------------------------------------------
# 6. NEW: Investigating Officer (IO) Workload & Clearance Intelligence
# ---------------------------------------------------------------------------
@router.get("/io_workload")
def io_workload(
    sort_by: Literal[
        "assigned_cases",
        "active_cases",
        "closure_rate_pct",
        "arrests_made",
        "heinous_cases",
    ] = Query("assigned_cases"),
    limit: int = Query(50, ge=1, le=500),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    NEW: Per-officer investigative caseload, active backlog, heinous share,
    clearance rate, and arrest yield from `policeperson` + `casemaster` + `arrestsurrender`.
    """
    where_sql, params = filters.to_sql("cm")
    order_sql = _IO_SORT_MAP[sort_by]
    params["limit"] = limit

    query = f"""
        WITH filtered_cases AS (
            SELECT
                cm.casemasterid,
                cm.policepersonid,
                cm.casestatusid,
                cm.crimeregistereddate,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM casemaster cm
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
        ),
        io_arrests AS (
            SELECT
                ars.ioid AS policepersonid,
                COUNT(*)::int AS arrests_made,
                COUNT(DISTINCT ars.casemasterid)::int AS arrest_cases
            FROM arrestsurrender ars
            JOIN filtered_cases fc ON ars.casemasterid = fc.casemasterid
            WHERE ars.ioid IS NOT NULL
              AND ars.isaccused IS TRUE
            GROUP BY ars.ioid
        ),
        io_stats AS (
            SELECT
                pp.policepersonid,
                pp.name AS officer_name,
                COALESCE(NULLIF(TRIM(pp.rank), ''), 'Unspecified') AS rank,
                ps.policestationid,
                ps.stationname,
                d.districtid,
                d.districtname,
                COUNT(fc.casemasterid)::int AS assigned_cases,
                COUNT(fc.casemasterid) FILTER (
                    WHERE fc.casestatusid NOT IN ({_CLOSED_IDS_SQL})
                )::int AS active_cases,
                COUNT(fc.casemasterid) FILTER (
                    WHERE fc.casestatusid IN ({_CLOSED_IDS_SQL})
                )::int AS closed_cases,
                COUNT(fc.casemasterid) FILTER (WHERE fc.is_heinous)::int AS heinous_cases,
                COALESCE(ia.arrests_made, 0)::int AS arrests_made,
                COALESCE(ia.arrest_cases, 0)::int AS arrest_cases
            FROM policeperson pp
            JOIN filtered_cases fc ON pp.policepersonid = fc.policepersonid
            LEFT JOIN policestation ps ON pp.policestationid = ps.policestationid
            LEFT JOIN district d ON ps.districtid = d.districtid
            LEFT JOIN io_arrests ia ON pp.policepersonid = ia.policepersonid
            GROUP BY
                pp.policepersonid, pp.name, pp.rank,
                ps.policestationid, ps.stationname,
                d.districtid, d.districtname,
                ia.arrests_made, ia.arrest_cases
        ),
        benchmarks AS (
            SELECT AVG(active_cases) AS avg_active FROM io_stats
        )
        SELECT
            s.policepersonid,
            s.officer_name,
            s.rank,
            s.policestationid,
            s.stationname,
            s.districtid,
            s.districtname,
            s.assigned_cases,
            s.active_cases,
            s.closed_cases,
            s.heinous_cases,
            s.arrests_made,
            s.arrest_cases,
            ROUND((s.closed_cases * 100.0 / NULLIF(s.assigned_cases, 0))::numeric, 2)::double precision
                AS closure_rate_pct,
            CASE
                WHEN s.active_cases >= GREATEST(15, b.avg_active * 1.5) THEN 'OVERLOADED'
                WHEN s.active_cases >= GREATEST(8, b.avg_active * 1.1) THEN 'ELEVATED'
                ELSE 'BALANCED'
            END AS workload_status
        FROM io_stats s
        CROSS JOIN benchmarks b
        ORDER BY {order_sql}
        LIMIT :limit
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 7. NEW: Reporting & FIR Registration SLA Analytics
# ---------------------------------------------------------------------------
@router.get("/response_sla")
def response_sla(
    group_by: Literal["district", "station"] = Query("district"),
    limit: int = Query(50, ge=1, le=300),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    NEW: Measures incident-to-station reporting lag and station-to-FIR registration lag
    using `incidentfromdate`, `inforeceivedpsdate`, and `crimeregistereddate`.
    """
    where_sql, params = filters.to_sql("cm")
    params["limit"] = limit

    if group_by == "station":
        select_dim = "ps.policestationid AS entity_id, ps.stationname AS entity_name, d.districtname"
        group_dim = "ps.policestationid, ps.stationname, d.districtname"
    else:
        select_dim = "d.districtid AS entity_id, d.districtname AS entity_name, d.districtname"
        group_dim = "d.districtid, d.districtname"

    query = f"""
        WITH lags AS (
            SELECT
                {select_dim},
                CASE
                    WHEN cm.inforeceivedpsdate IS NOT NULL
                     AND cm.incidentfromdate IS NOT NULL
                     AND cm.inforeceivedpsdate >= cm.incidentfromdate
                     AND (cm.inforeceivedpsdate - cm.incidentfromdate) <= INTERVAL '365 days'
                    THEN EXTRACT(EPOCH FROM (cm.inforeceivedpsdate - cm.incidentfromdate)) / 3600.0
                    ELSE NULL
                END AS report_lag_hrs,
                CASE
                    WHEN cm.inforeceivedpsdate IS NOT NULL
                     AND cm.crimeregistereddate::timestamp >= cm.inforeceivedpsdate
                     AND (cm.crimeregistereddate::timestamp - cm.inforeceivedpsdate) <= INTERVAL '365 days'
                    THEN EXTRACT(EPOCH FROM (cm.crimeregistereddate::timestamp - cm.inforeceivedpsdate)) / 3600.0
                    ELSE NULL
                END AS fir_lag_hrs
            FROM casemaster cm
            JOIN policestation ps ON cm.policestationid = ps.policestationid
            JOIN district d ON ps.districtid = d.districtid
            {where_sql}
        )
        SELECT
            entity_id,
            entity_name,
            districtname,
            COUNT(*)::int AS total_cases,
            COUNT(report_lag_hrs)::int AS timed_cases,
            ROUND(AVG(report_lag_hrs)::numeric, 2)::double precision AS avg_reporting_lag_hours,
            ROUND(
                (
                    PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY report_lag_hrs)
                    FILTER (WHERE report_lag_hrs IS NOT NULL)
                )::numeric,
                2
            )::double precision AS median_reporting_lag_hours,
            ROUND(AVG(fir_lag_hrs)::numeric, 2)::double precision AS avg_fir_reg_lag_hours,
            ROUND(
                (COUNT(*) FILTER (WHERE report_lag_hrs <= 24.0) * 100.0
                    / NULLIF(COUNT(report_lag_hrs), 0))::numeric,
                2
            )::double precision AS reported_within_24h_pct,
            COUNT(*) FILTER (WHERE report_lag_hrs > 72.0)::int AS delayed_over_72h_count
        FROM lags
        GROUP BY entity_id, entity_name, districtname
        HAVING COUNT(report_lag_hrs) > 0
        ORDER BY avg_reporting_lag_hours ASC NULLS LAST
        LIMIT :limit
    """
    return run_query(query, params)
