# Analytics/routers/ml_predictions.py
import logging
from datetime import datetime, timezone
from typing import Any, Literal, Optional

import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from core.database import run_query
from core.ml_loader import ml_registry

logger = logging.getLogger("ksp_analytics.ml_predictions")

router = APIRouter(prefix="/api/ml", tags=["ML & Forecasting"])


# ---------------------------------------------------------------------------
# Request Schemas
# ---------------------------------------------------------------------------
class RiskPredictionRequest(BaseModel):
    """
    Supports either an ordered numeric vector (`features`) or a named feature
    dictionary (`feature_map`) auto-aligned to the trained scaler/model schema.
    """

    features: Optional[list[float]] = Field(
        None,
        description="Ordered numeric feature vector matching the trained scaler/model",
    )
    feature_map: Optional[dict[str, float]] = Field(
        None,
        description="Named feature map aligned automatically via feature_names_in_",
    )


# ---------------------------------------------------------------------------
# Internal Helpers
# ---------------------------------------------------------------------------
def _risk_tier(score: float) -> str:
    if score >= 80.0:
        return "CRITICAL"
    if score >= 60.0:
        return "HIGH"
    if score >= 40.0:
        return "ELEVATED"
    return "BASELINE"


def _extract_feature_names(model: Any, scaler: Any) -> Optional[list[str]]:
    for artifact in (scaler, model):
        names = getattr(artifact, "feature_names_in_", None)
        if names is not None:
            return [str(n) for n in names]
    return None


def _extract_n_features(model: Any, scaler: Any) -> Optional[int]:
    for artifact in (scaler, model):
        n = getattr(artifact, "n_features_in_", None)
        if n is not None:
            return int(n)
    return None


def _normalize_id_score_pairs(df: pd.DataFrame) -> list[tuple[int, float]]:
    """Safely extract clean (accusedmasterid, risk_score) tuples from the CSV DataFrame."""
    if "accusedmasterid" not in df.columns or "risk_score" not in df.columns:
        return []
    sub = df[["accusedmasterid", "risk_score"]].copy()
    sub["accusedmasterid"] = pd.to_numeric(sub["accusedmasterid"], errors="coerce")
    sub["risk_score"] = pd.to_numeric(sub["risk_score"], errors="coerce")
    sub = sub.dropna().drop_duplicates(subset=["accusedmasterid"], keep="first")
    return [
        (int(row.accusedmasterid), float(row.risk_score))
        for row in sub.itertuples(index=False)
    ]


