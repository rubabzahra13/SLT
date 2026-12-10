from datetime import datetime
from typing import Optional, Union
from uuid import UUID
from pydantic import BaseModel, Field, model_validator


class PayrollAddonOut(BaseModel):
    id: UUID
    program_name: str
    contact_name: Optional[str] = None
    team_name: Optional[str] = None
    order_id: Optional[Union[UUID, str]] = None
    mtd_id: Optional[Union[UUID, str]] = None
    category: str
    form_type: Optional[str] = None
    cheer_form_subtype: Optional[str] = None
    dance_form_subtype: Optional[str] = None
    addon_type: str
    amount: float
    quantity: Optional[int] = None
    unit_amount: Optional[float] = None
    compensation_rate: Optional[float] = None
    compensation_overridden: bool = False
    rate_source: str
    producer_id: Optional[Union[UUID, str]] = None
    producer_initials: Optional[str] = None
    original_producer_id: Optional[Union[UUID, str]] = None
    original_producer_initials: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime
    paid_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class PayrollAddonCreate(BaseModel):
    program_name: str = Field(..., min_length=1)
    contact_name: Optional[str] = None
    team_name: Optional[str] = None
    order_id: Optional[Union[UUID, str]] = None
    mtd_id: Optional[Union[UUID, str]] = None
    category: str = Field(..., min_length=1)
    form_type: Optional[str] = None
    cheer_form_subtype: Optional[str] = None
    dance_form_subtype: Optional[str] = None
    addon_type: str = Field(..., pattern="^(voiceover|rush_fee|misc_adjustment)$")
    amount: float
    quantity: Optional[int] = Field(None, ge=0, le=100)
    unit_amount: Optional[float] = Field(None, gt=0)
    compensation_rate: Optional[float] = None
    compensation_overridden: bool = False
    rate_source: str = Field(..., pattern="^(predefined|manual)$")
    producer_id: Optional[Union[UUID, str]] = None
    producer_initials: Optional[str] = None
    original_producer_id: Optional[Union[UUID, str]] = None
    original_producer_initials: Optional[str] = None
    notes: Optional[str] = None

    @model_validator(mode="after")
    def validate_amount_and_category(self):
        if self.addon_type == "misc_adjustment":
            if self.amount == 0:
                raise ValueError("Miscellaneous adjustment amount cannot be zero.")
            return self

        if self.amount <= 0:
            raise ValueError("Add-on amount must be greater than 0.")
        if self.category not in ("Cheer", "Dance"):
            raise ValueError("Category must be Cheer or Dance for voiceover/rush fee.")
        # Voiceovers must be scoped to a concrete form (and subtype when cheer/dance).
        if self.addon_type == "voiceover":
            form = (self.form_type or "").strip()
            if not form:
                raise ValueError(
                    "Voiceovers require form_type (e.g. school-all-star-dance)."
                )
            if form == "school-all-star-cheer" and not (
                self.cheer_form_subtype or ""
            ).strip():
                raise ValueError("Cheer voiceovers require cheer_form_subtype.")
            if form == "school-all-star-dance" and not (
                self.dance_form_subtype or ""
            ).strip():
                raise ValueError("Dance voiceovers require dance_form_subtype.")
        return self


class VoiceoverMarkPaid(BaseModel):
    ids: list[UUID] = Field(..., min_length=1, max_length=500)


class PayrollAddonUpdate(BaseModel):
    amount: Optional[float] = None
    quantity: Optional[int] = Field(None, ge=0, le=100)
    unit_amount: Optional[float] = Field(None, gt=0)
    compensation_rate: Optional[float] = None
    compensation_overridden: Optional[bool] = None
    form_type: Optional[str] = None
    cheer_form_subtype: Optional[str] = None
    dance_form_subtype: Optional[str] = None
    producer_id: Optional[Union[UUID, str]] = None
    producer_initials: Optional[str] = None
    original_producer_id: Optional[Union[UUID, str]] = None
    original_producer_initials: Optional[str] = None
    notes: Optional[str] = None

    @model_validator(mode="after")
    def validate_amount(self):
        if self.amount is not None and self.amount == 0:
            raise ValueError("Amount cannot be zero.")
        return self
