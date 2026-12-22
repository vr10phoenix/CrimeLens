# Analytics/main.py
import contextvars
import logging
import re
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from starlette.datastructures import MutableHeaders
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from core.config import settings
from core.database import check_db_health, close_db_connections
from core.ml_loader import ml_registry
from routers import (
    ml_predictions,
    network_graph,
    offenders_cases,
    operations,
    overview_trends,
)

# ---------------------------------------------------------------------------
# Structured Logging with Automatic Request-ID Correlation
# ---------------------------------------------------------------------------
_request_id_ctx: contextvars.ContextVar[str] = contextvars.ContextVar(
    "request_id", default="-"
)
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_START_TIME = time.monotonic()


class _RequestIDFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = _request_id_ctx.get()
        return True


def _configure_logging() -> logging.Logger:
    root_logger = logging.getLogger("ksp_analytics")
    if not root_logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(
            logging.Formatter(
                fmt="%(asctime)s | %(levelname)-7s | req=%(request_id)s | %(name)s | %(message)s",
                datefmt="%Y-%m-%dT%H:%M:%S%z",
            )
        )
        handler.addFilter(_RequestIDFilter())
        root_logger.addHandler(handler)
    root_logger.setLevel(logging.INFO)
    root_logger.propagate = False
    return root_logger


logger = _configure_logging()


