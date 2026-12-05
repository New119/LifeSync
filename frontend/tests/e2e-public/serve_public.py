"""Playwright-only public-mode server (LS-17): a fresh PostgreSQL database + self-signed HTTPS.

Needs LIFESYNC_TEST_POSTGRES_URL (a role that may CREATE DATABASE) and LIFESYNC_E2E_MAILBOX
(a file the test reads the latest email from). Never uses the developer's .env or data.
Requires `npm run build` first.
"""

# ruff: noqa: E402 -- Test-only imports follow the explicit backend sys.path setup.
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

import uvicorn
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from app.api.auth import get_email_sender
from app.api.dependencies import get_settings
from app.core.config import Settings
from app.main import create_app
from app.services.email import Email

ORIGIN = "https://127.0.0.1:8444"
MAILBOX = Path(os.environ["LIFESYNC_E2E_MAILBOX"])


class FileSender:
    """Appends each email to the mailbox file, separated by a form feed."""

    def send(self, email: Email) -> None:
        with MAILBOX.open("a", encoding="utf-8") as file:
            file.write(f"To: {email.to}\nSubject: {email.subject}\n\n{email.body}\n\f")


if __name__ == "__main__":
    admin_url = os.environ["LIFESYNC_TEST_POSTGRES_URL"]
    name = f"lifesync_e2e_{uuid4().hex}"
    admin = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        # Playwright stops the server with a signal, so a previous run may have left its
        # database behind. Only this script's own prefix is dropped.
        for (stale,) in connection.execute(
            text("SELECT datname FROM pg_database WHERE datname LIKE 'lifesync\\_e2e\\_%'")
        ):
            connection.execute(text(f'DROP DATABASE IF EXISTS "{stale}" WITH (FORCE)'))
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    url = make_url(admin_url).set(database=name).render_as_string(hide_password=False)
    MAILBOX.write_text("", encoding="utf-8")
    try:
        with TemporaryDirectory(prefix="lifesync-public-e2e-") as temporary:
            folder = Path(temporary)
            config = Config(str(ROOT / "backend" / "alembic.ini"))
            config.attributes["database_url"] = url
            command.upgrade(config, "head")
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
                access_mode="public",
                public_origin=ORIGIN,
                email_backend="console",
            )
            app.dependency_overrides[get_email_sender] = FileSender
            uvicorn.run(
                app,
                host="127.0.0.1",
                port=8444,
                proxy_headers=False,
                ssl_certfile=str(cert),
                ssl_keyfile=str(key),
            )
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()
