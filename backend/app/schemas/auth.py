from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.schemas.common import InputModel

Password = Annotated[str, Field(min_length=1, max_length=128)]
Code = Annotated[str, Field(pattern=r"^[0-9]{6}$")]
EmailAddress = Annotated[str, Field(min_length=3, max_length=254)]
Token = Annotated[str, Field(min_length=1, max_length=128)]


class LoginRequest(InputModel):
    # Never echoed back: validation errors only report the field path.
    password: Password
    # remote: required. public: required only when two-step verification is enabled.
    code: Code | None = None
    # public only (LS-17): the login ID. Not accepted in remote mode (422).
    email: EmailAddress | None = None


class AuthSessionResponse(BaseModel):
    mode: Literal["local", "remote", "public"]
    authenticated: bool
    csrf_token: str | None


class RegisterRequest(InputModel):
    email: EmailAddress
    password: Password
    display_name: Annotated[str, Field(min_length=1, max_length=80)]


class EmailRequest(InputModel):
    email: EmailAddress


class TokenRequest(InputModel):
    token: Token


class PasswordResetRequest(InputModel):
    token: Token
    password: Password
    code: Code | None = None


class EmptyBody(InputModel):
    pass


class TwoStepStatus(BaseModel):
    email: str | None
    enabled: bool


class TwoStepSetupResponse(BaseModel):
    # A fresh secret for the authenticator app. Not stored until /enable confirms a code.
    secret: str
    otpauth_uri: str


class TwoStepEnableRequest(InputModel):
    secret: Annotated[str, Field(pattern=r"^[A-Z2-7]{32}$")]
    code: Code
    password: Password


class TwoStepDisableRequest(InputModel):
    code: Code
    password: Password
