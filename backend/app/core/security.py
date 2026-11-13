from uuid import uuid4

from starlette.datastructures import Headers, MutableHeaders
from starlette.requests import Request
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.errors import error_response

HOSTS = {"127.0.0.1", "127.0.0.1:8000", "127.0.0.1:5173"}
ORIGINS = {"http://127.0.0.1:8000", "http://127.0.0.1:5173"}


class LocalBoundary:
    """Local-only HTTP boundary; error replies never bypass the common envelope."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request = Request(scope)
        request.state.request_id = str(uuid4())
        headers = Headers(scope=scope)
        hosts, origins = headers.getlist("host"), headers.getlist("origin")
        status = None
        if len(hosts) != 1 or hosts[0] not in HOSTS:
            status = 400
        elif not scope.get("client") or scope["client"][0] != "127.0.0.1":
            status = 403
        elif len(origins) > 1 or (origins and origins[0] not in ORIGINS):
            status = 403
        elif request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            types = headers.getlist("content-type")
            if len(types) != 1 or types[0].split(";", 1)[0].strip().lower() != "application/json":
                status = 415
        if status:
            await error_response(request, status)(scope, receive, send)
            return

        started = False

        async def with_request_id(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                MutableHeaders(scope=message)["X-Request-ID"] = request.state.request_id
            await send(message)

        try:
            await self.app(scope, receive, with_request_id)
        except Exception:
            if started:
                # A streaming response cannot be replaced after headers are sent.
                raise
            await error_response(request, 500)(scope, receive, send)
