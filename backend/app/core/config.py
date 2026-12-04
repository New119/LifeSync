from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")
    database_url: str = f"sqlite:///{ROOT / 'data' / 'lifesync.db'}"
    local_user_id: UUID | None = None
    # local: unauthenticated, 127.0.0.1 only (development). remote: login always required.
    # public (LS-17): anyone may sign up with an email address; login always required.
    access_mode: Literal["local", "remote", "public"] = "local"
    # remote/public: the exact HTTPS origin the browser uses, e.g. https://pc.tailnet.ts.net
    public_origin: str | None = None
    # public: how verification / password reset emails are sent. "console" writes the link to
    # the server log and is accepted only for a loopback PUBLIC_ORIGIN (local trials). A real
    # sending service is chosen in LS-18.
    email_backend: Literal["disabled", "console"] = "disabled"

    @field_validator("public_origin")
    @classmethod
    def https_origin(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        parts = urlsplit(value)
        if (
            parts.scheme != "https"
            or not parts.hostname
            or parts.path not in ("", "/")
            or parts.query
            or parts.fragment
            or parts.username
            or parts.password
        ):
            raise ValueError("PUBLIC_ORIGIN must be an https origin without path")
        return f"https://{parts.netloc.lower()}"

    @property
    def requires_login(self) -> bool:
        """remote and public: every data API needs a session; never the local user bypass."""
        return self.access_mode in ("remote", "public")

    @property
    def public_host(self) -> str | None:
        return urlsplit(self.public_origin).netloc if self.public_origin else None
