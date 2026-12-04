import hmac
from collections.abc import Iterator
from typing import Annotated, cast

from fastapi import Depends, Request
from pydantic import ValidationError
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import ApiError
from app.db.session import create_db_engine, session_factory
from app.models import User
from app.services import auth

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def get_settings() -> Settings:
    try:
        return Settings()
    except ValidationError:
        raise ApiError(503) from None


SettingsDependency = Annotated[Settings, Depends(get_settings)]


def get_engine(request: Request, settings: SettingsDependency) -> Engine:
    # Lazy: health never reads configuration or opens a database.
    with request.app.state.engine_lock:
        if request.app.state.db_engine is None:
            try:
                request.app.state.db_engine = create_db_engine(settings.database_url)
            except Exception:
                raise ApiError(503) from None
        return cast(Engine, request.app.state.db_engine)


def get_session(engine: Annotated[Engine, Depends(get_engine)]) -> Iterator[Session]:
    # No automatic commit: service operations own their transaction boundaries.
    with session_factory(engine)() as session:
        yield session


SessionDependency = Annotated[Session, Depends(get_session, scope="function")]


def remote_session(
    request: Request, settings: Settings, session: Session
) -> auth.ActiveSession | None:
    """The session for this request's cookie. remote: bound to LOCAL_USER_ID. public: the
    session's own user, whoever it is (LS-17); the user is never chosen by the request."""
    active = auth.authenticate(session, request.cookies.get(auth.SESSION_COOKIE))
    if active is None:
        return None
    if settings.access_mode == "remote" and active.user_id != str(settings.local_user_id):
        return None
    return active


def require_csrf(request: Request, active: auth.ActiveSession) -> None:
    if request.method in SAFE_METHODS:
        return
    sent = request.headers.getlist("x-csrf-token")
    if len(sent) != 1 or not hmac.compare_digest(sent[0].encode(), active.csrf_token.encode()):
        raise ApiError(403)


def remote_login(
    request: Request, settings: SettingsDependency, session: SessionDependency
) -> auth.ActiveSession | None:
    """remote/public: require a live session (+CSRF on writes). Never falls back to local."""
    if not settings.requires_login:
        return None
    active = remote_session(request, settings, session)
    if active is None:
        raise ApiError(401)
    require_csrf(request, active)
    return active


def get_current_user(
    settings: SettingsDependency,
    session: SessionDependency,
    login: Annotated[auth.ActiveSession | None, Depends(remote_login)] = None,
) -> User:
    if settings.requires_login and login is None:
        raise ApiError(401)  # Defensive: a direct call can never skip the login check.
    if settings.access_mode == "public" and login is not None:
        owner = login.user_id
    elif settings.local_user_id is None:
        raise ApiError(503)
    else:
        owner = str(settings.local_user_id)
    user = session.get(User, owner)
    if user is None:
        raise ApiError(401 if settings.access_mode == "public" else 503)
    # End the read-only identity snapshot before a service's first conditional write.
    # Detach first so accessing user.id cannot silently start another read transaction.
    session.expunge(user)
    session.rollback()
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]
