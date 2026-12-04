from uuid import uuid4

from starlette.datastructures import Headers, MutableHeaders
from starlette.requests import Request
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import Settings
from app.core.errors import error_response

HOSTS = {"127.0.0.1", "127.0.0.1:8000", "127.0.0.1:5173"}
ORIGINS = {"http://127.0.0.1:8000", "http://127.0.0.1:5173"}
UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}
DOCS = {"/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json"}
# Inline style attributes come from React/Recharts/FullCalendar; scripts stay same-origin only.
CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; "
    "base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
)
REMOTE_HEADERS = {
    "Content-Security-Policy": CSP,
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Strict-Transport-Security": "max-age=31536000",
    "Cross-Origin-Opener-Policy": "same-origin",
}


def current_settings(scope: Scope) -> Settings | None:
    """Settings honoring dependency overrides; None when the configuration is invalid."""
    from app.api.dependencies import get_settings

    app = scope.get("app")
    overrides = getattr(app, "dependency_overrides", {}) if app is not None else {}
    try:
        settings = overrides.get(get_settings, get_settings)()
    except Exception:
        return None
    return settings if isinstance(settings, Settings) else None


class LocalBoundary:
    """HTTP boundary for both modes; error replies never bypass the common envelope.

    local: 127.0.0.1 Host/Origin only (unauthenticated development).
    remote/public: reached through a reverse proxy on loopback (`tailscale serve` for remote,
    chosen in LS-18 for public); PUBLIC_ORIGIN is the only browser
    origin and login is enforced by the CurrentUser dependency, never by Host or peer address.
    An invalid configuration falls back to the local rules (data APIs then answer 503).
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request = Request(scope)
        request.state.request_id = str(uuid4())
        settings = current_settings(scope)
        remote = settings is not None and settings.requires_login  # remote or public
        if remote and settings is not None and settings.public_origin:
            hosts = {settings.public_host or "", "127.0.0.1:8000"}
            origins = {settings.public_origin}
        else:
            remote, hosts, origins = False, HOSTS, ORIGINS
        headers = Headers(scope=scope)
        sent_hosts, sent_origins = headers.getlist("host"), headers.getlist("origin")
        status = None
        if remote and scope.get("path", "") in DOCS:
            status = 404
        elif len(sent_hosts) != 1 or sent_hosts[0].lower() not in hosts:
            status = 400
        elif not scope.get("client") or scope["client"][0] != "127.0.0.1":
            status = 403
        elif len(sent_origins) > 1 or (sent_origins and sent_origins[0] not in origins):
            status = 403
        elif remote and request.method in UNSAFE and not sent_origins:
            # Browsers always send Origin on these requests; its absence is not a browser form.
            status = 403
        elif request.method in UNSAFE:
            types = headers.getlist("content-type")
            if len(types) != 1 or types[0].split(";", 1)[0].strip().lower() != "application/json":
                status = 415
        if status:
            response = error_response(request, status)
            if remote:
                response.headers.update(REMOTE_HEADERS)
            await response(scope, receive, send)
            return

        started = False
        api = scope.get("path", "").startswith("/api/")

        async def with_request_id(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                out = MutableHeaders(scope=message)
                out["X-Request-ID"] = request.state.request_id
                if remote:
                    out.update(REMOTE_HEADERS)
                    if api:
                        out["Cache-Control"] = "no-store"
            await send(message)

        try:
            await self.app(scope, receive, with_request_id)
        except Exception:
            if started:
                # A streaming response cannot be replaced after headers are sent.
                raise
            await error_response(request, 500)(scope, receive, send)
