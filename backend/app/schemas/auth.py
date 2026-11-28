from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.schemas.common import InputModel


class LoginRequest(InputModel):
    # Never echoed back: validation errors only report the field path.
    password: Annotated[str, Field(min_length=1, max_length=128)]
    code: Annotated[str, Field(pattern=r"^[0-9]{6}$")]


class AuthSessionResponse(BaseModel):
    mode: Literal["local", "remote"]
    authenticated: bool
    csrf_token: str | None


class EmptyBody(InputModel):
    pass
