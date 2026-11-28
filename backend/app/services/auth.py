"""Login, server-side sessions and lockout for ACCESS_MODE=remote (LS-14)."""

import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import delete, or_
from sqlalchemy.orm import Session

from app.core import clock
from app.core.credentials import hash_password, match_totp, verify_password
from app.models import AuthCredential, AuthSession

SESSION_COOKIE = "__Host-lifesync_session"
IDLE_TIMEOUT = timedelta(days=14)
ABSOLUTE_TIMEOUT = timedelta(days=30)
TOUCH_INTERVAL = timedelta(minutes=1)
LOCK_AFTER = 5
LOCK_BASE = timedelta(minutes=15)
LOCK_MAX = timedelta(hours=24)


class LoginFailed(Exception):
    """Wrong password or code. Deliberately does not say which."""


class LoginLocked(Exception):
    def __init__(self, retry_after: int) -> None:
        self.retry_after = retry_after


@dataclass(frozen=True)
class ActiveSession:
    user_id: str
    csrf_token: str
    expires_at: datetime


def token_id(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _lock_duration(failures: int) -> timedelta:
    doubled: timedelta = LOCK_BASE * (2 ** min(failures - LOCK_AFTER, 16))
    return min(doubled, LOCK_MAX)


def set_credentials(
    session: Session,
    user_id: UUID,
    password: str,
    totp_secret: str,
    used_step: int | None = None,
) -> None:
    """Create or replace the login credential and revoke every existing session."""
    owner = str(user_id)
    credential = session.get(AuthCredential, owner)
    if credential is None:
        credential = AuthCredential(user_id=owner)
        session.add(credential)
    credential.password_hash = hash_password(password)
    credential.totp_secret = totp_secret
    credential.totp_last_step = used_step
    credential.failed_count = 0
    credential.locked_until = None
    session.execute(delete(AuthSession).where(AuthSession.user_id == owner))
    session.commit()


def revoke_sessions(session: Session, user_id: UUID) -> int:
    result = session.execute(delete(AuthSession).where(AuthSession.user_id == str(user_id)))
    session.commit()
    return int(getattr(result, "rowcount", 0) or 0)


def has_credentials(session: Session, user_id: UUID) -> bool:
    found = session.get(AuthCredential, str(user_id)) is not None
    session.rollback()
    return found


def login(session: Session, user_id: UUID, password: str, code: str) -> str:
    """Verify password+TOTP together; return a new session token or raise."""
    now = clock.now_utc()
    credential = session.get(AuthCredential, str(user_id))
    if credential is None:
        verify_password(password, None)  # Same cost as a real attempt.
        session.rollback()
        raise LoginFailed
    if credential.locked_until is not None and credential.locked_until > now:
        retry = int((credential.locked_until - now).total_seconds()) + 1
        session.rollback()
        raise LoginLocked(retry)
    password_ok = verify_password(password, credential.password_hash)
    step = match_totp(credential.totp_secret, code, now.timestamp(), credential.totp_last_step)
    if not password_ok or step is None:
        credential.failed_count += 1
        if credential.failed_count >= LOCK_AFTER:
            credential.locked_until = now + _lock_duration(credential.failed_count)
        session.commit()
        raise LoginFailed
    credential.failed_count = 0
    credential.locked_until = None
    credential.totp_last_step = step
    token = secrets.token_urlsafe(32)
    session.execute(
        delete(AuthSession).where(
            AuthSession.user_id == str(user_id),
            or_(
                AuthSession.expires_at <= now,
                AuthSession.last_seen_at <= now - IDLE_TIMEOUT,
            ),
        )
    )
    session.add(
        AuthSession(
            id=token_id(token),
            user_id=str(user_id),
            csrf_token=secrets.token_urlsafe(32),
            created_at=now,
            last_seen_at=now,
            expires_at=now + ABSOLUTE_TIMEOUT,
        )
    )
    session.commit()
    return token


def authenticate(session: Session, token: str | None) -> ActiveSession | None:
    """Return the live session for a cookie token, expiring idle/old sessions."""
    if not token or len(token) > 128:
        return None
    now = clock.now_utc()
    row = session.get(AuthSession, token_id(token))
    if row is None:
        session.rollback()
        return None
    if row.expires_at <= now or row.last_seen_at <= now - IDLE_TIMEOUT:
        session.delete(row)
        session.commit()
        return None
    active = ActiveSession(row.user_id, row.csrf_token, row.expires_at)
    if now - row.last_seen_at >= TOUCH_INTERVAL:
        row.last_seen_at = now
        session.commit()
    else:
        session.rollback()
    return active


def logout(session: Session, token: str | None) -> None:
    if token and len(token) <= 128:
        session.execute(delete(AuthSession).where(AuthSession.id == token_id(token)))
        session.commit()
