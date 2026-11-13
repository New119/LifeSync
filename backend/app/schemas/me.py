from pydantic import BaseModel, ConfigDict

from app.schemas.common import InputModel


class MeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    display_name: str
    timezone: str
    currency: str


class MeQuery(InputModel):
    pass
