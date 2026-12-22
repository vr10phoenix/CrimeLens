# Analytics/core/config.py
import os
from pathlib import Path
from dotenv import load_dotenv

# Resolve Analytics/ as the base directory regardless of where uvicorn is launched
BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


class Settings:
    PROJECT_NAME: str = "KSP Crime Intelligence & Analytics API"
    API_VERSION: str = "2.0.0"

    # PostgreSQL
    POSTGRES_USER: str = os.getenv("POSTGRES_USER", "postgres")
    POSTGRES_PASSWORD: str = os.getenv("POSTGRES_PASSWORD", "")
    POSTGRES_HOST: str = os.getenv("POSTGRES_HOST", "localhost")
    POSTGRES_PORT: str = os.getenv("POSTGRES_PORT", "5432")
    POSTGRES_DB: str = os.getenv("POSTGRES_DB", "ksp_crime")

    @property
    def DATABASE_URL(self) -> str:
        return (
            f"postgresql://{self.POSTGRES_USER}:{self.POSTGRES_PASSWORD}"
            f"@{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
        )

    # Neo4j
    NEO4J_URI: str = os.getenv("NEO4J_URI", "bolt://localhost:7687")
    NEO4J_USER: str = os.getenv("NEO4J_USER", "neo4j")
    NEO4J_PASSWORD: str = os.getenv("NEO4J_PASSWORD", "testpass")

    # CORS (comma-separated in .env if you deploy later)
    CORS_ORIGINS: list[str] = [
        origin.strip()
        for origin in os.getenv(
            "CORS_ORIGINS", "http://localhost:5173,http://localhost:3000"
        ).split(",")
        if origin.strip()
    ]

    # ML Model Paths
    MODELS_DIR: Path = BASE_DIR / "Models"
    FORECAST_MODEL_PATH: Path = MODELS_DIR / "forecast_model.pkl"
    RISK_MODEL_PATH: Path = MODELS_DIR / "risk_model.pkl"
    RISK_SCALER_PATH: Path = MODELS_DIR / "risk_scale.pkl"
    RISK_SCORES_CSV_PATH: Path = MODELS_DIR / "risk_scores.csv"


settings = Settings()