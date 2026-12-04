"""Sign-up, email verification and password reset for ACCESS_MODE=public (LS-17 design 3章).

Responses never reveal whether an email address is registered: registering an existing
address and asking to reset an unknown one look exactly like the normal case.
"""

import hashlib
import re
import secrets
from datetime import datetime, timedelta
from uuid import UUID, uuid4, uuid5

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import clock
from app.core.credentials import hash_password, match_totp, verify_password
from app.db.seed import EXPENSE_CATEGORIES, INCOME_CATEGORIES
from app.models import AuthCredential, AuthSession, AuthToken, Category, User
from app.services import auth
from app.services import email as mail

VERIFY_TTL = timedelta(hours=24)
RESET_TTL = timedelta(hours=1)
EMAIL_MAX = 254
# Deliberately simple: one @, no spaces, a dot in the domain. The link proves the rest.
EMAIL_PATTERN = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]+$")


class InvalidToken(Exception):
    """Unknown, used, expired or wrong-purpose link. The caller does not learn which."""


class CodeRequired(Exception):
    """Two-step verification is enabled: the reset needs the authenticator code too."""


def normalize_email(value: str) -> str | None:
    email = value.strip().lower()
    if len(email) > EMAIL_MAX or not EMAIL_PATTERN.match(email):
        return None
    return email


