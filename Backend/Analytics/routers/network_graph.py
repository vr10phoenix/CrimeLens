# Analytics/routers/network_graph.py
from datetime import date, datetime
from typing import Any, Literal, Optional

from fastapi import APIRouter, HTTPException, Query

from core.database import run_cypher, run_query

router = APIRouter(prefix="/api/analytics", tags=["Network Graph"])

_ALLOWED_NODE_TYPES = frozenset({"Person", "Gang", "Account", "Case"})
_ALLOWED_REL_TYPES = frozenset(
    {"MEMBER_OF", "ACCUSED_IN", "TRANSFERRED_TO", "CALLED", "OWNS", "RELATED_TO"}
)


def _sanitize_value(val: Any) -> Any:
    """Convert Neo4j temporal/custom values into JSON-safe primitives."""
    if val is None or isinstance(val, (str, int, float, bool)):
        return val
    if isinstance(val, (datetime, date)):
        return val.isoformat()
    if hasattr(val, "iso_format"):  # neo4j.time.Date / DateTime / Time
        return val.iso_format()
    if isinstance(val, dict):
        return {k: _sanitize_value(v) for k, v in val.items()}
    if isinstance(val, (list, tuple, set)):
        return [_sanitize_value(v) for v in val]
    return str(val)


def _extract_node_uid(props: dict[str, Any]) -> Optional[str]:
    """Resolve canonical entity identifier across Person, Gang, Account, and Case nodes."""
    for key in ("personId", "gangId", "accountId", "caseId", "id"):
        val = props.get(key)
        if val is not None and str(val).strip() != "":
            return str(val)
    return None


def _extract_node_label(props: dict[str, Any], node_type: str, uid: str) -> str:
    """Resolve a human-readable display label for graph renderers."""
    for key in ("name", "gangName", "accountNumber", "crimeNo", "caseNo", "title"):
        val = props.get(key)
        if val is not None and str(val).strip() != "":
            return str(val)
    return f"{node_type}:{uid}"


def _normalize_node(raw_props: dict[str, Any], node_type: str) -> Optional[dict[str, Any]]:
    sanitized = _sanitize_value(raw_props)
    uid = _extract_node_uid(sanitized)
    if not uid:
        return None
    sanitized["id"] = uid
    sanitized["nodeType"] = node_type
    sanitized["label"] = _extract_node_label(sanitized, node_type, uid)
    return sanitized


