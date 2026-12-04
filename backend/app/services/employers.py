from typing import Any
from uuid import UUID, uuid4, uuid5

from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy import delete, exists, func, insert, literal, select, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.base import utc_now
from app.models import Category, Employer, User
from app.schemas.employers import (
    EmployerCreate,
    EmployerFields,
    EmployerList,
    EmployerPatch,
    EmployerQuery,
    EmployerResponse,
    EmployerValidated,
    minutes_to_time,
    time_to_minutes,
)
from app.services.mutations import claim_owned, classify_missing
from app.services.ownership import get_owned, owned_select
from app.services.shifts import apply_wage

PART_TIME_CATEGORY = "バイト収入"
# Columns stored exactly as the validated API field of the same name.
PLAIN_FIELDS = tuple(
    name
    for name in EmployerFields.model_fields
    if name not in {"night_start", "night_end", "holiday_weekdays"}
)


def part_time_category_id(user: User) -> str:
    # Same deterministic id as app.db.seed and migration 0003.
    return str(uuid5(UUID(user.id), f"income:{PART_TIME_CATEGORY}"))


def to_columns(body: EmployerFields, category_id: str) -> dict[str, Any]:
    return {name: getattr(body, name) for name in PLAIN_FIELDS} | {
        "night_start_minute": time_to_minutes(body.night_start),
        "night_end_minute": time_to_minutes(body.night_end),
        "holiday_weekdays": ",".join(str(day) for day in body.holiday_weekdays),
        "default_income_category_id": category_id,
    }


def to_fields(row: Employer) -> dict[str, Any]:
    return {name: getattr(row, name) for name in PLAIN_FIELDS} | {
        "night_start": minutes_to_time(row.night_start_minute),
        "night_end": minutes_to_time(row.night_end_minute),
        "holiday_weekdays": [int(day) for day in row.holiday_weekdays.split(",") if day],
        "default_income_category_id": row.default_income_category_id,
    }


def to_response(row: Employer) -> EmployerResponse:
    return EmployerResponse(
        **to_fields(row),
        id=row.id,
        user_id=row.user_id,
        created_at=row.created_at,
        updated_at=row.updated_at,
        version=row.version,
    )


def check_income_category(session: Session, user: User, identifier: str) -> None:
    if get_owned(session, Category, identifier, user).kind != "income":
        raise ApiError(422)


def list_employers(session: Session, user: User, query: EmployerQuery) -> EmployerList:
    statement = owned_select(Employer, user)
    if not query.include_archived:
        statement = statement.where(Employer.is_archived.is_(False))
    total = session.scalar(select(func.count()).select_from(statement.subquery())) or 0
    rows = session.scalars(
        statement.order_by(Employer.created_at, Employer.id).limit(query.limit).offset(query.offset)
    )
    return EmployerList(
        items=[to_response(row) for row in rows],
        total=total,
        limit=query.limit,
        offset=query.offset,
    )


def get_employer(session: Session, user: User, identifier: str) -> EmployerResponse:
    return to_response(get_owned(session, Employer, identifier, user))


def create_employer(session: Session, user: User, body: EmployerCreate) -> EmployerResponse:
    try:
        category_id = body.default_income_category_id or part_time_category_id(user)
        now = utc_now()
        values = to_columns(body, category_id) | {
            "id": str(uuid4()),
            "user_id": user.id,
            "created_at": now,
            "updated_at": now,
            "version": 1,
        }
        columns = Employer.__table__.c
        # INSERT ... SELECT is the first SQL write (see transactions): the category check
        # happens inside the write, and UNIQUE(user_id, name) arbitrates duplicate names (409).
        source = select(
            *(literal(value, type_=columns[name].type) for name, value in values.items())
        ).where(
            exists(
                select(Category.id).where(
                    Category.id == category_id,
                    Category.user_id == user.id,
                    Category.kind == "income",
                )
            )
        )
        row = session.scalar(
            insert(Employer)
            .from_select(list(values), source, include_defaults=False)
            .returning(Employer)
        )
        if row is None:
            if body.default_income_category_id is not None:
                check_income_category(session, user, category_id)
            raise ApiError(422)
        response = to_response(row)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def patch_employer(
    session: Session, user: User, identifier: str, body: EmployerPatch
) -> EmployerResponse:
    try:
        row = claim_owned(session, Employer, user, identifier, body.expected_version)
        changes = body.model_dump(
            exclude_unset=True, exclude={"expected_version", "apply_wage_to_unconfirmed_from"}
        )
        try:
            checked = EmployerValidated.model_validate(to_fields(row) | changes)
        except ValidationError as exc:
            raise RequestValidationError(exc.errors()) from None
        if "default_income_category_id" in changes:
            check_income_category(session, user, checked.default_income_category_id)
        # The successful claim holds the row write lock through validation and this update.
        changed = session.scalar(
            update(Employer)
            .where(
                Employer.id == identifier,
                Employer.user_id == user.id,
                Employer.version == body.expected_version + 1,
            )
            .values(
                **to_columns(checked, checked.default_income_category_id),
                updated_at=row.updated_at,
            )
            .returning(Employer.id)
        )
        if changed is None:
            classify_missing(session, Employer, user, identifier)
        if body.apply_wage_to_unconfirmed_from is not None:
            apply_wage(
                session,
                user,
                identifier,
                checked.hourly_wage_yen,
                body.apply_wage_to_unconfirmed_from,
            )
        session.refresh(row)
        response = to_response(row)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def delete_employer(session: Session, user: User, identifier: str, expected_version: int) -> None:
    # Shifts reference employers with RESTRICT: deleting one that has shifts is a 409.
    # The client offers archiving instead (design 8.1).
    try:
        deleted = session.scalar(
            delete(Employer)
            .where(
                Employer.id == identifier,
                Employer.user_id == user.id,
                Employer.version == expected_version,
            )
            .returning(Employer.id)
        )
        if deleted is None:
            classify_missing(session, Employer, user, identifier)
        session.commit()
    except Exception:
        session.rollback()
        raise