# ---------------------------------------------------------------------------
# 1. Ranked High-Risk Individuals (Preserves Legacy Array + Live DB Enrichment)
# ---------------------------------------------------------------------------
@router.get("/risk-scores")
def get_risk_scores(
    limit: int = Query(12, ge=1, le=500, description="Maximum ranked subjects to return"),
    min_score: float = Query(0.0, ge=0.0, le=100.0, description="Minimum risk_score filter"),
    district_id: Optional[int] = Query(None, gt=0, description="Optional district filter"),
    enrich: bool = Query(
        True, description="Join live PostgreSQL case counts, heinous load & gang intel"
    ),
) -> list[dict[str, Any]]:
    """
    Returns top high-risk accused persons from `risk_scores.csv`, optionally
    enriched with live PostgreSQL dossier context (case count, heinous count,
    districts active, latest FIR date, and gang affiliations).
    """
    df = ml_registry.require_risk_scores()
    filtered = df[df["risk_score"] >= min_score] if "risk_score" in df.columns else df

    if filtered.empty:
        return []

    # When filtering by district, fetch a wider candidate window before trimming to `limit`
    candidate_df = filtered.head(limit * 10 if district_id is not None else limit)
    records = candidate_df.where(pd.notnull(candidate_df), None).to_dict(orient="records")

    model_version = (
        ml_registry.get_status()["artifacts"]["risk_scores_df"].get("version") or "unknown"
    )

    if not enrich or "accusedmasterid" not in candidate_df.columns:
        out: list[dict[str, Any]] = []
        for rec in records[:limit]:
            score = round(float(rec.get("risk_score") or 0.0), 2)
            rec["risk_score"] = score
            rec["risk_tier"] = _risk_tier(score)
            rec["model_version"] = model_version
            out.append(rec)
        return out

    ids = [
        int(x)
        for x in pd.to_numeric(candidate_df["accusedmasterid"], errors="coerce")
        .dropna()
        .astype(int)
        .unique()
        .tolist()
    ]

    enrichment_map: dict[int, dict[str, Any]] = {}
    if ids:
        district_clause = "AND ps.districtid = :district_id" if district_id is not None else ""
        params: dict[str, Any] = {"ids": ids}
        if district_id is not None:
            params["district_id"] = district_id

        rows = run_query(
            f"""
            WITH target_accused AS (
                SELECT
                    a.accusedmasterid,
                    a.accusedname,
                    a.ageyear,
                    a.genderid,
                    NULLIF(TRIM(a.personid), '') AS personid,
                    a.casemasterid
                FROM accused a
                WHERE a.accusedmasterid = ANY(CAST(:ids AS int[]))
            ),
            case_context AS (
                SELECT
                    ta.accusedmasterid,
                    MAX(ta.accusedname) AS db_accusedname,
                    MAX(ta.ageyear)::int AS ageyear,
                    CASE MAX(ta.genderid)
                        WHEN 1 THEN 'Male'
                        WHEN 2 THEN 'Female'
                        ELSE 'Other'
                    END AS gender,
                    MAX(ta.personid) AS personid,
                    COUNT(DISTINCT cm.casemasterid)::int AS case_count,
                    COUNT(DISTINCT cm.casemasterid) FILTER (
                        WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous'
                    )::int AS heinous_cases,
                    MAX(cm.crimeregistereddate) AS latest_crime_date,
                    ARRAY_AGG(DISTINCT d.districtname)
                        FILTER (WHERE d.districtname IS NOT NULL) AS districts,
                    ARRAY_AGG(DISTINCT ch.crimeheadname)
                        FILTER (WHERE ch.crimeheadname IS NOT NULL) AS crime_heads
                FROM target_accused ta
                JOIN casemaster cm ON ta.casemasterid = cm.casemasterid
                LEFT JOIN policestation ps ON cm.policestationid = ps.policestationid
                LEFT JOIN district d ON ps.districtid = d.districtid
                LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
                LEFT JOIN crimehead ch ON cm.crimemajorheadid = ch.crimeheadid
                WHERE TRUE {district_clause}
                GROUP BY ta.accusedmasterid
            )
            SELECT
                cc.*,
                COALESCE(gang_info.gangs, ARRAY[]::text[]) AS gang_affiliations
            FROM case_context cc
            LEFT JOIN LATERAL (
                SELECT ARRAY_AGG(DISTINCT eg.gangname) AS gangs
                FROM ext_gangmembership gm
                JOIN ext_gang eg ON gm.gangid = eg.gangid
                WHERE (cc.personid ~ '^[0-9]+$' AND gm.personpoolid = cc.personid::int)
                   OR LOWER(TRIM(gm.personname)) = LOWER(TRIM(cc.db_accusedname))
            ) gang_info ON TRUE
            """,
            params,
        )
        enrichment_map = {int(r["accusedmasterid"]): r for r in rows}

    enriched_records: list[dict[str, Any]] = []
    for rec in records:
        raw_id = rec.get("accusedmasterid")
        try:
            aid = int(raw_id) if raw_id is not None else None
        except (TypeError, ValueError):
            aid = None

        ctx = enrichment_map.get(aid) if aid is not None else None
        if district_id is not None and ctx is None:
            continue

        score = round(float(rec.get("risk_score") or 0.0), 2)
        item: dict[str, Any] = {
            **rec,
            "accusedmasterid": aid if aid is not None else raw_id,
            "accusedname": rec.get("accusedname") or (ctx["db_accusedname"] if ctx else "Unknown"),
            "risk_score": score,
            "risk_tier": _risk_tier(score),
            "model_version": model_version,
        }
        if ctx:
            item.update(
                {
                    "ageyear": ctx.get("ageyear"),
                    "gender": ctx.get("gender"),
                    "personid": ctx.get("personid"),
                    "case_count": ctx.get("case_count", 0),
                    "heinous_cases": ctx.get("heinous_cases", 0),
                    "latest_crime_date": ctx.get("latest_crime_date"),
                    "districts": ctx.get("districts") or [],
                    "crime_heads": ctx.get("crime_heads") or [],
                    "gang_affiliations": ctx.get("gang_affiliations") or [],
                }
            )
        enriched_records.append(item)
        if len(enriched_records) >= limit:
            break

    return enriched_records