# ---------------------------------------------------------------------------
# 1. Neo4j Link-Analysis Network (Guaranteed Connected Subgraph — Zero Dangling Edges)
# ---------------------------------------------------------------------------
@router.get("/neo4j-network")
def get_neo4j_network(
    limit: int = Query(100, ge=10, le=500, description="Max Person nodes to seed the graph"),
    max_edges: int = Query(300, ge=10, le=1500, description="Max relationships returned"),
    node_types: Optional[str] = Query(
        None,
        description="Comma-separated filter: Person,Gang,Account,Case",
    ),
    rel_types: Optional[str] = Query(
        None,
        description="Comma-separated filter: MEMBER_OF,ACCUSED_IN,TRANSFERRED_TO,CALLED,OWNS",
    ),
) -> dict[str, Any]:
    """
    Returns a consistent Neo4j topology graph where every edge's `source` and `target`
    is guaranteed to exist in `nodes`, enriched with per-node degree and summary metrics.
    """
    selected_nodes = (
        [t.strip() for t in node_types.split(",") if t.strip() in _ALLOWED_NODE_TYPES]
        if node_types
        else ["Person", "Gang", "Account", "Case"]
    )
    selected_rels = (
        [r.strip() for r in rel_types.split(",") if r.strip() in _ALLOWED_REL_TYPES]
        if rel_types
        else ["MEMBER_OF", "ACCUSED_IN", "TRANSFERRED_TO", "CALLED", "OWNS"]
    )

    if not selected_nodes:
        raise HTTPException(
            status_code=400,
            detail=f"node_types must include at least one of {sorted(_ALLOWED_NODE_TYPES)}.",
        )
    if not selected_rels:
        raise HTTPException(
            status_code=400,
            detail=f"rel_types must include at least one of {sorted(_ALLOWED_REL_TYPES)}.",
        )

    per_type_limits = {
        "Person": limit,
        "Gang": min(50, limit),
        "Account": min(60, limit),
        "Case": min(60, limit),
    }

    unique_nodes: dict[str, dict[str, Any]] = {}
    for label in selected_nodes:
        rows = run_cypher(
            f"""
            MATCH (n:{label})
            OPTIONAL MATCH (n)-[r]-()
            WITH n, count(r) AS deg
            ORDER BY deg DESC
            LIMIT $lim
            RETURN properties(n) AS props, deg
            """,
            {"lim": per_type_limits[label]},
        )
        for row in rows:
            node = _normalize_node(row.get("props") or {}, label)
            if node and node["id"] not in unique_nodes:
                node["degree"] = int(row.get("deg") or 0)
                unique_nodes[node["id"]] = node

    if not unique_nodes:
        return {
            "nodes": [],
            "edges": [],
            "meta": {"node_count": 0, "edge_count": 0, "node_breakdown": {}, "rel_breakdown": {}},
        }

    # Fetch relationships ONLY between nodes present in the selected set (no dangling edges)
    node_ids = list(unique_nodes.keys())
    rel_pattern = "|".join(selected_rels)

    edge_rows = run_cypher(
        f"""
        MATCH (a)-[r:{rel_pattern}]->(b)
        WITH a, b, r,
             toString(coalesce(a.personId, a.gangId, a.accountId, a.caseId)) AS src_id,
             toString(coalesce(b.personId, b.gangId, b.accountId, b.caseId)) AS dst_id
        WHERE src_id IN $node_ids AND dst_id IN $node_ids
        RETURN src_id AS source,
               dst_id AS target,
               type(r) AS rel_type,
               properties(r) AS props
        LIMIT $max_edges
        """,
        {"node_ids": node_ids, "max_edges": max_edges},
    )

    edges: list[dict[str, Any]] = []
    rel_breakdown: dict[str, int] = {}
    for row in edge_rows:
        src = row.get("source")
        dst = row.get("target")
        rtype = row.get("rel_type")
        if src in unique_nodes and dst in unique_nodes and rtype:
            edges.append(
                {
                    "source": src,
                    "target": dst,
                    "type": rtype,
                    "properties": _sanitize_value(row.get("props") or {}),
                }
            )
            rel_breakdown[rtype] = rel_breakdown.get(rtype, 0) + 1

    node_breakdown: dict[str, int] = {}
    for n in unique_nodes.values():
        nt = n["nodeType"]
        node_breakdown[nt] = node_breakdown.get(nt, 0) + 1

    return {
        "nodes": list(unique_nodes.values()),
        "edges": edges,
        "meta": {
            "node_count": len(unique_nodes),
            "edge_count": len(edges),
            "node_breakdown": node_breakdown,
            "rel_breakdown": rel_breakdown,
        },
    }


