import logging
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError, OperationalError, ProgrammingError
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse

logger = logging.getLogger(__name__)
ERRORS = {
    400: ("bad_request", "リクエストを確認してください"),
    401: ("unauthenticated", "ログインが必要です。パスワードと確認コードを確認してください"),
    403: ("access_denied", "アクセスが許可されていません"),
    404: ("not_found", "対象が見つかりません"),
    405: ("method_not_allowed", "この操作は許可されていません"),
    409: ("conflict", "データが競合しています。再取得してください"),
    415: ("unsupported_media_type", "Content-Typeにapplication/jsonを指定してください"),
    422: ("validation_error", "入力内容を確認してください"),
    429: ("too_many_attempts", "試行回数が上限に達しました。しばらく待って再試行してください"),
    500: ("internal_error", "処理に失敗しました"),
    503: ("service_unavailable", "現在利用できません。設定・初期化状態を確認してください"),
}


class FieldError(BaseModel):
    path: str
    message: str


class ErrorDetail(BaseModel):
    code: str
    message: str
    fields: list[FieldError] = Field(default_factory=list)
    request_id: str


class ErrorResponse(BaseModel):
    error: ErrorDetail


class ApiError(Exception):
    def __init__(self, status_code: int, headers: dict[str, str] | None = None) -> None:
        self.status_code = status_code
        self.headers = headers or {}


# undefined_table, undefined_column
UNMIGRATED_SQLSTATES = {"42P01", "42703"}


def error_response(
    request: Request, status: int, fields: list[FieldError] | None = None
) -> JSONResponse:
    code, message = ERRORS.get(status, ("http_error", "リクエストを処理できません"))
    request_id = getattr(request.state, "request_id", None) or str(uuid4())
    body = ErrorResponse(
        error=ErrorDetail(
            code=code,
            message=message,
            fields=fields or [],
            request_id=request_id,
        )
    )
    # Never log exception bodies, SQL, submitted values or headers.
    logger.warning("api_error request_id=%s code=%s status=%s", request_id, code, status)
    return JSONResponse(body.model_dump(), status_code=status, headers={"X-Request-ID": request_id})


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def api_error(request: Request, exc: ApiError) -> JSONResponse:
        response = error_response(request, exc.status_code)
        response.headers.update(exc.headers)
        return response

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, exc: HTTPException) -> JSONResponse:
        response = error_response(request, exc.status_code)
        if exc.status_code == 405 and exc.headers and "Allow" in exc.headers:
            response.headers["Allow"] = exc.headers["Allow"]
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        # Pydantic's input/ctx/msg may contain submitted secrets. Do not echo any of them.
        fields = [
            FieldError(
                path=".".join(
                    str(part) for part in e["loc"] if part not in ("body", "query", "path")
                ),
                message="入力値の型・形式または指定項目を確認してください",
            )
            for e in exc.errors()
        ]
        return error_response(request, 422, fields)

    @app.exception_handler(OperationalError)
    async def database_unavailable(request: Request, exc: OperationalError) -> JSONResponse:
        return error_response(request, 503)

    @app.exception_handler(ProgrammingError)
    async def database_not_ready(request: Request, exc: ProgrammingError) -> JSONResponse:
        # PostgreSQL reports a missing table/column (not migrated) as a programming error.
        # SQLite reports the same state as an OperationalError (503 above).
        missing = getattr(exc.orig, "sqlstate", None) in UNMIGRATED_SQLSTATES
        return error_response(request, 503 if missing else 500)

    @app.exception_handler(IntegrityError)
    async def database_conflict(request: Request, exc: IntegrityError) -> JSONResponse:
        return error_response(request, 409)