def _token_id(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _issue(session: Session, user_id: str, purpose: str, ttl: timedelta, now: datetime) -> str:
    # One live link per purpose: a new one replaces the old.
    session.execute(
        delete(AuthToken).where(
            AuthToken.user_id == user_id, AuthToken.purpose == purpose, AuthToken.used_at.is_(None)
        )
    )
    token = secrets.token_urlsafe(32)
    session.add(
        AuthToken(
            id=_token_id(token),
            user_id=user_id,
            purpose=purpose,
            created_at=now,
            expires_at=now + ttl,
        )
    )
    return token


def add_default_categories(session: Session, user_id: str) -> None:
    owner = UUID(user_id)
    for kind, names in [("expense", EXPENSE_CATEGORIES), ("income", INCOME_CATEGORIES)]:
        for order, name in enumerate(names):
            session.add(
                Category(
                    id=str(uuid5(owner, f"{kind}:{name}")),
                    user_id=user_id,
                    kind=kind,
                    name=name,
                    sort_order=order,
                )
            )


def register(
    session: Session,
    sender: mail.EmailSender,
    origin: str,
    email: str,
    password: str,
    display_name: str,
) -> None:
    """Create an unverified account and mail its link, or mail a notice if the address is taken.

    An existing account is never changed (no password overwrite through sign-up)."""
    now = clock.now_utc()
    existing = session.scalar(select(User).where(User.email == email))
    if existing is None:
        user_id = str(uuid4())
        try:
            session.add(
                User(
                    id=user_id,
                    display_name=display_name,
                    timezone="Asia/Tokyo",
                    currency="JPY",
                    email=email,
                )
            )
            session.flush()
            add_default_categories(session, user_id)
            session.add(
                AuthCredential(
                    user_id=user_id,
                    password_hash=hash_password(password),
                    totp_secret=None,
                    failed_count=0,
                )
            )
            token = _issue(session, user_id, "verify_email", VERIFY_TTL, now)
            session.commit()
        except IntegrityError:
            # Someone registered the same address at the same moment: treat as existing.
            session.rollback()
            existing = session.scalar(select(User).where(User.email == email))
            if existing is None:
                raise
        else:
            sender.send(mail.verification_email(email, origin, token))
            return
    if existing.email_verified_at is None:
        token = _issue(session, existing.id, "verify_email", VERIFY_TTL, now)
        session.commit()
        sender.send(mail.verification_email(email, origin, token))
    else:
        session.rollback()
        sender.send(mail.already_registered_email(email, origin))


def _consume(session: Session, token: str, purpose: str, now: datetime) -> str:
    """Mark a live link used (atomically, once) and return its user id."""
    if not token or len(token) > 128:
        raise InvalidToken
    user_id = session.scalar(
        update(AuthToken)
        .where(
            AuthToken.id == _token_id(token),
            AuthToken.purpose == purpose,
            AuthToken.used_at.is_(None),
            AuthToken.expires_at > now,
        )
        .values(used_at=now)
        .returning(AuthToken.user_id)
    )
    if user_id is None:
        session.rollback()
        raise InvalidToken
    return str(user_id)


def verify_email(session: Session, token: str) -> None:
    now = clock.now_utc()
    user_id = _consume(session, token, "verify_email", now)
    session.execute(
        update(User)
        .where(User.id == user_id, User.email_verified_at.is_(None))
        .values(email_verified_at=now)
    )
    session.commit()


def request_password_reset(
    session: Session, sender: mail.EmailSender, origin: str, email: str
) -> None:
    now = clock.now_utc()
    user = session.scalar(select(User).where(User.email == email))
    if user is None or session.get(AuthCredential, user.id) is None:
        session.rollback()
        verify_password("x" * 12, None)  # Similar cost whether or not the address exists.
        return
    token = _issue(session, user.id, "reset_password", RESET_TTL, now)
    session.commit()
    sender.send(mail.reset_email(email, origin, token))


def reset_password(session: Session, token: str, password: str, code: str | None) -> None:
    """Set a new password from a reset link; revokes every session of that user.

    With two-step verification enabled the authenticator code is required as well, so a
    stolen mailbox alone cannot take the account. Opening the link also proves the address.
    """
    now = clock.now_utc()
    user_id = _consume(session, token, "reset_password", now)
    credential = session.get(AuthCredential, user_id)
    if credential is None:
        session.rollback()
        raise InvalidToken
    step = None
    if credential.totp_secret is not None:
        step = match_totp(
            credential.totp_secret, code or "", now.timestamp(), credential.totp_last_step
        )
        if step is None:
            # The link is spent (committed as used): guessing codes needs a new email each time.
            session.commit()
            raise CodeRequired
        credential.totp_last_step = step
    credential.password_hash = hash_password(password)
    credential.failed_count = 0
    credential.locked_until = None
    session.execute(
        update(User)
        .where(User.id == user_id, User.email_verified_at.is_(None))
        .values(email_verified_at=now)
    )
    session.execute(delete(AuthSession).where(AuthSession.user_id == user_id))
    session.commit()


def set_email(session: Session, user_id: UUID, email: str) -> bool:
    """Admin CLI: give the existing (local) user a login email. False if taken by another."""
    owner = str(user_id)
    taken = session.scalar(select(User.id).where(User.email == email, User.id != owner))
    if taken is not None:
        session.rollback()
        return False
    session.execute(
        update(User).where(User.id == owner).values(email=email, email_verified_at=None)
    )
    session.commit()
    return True


def issue_verification(
    session: Session, sender: mail.EmailSender, origin: str, user_id: UUID
) -> None:
    user = session.get(User, str(user_id))
    if user is None or user.email is None:
        session.rollback()
        return
    token = _issue(session, user.id, "verify_email", VERIFY_TTL, clock.now_utc())
    email = user.email
    session.commit()
    sender.send(mail.verification_email(email, origin, token))


class WrongCredentials(Exception):
    """Password or code did not match (not said which)."""


def two_step_status(session: Session, user_id: str) -> tuple[str | None, bool]:
    user = session.get(User, user_id)
    credential = session.get(AuthCredential, user_id)
    session.rollback()
    return (user.email if user else None, bool(credential and credential.totp_secret))


def _check_password_and_lock(
    session: Session, credential: AuthCredential, password: str, ok_code: bool
) -> None:
    """Counts a failure like a login (same lockout), so this cannot be used to guess."""
    now = clock.now_utc()
    if credential.locked_until is not None and credential.locked_until > now:
        session.rollback()
        raise WrongCredentials
    if verify_password(password, credential.password_hash) and ok_code:
        return
    credential.failed_count += 1
    if credential.failed_count >= auth.LOCK_AFTER:
        credential.locked_until = now + auth._lock_duration(credential.failed_count)
    session.commit()
    raise WrongCredentials


def enable_two_step(session: Session, user_id: str, secret: str, code: str, password: str) -> None:
    """Turn on two-step verification after the app shows a matching code. Other sessions end."""
    now = clock.now_utc()
    credential = session.get(AuthCredential, user_id, with_for_update=True)
    if credential is None:
        session.rollback()
        raise WrongCredentials
    step = match_totp(secret, code, now.timestamp(), None)
    _check_password_and_lock(session, credential, password, step is not None)
    credential.totp_secret = secret
    credential.totp_last_step = step
    credential.failed_count = 0
    session.commit()


def disable_two_step(session: Session, user_id: str, code: str, password: str) -> None:
    now = clock.now_utc()
    credential = session.get(AuthCredential, user_id, with_for_update=True)
    if credential is None or credential.totp_secret is None:
        session.rollback()
        raise WrongCredentials
    step = match_totp(credential.totp_secret, code, now.timestamp(), credential.totp_last_step)
    _check_password_and_lock(session, credential, password, step is not None)
    credential.totp_secret = None
    credential.totp_last_step = None
    credential.failed_count = 0
    session.commit()