# ---------------------------------------------------------------------------
# 2. NEW: Interactive Entity Ego-Neighborhood Expansion (1- or 2-Hop)
# ---------------------------------------------------------------------------
@router.get("/entity_neighborhood/{entity_id}")
def entity_neighborhood(
    entity_id: str,
    hops: int = Query(1, ge=1, le=2, description="Graph traversal depth (1 or 2 hops)"),
    limit: int = Query(80, ge=5, le=300, description="Max connected edges returned"),
) -> dict[str, Any]:
    """
    NEW: Expands the 1- or 2-hop neighborhood around any Person, Gang, Account,
    or Case ID for Palantir-style click-to-expand link analysis.
    """
    rows = run_cypher(
        f"""
        MATCH (center)
        WHERE toString(coalesce(center.personId, center.gangId, center.accountId, center.caseId)) = $entity_id
        WITH center LIMIT 1
        OPTIONAL MATCH p = (center)-[rels*1..{hops}]-(neighbor)
        WITH center, p
        LIMIT $limit
        UNWIND (CASE WHEN p IS NULL THEN [] ELSE relationships(p) END) AS r
        WITH center, collect(DISTINCT r) AS all_rels
        RETURN
            labels(center) AS center_labels,
            properties(center) AS center_props,
            [rel IN all_rels | {{
                src_labels: labels(startNode(rel)),
                src_props: properties(startNode(rel)),
                dst_labels: labels(endNode(rel)),
                dst_props: properties(endNode(rel)),
                rel_type: type(rel),
                rel_props: properties(rel)
            }}] AS links
        """,
        {"entity_id": entity_id, "limit": limit},
    )

    if not rows:
        raise HTTPException(
            status_code=404, detail=f"Entity '{entity_id}' not found in Neo4j graph."
        )

    record = rows[0]
    center_type = (record.get("center_labels") or ["Entity"])[0]
    center_node = _normalize_node(record.get("center_props") or {}, center_type)
    if not center_node:
        raise HTTPException(status_code=404, detail=f"Entity '{entity_id}' has no valid ID.")

    nodes_map: dict[str, dict[str, Any]] = {center_node["id"]: center_node}
    edges: list[dict[str, Any]] = []
    seen_edges: set[tuple[str, str, str]] = set()

    for link in record.get("links") or []:
        src_type = (link.get("src_labels") or ["Entity"])[0]
        dst_type = (link.get("dst_labels") or ["Entity"])[0]
        src_node = _normalize_node(link.get("src_props") or {}, src_type)
        dst_node = _normalize_node(link.get("dst_props") or {}, dst_type)
        rtype = link.get("rel_type")

        if not (src_node and dst_node and rtype):
            continue

        nodes_map.setdefault(src_node["id"], src_node)
        nodes_map.setdefault(dst_node["id"], dst_node)

        edge_key = (src_node["id"], dst_node["id"], rtype)
        if edge_key not in seen_edges:
            seen_edges.add(edge_key)
            edges.append(
                {
                    "source": src_node["id"],
                    "target": dst_node["id"],
                    "type": rtype,
                    "properties": _sanitize_value(link.get("rel_props") or {}),
                }
            )

    return {
        "center": center_node,
        "hops": hops,
        "nodes": list(nodes_map.values()),
        "edges": edges,
        "meta": {"node_count": len(nodes_map), "edge_count": len(edges)},
    }


# ---------------------------------------------------------------------------
# 3. Gang Network Centrality (Multi-Signal Hub Detection)
# ---------------------------------------------------------------------------
@router.get("/gang_network_centrality")
def gang_network_centrality(
    limit: int = Query(20, ge=1, le=200),
) -> list[dict[str, Any]]:
    """
    Ranks high-centrality individuals in Neo4j by total degree, breaking down
    gang memberships, linked cases, phone contacts, and financial accounts.
    """
    rows = run_cypher(
        """
        MATCH (p:Person)-[r]-()
        WITH p,
             count(r) AS degree,
             count(CASE WHEN type(r) = 'MEMBER_OF' THEN 1 END) AS gang_links,
             count(CASE WHEN type(r) = 'ACCUSED_IN' THEN 1 END) AS case_links,
             count(CASE WHEN type(r) = 'CALLED' THEN 1 END) AS call_links,
             count(CASE WHEN type(r) = 'OWNS' THEN 1 END) AS account_links
        OPTIONAL MATCH (p)-[:MEMBER_OF]->(g:Gang)
        WITH p, degree, gang_links, case_links, call_links, account_links,
             collect(DISTINCT coalesce(g.name, g.gangName)) AS gangs
        ORDER BY degree DESC
        LIMIT $limit
        RETURN p.name AS name,
               toString(p.personId) AS personid,
               degree,
               gang_links,
               case_links,
               call_links,
               account_links,
               [x IN gangs WHERE x IS NOT NULL] AS gangs
        """,
        {"limit": limit},
    )

    max_deg = max((int(r.get("degree") or 0) for r in rows), default=1) or 1
    for r in rows:
        deg = int(r.get("degree") or 0)
        r["centrality_score"] = round((deg / max_deg) * 100.0, 2)
    return rows


