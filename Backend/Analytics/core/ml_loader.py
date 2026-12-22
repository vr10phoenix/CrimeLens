# Analytics/core/ml_loader.py
import hashlib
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
    Thread-safe singleton registry for ML artifacts (Prophet forecast model,
    risk classifier, feature scaler, and precomputed risk scores DataFrame).

    Call `ml_registry.load_all()` inside FastAPI's lifespan startup hook.
    """

    def __init__(self) -> None:
        self._lock = RLock()
        self.forecast_model: Any = None
        self.risk_model: Any = None
        self.risk_scaler: Any = None
        self.risk_scores_df: Optional[pd.DataFrame] = None

        self._loaded_at: Optional[str] = None
        self._metadata: dict[str, dict[str, Any]] = {
            "forecast_model": {"status": "unloaded", "version": None, "error": None},
            "risk_model": {"status": "unloaded", "version": None, "error": None},
            "risk_scaler": {"status": "unloaded", "version": None, "error": None},
            "risk_scores_df": {"status": "unloaded", "version": None, "rows": 0, "error": None},
        }

    # -----------------------------------------------------------------------
    # Internal Loaders
    # -----------------------------------------------------------------------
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
                df = df.dropna(subset=["risk_score"]).sort_values(
                    "risk_score", ascending=False
                ).reset_index(drop=True)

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
            self.forecast_model = None
            self.risk_model = None
            self.risk_scaler = None
            self.risk_scores_df = None
            logger.info("ML artifacts released from memory.")

    # -----------------------------------------------------------------------
    # Safe Accessors (Fail Cleanly with 503 if Unavailable)
    # -----------------------------------------------------------------------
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
            all_ready = all(
                meta["status"] == "ok" for meta in self._metadata.values()
            )
            return {
                "ready": all_ready,
                "loaded_at": self._loaded_at,
                "artifacts": {k: dict(v) for k, v in self._metadata.items()},
            }


# Shared singleton instance imported by main.py and routers/ml_predictions.py
ml_registry = MLRegistry()
