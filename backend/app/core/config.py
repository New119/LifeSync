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
    access_mode: Literal["local", "remote"] = "local"
    # remote only: the exact HTTPS origin served by `tailscale serve`, e.g. https://pc.tailnet.ts.net
    public_origin: str | None = None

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
    def public_host(self) -> str | None:
        return urlsplit(self.public_origin).netloc if self.public_origin else None
