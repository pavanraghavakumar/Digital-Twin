"""Administration wire types. Passwords never appear in a response or object representation."""

from typing import Annotated, Literal

from pydantic import Field, SecretStr, StringConstraints, model_validator

from aimi.core.http import Page, Strict, Synthetic

Username = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._-]{1,64}$")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
ScopeId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
Status = Literal["active", "disabled"]


class UserIdentity(Strict):
    username: Username
    display_name: Name


class CreateUser(UserIdentity):
    password: SecretStr = Field(min_length=10, max_length=256)
    reason: Reason | None = None


class UpdateUser(Strict):
    username: Username | None = None
    display_name: Name | None = None
    status: Status | None = None
    reason: Reason | None = None

    @model_validator(mode="after")
    def changes(self):
        fields = self.model_fields_set - {"reason"}
        if not fields or any(getattr(self, k) is None for k in fields):
            raise ValueError("Supply one or more account changes without null values.")
        return self


class GrantRole(Strict):
    role_code: str = Field(min_length=1, max_length=64)
    scope_id: ScopeId | None
    reason: Reason | None = None


class RevokeRole(Strict):
    reason: Reason


class AdminGrant(Strict):
    id: str
    role_code: str
    scope_id: str | None
    granted_at: str


class AdminUser(UserIdentity, Synthetic):
    id: str
    service_account: bool
    status: Status
    must_change_password: bool
    version: int
    grants: list[AdminGrant]


class ScopeSummary(Strict):
    id: str
    code: str
    name: str


class UserPage(Page[AdminUser]):
    scopes: list[ScopeSummary]


class UpdateSetting(Strict):
    value: int = Field(ge=1, le=200)


class OperatingSetting(Synthetic):
    key: str
    value: int
    version: int
    updated_at: str | None
    updated_by: str | None