# ---------------------------------------------------------------------------
# 4. Money Laundering Rings (High-Velocity Accounts + Owner & Flow Telemetry)
# ---------------------------------------------------------------------------
@router.get("/money_laundering_rings")
def money_laundering_rings(
    min_balance: float = Query(50000.0, ge=0.0, description="Minimum account balance threshold"),
    min_txns: int = Query(1, ge=1, le=100, description="Minimum outgoing transfers"),
    limit: int = Query(30, ge=1, le=200),
) -> list[dict[str, Any]]:
    """
    Surfaces high-value accounts exhibiting suspicious transfer velocity, enriched
    with incoming/outgoing volumes, unique counterparties, and account owner links.
    """
    rows = run_cypher(
        """
        MATCH (a:Account)-[out_r:TRANSFERRED_TO]->(b:Account)
        WHERE coalesce(a.balance, 0) >= $min_balance
        WITH a,
             count(out_r) AS out_txns,
             sum(coalesce(out_r.amount, 0)) AS total_sent,
             count(DISTINCT b) AS unique_receivers
        WHERE out_txns >= $min_txns
        OPTIONAL MATCH (src:Account)-[in_r:TRANSFERRED_TO]->(a)
        WITH a, out_txns, total_sent, unique_receivers,
             count(in_r) AS in_txns,
             sum(coalesce(in_r.amount, 0)) AS total_received
        OPTIONAL MATCH (owner:Person)-[:OWNS]->(a)
        RETURN toString(coalesce(a.accountId, a.accountNumber)) AS account_id,
               a.accountNumber AS account_number,
               coalesce(a.bank, a.bankName) AS bank,
               toFloat(coalesce(a.balance, 0)) AS balance,
               out_txns,
               toFloat(total_sent) AS total_sent,
               in_txns,
               toFloat(total_received) AS total_received,
               toFloat(total_received - total_sent) AS net_flow,
               unique_receivers,
               owner.name AS owner_name,
               toString(owner.personId) AS owner_person_id
        ORDER BY total_sent DESC
        LIMIT $limit
        """,
        {"min_balance": min_balance, "min_txns": min_txns, "limit": limit},
    )

    for r in rows:
        sent = float(r.get("total_sent") or 0)
        bal = float(r.get("balance") or 1)
        velocity = round(sent / max(bal, 1.0), 2)
        r["turnover_ratio"] = velocity
        r["risk_tier"] = (
            "CRITICAL" if sent >= 500000 or velocity >= 3.0
            else "HIGH" if sent >= 150000 or velocity >= 1.5
            else "ELEVATED"
        )
    return rows


# ---------------------------------------------------------------------------
# 5. NEW: Circular Money-Laundering Cycle Detection (2-to-4 Hop Loops)
# ---------------------------------------------------------------------------
@router.get("/money_laundering_cycles")
def money_laundering_cycles(
    max_hops: int = Query(4, ge=2, le=5, description="Maximum cycle length (2..5)"),
    min_amount: float = Query(10000.0, ge=0.0, description="Minimum per-hop transfer amount"),
    limit: int = Query(25, ge=1, le=100),
) -> list[dict[str, Any]]:
    """
    NEW: Detects closed-loop circular transfers `(a)-[:TRANSFERRED_TO*2..N]->(a)`
    indicative of layering/round-tripping money laundering rings.
    """
    rows = run_cypher(
        f"""
        MATCH p = (start:Account)-[rels:TRANSFERRED_TO*2..{max_hops}]->(start)
        WHERE ALL(r IN rels WHERE coalesce(r.amount, 0) >= $min_amount)
          AND ALL(n IN nodes(p)[1..-1] WHERE id(n) > id(start))
        WITH start, rels, nodes(p)[0..-1] AS ring_accounts,
             reduce(s = 0.0, r IN rels | s + toFloat(coalesce(r.amount, 0))) AS cycle_volume,
             reduce(m = 1e18, r IN rels | CASE WHEN toFloat(coalesce(r.amount, 0)) < m
                                               THEN toFloat(coalesce(r.amount, 0)) ELSE m END) AS min_hop_amount
        ORDER BY cycle_volume DESC
        LIMIT $limit
        RETURN size(rels) AS hop_count,
               round(cycle_volume, 2) AS cycle_volume,
               round(min_hop_amount, 2) AS min_hop_amount,
               [acc IN ring_accounts | {{
                   account_id: toString(coalesce(acc.accountId, acc.accountNumber)),
                   account_number: acc.accountNumber,
                   bank: coalesce(acc.bank, acc.bankName),
                   balance: toFloat(coalesce(acc.balance, 0))
               }}] AS accounts
        """,
        {"min_amount": min_amount, "limit": limit},
    )
    return rows


