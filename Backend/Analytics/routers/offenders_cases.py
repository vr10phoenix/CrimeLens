# Analytics/routers/offenders_cases.py
import re
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from core.database import run_query, run_query_one
from routers.overview_trends import CaseFilterParams

router = APIRouter(prefix="/api/analytics", tags=["Offenders & Cases"])

_STOPWORDS = frozenset(
    {
        "that", "this", "with", "from", "were", "have", "been", "their", "about",
        "there", "which", "when", "where", "while", "into", "over", "under", "after",
        "before", "near", "said", "told", "came", "went", "also", "then", "than",
        "they", "them", "some", "such", "case", "accused", "victim", "complainant",
        "police", "station", "crime", "incident", "registered", "section", "under",
    }
)

# Canonical weapon lexicon with PostgreSQL word-boundary patterns (\m...\M)
_WEAPON_PATTERNS: list[tuple[str, str]] = [
    ("knife", r"\m(knife|knives|dagger|blade)\M"),
    ("pistol", r"\m(pistol|revolver|handgun)\M"),
    ("machete", r"\m(machete|sickle|chopper|long)\M"),
    ("rod", r"\m(iron\s+rod|metal\s+rod|steel\s+rod|rod|rods)\M"),
    ("gun", r"\m(gun|guns|firearm|rifle|shotgun)\M"),
    ("sword", r"\m(sword|swords|talwar)\M"),
    ("axe", r"\m(axe|axes|hatchet)\M"),
    ("country-made", r"\m(country[\s-]?made|katta|deshi)\M"),
    ("lathi", r"\m(lathi|stick|club|baton)\M"),
    ("acid", r"\m(acid|corrosive)\M"),
]


def _and_where(where_sql: str, extra_condition: str) -> str:
    return f"{where_sql} AND {extra_condition}" if where_sql else f"WHERE {extra_condition}"


def _extract_fts_terms(text: str, max_terms: int = 12) -> list[str]:
    """Extract clean, deduplicated alphanumeric tokens safe for PostgreSQL tsquery."""
    tokens = re.findall(r"[a-zA-Z]{4,}", text.lower())
    seen: set[str] = set()
    cleaned: list[str] = []
    for tok in tokens:
        if tok not in _STOPWORDS and tok not in seen:
            seen.add(tok)
            cleaned.append(tok)
            if len(cleaned) >= max_terms:
                break
    return cleaned


