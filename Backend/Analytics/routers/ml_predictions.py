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
# 3. Crime Volume Forecast (Forecaster v2 Primary + Legacy Prophet Fallback)
# ---------------------------------------------------------------------------
def _resolve_series_uid(
    cache_series: dict[str, Any],
    unique_id: Optional[str],
    district_id: Optional[int],
    crime_head_id: Optional[int],
) -> str:
    if unique_id:
        if unique_id in cache_series:
            return unique_id
        raise HTTPException(status_code=404, detail=f"Forecast series '{unique_id}' not found.")

    if district_id is not None and crime_head_id is not None:
        pair_uid = f"DIST_CRIME::{district_id}::{crime_head_id}"
        if pair_uid in cache_series:
            return pair_uid
        # Fallback to district-level series if pair was too sparse to model
        dist_uid = f"DISTRICT::{district_id}"
        if dist_uid in cache_series:
            return dist_uid
        raise HTTPException(
            status_code=404,
            detail=f"No modeled series for district={district_id}, crime_head={crime_head_id}.",
        )

    if district_id is not None:
        dist_uid = f"DISTRICT::{district_id}"
        if dist_uid in cache_series:
            return dist_uid
        raise HTTPException(status_code=404, detail=f"No forecast series for district_id={district_id}.")

    if crime_head_id is not None:
        crime_uid = f"CRIME::{crime_head_id}"
        if crime_uid in cache_series:
            return crime_uid
        raise HTTPException(status_code=404, detail=f"No forecast series for crime_head_id={crime_head_id}.")

    return "STATE::ALL"


@router.get("/forecast")
def crime_volume_forecast(
    periods: int = Query(6, ge=1, le=12, description="Future forecast months (1-12)"),
    freq: Literal["MS", "M", "W", "D"] = Query("MS", description="Time frequency"),
    include_history: bool = Query(True, description="Include actual history alongside projections"),
    unique_id: Optional[str] = Query(None, description="Explicit series key (e.g. DISTRICT::4)"),
    district_id: Optional[int] = Query(None, gt=0, description="Filter forecast to a district"),
    crime_head_id: Optional[int] = Query(None, gt=0, description="Filter forecast to a crime head"),
    scenario_multiplier: float = Query(
        1.0, ge=0.5, le=2.0, description="What-if shock multiplier applied to future projections"
    ),
) -> dict[str, Any]:
    """
    Serves hierarchical multi-series forecasts from Forecaster v2 with calibrated
    80%/95% conformal intervals, shift-level patrol weights, and scenario scaling.
    Automatically falls back to legacy Prophet if v2 artifacts are not yet built.
    """
    v2_cache = ml_registry.forecast_v2_cache

    if v2_cache and isinstance(v2_cache.get("series"), dict):
        all_series = v2_cache["series"]
        uid = _resolve_series_uid(all_series, unique_id, district_id, crime_head_id)
        entry = all_series[uid]
        meta = entry["meta"]

        history_pts = entry.get("history", []) if include_history else []
        raw_future = entry.get("forecast", [])[:periods]

        future_pts: list[dict[str, Any]] = []
        for pt in raw_future:
            scaled = {
                **pt,
                "predicted_cases": round(float(pt["predicted_cases"]) * scenario_multiplier, 2),
                "lower_80": round(float(pt.get("lower_80", pt["lower_bound"])) * scenario_multiplier, 2),
                "upper_80": round(float(pt.get("upper_80", pt["upper_bound"])) * scenario_multiplier, 2),
                "lower_bound": round(float(pt["lower_bound"]) * scenario_multiplier, 2),
                "upper_bound": round(float(pt["upper_bound"]) * scenario_multiplier, 2),
            }
            future_pts.append(scaled)

        combined_series = [*history_pts, *future_pts]
        projected_total = round(sum(p["predicted_cases"] for p in future_pts), 1)
        projected_avg = round(projected_total / max(len(future_pts), 1), 1)
        peak_pt = max(future_pts, key=lambda x: x["predicted_cases"], default=None)

        # Recent 6m baseline for delta comparison
        hist_all = entry.get("history", [])
        recent_6m = [float(p.get("actual_cases", p["predicted_cases"])) for p in hist_all[-6:]]
        recent_avg = round(sum(recent_6m) / max(len(recent_6m), 1), 1) if recent_6m else 0.0
        delta_pct = (
            round(((projected_avg - recent_avg) / recent_avg) * 100.0, 1)
            if recent_avg > 0
            else 0.0
        )

        # Attach 6-hour tactical patrol shift weights if district-scoped
        shift_weights: list[dict[str, Any]] = []
        d_id = meta.get("district_id")
        if d_id is not None and ml_registry.forecast_v2_shifts:
            shift_weights = ml_registry.forecast_v2_shifts.get("districts", {}).get(str(d_id), [])

        metrics_doc = ml_registry.forecast_v2_metrics or {}
        ensemble_cv = metrics_doc.get("leaderboard", {}).get("ensemble", {})
        level_cv = metrics_doc.get("by_level", {}).get(meta.get("level", ""), ensemble_cv)

        return {
            "model": v2_cache.get("engine", "ForecasterV2"),
            "model_version": v2_cache.get("version", "unknown"),
            "unique_id": uid,
            "series_meta": meta,
            "freq": freq,
            "horizon_periods": len(future_pts),
            "scenario_multiplier": scenario_multiplier,
            "last_observed_date": v2_cache.get("last_observed_date"),
            "summary": {
                "projected_total_cases": projected_total,
                "projected_avg_per_period": projected_avg,
                "recent_6m_avg": recent_avg,
                "projected_delta_pct": delta_pct,
                "peak_period": peak_pt["month"] if peak_pt else None,
                "peak_predicted_cases": peak_pt["predicted_cases"] if peak_pt else None,
            },
            "backtest": {
                "wape_pct": level_cv.get("wape_pct", ensemble_cv.get("wape_pct")),
                "mae": level_cv.get("mae", ensemble_cv.get("mae")),
                "mase": level_cv.get("mase", ensemble_cv.get("mase")),
            },
            "shift_demand": shift_weights,
            "series": combined_series,
        }

    # --- Legacy Prophet Fallback ---
    model = ml_registry.require_forecast_model()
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
        raise HTTPException(status_code=500, detail="Forecast execution failed.") from exc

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
        point = {
            "date": ds.strftime("%Y-%m-%d"),
            "month": ds.strftime("%Y-%m"),
            "predicted_cases": yhat,
            "lower_bound": round(max(0.0, float(getattr(row, "yhat_lower", yhat))), 2),
            "upper_bound": round(max(0.0, float(getattr(row, "yhat_upper", yhat))), 2),
            "is_forecast": is_forecast,
        }
        series.append(point)
        if is_forecast:
            future_only.append(point)

    target_slice = future_only or series[-periods:]
    peak_point = max(target_slice, key=lambda x: x["predicted_cases"], default=None)
    projected_total = round(sum(x["predicted_cases"] for x in target_slice), 1)
    model_version = (
        ml_registry.get_status()["artifacts"]["forecast_model"].get("version") or "unknown"
    )

    return {
        "model": "Prophet (Legacy)",
        "model_version": model_version,
        "freq": freq,
        "horizon_periods": periods,
        "last_observed_date": (
            last_history_ts.strftime("%Y-%m-%d") if last_history_ts is not None else None
        ),
        "summary": {
            "projected_total_cases": projected_total,
            "projected_avg_per_period": round(projected_total / max(len(target_slice), 1), 1),
            "peak_period": peak_point["month"] if peak_point else None,
            "peak_predicted_cases": peak_point["predicted_cases"] if peak_point else None,
        },
        "series": series,
    }


