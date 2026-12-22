# Analytics/core/database.py
import logging
from datetime import date
from typing import Any, Optional

from fastapi import HTTPException
from neo4j import Driver, GraphDatabase
from neo4j.exceptions import Neo4jError, ServiceUnavailable
from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError

from core.config import settings

logger = logging.getLogger("ksp_analytics.database")

# ---------------------------------------------------------------------------
# PostgreSQL Engine (Pooled & Resilient)
# ---------------------------------------------------------------------------
engine = create_engine(
    settings.DATABASE_URL,
    pool_size=10,           # Persistent connections kept in pool
    max_overflow=20,        # Burst connections allowed under heavy load
    pool_pre_ping=True,     # Auto-detects and recycles stale/dropped DB connections
    pool_recycle=1800,      # Recycle connections every 30 mins
    future=True,
)

# ---------------------------------------------------------------------------
# Neo4j Driver (Pooled)
# ---------------------------------------------------------------------------
neo4j_driver: Driver = GraphDatabase.driver(
    settings.NEO4J_URI,
    auth=(settings.NEO4J_USER, settings.NEO4J_PASSWORD),
    max_connection_lifetime=3600,
    max_connection_pool_size=50,
    connection_acquisition_timeout=15.0,
)


# ---------------------------------------------------------------------------
# PostgreSQL Query Helpers
# ---------------------------------------------------------------------------
def run_query(
    query: str, params: Optional[dict[str, Any]] = None
) -> list[dict[str, Any]]:
    """Execute a parameterized SQL query and return all rows as dicts."""
    try:
        with engine.connect() as conn:
            result = conn.execute(text(query), params or {})
            return [dict(row._mapping) for row in result]
    except SQLAlchemyError as exc:
        logger.exception("PostgreSQL query failed: %s", exc)
        raise HTTPException(
            status_code=500,
            detail="Database query execution failed. Check server logs for details.",
        ) from exc


def run_query_one(
    query: str, params: Optional[dict[str, Any]] = None
) -> Optional[dict[str, Any]]:
    """Execute a parameterized SQL query and return the first row or None."""
    rows = run_query(query, params)
    return rows[0] if rows else None


# ---------------------------------------------------------------------------
# Neo4j Query Helper
# ---------------------------------------------------------------------------
def run_cypher(
    query: str, params: Optional[dict[str, Any]] = None
) -> list[dict[str, Any]]:
    """Execute a parameterized Cypher query and return records as dicts."""
    try:
        with neo4j_driver.session() as session:
            result = session.run(query, params or {})
            return [record.data() for record in result]
    except ServiceUnavailable as exc:
        logger.error("Neo4j service unavailable: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="Graph intelligence engine (Neo4j) is currently unreachable.",
        ) from exc
    except Neo4jError as exc:
        logger.exception("Neo4j Cypher query failed: %s", exc)
        raise HTTPException(
            status_code=500,
            detail="Graph query execution failed. Check server logs for details.",
        ) from exc


# ---------------------------------------------------------------------------
# Universal Filter Builder (for Palantir-style Global Dashboard Filtering)
# ---------------------------------------------------------------------------
def build_case_filters(
    *,
    cm_alias: str = "cm",
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    district_id: Optional[int] = None,
    station_id: Optional[int] = None,
    crime_head_id: Optional[int] = None,
    case_status_id: Optional[int] = None,
    gravity_id: Optional[int] = None,
) -> tuple[str, dict[str, Any]]:
    """
    Build a parameterized SQL WHERE clause fragment and params dict for queries
    referencing `casemaster`.

    Returns:
        (where_sql, params) where `where_sql` is either "" or "WHERE cond1 AND cond2"
    """
    conditions: list[str] = []
    params: dict[str, Any] = {}

    if start_date is not None:
        conditions.append(f"{cm_alias}.crimeregistereddate >= :start_date")
        params["start_date"] = start_date

    if end_date is not None:
        conditions.append(f"{cm_alias}.crimeregistereddate <= :end_date")
        params["end_date"] = end_date

    if district_id is not None:
        conditions.append(
            f"{cm_alias}.policestationid IN ("
            f"SELECT policestationid FROM policestation WHERE districtid = :district_id"
            f")"
        )
        params["district_id"] = district_id

    if station_id is not None:
        conditions.append(f"{cm_alias}.policestationid = :station_id")
        params["station_id"] = station_id

    if crime_head_id is not None:
        conditions.append(f"{cm_alias}.crimemajorheadid = :crime_head_id")
        params["crime_head_id"] = crime_head_id

    if case_status_id is not None:
        conditions.append(f"{cm_alias}.casestatusid = :case_status_id")
        params["case_status_id"] = case_status_id

    if gravity_id is not None:
        conditions.append(f"{cm_alias}.gravityoffenceid = :gravity_id")
        params["gravity_id"] = gravity_id

    where_sql = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    return where_sql, params


# ---------------------------------------------------------------------------
# Lifecycle & Health Checks
# ---------------------------------------------------------------------------
def check_db_health() -> dict[str, str]:
    """Verify connectivity to both PostgreSQL and Neo4j for /health endpoint."""
    status = {"postgres": "down", "neo4j": "down"}

    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        status["postgres"] = "ok"
    except Exception as exc:
        logger.error("Postgres health check failed: %s", exc)

    try:
        neo4j_driver.verify_connectivity()
        status["neo4j"] = "ok"
    except Exception as exc:
        logger.error("Neo4j health check failed: %s", exc)

    return status


def close_db_connections() -> None:
    """Gracefully release all database pools on FastAPI shutdown."""
    logger.info("Closing PostgreSQL and Neo4j connections...")
    engine.dispose()
    neo4j_driver.close()