# ---------------------------------------------------------------------------
# 2. District Risk Heatmap (Bug Fixed — Actually Joins ML Risk Scores!)
# ---------------------------------------------------------------------------
@router.get("/district-risk-heatmap")
def district_risk_heatmap(
    threshold: float = Query(
        75.0, ge=0.0, le=100.0, description="Risk score threshold defining a high-risk subject"
    ),
) -> list[dict[str, Any]]:
    """
    District-level composite risk heatmap joining precomputed ML risk scores
    with live PostgreSQL `accused` and `casemaster` volumes.
    """
    df = ml_registry.require_risk_scores()
    pairs = _normalize_id_score_pairs(df)

    if not pairs:
        return run_query(
            """
            SELECT
                d.districtid,
                d.districtname,
                COUNT(cm.casemasterid)::int AS case_count,
                0 AS scored_accused,
                0 AS high_risk_count,
                0.0::double precision AS avg_risk_score,
                0.0::double precision AS max_risk_score,
                0.0::double precision AS high_risk_share_pct,
                'BASELINE' AS risk_tier
            FROM district d
            LEFT JOIN policestation ps ON d.districtid = ps.districtid
            LEFT JOIN casemaster cm ON ps.policestationid = cm.policestationid
            WHERE d.active IS DISTINCT FROM FALSE
            GROUP BY d.districtid, d.districtname
            ORDER BY case_count DESC
            """
        )

    ids = [p[0] for p in pairs]
    scores = [p[1] for p in pairs]

    query = """
        WITH ml_scores AS (
            SELECT
                t.accusedmasterid,
                t.risk_score
            FROM UNNEST(
                CAST(:ids AS int[]),
                CAST(:scores AS double precision[])
            ) AS t(accusedmasterid, risk_score)
        ),
        district_cases AS (
            SELECT
                d.districtid,
                d.districtname,
                COUNT(cm.casemasterid)::int AS case_count,
                COUNT(cm.casemasterid) FILTER (
                    WHERE LOWER(COALESCE(g.offencetype, '')) = 'heinous'
                )::int AS heinous_cases
            FROM district d
            LEFT JOIN policestation ps ON d.districtid = ps.districtid
            LEFT JOIN casemaster cm ON ps.policestationid = cm.policestationid
            LEFT JOIN gravityoffence g ON cm.gravityoffenceid = g.gravityoffenceid
            WHERE d.active IS DISTINCT FROM FALSE
            GROUP BY d.districtid, d.districtname
        ),
        district_ml AS (
            SELECT
                ps.districtid,
                COUNT(DISTINCT ms.accusedmasterid)::int AS scored_accused,
                COUNT(DISTINCT ms.accusedmasterid) FILTER (
                    WHERE ms.risk_score >= :threshold
                )::int AS high_risk_count,
                COUNT(DISTINCT a.casemasterid) FILTER (
                    WHERE ms.risk_score >= :threshold
                )::int AS high_risk_cases,
                ROUND(AVG(ms.risk_score)::numeric, 2)::double precision AS avg_risk_score,
                ROUND(MAX(ms.risk_score)::numeric, 2)::double precision AS max_risk_score
            FROM ml_scores ms
            JOIN accused a ON ms.accusedmasterid = a.accusedmasterid
            JOIN casemaster cm ON a.casemasterid = cm.casemasterid
            JOIN policestation ps ON cm.policestationid = ps.policestationid
            GROUP BY ps.districtid
        )
        SELECT
            dc.districtid,
            dc.districtname,
            dc.case_count,
            dc.heinous_cases,
            COALESCE(dm.scored_accused, 0)::int AS scored_accused,
            COALESCE(dm.high_risk_count, 0)::int AS high_risk_count,
            COALESCE(dm.high_risk_cases, 0)::int AS high_risk_cases,
            COALESCE(dm.avg_risk_score, 0.0)::double precision AS avg_risk_score,
            COALESCE(dm.max_risk_score, 0.0)::double precision AS max_risk_score,
            ROUND(
                (COALESCE(dm.high_risk_count, 0) * 100.0 / NULLIF(dm.scored_accused, 0))::numeric,
                2
            )::double precision AS high_risk_share_pct,
            CASE
                WHEN COALESCE(dm.avg_risk_score, 0) >= 80 OR COALESCE(dm.high_risk_count, 0) >= 20
                    THEN 'CRITICAL'
                WHEN COALESCE(dm.avg_risk_score, 0) >= 60 OR COALESCE(dm.high_risk_count, 0) >= 10
                    THEN 'HIGH'
                WHEN COALESCE(dm.high_risk_count, 0) >= 1
                    THEN 'ELEVATED'
                ELSE 'BASELINE'
            END AS risk_tier
        FROM district_cases dc
        LEFT JOIN district_ml dm ON dc.districtid = dm.districtid
        ORDER BY high_risk_count DESC, avg_risk_score DESC, dc.case_count DESC
    """
    return run_query(query, {"ids": ids, "scores": scores, "threshold": threshold})