# ---------------------------------------------------------------------------
# 6. Gang Activity Intelligence (PostgreSQL — Territory, Roles & Financial Footprint)
# ---------------------------------------------------------------------------
@router.get("/gang_activity")
def gang_activity(
    active_only: bool = Query(False, description="Filter to active gangs only"),
    limit: Optional[int] = Query(None, ge=1, le=200),
) -> list[dict[str, Any]]:
    """
    Syndicate overview joining `ext_gang`, `ext_gangmembership`, `district`
    territory, linked `casemaster` FIRs (via canonical `personpoolid` first),
    heinous share, member role hierarchy, and linked financial balances.
    """
    params: dict[str, Any] = {}
    where_clause = "WHERE g.active IS TRUE" if active_only else ""
    limit_sql = "LIMIT :limit" if limit is not None else ""
    if limit is not None:
        params["limit"] = limit

    query = f"""
        WITH gang_members AS (
            SELECT
                g.gangid,
                g.gangname,
                COALESCE(g.active, TRUE) AS active,
                d.districtid AS territory_district_id,
                d.districtname AS territory_district,
                gm.personpoolid,
                gm.personname,
                COALESCE(NULLIF(TRIM(gm.role), ''), 'Member') AS role
            FROM ext_gang g
            LEFT JOIN district d ON g.territorydistrictid = d.districtid
            LEFT JOIN ext_gangmembership gm ON g.gangid = gm.gangid
            {where_clause}
        ),
        role_counts AS (
            SELECT gangid, role, COUNT(*)::int AS cnt
            FROM gang_members
            WHERE personpoolid IS NOT NULL OR personname IS NOT NULL
            GROUP BY gangid, role
        ),
        role_json AS (
            SELECT gangid, jsonb_object_agg(role, cnt) AS role_breakdown
            FROM role_counts
            GROUP BY gangid
        ),
        gang_cases AS (
            SELECT
                gm.gangid,
                COUNT(DISTINCT a.casemasterid)::int AS involved_cases,
                COUNT(DISTINCT a.casemasterid) FILTER (
                    WHERE LOWER(COALESCE(go.offencetype, '')) = 'heinous'
                )::int AS heinous_cases
            FROM gang_members gm
            JOIN accused a
              ON (a.personid ~ '^[0-9]+$' AND gm.personpoolid IS NOT NULL AND a.personid::int = gm.personpoolid)
              OR (gm.personname IS NOT NULL AND LOWER(TRIM(a.accusedname)) = LOWER(TRIM(gm.personname)))
            JOIN casemaster cm ON a.casemasterid = cm.casemasterid
            LEFT JOIN gravityoffence go ON cm.gravityoffenceid = go.gravityoffenceid
            GROUP BY gm.gangid
        ),
        gang_finances AS (
            SELECT
                gm.gangid,
                COUNT(DISTINCT fa.accountid)::int AS linked_accounts,
                COALESCE(SUM(fa.balance), 0)::double precision AS total_linked_balance
            FROM (
                SELECT DISTINCT gangid, personpoolid
                FROM gang_members
                WHERE personpoolid IS NOT NULL
            ) gm
            JOIN ext_financialaccount fa ON gm.personpoolid = fa.personpoolid
            GROUP BY gm.gangid
        )
        SELECT
            gm.gangid,
            gm.gangname,
            gm.active,
            gm.territory_district_id,
            gm.territory_district,
            COUNT(DISTINCT gm.personpoolid)::int AS member_count,
            COALESCE(gc.involved_cases, 0)::int AS involved_cases,
            COALESCE(gc.heinous_cases, 0)::int AS heinous_cases,
            COALESCE(gf.linked_accounts, 0)::int AS linked_accounts,
            COALESCE(gf.total_linked_balance, 0)::double precision AS total_linked_balance,
            COALESCE(rj.role_breakdown, '{{}}'::jsonb) AS role_breakdown
        FROM gang_members gm
        LEFT JOIN gang_cases gc ON gm.gangid = gc.gangid
        LEFT JOIN gang_finances gf ON gm.gangid = gf.gangid
        LEFT JOIN role_json rj ON gm.gangid = rj.gangid
        GROUP BY
            gm.gangid, gm.gangname, gm.active,
            gm.territory_district_id, gm.territory_district,
            gc.involved_cases, gc.heinous_cases,
            gf.linked_accounts, gf.total_linked_balance,
            rj.role_breakdown
        ORDER BY member_count DESC, involved_cases DESC, gm.gangname ASC
        {limit_sql}
    """
    return run_query(query, params)


