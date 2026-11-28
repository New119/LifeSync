"""Playwright-only API: isolated temporary SQLite, never the developer's .env or DB."""

# ruff: noqa: E402 -- Test-only imports follow the explicit backend sys.path setup.
import sys
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

import uvicorn
from alembic import command
from alembic.config import Config

from app.api.dependencies import get_settings
from app.core.clock import today_jst
from app.core.config import Settings
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app

if __name__ == "__main__":
    with TemporaryDirectory(prefix="lifesync-e2e-") as temporary:
        url = f"sqlite:///{Path(temporary) / 'calendar.db'}"
        owner = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
        config = Config(str(ROOT / "backend" / "alembic.ini"))
        config.attributes["database_url"] = url
        command.upgrade(config, "head")
        engine = create_db_engine(url)
        initialize(engine, owner)
        engine.dispose()
        app = create_app()
        app.dependency_overrides[today_jst] = lambda: date(2026, 11, 14)
        app.dependency_overrides[get_settings] = lambda: Settings(
            _env_file=None, database_url=url, local_user_id=owner
        )
        uvicorn.run(app, host="127.0.0.1", port=8000, proxy_headers=False)
