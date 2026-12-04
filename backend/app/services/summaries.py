from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.core.dates import month_bounds
from app.db.session import begin_read_snapshot
from app.models import Category, User
from app.schemas.summaries import CategoryExpense, MonthlySummary
from app.services.budgets import budget_for_month
from app.services.cards import booked_select


def monthly_summary(session: Session, user: User, month: str) -> MonthlySummary:
    # Authentication ended its own read transaction. This boundary spans all three SELECTs.
    # create_db_engine's sqlite3 autocommit=False emits a real BEGIN; the first SELECT pins
    # the SQLite snapshot until this context completes (not merely an ORM logical transaction).
    # PostgreSQL gets the same guarantee from REPEATABLE READ (LS-17).
    with session.begin():
        begin_read_snapshot(session)
        start, end = month_bounds(month)
        # Booked date: a card expense in a statement counts in its withdrawal month (LS-15,
        # D-02). Statement amounts are never summed, so nothing is counted twice.
        statement, booked = booked_select(user)
        statement = statement.where(booked >= start)
        if end is not None:
            statement = statement.where(booked < end)
        filtered = statement.subquery()
        income, expense = session.execute(
            select(
                func.coalesce(
                    func.sum(case((filtered.c.kind == "income", filtered.c.amount_yen), else_=0)), 0
                ),
                func.coalesce(
                    func.sum(case((filtered.c.kind == "expense", filtered.c.amount_yen), else_=0)),
                    0,
                ),
            ).select_from(filtered)
        ).one()
        budget = budget_for_month(session, user, month)
        # Join on both owner and category id; only nonzero expense groups are returned.
        amount = func.sum(filtered.c.amount_yen)
        categories = session.execute(
            select(
                Category.id,
                Category.name,
                amount.label("amount_yen"),
            )
            .join(
                filtered,
                (filtered.c.category_id == Category.id) & (filtered.c.user_id == Category.user_id),
            )
            .where(Category.user_id == user.id, filtered.c.kind == "expense")
            .group_by(Category.id, Category.name, Category.sort_order)
            .order_by(amount.desc(), Category.sort_order.asc(), Category.id.asc())
        ).all()
        budget_yen = budget.amount_yen if budget is not None else None
        return MonthlySummary(
            month=month,
            income_yen=income,
            expense_yen=expense,
            balance_yen=income - expense,
            budget_yen=budget_yen,
            remaining_yen=budget_yen - expense if budget_yen is not None else None,
            budget_usage_rate=expense / budget_yen
            if budget_yen is not None and budget_yen > 0
            else None,
            by_category=[
                CategoryExpense(category_id=row.id, name=row.name, amount_yen=row.amount_yen)
                for row in categories
            ],
        )