# ---------------------------------------------------------------------------
# 7. Financial Crime Overview (PostgreSQL — Preserves 1-Row List Contract)
# ---------------------------------------------------------------------------
@router.get("/financial_crimes")
def financial_crimes(
    high_value_threshold: float = Query(
        100000.0, ge=0.0, description="Threshold for flagging high-value transactions"
    ),
) -> list[dict[str, Any]]:
    """
    Macro financial intelligence across `ext_transaction` and `ext_financialaccount`.
    Preserves legacy 1-row list contract (`total_transactions`, `total_amount`, `avg_amount`)
    while adding median/max amounts, high-value counts, and top bank concentration.
    """
    query = """
        WITH tx_stats AS (
            SELECT
                COUNT(*)::int AS total_transactions,
                COALESCE(SUM(amount), 0)::double precision AS total_amount,
                ROUND(COALESCE(AVG(amount), 0)::numeric, 2)::double precision AS avg_amount,
                ROUND(
                    COALESCE(
                        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY amount), 0
                    )::numeric,
                    2
                )::double precision AS median_amount,
                COALESCE(MAX(amount), 0)::double precision AS max_amount,
                COUNT(*) FILTER (WHERE amount >= :threshold)::int AS high_value_txns,
                COALESCE(SUM(amount) FILTER (WHERE amount >= :threshold), 0)::double precision
                    AS high_value_volume,
                COUNT(DISTINCT fromaccountid)::int AS unique_sender_accounts,
                COUNT(DISTINCT toaccountid)::int AS unique_receiver_accounts,
                MIN(transactiondate) AS earliest_transaction,
                MAX(transactiondate) AS latest_transaction
            FROM ext_transaction
        ),
        acc_stats AS (
            SELECT
                COUNT(*)::int AS total_accounts,
                COUNT(DISTINCT personpoolid)::int AS tracked_account_holders,
                COALESCE(SUM(balance), 0)::double precision AS total_tracked_balance
            FROM ext_financialaccount
        ),
        top_banks AS (
            SELECT COALESCE(
                json_agg(
                    json_build_object(
                        'bankname', bankname,
                        'account_count', account_count,
                        'total_balance', total_balance
                    )
                    ORDER BY total_balance DESC
                ),
                '[]'::json
            ) AS banks
            FROM (
                SELECT
                    COALESCE(NULLIF(TRIM(bankname), ''), 'Unknown Bank') AS bankname,
                    COUNT(*)::int AS account_count,
                    COALESCE(SUM(balance), 0)::double precision AS total_balance
                FROM ext_financialaccount
                GROUP BY 1
                ORDER BY total_balance DESC
                LIMIT 8
            ) b
        )
        SELECT
            tx.total_transactions,
            tx.total_amount,
            tx.avg_amount,
            tx.median_amount,
            tx.max_amount,
            tx.high_value_txns,
            tx.high_value_volume,
            tx.unique_sender_accounts,
            tx.unique_receiver_accounts,
            tx.earliest_transaction,
            tx.latest_transaction,
            acc.total_accounts,
            acc.tracked_account_holders,
            acc.total_tracked_balance,
            tb.banks AS top_banks
        FROM tx_stats tx
        CROSS JOIN acc_stats acc
        CROSS JOIN top_banks tb
    """
    return run_query(query, {"threshold": high_value_threshold})