# ---------------------------------------------------------------------------
# 1. Repeat Offenders (Recidivism Intelligence)
# ---------------------------------------------------------------------------
@router.get("/repeat_offenders")
def repeat_offenders(
    top_n: int = Query(10, ge=1, le=200),
    min_cases: int = Query(1, ge=1, le=50, description="Minimum distinct FIRs per offender"),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    Identifies repeat offenders grouped by canonical `personid` (falling back to
    name + age when unlinked), enriched with heinous count, district mobility,
    active span, and gang affiliations.
    """
    where_sql, params = filters.to_sql("cm")
    params["top_n"] = top_n
    params["min_cases"] = min_cases

    query = f"""
        WITH scoped_accused AS (
            SELECT
                a.accusedmasterid,
                a.casemasterid,
                TRIM(a.accusedname) AS accusedname,
                a.ageyear,
                a.genderid,
                NULLIF(TRIM(a.personid), '') AS personid,
                COALESCE(
                    NULLIF(TRIM(a.personid), ''),
                    LOWER(TRIM(COALESCE(a.accusedname, 'unknown')))
                        || '|' || COALESCE(a.ageyear::text, '')
                ) AS offender_key,
                cm.crimeno,
                cm.crimeregistereddate,
                ps.districtid,
                d.districtname,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM accused a
            JOIN casemaster cm ON a.casemasterid = cm.casemasterid
            LEFT JOIN policestation ps ON cm.policestationid = ps.policestationid
            LEFT JOIN district d ON ps.districtid = d.districtid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
        ),
        grouped AS (
            SELECT
                offender_key,
                MAX(accusedmasterid)::int AS accusedmasterid,
                MAX(personid) AS personid,
                MODE() WITHIN GROUP (ORDER BY accusedname) AS accusedname,
                MAX(ageyear)::int AS ageyear,
                MODE() WITHIN GROUP (ORDER BY genderid) AS genderid,
                COUNT(DISTINCT casemasterid)::int AS case_count,
                COUNT(DISTINCT casemasterid) FILTER (WHERE is_heinous)::int AS heinous_cases,
                COUNT(DISTINCT districtid)::int AS districts_active,
                MIN(crimeregistereddate) AS first_crime_date,
                MAX(crimeregistereddate) AS latest_crime_date,
                STRING_AGG(DISTINCT crimeno, ', ' ORDER BY crimeno) AS crime_numbers,
                ARRAY_AGG(DISTINCT districtname) FILTER (WHERE districtname IS NOT NULL)
                    AS district_list
            FROM scoped_accused
            GROUP BY offender_key
            HAVING COUNT(DISTINCT casemasterid) >= :min_cases
        )
        SELECT
            gr.accusedmasterid,
            gr.personid,
            gr.accusedname,
            gr.case_count,
            gr.heinous_cases,
            gr.ageyear,
            CASE gr.genderid
                WHEN 1 THEN 'Male'
                WHEN 2 THEN 'Female'
                ELSE 'Other'
            END AS gender,
            gr.districts_active,
            gr.district_list,
            gr.first_crime_date,
            gr.latest_crime_date,
            gr.crime_numbers,
            COALESCE(gang_info.gangs, ARRAY[]::text[]) AS gang_affiliations
        FROM grouped gr
        LEFT JOIN LATERAL (
            SELECT ARRAY_AGG(DISTINCT eg.gangname) AS gangs
            FROM ext_gangmembership gm
            JOIN ext_gang eg ON gm.gangid = eg.gangid
            WHERE (gr.personid ~ '^[0-9]+$' AND gm.personpoolid = gr.personid::int)
               OR LOWER(TRIM(gm.personname)) = LOWER(TRIM(gr.accusedname))
        ) gang_info ON TRUE
        ORDER BY gr.case_count DESC, gr.heinous_cases DESC, gr.accusedname ASC
        LIMIT :top_n
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 2. Offender & Victim Demographics (Chronological Brackets + Police Victim Flag)
# ---------------------------------------------------------------------------
@router.get("/offender_demographics")
def offender_demographics(
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """Age-group x gender matrix for accused persons with heinous share."""
    where_sql, params = filters.to_sql("cm")

    query = f"""
        WITH categorized AS (
            SELECT
                CASE
                    WHEN a.ageyear IS NULL THEN 'Unknown'
                    WHEN a.ageyear < 18 THEN 'Under 18'
                    WHEN a.ageyear BETWEEN 18 AND 25 THEN '18-25'
                    WHEN a.ageyear BETWEEN 26 AND 35 THEN '26-35'
                    WHEN a.ageyear BETWEEN 36 AND 50 THEN '36-50'
                    ELSE 'Over 50'
                END AS age_group,
                CASE
                    WHEN a.ageyear IS NULL THEN 6
                    WHEN a.ageyear < 18 THEN 1
                    WHEN a.ageyear BETWEEN 18 AND 25 THEN 2
                    WHEN a.ageyear BETWEEN 26 AND 35 THEN 3
                    WHEN a.ageyear BETWEEN 36 AND 50 THEN 4
                    ELSE 5
                END AS age_order,
                CASE a.genderid
                    WHEN 1 THEN 'Male'
                    WHEN 2 THEN 'Female'
                    ELSE 'Other'
                END AS gender,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM accused a
            JOIN casemaster cm ON a.casemasterid = cm.casemasterid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
        )
        SELECT
            age_group,
            gender,
            COUNT(*)::int AS count,
            COUNT(*) FILTER (WHERE is_heinous)::int AS heinous_count,
            ROUND((COUNT(*) * 100.0 / NULLIF(SUM(COUNT(*)) OVER (), 0))::numeric, 2)::double precision
                AS pct_of_total
        FROM categorized
        GROUP BY age_group, age_order, gender
        ORDER BY age_order ASC, gender ASC
    """
    return run_query(query, params)


@router.get("/victim_demographics")
def victim_demographics(
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """Age-group x gender matrix for victims, including officer-victim counts (`victimpolice`)."""
    where_sql, params = filters.to_sql("cm")

    query = f"""
        WITH categorized AS (
            SELECT
                CASE
                    WHEN v.ageyear IS NULL THEN 'Unknown'
                    WHEN v.ageyear < 18 THEN 'Under 18'
                    WHEN v.ageyear BETWEEN 18 AND 25 THEN '18-25'
                    WHEN v.ageyear BETWEEN 26 AND 35 THEN '26-35'
                    WHEN v.ageyear BETWEEN 36 AND 50 THEN '36-50'
                    ELSE 'Over 50'
                END AS age_group,
                CASE
                    WHEN v.ageyear IS NULL THEN 6
                    WHEN v.ageyear < 18 THEN 1
                    WHEN v.ageyear BETWEEN 18 AND 25 THEN 2
                    WHEN v.ageyear BETWEEN 26 AND 35 THEN 3
                    WHEN v.ageyear BETWEEN 36 AND 50 THEN 4
                    ELSE 5
                END AS age_order,
                CASE v.genderid
                    WHEN 1 THEN 'Male'
                    WHEN 2 THEN 'Female'
                    ELSE 'Other'
                END AS gender,
                COALESCE(v.victimpolice, FALSE) AS is_police_victim,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM victim v
            JOIN casemaster cm ON v.casemasterid = cm.casemasterid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {where_sql}
        )
        SELECT
            age_group,
            gender,
            COUNT(*)::int AS count,
            COUNT(*) FILTER (WHERE is_heinous)::int AS heinous_count,
            COUNT(*) FILTER (WHERE is_police_victim)::int AS police_victim_count,
            ROUND((COUNT(*) * 100.0 / NULLIF(SUM(COUNT(*)) OVER (), 0))::numeric, 2)::double precision
                AS pct_of_total
        FROM categorized
        GROUP BY age_group, age_order, gender
        ORDER BY age_order ASC, gender ASC
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 3. Cross-District Crime Mobility
# ---------------------------------------------------------------------------
@router.get("/cross_district_crime")
def cross_district_crime(
    limit: int = Query(20, ge=1, le=200),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    Tracks roving offenders committing crimes outside their `ext_person` home district.
    Matches via `accused.personid` first, falling back to exact name + age cleanly.
    """
    where_sql, params = filters.to_sql("cm")
    params["limit"] = limit

    query = f"""
        WITH matched AS (
            SELECT
                a.accusedmasterid,
                a.accusedname,
                ep.personpoolid,
                d_home.districtid AS home_district_id,
                d_home.districtname AS home_district,
                d_crime.districtid AS crime_district_id,
                d_crime.districtname AS crime_district,
                cm.casemasterid,
                cm.crimeregistereddate,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM accused a
            JOIN casemaster cm ON a.casemasterid = cm.casemasterid
            JOIN policestation ps ON cm.policestationid = ps.policestationid
            JOIN district d_crime ON ps.districtid = d_crime.districtid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            JOIN LATERAL (
                SELECT p.personpoolid, p.districtid
                FROM ext_person p
                WHERE (a.personid ~ '^[0-9]+$' AND p.personpoolid = a.personid::int)
                   OR (LOWER(TRIM(a.accusedname)) = LOWER(TRIM(p.name)) AND a.ageyear = p.age)
                ORDER BY
                    CASE
                        WHEN a.personid ~ '^[0-9]+$' AND p.personpoolid = a.personid::int THEN 0
                        ELSE 1
                    END
                LIMIT 1
            ) ep ON TRUE
            JOIN district d_home ON ep.districtid = d_home.districtid
            {where_sql}
        )
        SELECT
            MAX(accusedmasterid)::int AS accusedmasterid,
            personpoolid,
            accusedname,
            home_district_id,
            home_district,
            crime_district_id,
            crime_district,
            COUNT(DISTINCT casemasterid)::int AS cases_in_other_districts,
            COUNT(DISTINCT casemasterid) FILTER (WHERE is_heinous)::int AS heinous_cases,
            MAX(crimeregistereddate) AS latest_crime_date
        FROM matched
        WHERE home_district_id <> crime_district_id
        GROUP BY personpoolid, accusedname, home_district_id, home_district, crime_district_id, crime_district
        ORDER BY cases_in_other_districts DESC, heinous_cases DESC
        LIMIT :limit
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 4. Weapon Usage Intelligence (Word-Boundary Regex + Severity Share)
# ---------------------------------------------------------------------------
@router.get("/weapon_usage")
def weapon_usage(
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    Detects weapon mentions in `brieffacts` using POSIX word-boundary regexes
    (eliminating substring false positives like 'rod' in 'product') with heinous share.
    """
    where_sql, params = filters.to_sql("cm")
    case_where = _and_where(where_sql, "cm.brieffacts IS NOT NULL AND cm.brieffacts <> ''")

    values_sql_parts: list[str] = []
    for idx, (weapon_label, pattern) in enumerate(_WEAPON_PATTERNS):
        params[f"wl_{idx}"] = weapon_label
        params[f"wp_{idx}"] = pattern
        values_sql_parts.append(f"(:wl_{idx}, :wp_{idx})")

    query = f"""
        WITH weapon_lexicon(weapon, pattern) AS (
            VALUES {', '.join(values_sql_parts)}
        ),
        scoped_cases AS (
            SELECT
                cm.casemasterid,
                cm.brieffacts,
                LOWER(COALESCE(g.offencetype, '')) = 'heinous' AS is_heinous
            FROM casemaster cm
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            {case_where}
        ),
        counts AS (
            SELECT
                wl.weapon,
                COUNT(sc.casemasterid)::int AS count,
                COUNT(sc.casemasterid) FILTER (WHERE sc.is_heinous)::int AS heinous_count
            FROM weapon_lexicon wl
            LEFT JOIN scoped_cases sc ON sc.brieffacts ~* wl.pattern
            GROUP BY wl.weapon
        )
        SELECT
            weapon,
            count,
            heinous_count,
            ROUND((heinous_count * 100.0 / NULLIF(count, 0))::numeric, 2)::double precision
                AS heinous_pct,
            ROUND((count * 100.0 / NULLIF(SUM(count) OVER (), 0))::numeric, 2)::double precision
                AS share_of_weapon_mentions_pct
        FROM counts
        ORDER BY count DESC, weapon ASC
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 5. Case Similarity Engine (SQL-Injection-Free PostgreSQL FTS + Structural Signals)
# ---------------------------------------------------------------------------
@router.get("/case_similarity/{casemasterid}")
def case_similarity(
    casemasterid: int,
    limit: int = Query(5, ge=1, le=50),
) -> list[dict[str, Any]]:
    """
    Finds modus-operandi similar FIRs using parameterized PostgreSQL Full-Text Search
    (`ts_rank_cd`) combined with crime-head and district affinity bonuses.
    """
    target = run_query_one(
        """
        SELECT
            cm.casemasterid,
            cm.brieffacts,
            cm.crimemajorheadid,
            cm.crimeminorheadid,
            ps.districtid
        FROM casemaster cm
        LEFT JOIN policestation ps ON cm.policestationid = ps.policestationid
        WHERE cm.casemasterid = :id
        """,
        {"id": casemasterid},
    )
    if not target:
        raise HTTPException(status_code=404, detail=f"Case {casemasterid} not found.")

    brief_facts = (target.get("brieffacts") or "").strip()
    terms = _extract_fts_terms(brief_facts, max_terms=12)

    if not terms:
        # Fallback to structural similarity if brieffacts has no usable keywords
        return run_query(
            """
            SELECT
                cm.casemasterid,
                cm.crimeno,
                cm.caseno,
                cm.crimeregistereddate,
                cm.brieffacts,
                ch.crimeheadname AS crime_head,
                d.districtname AS district_name,
                0.5::double precision AS score,
                0.0::double precision AS text_rank,
                (cm.crimemajorheadid = :major_id) AS same_crime_head,
                (ps.districtid = :district_id) AS same_district
            FROM casemaster cm
            LEFT JOIN crimehead ch ON cm.crimemajorheadid = ch.crimeheadid
            LEFT JOIN policestation ps ON cm.policestationid = ps.policestationid
            LEFT JOIN district d ON ps.districtid = d.districtid
            WHERE cm.casemasterid <> :id
              AND cm.crimemajorheadid = :major_id
            ORDER BY (ps.districtid = :district_id) DESC, cm.crimeregistereddate DESC
            LIMIT :limit
            """,
            {
                "id": casemasterid,
                "major_id": target.get("crimemajorheadid"),
                "district_id": target.get("districtid"),
                "limit": limit,
            },
        )

    # Parameterized OR tsquery — strictly alphanumeric tokens from _extract_fts_terms
    tsquery_expr = " | ".join(terms)

    query = """
        WITH q AS (
            SELECT to_tsquery('english', :tsq) AS query_vec
        ),
        candidates AS (
            SELECT
                cm.casemasterid,
                cm.crimeno,
                cm.caseno,
                cm.crimeregistereddate,
                cm.brieffacts,
                ch.crimeheadname AS crime_head,
                d.districtname AS district_name,
                (cm.crimemajorheadid = :major_id) AS same_crime_head,
                (cm.crimeminorheadid IS NOT NULL AND cm.crimeminorheadid = :minor_id)
                    AS same_minor_head,
                (ps.districtid = :district_id) AS same_district,
                ts_rank_cd(
                    to_tsvector('english', COALESCE(cm.brieffacts, '')),
                    q.query_vec
                )::double precision AS text_rank,
                ts_headline(
                    'english',
                    COALESCE(cm.brieffacts, ''),
                    q.query_vec,
                    'MaxWords=28, MinWords=10, ShortWord=3, HighlightAll=FALSE'
                ) AS match_snippet
            FROM casemaster cm
            CROSS JOIN q
            LEFT JOIN crimehead ch ON cm.crimemajorheadid = ch.crimeheadid
            LEFT JOIN policestation ps ON cm.policestationid = ps.policestationid
            LEFT JOIN district d ON ps.districtid = d.districtid
            WHERE cm.casemasterid <> :id
              AND to_tsvector('english', COALESCE(cm.brieffacts, '')) @@ q.query_vec
        )
        SELECT
            casemasterid,
            crimeno,
            caseno,
            crimeregistereddate,
            brieffacts,
            match_snippet,
            crime_head,
            district_name,
            same_crime_head,
            same_minor_head,
            same_district,
            ROUND(text_rank::numeric, 4)::double precision AS text_rank,
            ROUND(
                (
                    text_rank
                    + CASE WHEN same_crime_head THEN 0.25 ELSE 0.0 END
                    + CASE WHEN same_minor_head THEN 0.15 ELSE 0.0 END
                    + CASE WHEN same_district THEN 0.10 ELSE 0.0 END
                )::numeric,
                4
            )::double precision AS score
        FROM candidates
        ORDER BY score DESC, crimeregistereddate DESC
        LIMIT :limit
    """
    return run_query(
        query,
        {
            "id": casemasterid,
            "tsq": tsquery_expr,
            "major_id": target.get("crimemajorheadid"),
            "minor_id": target.get("crimeminorheadid"),
            "district_id": target.get("districtid"),
            "limit": limit,
        },
    )


# ---------------------------------------------------------------------------
# 6. FIR Full-Text & Case-Number Search (FTS + ILIKE Fallback + Highlights)
# ---------------------------------------------------------------------------
@router.get("/fir_fulltext_search")
def fir_fulltext_search(
    q: str = Query("", max_length=200, description="Keywords, phrase, crime no, or case no"),
    limit: int = Query(20, ge=1, le=200),
    offset: int = Query(0, ge=0),
    filters: CaseFilterParams = Depends(),
) -> list[dict[str, Any]]:
    """
    Ranked full-text search across `brieffacts`, `crimeno`, and `caseno` using
    PostgreSQL `websearch_to_tsquery` with highlighted excerpts and global filters.
    """
    cleaned_q = q.strip()
    if not cleaned_q:
        return []

    where_sql, params = filters.to_sql("cm")
    params["q"] = cleaned_q
    params["ilike_q"] = f"%{cleaned_q}%"
    params["limit"] = limit
    params["offset"] = offset

    search_predicate = (
        "(to_tsvector('english', COALESCE(cm.brieffacts, '')) @@ websearch_to_tsquery('english', :q) "
        "OR cm.crimeno ILIKE :ilike_q "
        "OR cm.caseno ILIKE :ilike_q "
        "OR cm.brieffacts ILIKE :ilike_q)"
    )
    final_where = _and_where(where_sql, search_predicate)

    query = f"""
        SELECT
            cm.casemasterid,
            cm.crimeno,
            cm.caseno,
            cm.brieffacts,
            ts_headline(
                'english',
                COALESCE(cm.brieffacts, ''),
                websearch_to_tsquery('english', :q),
                'MaxWords=32, MinWords=12, ShortWord=3'
            ) AS snippet,
            cm.crimeregistereddate,
            ch.crimeheadname AS crime_head,
            g.offencetype AS offence_type,
            cs.statusname AS status_name,
            ps.stationname AS station_name,
            d.districtname AS district_name,
            (
                SELECT COUNT(*)::int FROM accused a WHERE a.casemasterid = cm.casemasterid
            ) AS accused_count,
            ROUND(
                (
                    ts_rank_cd(
                        to_tsvector('english', COALESCE(cm.brieffacts, '')),
                        websearch_to_tsquery('english', :q)
                    )
                    + CASE
                        WHEN cm.crimeno ILIKE :ilike_q OR cm.caseno ILIKE :ilike_q THEN 1.0
                        ELSE 0.0
                      END
                )::numeric,
                4
            )::double precision AS relevance_score
        FROM casemaster cm
        LEFT JOIN crimehead ch ON cm.crimemajorheadid = ch.crimeheadid
        LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
        LEFT JOIN casestatus cs ON cm.casestatusid = cs.casestatusid
        LEFT JOIN policestation ps ON cm.policestationid = ps.policestationid
        LEFT JOIN district d ON ps.districtid = d.districtid
        {final_where}
        ORDER BY relevance_score DESC, cm.crimeregistereddate DESC
        LIMIT :limit OFFSET :offset
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 7. NEW: 360-Degree FIR Case Intelligence Dossier
# ---------------------------------------------------------------------------
@router.get("/case_dossier/{casemasterid}")
def case_dossier(casemasterid: int) -> dict[str, Any]:
    """
    NEW: Complete single-request FIR dossier joining core case metadata, legal
    acts/sections, accused (with ext_person & gang links), victims, complainants,
    and arrest/surrender records.
    """
    case_core = run_query_one(
        """
        SELECT
            cm.casemasterid,
            cm.crimeno,
            cm.caseno,
            cm.crimeregistereddate,
            cm.incidentfromdate,
            cm.incidenttodate,
            cm.inforeceivedpsdate,
            cm.latitude::double precision AS latitude,
            cm.longitude::double precision AS longitude,
            cm.brieffacts,
            ps.policestationid,
            ps.stationname,
            d.districtid,
            d.districtname,
            c.courtid,
            c.courtname,
            pp.policepersonid AS io_id,
            pp.name AS io_name,
            pp.rank AS io_rank,
            cc.categoryname AS case_category,
            g.offencetype AS offence_type,
            cs.statusname AS case_status,
            maj.crimeheadname AS major_crime_head,
            min_ch.crimeheadname AS minor_crime_head
        FROM casemaster cm
        LEFT JOIN policestation ps ON cm.policestationid = ps.policestationid
        LEFT JOIN district d ON ps.districtid = d.districtid
        LEFT JOIN court c ON cm.courtid = c.courtid
        LEFT JOIN policeperson pp ON cm.policepersonid = pp.policepersonid
        LEFT JOIN casecategory cc ON cm.casecategoryid = cc.casecategoryid
        LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
        LEFT JOIN casestatus cs ON cm.casestatusid = cs.casestatusid
        LEFT JOIN crimehead maj ON cm.crimemajorheadid = maj.crimeheadid
        LEFT JOIN crimehead min_ch ON cm.crimeminorheadid = min_ch.crimeheadid
        WHERE cm.casemasterid = :id
        """,
        {"id": casemasterid},
    )

    if not case_core:
        raise HTTPException(status_code=404, detail=f"Case {casemasterid} not found.")

    legal_sections = run_query(
        """
        SELECT
            cas.actid,
            a.shortname AS act_short_name,
            a.actdescription AS act_description,
            s.sectioncode AS section_code,
            cas.actorderid,
            cas.sectionorderid
        FROM caseactsection cas
        LEFT JOIN act a ON cas.actid = a.actcode
        LEFT JOIN section s ON cas.sectionid = s.sectionid
        WHERE cas.casemasterid = :id
        ORDER BY cas.actorderid ASC NULLS LAST, cas.sectionorderid ASC NULLS LAST
        """,
        {"id": casemasterid},
    )

    accused_list = run_query(
        """
        SELECT
            a.accusedmasterid,
            a.accusedname,
            a.ageyear,
            CASE a.genderid
                WHEN 1 THEN 'Male'
                WHEN 2 THEN 'Female'
                ELSE 'Other'
            END AS gender,
            a.personid,
            ep.personpoolid,
            ep.phone,
            d_home.districtname AS home_district,
            COALESCE(gang_info.gangs, '[]'::json) AS gang_memberships
        FROM accused a
        LEFT JOIN LATERAL (
            SELECT p.personpoolid, p.phone, p.districtid
            FROM ext_person p
            WHERE (a.personid ~ '^[0-9]+$' AND p.personpoolid = a.personid::int)
               OR (LOWER(TRIM(a.accusedname)) = LOWER(TRIM(p.name)) AND a.ageyear = p.age)
            ORDER BY
                CASE WHEN a.personid ~ '^[0-9]+$' AND p.personpoolid = a.personid::int THEN 0 ELSE 1 END
            LIMIT 1
        ) ep ON TRUE
        LEFT JOIN district d_home ON ep.districtid = d_home.districtid
        LEFT JOIN LATERAL (
            SELECT json_agg(
                json_build_object('gangid', eg.gangid, 'gangname', eg.gangname, 'role', gm.role)
            ) AS gangs
            FROM ext_gangmembership gm
            JOIN ext_gang eg ON gm.gangid = eg.gangid
            WHERE (ep.personpoolid IS NOT NULL AND gm.personpoolid = ep.personpoolid)
               OR LOWER(TRIM(gm.personname)) = LOWER(TRIM(a.accusedname))
        ) gang_info ON TRUE
        WHERE a.casemasterid = :id
        ORDER BY a.accusedmasterid ASC
        """,
        {"id": casemasterid},
    )

    victims = run_query(
        """
        SELECT
            victimmasterid,
            victimname,
            ageyear,
            CASE genderid
                WHEN 1 THEN 'Male'
                WHEN 2 THEN 'Female'
                ELSE 'Other'
            END AS gender,
            COALESCE(victimpolice, FALSE) AS is_police_victim
        FROM victim
        WHERE casemasterid = :id
        ORDER BY victimmasterid ASC
        """,
        {"id": casemasterid},
    )

    complainants = run_query(
        """
        SELECT
            complainantid,
            complainantname,
            ageyear,
            CASE genderid
                WHEN 1 THEN 'Male'
                WHEN 2 THEN 'Female'
                ELSE 'Other'
            END AS gender
        FROM complainant
        WHERE casemasterid = :id
        ORDER BY complainantid ASC
        """,
        {"id": casemasterid},
    )

    arrests = run_query(
        """
        SELECT
            ars.arrestsurrenderid,
            ars.accusedmasterid,
            a.accusedname,
            CASE ars.arrestsurrenderrtypeid
                WHEN 1 THEN 'Arrest'
                WHEN 2 THEN 'Surrender'
                ELSE 'Other'
            END AS action_type,
            ars.arrestsurrenderrdate AS action_date,
            ars.isaccused,
            ps.stationname AS arresting_station,
            pp.name AS arresting_io,
            c.courtname AS produced_court
        FROM arrestsurrender ars
        LEFT JOIN accused a ON ars.accusedmasterid = a.accusedmasterid
        LEFT JOIN policestation ps ON ars.policestationid = ps.policestationid
        LEFT JOIN policeperson pp ON ars.ioid = pp.policepersonid
        LEFT JOIN court c ON ars.courtid = c.courtid
        WHERE ars.casemasterid = :id
        ORDER BY ars.arrestsurrenderrdate ASC NULLS LAST
        """,
        {"id": casemasterid},
    )

    return {
        "case": case_core,
        "legal_sections": legal_sections,
        "accused": accused_list,
        "victims": victims,
        "complainants": complainants,
        "arrests": arrests,
    }
