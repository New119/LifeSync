from typing import Annotated

from fastapi import APIRouter, Query

from app.api.dependencies import CurrentUser, SessionDependency
from app.schemas.summaries import MonthlyQuery, MonthlySummary
from app.services.summaries import monthly_summary

router = APIRouter(prefix="/api/v1/summaries", tags=["summaries"])


@router.get("/monthly", response_model=MonthlySummary)
def get_monthly_summary(
    query: Annotated[MonthlyQuery, Query()], user: CurrentUser, session: SessionDependency
) -> MonthlySummary:
    return monthly_summary(session, user, query.month)
