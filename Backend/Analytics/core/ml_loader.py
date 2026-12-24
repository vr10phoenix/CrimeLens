# Analytics/core/ml_loader.py
import hashlib
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from threading import RLock
from typing import Any, Optional

import joblib
import pandas as pd
from fastapi import HTTPException

from core.config import settings

logger = logging.getLogger("ksp_analytics.ml_loader")


def _file_fingerprint(path: Path) -> Optional[str]:
    """Return a short 8-char SHA-256 fingerprint for model version tracking."""
    if not path.is_file():
        return None
    sha = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            sha.update(chunk)
    return sha.hexdigest()[:8]


class MLRegistry:
    """
    Thread-safe singleton registry for ML artifacts:
      - Forecaster v2 bundle (forecast_cache, backtest_metrics, surge_alerts, shift_demand)
      - Legacy Prophet forecast_model.pkl (fallback)
      - Risk classifier, feature scaler, and precomputed risk_scores.csv
    """

    def __init__(self) -> None:
        self._lock = RLock()
        self.forecast_model: Any = None
        self.risk_model: Any = None
        self.risk_scaler: Any = None
        self.risk_scores_df: Optional[pd.DataFrame] = None

        # Forecaster v2 artifacts
        self.forecast_v2_cache: Optional[dict[str, Any]] = None
        self.forecast_v2_metrics: Optional[dict[str, Any]] = None
        self.forecast_v2_surges: Optional[dict[str, Any]] = None
        self.forecast_v2_shifts: Optional[dict[str, Any]] = None

        self._loaded_at: Optional[str] = None
        self._metadata: dict[str, dict[str, Any]] = {
            "forecaster_v2": {"status": "unloaded", "version": None, "series": 0, "error": None},
            "forecast_model": {"status": "unloaded", "version": None, "error": None},
            "risk_model": {"status": "unloaded", "version": None, "error": None},
            "risk_scaler": {"status": "unloaded", "version": None, "error": None},
            "risk_scores_df": {"status": "unloaded", "version": None, "rows": 0, "error": None},
        }

    # -----------------------------------------------------------------------
    # Internal Loaders
    # -----------------------------------------------------------------------
    def _load_json_artifact(self, path: Path) -> Optional[dict[str, Any]]:
        if not path.is_file():
            return None
        try:
            with path.open("r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as exc:
            logger.exception("Failed to load JSON artifact %s: %s", path, exc)
            return None

    def _load_forecaster_v2(self) -> None:
        cache = self._load_json_artifact(settings.FORECAST_V2_CACHE_PATH)
        metrics = self._load_json_artifact(settings.FORECAST_V2_METRICS_PATH)
        surges = self._load_json_artifact(settings.FORECAST_V2_SURGE_PATH)
        shifts = self._load_json_artifact(settings.FORECAST_V2_SHIFT_PATH)

        self.forecast_v2_cache = cache
        self.forecast_v2_metrics = metrics
        self.forecast_v2_surges = surges
        self.forecast_v2_shifts = shifts

        if cache and isinstance(cache.get("series"), dict):
            version = cache.get("version") or _file_fingerprint(settings.FORECAST_V2_CACHE_PATH)
            series_count = len(cache["series"])
            self._metadata["forecaster_v2"] = {
                "status": "ok",
                "version": version,
                "engine": cache.get("engine"),
                "series": series_count,
                "error": None,
            }
            logger.info(
                "Loaded Forecaster v2 (v=%s, engine=%s, series=%d)",
                version,
                cache.get("engine"),
                series_count,
            )
        else:
            msg = f"Forecaster v2 cache not found at {settings.FORECAST_V2_CACHE_PATH}"
            logger.warning("[forecaster_v2] %s", msg)
            self._metadata["forecaster_v2"] = {
                "status": "missing",
                "version": None,
                "series": 0,
                "error": msg,
            }

    def _load_joblib_artifact(self, key: str, path: Path) -> Any:
        if not path.is_file():
            msg = f"Artifact not found at {path}"
            logger.warning("[%s] %s", key, msg)
            self._metadata[key] = {"status": "missing", "version": None, "error": msg}
            return None

        try:
            artifact = joblib.load(path)
            version = _file_fingerprint(path)
            self._metadata[key] = {"status": "ok", "version": version, "error": None}
            logger.info("Loaded ML artifact '%s' (v=%s) from %s", key, version, path.name)
            return artifact
        except Exception as exc:
            logger.exception("Failed to load ML artifact '%s' from %s", key, path)
            self._metadata[key] = {"status": "error", "version": None, "error": str(exc)}
            return None

    def _load_risk_scores_csv(self, path: Path) -> Optional[pd.DataFrame]:
        key = "risk_scores_df"
        if not path.is_file():
            msg = f"Risk scores CSV not found at {path}"
            logger.warning("[%s] %s", key, msg)
            self._metadata[key] = {"status": "missing", "version": None, "rows": 0, "error": msg}
            return None

        try:
            df = pd.read_csv(path)
            if "risk_score" in df.columns:
                df["risk_score"] = pd.to_numeric(df["risk_score"], errors="coerce")
                df = (
                    df.dropna(subset=["risk_score"])
                    .sort_values("risk_score", ascending=False)
                    .reset_index(drop=True)
                )

            version = _file_fingerprint(path)
            self._metadata[key] = {
                "status": "ok",
                "version": version,
                "rows": int(len(df)),
                "error": None,
            }
            logger.info("Loaded '%s' (%d rows, v=%s)", path.name, len(df), version)
            return df
        except Exception as exc:
            logger.exception("Failed to load risk scores CSV from %s", path)
            self._metadata[key] = {
                "status": "error",
                "version": None,
                "rows": 0,
                "error": str(exc),
            }
            return None

    # -----------------------------------------------------------------------
    # Public Lifecycle Methods
    # -----------------------------------------------------------------------
    def load_all(self) -> None:
        """Load (or hot-reload) all ML models and scoring tables into memory."""
        with self._lock:
            self._load_forecaster_v2()
            self.forecast_model = self._load_joblib_artifact(
                "forecast_model", settings.FORECAST_MODEL_PATH
            )
            self.risk_model = self._load_joblib_artifact(
                "risk_model", settings.RISK_MODEL_PATH
            )
            self.risk_scaler = self._load_joblib_artifact(
                "risk_scaler", settings.RISK_SCALER_PATH
            )
            self.risk_scores_df = self._load_risk_scores_csv(
                settings.RISK_SCORES_CSV_PATH
            )
            self._loaded_at = datetime.now(timezone.utc).isoformat()

    def unload_all(self) -> None:
        """Release model references cleanly on FastAPI shutdown."""
        with self._lock:
            self.forecast_v2_cache = None
            self.forecast_v2_metrics = None
            self.forecast_v2_surges = None
            self.forecast_v2_shifts = None
            self.forecast_model = None
            self.risk_model = None
            self.risk_scaler = None
            self.risk_scores_df = None
            logger.info("ML artifacts released from memory.")

    # -----------------------------------------------------------------------
    # Safe Accessors (Fail Cleanly with 503 if Unavailable)
    # -----------------------------------------------------------------------
    def require_forecaster_v2(self) -> dict[str, Any]:
        if self.forecast_v2_cache is None:
            raise HTTPException(
                status_code=503,
                detail="Forecaster v2 bundle is not loaded. Run `python train_forecaster_v2.py` first.",
            )
        return self.forecast_v2_cache

    def require_forecast_model(self) -> Any:
        if self.forecast_model is None:
            raise HTTPException(
                status_code=503,
                detail="Forecasting model (Prophet) is not loaded on this server.",
            )
        return self.forecast_model

    def require_risk_pipeline(self) -> tuple[Any, Any]:
        if self.risk_model is None or self.risk_scaler is None:
            raise HTTPException(
                status_code=503,
                detail="Real-time risk scoring model or scaler is not loaded.",
            )
        return self.risk_model, self.risk_scaler

    def require_risk_scores(self) -> pd.DataFrame:
        if self.risk_scores_df is None or self.risk_scores_df.empty:
            raise HTTPException(
                status_code=503,
                detail="Precomputed risk scores dataset is unavailable or empty.",
            )
        return self.risk_scores_df

    # -----------------------------------------------------------------------
    # Telemetry & Health Reporting
    # -----------------------------------------------------------------------
    def get_status(self) -> dict[str, Any]:
        with self._lock:
            forecast_ready = (
                self._metadata["forecaster_v2"]["status"] == "ok"
                or self._metadata["forecast_model"]["status"] == "ok"
            )
            risk_ready = self._metadata["risk_scores_df"]["status"] == "ok"
            return {
                "ready": forecast_ready and risk_ready,
                "loaded_at": self._loaded_at,
                "artifacts": {k: dict(v) for k, v in self._metadata.items()},
            }


ml_registry = MLRegistry()