# ---------------------------------------------------------------------------
# Pure ASGI Middleware: Request Tracing, Latency Telemetry & Security Headers
# ---------------------------------------------------------------------------
class TelemetryAndSecurityMiddleware:
    """
    Lightweight pure-ASGI middleware that:
    - Validates or generates an X-Request-ID and binds it to log ContextVars
    - Measures end-to-end execution latency and exposes X-Process-Time-Ms
    - Applies baseline security headers and disables caching on /api/* routes
    - Emits structured access logs without buffering response bodies
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        # Extract and sanitize incoming X-Request-ID to prevent log injection
        incoming_id: Optional[str] = None
        for key, value in scope.get("headers", ()):
            if key.lower() == b"x-request-id":
                candidate = value.decode("latin-1").strip()
                if _REQUEST_ID_RE.match(candidate):
                    incoming_id = candidate
                break

        request_id = incoming_id or uuid.uuid4().hex
        scope.setdefault("state", {})["request_id"] = request_id
        token = _request_id_ctx.set(request_id)

        method = scope.get("method", "-")
        path = scope.get("path", "")
        client = scope.get("client")
        client_ip = client[0] if client else "-"

        start = time.perf_counter()
        status_code = 500

        async def send_wrapper(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
                elapsed_ms = (time.perf_counter() - start) * 1000.0

                headers = MutableHeaders(scope=message)
                headers["X-Request-ID"] = request_id
                headers["X-Process-Time-Ms"] = f"{elapsed_ms:.2f}"
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                headers["Referrer-Policy"] = "strict-origin-when-cross-origin"

                if path.startswith("/api/"):
                    headers["Cache-Control"] = "no-store"

            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            total_ms = (time.perf_counter() - start) * 1000.0
            if path not in ("/health", "/ready"):
                logger.info(
                    "%s %s -> %d (%.2f ms) client=%s",
                    method,
                    path,
                    status_code,
                    total_ms,
                    client_ip,
                )
            _request_id_ctx.reset(token)


# ---------------------------------------------------------------------------
# Application Lifespan (Startup & Graceful Shutdown)
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info(
        "Booting %s v%s...", settings.PROJECT_NAME, settings.API_VERSION
    )

    # Load ML artifacts into thread-safe singleton (non-fatal if files are absent)
    ml_registry.load_all()
    ml_status = ml_registry.get_status()
    if ml_status["ready"]:
        logger.info("All ML artifacts loaded cleanly.")
    else:
        logger.warning(
            "ML registry started in degraded mode: %s",
            {k: v["status"] for k, v in ml_status["artifacts"].items()},
        )

    # Probe PostgreSQL and Neo4j without crashing boot if a downstream service restarts
    db_status = check_db_health()
    logger.info("Initial data-store health: %s", db_status)
    if db_status["postgres"] != "ok":
        logger.warning("PostgreSQL is unreachable at startup.")
    if db_status["neo4j"] != "ok":
        logger.warning("Neo4j is unreachable at startup (graph routes will return 503).")

    yield

    logger.info("Shutting down %s...", settings.PROJECT_NAME)
    ml_registry.unload_all()
    close_db_connections()
    logger.info("Shutdown complete.")


# ---------------------------------------------------------------------------
# FastAPI App Instance
# ---------------------------------------------------------------------------
OPENAPI_TAGS = [
    {"name": "System", "description": "Service metadata, liveness, and readiness probes."},
    {"name": "Overview & Trends", "description": "Macro KPIs, temporal trends, heatmaps, and district severity."},
    {"name": "Operations", "description": "Station performance, court pendency, arrests, funnel, and deployment."},
    {"name": "Offenders & Cases", "description": "Demographics, repeat offenders, cross-district crime, weapons, and search."},
    {"name": "Network Graph", "description": "Neo4j topology, gang centrality, money laundering rings, and financial intel."},
    {"name": "ML & Forecasting", "description": "Risk scoring, district risk heatmaps, and Prophet forecasting."},
]

app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.API_VERSION,
    description=(
        "Production analytics, Neo4j link-analysis, and ML risk-intelligence API "
        "powering the CrimeLens command dashboard."
    ),
    openapi_tags=OPENAPI_TAGS,
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

# Middleware execution order runs outermost-last:
# Request -> CORS -> Telemetry/Security -> GZip -> Router
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(TelemetryAndSecurityMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID", "X-Process-Time-Ms"],
)


# ---------------------------------------------------------------------------
# Uniform Exception Handlers
# ---------------------------------------------------------------------------
def _build_error_response(
    request: Request,
    *,
    status_code: int,
    code: str,
    detail: Any,
    errors: Optional[list[dict[str, Any]]] = None,
) -> JSONResponse:
    request_id = getattr(request.state, "request_id", _request_id_ctx.get())
    payload: dict[str, Any] = {
        "detail": detail,  # Preserves FastAPI / Swagger UI standard field
        "error": {
            "code": code,
            "message": detail if isinstance(detail, str) else "Request failed",
            "request_id": request_id,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        },
    }
    if errors is not None:
        payload["error"]["fields"] = errors
    return JSONResponse(status_code=status_code, content=payload)


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(
    request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    return _build_error_response(
        request,
        status_code=exc.status_code,
        code=f"HTTP_{exc.status_code}",
        detail=exc.detail,
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    safe_errors = jsonable_encoder(exc.errors())
    return _build_error_response(
        request,
        status_code=422,
        code="VALIDATION_ERROR",
        detail="Invalid request parameters.",
        errors=safe_errors,
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(
    request: Request, exc: Exception
) -> JSONResponse:
    logger.exception(
        "Unhandled server exception on %s %s: %s",
        request.method,
        request.url.path,
        exc,
    )
    return _build_error_response(
        request,
        status_code=500,
        code="INTERNAL_SERVER_ERROR",
        detail="An unexpected internal error occurred. Reference request_id in server logs.",
    )


# ---------------------------------------------------------------------------
# System & Observability Endpoints
# ---------------------------------------------------------------------------
@app.get("/", tags=["System"])
async def root() -> dict[str, Any]:
    return {
        "service": settings.PROJECT_NAME,
        "version": settings.API_VERSION,
        "status": "online",
        "docs": "/docs",
        "health": "/health",
        "ready": "/ready",
    }


@app.get("/health", tags=["System"])
async def liveness_probe() -> dict[str, Any]:
    """Fast process liveness check (no downstream I/O)."""
    return {
        "status": "ok",
        "version": settings.API_VERSION,
        "uptime_seconds": round(time.monotonic() - _START_TIME, 2),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/ready", tags=["System"])
def readiness_probe() -> JSONResponse:
    """
    Deep readiness check for PostgreSQL, Neo4j, and ML artifacts.
    Returns 200 when core PostgreSQL is reachable (marking 'degraded' if Neo4j
    or ML artifacts are down), and 503 only if PostgreSQL is unreachable.
    """
    db_status = check_db_health()
    ml_status = ml_registry.get_status()

    pg_ok = db_status["postgres"] == "ok"
    neo4j_ok = db_status["neo4j"] == "ok"
    ml_ok = bool(ml_status["ready"])

    if pg_ok and neo4j_ok and ml_ok:
        overall = "ok"
        http_status = 200
    elif pg_ok:
        overall = "degraded"
        http_status = 200
    else:
        overall = "unavailable"
        http_status = 503

    return JSONResponse(
        status_code=http_status,
        content={
            "status": overall,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "dependencies": {
                "postgres": db_status["postgres"],
                "neo4j": db_status["neo4j"],
                "ml_registry": ml_status,
            },
        },
    )


# ---------------------------------------------------------------------------
# Register Domain Routers
# ---------------------------------------------------------------------------
app.include_router(overview_trends.router)
app.include_router(operations.router)
app.include_router(offenders_cases.router)
app.include_router(network_graph.router)
app.include_router(ml_predictions.router)
