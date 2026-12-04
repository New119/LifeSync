from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from fastapi.exceptions import RequestValidationError

from app.api.dependencies import (
    SessionDependency,
    SettingsDependency,
    remote_login,
    remote_session,
    require_csrf,
)
from app.core.config import Settings
from app.core.credentials import new_totp_secret, otpauth_uri, password_problem
from app.core.errors import ApiError
from app.schemas.auth import (
    AuthSessionResponse,
    EmailRequest,
    EmptyBody,
    LoginRequest,
    PasswordResetRequest,
    RegisterRequest,
    TokenRequest,
    TwoStepDisableRequest,
    TwoStepEnableRequest,
    TwoStepSetupResponse,
    TwoStepStatus,
)
from app.services import accounts, auth
from app.services import email as mail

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


def invalid(field: str) -> RequestValidationError:
    # Only the field path is reported, never the value (passwords, addresses, tokens).
    return RequestValidationError(
        [{"loc": ("body", field), "msg": "invalid", "type": "value_error"}]
    )


def require_public(settings: Settings) -> str:
    if settings.access_mode != "public" or not settings.public_origin:
        raise ApiError(404)
    return settings.public_origin


def get_email_sender(settings: SettingsDependency) -> mail.EmailSender:
    require_public(settings)
    if settings.email_backend == "console":
        return mail.ConsoleSender()
    raise ApiError(503)


EmailSenderDependency = Annotated[mail.EmailSender, Depends(get_email_sender)]


def email_of(value: str) -> str:
    email = accounts.normalize_email(value)
    if email is None:
        raise invalid("email")
    return email


def checked_password(value: str) -> str:
    if password_problem(value):
        raise invalid("password")
    return value


@router.get("/session", response_model=AuthSessionResponse)
def get_session_state(
    request: Request, settings: SettingsDependency, session: SessionDependency
) -> AuthSessionResponse:
    if settings.access_mode == "local":
        return AuthSessionResponse(mode="local", authenticated=True, csrf_token=None)
    active = remote_session(request, settings, session)
    return AuthSessionResponse(
        mode=settings.access_mode,
        authenticated=active is not None,
        csrf_token=active.csrf_token if active else None,
    )


@router.post("/login", status_code=204, response_class=Response)
def login(body: LoginRequest, settings: SettingsDependency, session: SessionDependency) -> Response:
    try:
        if settings.access_mode == "public":
            if body.email is None:
                raise invalid("email")
            email = accounts.normalize_email(body.email)
            if email is None:
                raise auth.LoginFailed
            token = auth.login_by_email(session, email, body.password, body.code)
        elif settings.access_mode == "remote" and settings.local_user_id is not None:
            if body.email is not None:
                raise invalid("email")
            if body.code is None:
                raise invalid("code")
            token = auth.login(session, settings.local_user_id, body.password, body.code)
        else:
            raise ApiError(404)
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
    if not settings.requires_login:
        raise ApiError(404)
    active = remote_session(request, settings, session)
    if active is not None:
        require_csrf(request, active)
        auth.logout(session, request.cookies.get(auth.SESSION_COOKIE))
    response = Response(status_code=204)
    _clear_cookie(response)
    return response


# ACCESS_MODE=public account endpoints (LS-17 design 3章). 404 in the other modes.
# Every answer is the same whether or not the address is registered.


@router.post("/register", status_code=202, response_class=Response)
def register(
    body: RegisterRequest,
    settings: SettingsDependency,
    session: SessionDependency,
    sender: EmailSenderDependency,
) -> Response:
    origin = require_public(settings)
    email = email_of(body.email)
    password = checked_password(body.password)
    name = body.display_name.strip()
    if not name:
        raise invalid("display_name")
    accounts.register(session, sender, origin, email, password, name)
    return Response(status_code=202)


@router.post("/verify-email", status_code=204, response_class=Response)
def verify_email(
    body: TokenRequest, settings: SettingsDependency, session: SessionDependency
) -> Response:
    require_public(settings)
    try:
        accounts.verify_email(session, body.token)
    except accounts.InvalidToken:
        raise invalid("token") from None
    return Response(status_code=204)


@router.post("/password-reset/request", status_code=202, response_class=Response)
def request_password_reset(
    body: EmailRequest,
    settings: SettingsDependency,
    session: SessionDependency,
    sender: EmailSenderDependency,
) -> Response:
    origin = require_public(settings)
    email = email_of(body.email)
    accounts.request_password_reset(session, sender, origin, email)
    return Response(status_code=202)


@router.post("/password-reset/confirm", status_code=204, response_class=Response)
def confirm_password_reset(
    body: PasswordResetRequest, settings: SettingsDependency, session: SessionDependency
) -> Response:
    require_public(settings)
    password = checked_password(body.password)
    try:
        accounts.reset_password(session, body.token, password, body.code)
    except accounts.InvalidToken:
        raise invalid("token") from None
    except accounts.CodeRequired:
        raise invalid("code") from None
    response = Response(status_code=204)
    _clear_cookie(response)
    return response


# Optional two-step verification for public accounts (LS-17 Q-03). Login and CSRF required.
LoginDependency = Annotated[auth.ActiveSession | None, Depends(remote_login)]


def public_user(settings: Settings, login: auth.ActiveSession | None) -> str:
    require_public(settings)
    if login is None:
        raise ApiError(401)
    return login.user_id


@router.get("/two-step", response_model=TwoStepStatus)
def two_step_status(
    settings: SettingsDependency, session: SessionDependency, login: LoginDependency
) -> TwoStepStatus:
    email, enabled = accounts.two_step_status(session, public_user(settings, login))
    return TwoStepStatus(email=email, enabled=enabled)


@router.post("/two-step/setup", response_model=TwoStepSetupResponse)
def two_step_setup(
    body: EmptyBody,
    settings: SettingsDependency,
    session: SessionDependency,
    login: LoginDependency,
) -> TwoStepSetupResponse:
    user_id = public_user(settings, login)
    email, _ = accounts.two_step_status(session, user_id)
    secret = new_totp_secret()
    return TwoStepSetupResponse(secret=secret, otpauth_uri=otpauth_uri(secret, email or "LifeSync"))


@router.post("/two-step/enable", status_code=204, response_class=Response)
def two_step_enable(
    body: TwoStepEnableRequest,
    settings: SettingsDependency,
    session: SessionDependency,
    login: LoginDependency,
) -> Response:
    user_id = public_user(settings, login)
    try:
        accounts.enable_two_step(session, user_id, body.secret, body.code, body.password)
    except accounts.WrongCredentials:
        # 422, not 401: the session is still valid (the app must not treat it as signed out).
        raise invalid("code") from None
    return Response(status_code=204)


@router.post("/two-step/disable", status_code=204, response_class=Response)
def two_step_disable(
    body: TwoStepDisableRequest,
    settings: SettingsDependency,
    session: SessionDependency,
    login: LoginDependency,
) -> Response:
    user_id = public_user(settings, login)
    try:
        accounts.disable_two_step(session, user_id, body.code, body.password)
    except accounts.WrongCredentials:
        # 422, not 401: the session is still valid (the app must not treat it as signed out).
        raise invalid("code") from None
    return Response(status_code=204)
