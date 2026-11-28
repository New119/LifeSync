"""Playwright-only remote-mode server: temporary SQLite + self-signed HTTPS on 127.0.0.1.

Never uses the developer's .env, DB or real credentials. Requires `npm run build` first.
"""

# ruff: noqa: E402 -- Test-only imports follow the explicit backend sys.path setup.
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

import uvicorn
from alembic import command
from alembic.config import Config
from sqlalchemy.orm import Session

from app.api.dependencies import get_settings
from app.core.config import Settings
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app
from app.services import auth

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
ORIGIN = "https://127.0.0.1:8443"
# Dummy test credentials, mirrored in remote.spec.ts. Not used anywhere else.
PASSWORD = "e2e remote password"
SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"

if __name__ == "__main__":
    with TemporaryDirectory(prefix="lifesync-remote-e2e-") as temporary:
        folder = Path(temporary)
        url = f"sqlite:///{folder / 'remote.db'}"
        config = Config(str(ROOT / "backend" / "alembic.ini"))
        config.attributes["database_url"] = url
        command.upgrade(config, "head")
        engine = create_db_engine(url)
        initialize(engine, OWNER)
        with Session(engine) as session:
            auth.set_credentials(session, OWNER, PASSWORD, SECRET)
        engine.dispose()
        cert, key = folder / "cert.pem", folder / "key.pem"
        subprocess.run(
            [
                "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                "-keyout", str(key), "-out", str(cert), "-days", "1",
                "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
            ],
            check=True,
            capture_output=True,
        )  # fmt: skip
        app = create_app()
        app.dependency_overrides[get_settings] = lambda: Settings(
            _env_file=None,
            database_url=url,
            local_user_id=OWNER,
            access_mode="remote",
            public_origin=ORIGIN,
        )
        uvicorn.run(
            app,
            host="127.0.0.1",
            port=8443,
            proxy_headers=False,
            ssl_certfile=str(cert),
            ssl_keyfile=str(key),
        )
