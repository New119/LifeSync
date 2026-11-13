from pydantic import BaseModel, ConfigDict


class InputModel(BaseModel):
    """Inherit and explicitly allow business inputs only; never add owner/audit columns."""

    model_config = ConfigDict(extra="forbid", strict=True)
