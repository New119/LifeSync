from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from threading import Lock
from typing import Annotated, Literal

from fastapi import FastAPI, Query
from pydantic import BaseModel

from app.api.budgets import router as budgets_router
from app.api.categories import router as categories_router
from app.api.dependencies import CurrentUser
from app.api.events import router as events_router
from app.api.summaries import router as summaries_router
from app.api.transactions import router as transactions_router
from app.core.errors import ERRORS, ErrorResponse, install_error_handlers
from app.core.security import LocalBoundary
from app.schemas.me import MeQuery, MeResponse


class HealthResponse(BaseModel):
    status: Literal["ok"]


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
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
    app.add_middleware(LocalBoundary)
    install_error_handlers(app)
    app.include_router(categories_router)
    app.include_router(events_router)
    app.include_router(transactions_router)
    app.include_router(budgets_router)
    app.include_router(summaries_router)

    @app.get("/api/v1/health", response_model=HealthResponse, tags=["health"])
    def health() -> HealthResponse:
        return HealthResponse(status="ok")

    @app.get("/api/v1/me", response_model=MeResponse, tags=["user"])
    def me(current_user: CurrentUser, query: Annotated[MeQuery, Query()]) -> MeResponse:
        return MeResponse.model_validate(current_user)

    return app


app = create_app()
