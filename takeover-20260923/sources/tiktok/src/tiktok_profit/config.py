from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _load_dotenv(path: Path = Path(".env")) -> None:
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


@dataclass(frozen=True)
class Settings:
    app_key: str
    app_secret: str
    api_base: str
    auth_base: str
    service_id: str
    redirect_uri: str
    state_secret: str
    database_path: Path

    @classmethod
    def from_env(cls) -> "Settings":
        _load_dotenv(Path(os.environ.get("TIKTOK_ENV_FILE", ".env")))
        return cls(
            app_key=os.getenv("TIKTOK_APP_KEY", ""),
            app_secret=os.getenv("TIKTOK_APP_SECRET", ""),
            api_base=os.getenv("TIKTOK_API_BASE", "https://open-api.tiktokglobalshop.com").rstrip("/"),
            auth_base=os.getenv("TIKTOK_AUTH_BASE", "https://auth.tiktok-shops.com").rstrip("/"),
            service_id=os.getenv("TIKTOK_SERVICE_ID", ""),
            redirect_uri=os.getenv("TIKTOK_REDIRECT_URI", "http://localhost:8000/oauth/tiktok/callback"),
            state_secret=os.getenv("TIKTOK_STATE_SECRET", ""),
            database_path=Path(os.getenv("DATABASE_PATH", "./data/tiktok_profit.db")),
        )

    def require_api_credentials(self) -> None:
        missing = [name for name, value in (("TIKTOK_APP_KEY", self.app_key), ("TIKTOK_APP_SECRET", self.app_secret)) if not value]
        if missing:
            raise ValueError(f"缺少环境变量: {', '.join(missing)}")