# ---------------------------------------------------------------------------
# 3. NEW: Crime Volume Forecast (Prophet `forecast_model.pkl`)
# ---------------------------------------------------------------------------
@router.get("/forecast")
def crime_volume_forecast(
    periods: int = Query(6, ge=1, le=36, description="Future forecast steps"),
    freq: Literal["MS", "M", "W", "D"] = Query(
        "MS", description="Time frequency (MS=Month Start, M=Month End, W=Weekly, D=Daily)"
    ),
    include_history: bool = Query(
        True, description="Include historical fitted points alongside future projections"
    ),
) -> dict[str, Any]:
    """
    NEW: Generates crime volume projections with confidence intervals using the
    loaded Prophet model (`Models/forecast_model.pkl`).
    """
    model = ml_registry.require_forecast_model()

    # Pandas >= 2.2 deprecated 'M' in favor of 'ME'; map safely while preserving API param
    effective_freq = "ME" if freq == "M" else freq

    try:
        try:
            future = model.make_future_dataframe(
                periods=periods, freq=effective_freq, include_history=include_history
            )
        except ValueError:
            future = model.make_future_dataframe(
                periods=periods, freq=freq, include_history=include_history
            )

        forecast_df = model.predict(future)
    except Exception as exc:
        logger.exception("Prophet forecast execution failed: %s", exc)
        raise HTTPException(
            status_code=500,
            detail="Prophet forecast execution failed. Check server logs for details.",
        ) from exc

    history_df = getattr(model, "history", None)
    last_history_ts = (
        pd.Timestamp(history_df["ds"].max())
        if history_df is not None and not history_df.empty and "ds" in history_df.columns
        else None
    )

    series: list[dict[str, Any]] = []
    future_only: list[dict[str, Any]] = []

    for row in forecast_df.itertuples(index=False):
        ds = pd.Timestamp(row.ds)
        is_forecast = bool(last_history_ts is not None and ds > last_history_ts)
        yhat = round(max(0.0, float(getattr(row, "yhat", 0.0))), 2)
        yhat_lower = round(max(0.0, float(getattr(row, "yhat_lower", yhat))), 2)
        yhat_upper = round(max(0.0, float(getattr(row, "yhat_upper", yhat))), 2)
        trend = round(float(getattr(row, "trend", yhat)), 2)

        point = {
            "date": ds.strftime("%Y-%m-%d"),
            "month": ds.strftime("%Y-%m"),
            "predicted_cases": yhat,
            "lower_bound": yhat_lower,
            "upper_bound": yhat_upper,
            "trend": trend,
            "is_forecast": is_forecast,
        }
        series.append(point)
        if is_forecast:
            future_only.append(point)

    target_slice = future_only or series[-periods:]
    peak_point = max(target_slice, key=lambda x: x["predicted_cases"], default=None)
    projected_total = round(sum(x["predicted_cases"] for x in target_slice), 1)
    projected_avg = round(projected_total / max(len(target_slice), 1), 1)

    model_version = (
        ml_registry.get_status()["artifacts"]["forecast_model"].get("version") or "unknown"
    )

    return {
        "model": "Prophet",
        "model_version": model_version,
        "freq": freq,
        "horizon_periods": periods,
        "last_observed_date": (
            last_history_ts.strftime("%Y-%m-%d") if last_history_ts is not None else None
        ),
        "summary": {
            "projected_total_cases": projected_total,
            "projected_avg_per_period": projected_avg,
            "peak_period": peak_point["month"] if peak_point else None,
            "peak_predicted_cases": peak_point["predicted_cases"] if peak_point else None,
        },
        "series": series,
    }