# ---------------------------------------------------------------------------
# 8. NEW: CDR / Phone-Tower Communication Intelligence (`ext_phonecall`)
# ---------------------------------------------------------------------------
@router.get("/cdr_intelligence")
def cdr_intelligence(
    limit: int = Query(20, ge=1, le=100),
    sort_by: Literal["total_calls", "total_duration_sec", "unique_contacts", "towers_hit"] = Query(
        "total_calls"
    ),
) -> list[dict[str, Any]]:
    """
    NEW: Call Detail Record (CDR) hub intelligence from `ext_phonecall` + `ext_person`,
    identifying top communicators, unique contact reach, call duration, and tower mobility.
    """
    sort_map = {
        "total_calls": "total_calls DESC, total_duration_sec DESC",
        "total_duration_sec": "total_duration_sec DESC, total_calls DESC",
        "unique_contacts": "unique_contacts DESC, total_calls DESC",
        "towers_hit": "towers_hit DESC, total_calls DESC",
    }
    order_sql = sort_map[sort_by]

    query = f"""
        WITH call_legs AS (
            SELECT
                callerpersonpoolid AS personpoolid,
                receiverpersonpoolid AS peer_id,
                durationsec,
                towerdistrictid,
                calldatetime,
                'OUT' AS direction
            FROM ext_phonecall
            WHERE callerpersonpoolid IS NOT NULL
            UNION ALL
            SELECT
                receiverpersonpoolid AS personpoolid,
                callerpersonpoolid AS peer_id,
                durationsec,
                towerdistrictid,
                calldatetime,
                'IN' AS direction
            FROM ext_phonecall
            WHERE receiverpersonpoolid IS NOT NULL
        ),
        agg AS (
            SELECT
                cl.personpoolid,
                COUNT(*)::int AS total_calls,
                COUNT(*) FILTER (WHERE cl.direction = 'OUT')::int AS outgoing_calls,
                COUNT(*) FILTER (WHERE cl.direction = 'IN')::int AS incoming_calls,
                COUNT(DISTINCT cl.peer_id)::int AS unique_contacts,
                COALESCE(SUM(cl.durationsec), 0)::int AS total_duration_sec,
                ROUND(COALESCE(AVG(cl.durationsec), 0)::numeric, 1)::double precision
                    AS avg_duration_sec,
                COUNT(DISTINCT cl.towerdistrictid)::int AS towers_hit,
                ARRAY_AGG(DISTINCT d_tower.districtname)
                    FILTER (WHERE d_tower.districtname IS NOT NULL) AS tower_districts,
                MAX(cl.calldatetime) AS last_call_at
            FROM call_legs cl
            LEFT JOIN district d_tower ON cl.towerdistrictid = d_tower.districtid
            GROUP BY cl.personpoolid
        )
        SELECT
            a.personpoolid,
            ep.name AS person_name,
            ep.phone,
            d_home.districtname AS home_district,
            a.total_calls,
            a.outgoing_calls,
            a.incoming_calls,
            a.unique_contacts,
            a.total_duration_sec,
            a.avg_duration_sec,
            a.towers_hit,
            a.tower_districts,
            a.last_call_at,
            COALESCE(
                (
                    SELECT ARRAY_AGG(DISTINCT eg.gangname)
                    FROM ext_gangmembership gm
                    JOIN ext_gang eg ON gm.gangid = eg.gangid
                    WHERE gm.personpoolid = a.personpoolid
                ),
                ARRAY[]::text[]
            ) AS gang_affiliations
        FROM agg a
        LEFT JOIN ext_person ep ON a.personpoolid = ep.personpoolid
        LEFT JOIN district d_home ON ep.districtid = d_home.districtid
        ORDER BY {order_sql}
        LIMIT :limit
    """
    return run_query(query, {"limit": limit})