@router.get("/forecast/series")
def list_forecast_series(
    level: Optional[Literal["state", "district", "crime_head", "district_crime"]] = Query(
        None, description="Optional hierarchy level filter"
    ),
) -> dict[str, Any]:
    """NEW: Returns the catalog of all modeled Forecaster v2 series for UI selectors."""
    v2_cache = ml_registry.require_forecaster_v2()
    all_series = v2_cache.get("series", {})

    items = []
    for uid, payload in all_series.items():
        meta = payload.get("meta", {})
        if level and meta.get("level") != level:
            continue
        items.append(meta)

    items.sort(key=lambda x: (x.get("level") != "state", -int(x.get("total_historical_cases", 0))))
    return {
        "version": v2_cache.get("version"),
        "engine": v2_cache.get("engine"),
        "count": len(items),
        "series": items,
    }


@router.get("/forecast/backtest")
def forecast_backtest_metrics() -> dict[str, Any]:
    """NEW: Returns rolling-origin CV leaderboard (WAPE, MAE, MASE) and top features."""
    ml_registry.require_forecaster_v2()
    if not ml_registry.forecast_v2_metrics:
        raise HTTPException(status_code=404, detail="Backtest metrics artifact not found.")
    return ml_registry.forecast_v2_metrics


@router.get("/forecast/surge-alerts")
def forecast_surge_alerts(
    level: Optional[Literal["district", "crime_head"]] = Query(None),
    severity: Optional[Literal["CRITICAL", "HIGH", "ELEVATED"]] = Query(None),
    limit: int = Query(15, ge=1, le=50),
) -> dict[str, Any]:
    """NEW: Returns districts & crime heads projected to breach historical baselines."""
    ml_registry.require_forecaster_v2()
    doc = ml_registry.forecast_v2_surges or {"version": None, "alerts": []}
    alerts = doc.get("alerts", [])

    if level:
        alerts = [a for a in alerts if a.get("level") == level]
    if severity:
        alerts = [a for a in alerts if a.get("severity") == severity]

    shifts_map = (ml_registry.forecast_v2_shifts or {}).get("districts", {})
    enriched = []
    for alert in alerts[:limit]:
        d_id = alert.get("district_id")
        top_shift = shifts_map.get(str(d_id), [None])[0] if d_id is not None else None
        enriched.append({**alert, "peak_shift_window": top_shift})

    return {
        "version": doc.get("version"),
        "count": len(enriched),
        "alerts": enriched,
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
