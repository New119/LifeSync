# Shared wire formats used by business APIs.
import re
from datetime import date
from typing import Annotated, Any
from uuid import UUID

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field


class InputModel(BaseModel):
    """Inherit and explicitly allow business inputs only; never add owner/audit columns."""

    model_config = ConfigDict(extra="forbid", strict=True)


SQLITE_MAX_INTEGER = (1 << 63) - 1
Version = Annotated[int, Field(ge=1, le=SQLITE_MAX_INTEGER - 1)]


def parse_day(value: object) -> date:
    if type(value) is date:
        return value
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("YYYY-MM-DD required")
    return date.fromisoformat(value)


Day = Annotated[date, BeforeValidator(parse_day)]


def canonical_uuid(value: str) -> str:
    return str(UUID(value))


UUIDString = Annotated[
    str, AfterValidator(canonical_uuid), Field(json_schema_extra={"format": "uuid"})
]


def omit_unset_default(schema: dict[str, Any]) -> None:
    # Internal None marks omission; it is not an accepted JSON value for these fields.
    schema.pop("default", None)


class DeleteQuery(InputModel):
    expected_version: int = Field(ge=1, le=SQLITE_MAX_INTEGER - 1, strict=False)


def parse_month(value: object) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}", value):
        raise ValueError("YYYY-MM required")
    date(int(value[:4]), int(value[5:]), 1)
    return value


Month = Annotated[str, BeforeValidator(parse_month)]
