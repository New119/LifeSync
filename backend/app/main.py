import mimetypes
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from threading import Lock
from typing import Annotated, Literal

from fastapi import FastAPI, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import router as auth_router
from app.api.budgets import router as budgets_router
from app.api.cards import router as cards_router
from app.api.cards import statements_router as card_statements_router
from app.api.categories import router as categories_router
from app.api.dependencies import CurrentUser, SettingsDependency, get_settings
from app.api.employers import router as employers_router
from app.api.events import router as events_router
from app.api.payroll import router as payroll_router
from app.api.shifts import router as shifts_router
from app.api.summaries import router as summaries_router
from app.api.transactions import router as transactions_router
from app.core.config import ROOT, Settings
from app.core.errors import ERRORS, ApiError, ErrorResponse, install_error_handlers
from app.core.security import LocalBoundary
from app.db.session import create_db_engine
from app.models import AuthCredential, User
from app.schemas.me import MeQuery, MeResponse


class HealthResponse(BaseModel):
    status: Literal["ok"]


FRONTEND_DIST = ROOT / "frontend" / "dist"


class _ModeHint(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")
    access_mode: str = "local"


def check_remote_startup(settings: Settings | None) -> None:
    """remote mode must never start without HTTPS origin, user and login credentials."""
    if settings is None:
        if _ModeHint().access_mode == "remote":
            raise RuntimeError("ACCESS_MODE=remote の設定が不正です（PUBLIC_ORIGIN等を確認）。")
        return
    if settings.access_mode != "remote":
        return
    if not settings.public_origin:
        raise RuntimeError("ACCESS_MODE=remote には https:// の PUBLIC_ORIGIN が必要です。")
    if settings.local_user_id is None:
        raise RuntimeError("ACCESS_MODE=remote には LOCAL_USER_ID が必要です。")
    engine = create_db_engine(settings.database_url)
    try:
        with Session(engine) as session:
            owner = str(settings.local_user_id)
            user = session.scalar(select(User.id).where(User.id == owner))
            credential = session.scalar(
                select(AuthCredential.user_id).where(AuthCredential.user_id == owner)
            )
    except Exception as error:
        raise RuntimeError("DBを確認できません。マイグレーションを適用してください。") from error
    finally:
        engine.dispose()
    if user is None or credential is None:
        raise RuntimeError(
            "ログイン情報が未設定です。`uv run python -m app.auth_admin setup` を実行してください。"
        )
    if not (FRONTEND_DIST / "index.html").is_file():
        raise RuntimeError("frontend/dist がありません。`npm run build` を実行してください。")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    factory = app.dependency_overrides.get(get_settings, get_settings)
    try:
        settings = factory()
    except Exception:
        settings = None
    check_remote_startup(settings)
    if settings is not None and settings.access_mode == "remote" and not app.state.spa_routed:
        # Added last at startup so it never shadows API (or test) routes; local mode uses Vite.
        app.add_api_route("/{path:path}", frontend, methods=["GET"], include_in_schema=False)
        app.state.spa_routed = True
    try:
        yield
    finally:
        if app.state.db_engine is not None:
            app.state.db_engine.dispose()
            app.state.db_engine = None


def create_app() -> FastAPI:
    app = FastAPI(
        title="LifeSync",
        version="0.1.0",
        lifespan=lifespan,
        responses={status: {"model": ErrorResponse} for status in ERRORS},
    )
    app.state.db_engine = None
    app.state.engine_lock = Lock()
    app.state.spa_routed = False
    app.add_middleware(LocalBoundary)
    install_error_handlers(app)
    app.include_router(auth_router)
    app.include_router(categories_router)
    app.include_router(events_router)
    app.include_router(transactions_router)
    app.include_router(budgets_router)
    app.include_router(summaries_router)
    app.include_router(employers_router)
    app.include_router(shifts_router)
    app.include_router(payroll_router)
    app.include_router(cards_router)
    app.include_router(card_statements_router)

    @app.get("/api/v1/health", response_model=HealthResponse, tags=["health"])
    def health() -> HealthResponse:
        return HealthResponse(status="ok")

    @app.get("/api/v1/me", response_model=MeResponse, tags=["user"])
    def me(current_user: CurrentUser, query: Annotated[MeQuery, Query()]) -> MeResponse:
        return MeResponse.model_validate(current_user)

    return app


def frontend(path: str, settings: SettingsDependency) -> FileResponse:
    if settings.access_mode != "remote" or path == "api" or path.startswith("api/"):
        raise ApiError(404)
    return spa_file(path)


def spa_file(path: str) -> FileResponse:
    root = FRONTEND_DIST.resolve()
    target = (root / path).resolve()
    if path and target.is_relative_to(root) and target.is_file():
        cache = "public, max-age=31536000, immutable" if path.startswith("assets/") else "no-cache"
        media = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        return FileResponse(target, media_type=media, headers={"Cache-Control": cache})
    index = root / "index.html"
    if not index.is_file():
        raise ApiError(503)
    # Client-side routes (/calendar etc.) fall back to the app shell.
    return FileResponse(index, media_type="text/html", headers={"Cache-Control": "no-cache"})


app = create_app()
