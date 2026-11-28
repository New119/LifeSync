from fastapi import APIRouter, Request, Response

from app.api.dependencies import (
    SessionDependency,
    SettingsDependency,
    remote_session,
    require_csrf,
)
from app.core.errors import ApiError
from app.schemas.auth import AuthSessionResponse, EmptyBody, LoginRequest
from app.services import auth

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _set_cookie(response: Response, token: str) -> None:
    # __Host- prefix: Secure, Path=/ and no Domain are enforced by the browser.
    response.set_cookie(
        auth.SESSION_COOKIE,
        token,
        max_age=int(auth.ABSOLUTE_TIMEOUT.total_seconds()),
        path="/",
        secure=True,
        httponly=True,
        samesite="strict",
    )


def _clear_cookie(response: Response) -> None:
    response.delete_cookie(
        auth.SESSION_COOKIE, path="/", secure=True, httponly=True, samesite="strict"
    )


@router.get("/session", response_model=AuthSessionResponse)
def get_session_state(
    request: Request, settings: SettingsDependency, session: SessionDependency
) -> AuthSessionResponse:
    if settings.access_mode == "local":
        return AuthSessionResponse(mode="local", authenticated=True, csrf_token=None)
    active = remote_session(request, settings, session)
    return AuthSessionResponse(
        mode="remote",
        authenticated=active is not None,
        csrf_token=active.csrf_token if active else None,
    )


@router.post("/login", status_code=204, response_class=Response)
def login(body: LoginRequest, settings: SettingsDependency, session: SessionDependency) -> Response:
    if settings.access_mode != "remote" or settings.local_user_id is None:
        raise ApiError(404)
    try:
        token = auth.login(session, settings.local_user_id, body.password, body.code)
    except auth.LoginLocked as locked:
        raise ApiError(429, {"Retry-After": str(locked.retry_after)}) from None
    except auth.LoginFailed:
        raise ApiError(401) from None
    response = Response(status_code=204)
    _set_cookie(response, token)
    return response


@router.post("/logout", status_code=204, response_class=Response)
def logout(
    body: EmptyBody, request: Request, settings: SettingsDependency, session: SessionDependency
) -> Response:
    if settings.access_mode != "remote":
        raise ApiError(404)
    active = remote_session(request, settings, session)
    if active is not None:
        require_csrf(request, active)
        auth.logout(session, request.cookies.get(auth.SESSION_COOKIE))
    response = Response(status_code=204)
    _clear_cookie(response)
    return response