# ---------------------------------------------------------------------------
# 4. NEW: Real-Time Offender Risk Inference (`risk_model.pkl` + `risk_scale.pkl`)
# ---------------------------------------------------------------------------
@router.post("/predict-risk")
def predict_risk_realtime(payload: RiskPredictionRequest) -> dict[str, Any]:
    """
    NEW: Scores a candidate offender profile in real time using the loaded
    `risk_scaler` and `risk_model` artifacts.
    """
    model, scaler = ml_registry.require_risk_pipeline()
    feature_names = _extract_feature_names(model, scaler)
    expected_n = _extract_n_features(model, scaler)

    if payload.features is None and payload.feature_map is None:
        raise HTTPException(
            status_code=422,
            detail="Provide either `features` (ordered list) or `feature_map` (dict).",
        )

    if payload.feature_map is not None:
        if not feature_names:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Trained model/scaler does not expose `feature_names_in_`. "
                    "Submit an ordered numeric `features` array instead."
                ),
            )
        missing = [f for f in feature_names if f not in payload.feature_map]
        if missing:
            raise HTTPException(
                status_code=422,
                detail=f"Missing required features in feature_map: {missing}",
            )
        X_input: Any = pd.DataFrame(
            [[float(payload.feature_map[f]) for f in feature_names]],
            columns=feature_names,
        )
    else:
        assert payload.features is not None
        if expected_n is not None and len(payload.features) != expected_n:
            raise HTTPException(
                status_code=422,
                detail=f"Expected {expected_n} features, received {len(payload.features)}.",
            )
        if feature_names and len(feature_names) == len(payload.features):
            X_input = pd.DataFrame([payload.features], columns=feature_names)
        else:
            X_input = np.asarray([payload.features], dtype=float)

    try:
        X_scaled = scaler.transform(X_input)
        if hasattr(model, "predict_proba"):
            proba = model.predict_proba(X_scaled)[0]
            # Use positive-class probability (index 1 for binary, max class otherwise)
            prob_high = float(proba[1]) if len(proba) == 2 else float(np.max(proba))
            score = round(max(0.0, min(100.0, prob_high * 100.0)), 2)
            raw_pred = int(model.predict(X_scaled)[0])
        else:
            raw_val = float(model.predict(X_scaled)[0])
            score = round(
                max(0.0, min(100.0, raw_val * 100.0 if 0.0 <= raw_val <= 1.0 else raw_val)),
                2,
            )
            raw_pred = raw_val
    except Exception as exc:
        logger.exception("Real-time risk inference failed: %s", exc)
        raise HTTPException(
            status_code=500,
            detail="Real-time risk inference failed. Verify input feature dimensions.",
        ) from exc

    artifacts = ml_registry.get_status()["artifacts"]
    return {
        "risk_score": score,
        "risk_tier": _risk_tier(score),
        "raw_prediction": raw_pred,
        "model_version": artifacts["risk_model"].get("version"),
        "scaler_version": artifacts["risk_scaler"].get("version"),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


# ---------------------------------------------------------------------------
# 5. NEW: ML Registry Telemetry & Zero-Downtime Hot Reload
# ---------------------------------------------------------------------------
@router.get("/models/status")
def ml_models_status() -> dict[str, Any]:
    """NEW: Exposes artifact versions, expected feature schemas, and score distribution."""
    status = ml_registry.get_status()

    feature_names = _extract_feature_names(ml_registry.risk_model, ml_registry.risk_scaler)
    n_features = _extract_n_features(ml_registry.risk_model, ml_registry.risk_scaler)

    df = ml_registry.risk_scores_df
    distribution: Optional[dict[str, Any]] = None
    if df is not None and not df.empty and "risk_score" in df.columns:
        s = df["risk_score"]
        distribution = {
            "total_subjects": int(len(s)),
            "mean_score": round(float(s.mean()), 2),
            "p90_score": round(float(s.quantile(0.90)), 2),
            "critical_count": int((s >= 80.0).sum()),
            "high_count": int(((s >= 60.0) & (s < 80.0)).sum()),
        }

    return {
        **status,
        "risk_pipeline_schema": {
            "n_features": n_features,
            "feature_names": feature_names,
        },
        "risk_scores_distribution": distribution,
    }


@router.post("/models/reload")
def reload_ml_models() -> dict[str, Any]:
    """NEW: Hot-reloads updated .pkl and .csv files from Models/ without restarting uvicorn."""
    ml_registry.load_all()
    return {
        "status": "reloaded",
        "registry": ml_registry.get_status(),
    }
