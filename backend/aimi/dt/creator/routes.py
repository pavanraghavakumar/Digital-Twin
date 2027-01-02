"""Exercise drafts, scoped previews and explicit create-only publication."""

import hashlib
import secrets
import sqlite3
from contextlib import closing, nullcontext
from threading import BoundedSemaphore
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Request
from pydantic import Field, SecretStr, StringConstraints
from starlette.concurrency import run_in_threadpool

from aimi.core.archives.files import ArchiveError
from aimi.core.db import audit, connect, immediate
from aimi.core.http import Problem, Strict, Synthetic
from aimi.core.http.operations import Operation, once

from .. import packages
from ..access import invalid, operation
from . import publication as pub
from . import vault
from .schema import Draft

router = APIRouter(prefix="/dt/creator", tags=["Exercise creator"])
# Local inference and trial installation must leave capacity for the real-time feed.
_SLOTS = BoundedSemaphore(2)
Identifier = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]


class CreatorScope(Strict):
    id: str
    name: str
    code: str
    generation: str


class CreatorInfo(Synthetic):
    ready: bool
    provider: str
    deepseek_available: bool
    key_management_enabled: bool
    can_save: bool
    scopes: list[CreatorScope]


class GenerateDraft(Strict):
    description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=4000)]
    current: Draft | None = None
    section: Identifier = "all"
    external_consent: bool = False
    include_combat: bool = Field(default=False, exclude_if=lambda value: not value)


class GeneratedDraft(Synthetic):
    provider: str
    draft: Draft


class ValidateDraft(Strict):
    draft: Draft
    scope_id: Identifier
    generation: Identifier


class CreatorAssignment(Strict):
    username: str
    role: str


class DraftPreview(Synthetic):
    code: str
    sha256: str
    token: str
    max_staff_min: int = Field(gt=0)
    assignments: list[CreatorAssignment]


class SaveDraft(ValidateDraft):
    code: str = Field(pattern="^EX-AI-[A-Z0-9]{8}$")
    token: str = Field(min_length=1, max_length=2048)
    confirmed: bool


class SavedExercise(Synthetic):
    id: str
    generation: str
    code: str
    name: str
    can_open: bool


def _tx(request, callback):
    with closing(connect(request.app.state.db_path)) as db:
        return immediate(db, callback, correlation_id=request.state.correlation_id)


@router.get("", operation_id="getCreator")
def info(request: Request) -> CreatorInfo:
    from .language import availability

    actor = _tx(request, lambda db: pub.creator(db, request))
    ready, provider = availability()

    def status(db):
        if pub.creator(db, request) != actor:
            raise Problem(403, "PERMISSION_DENIED", "Your permissions changed. Sign in again.")
        return CreatorInfo(
            ready=ready,
            provider=provider,
            can_save=True,
            scopes=pub.scopes(db, actor),
            deepseek_available=vault.configured(),
            key_management_enabled=actor.global_access and vault.managed() and _secure(request),
        )

    return _tx(request, status)


class ProviderSettings(Strict):
    action: Literal["save", "remove"]
    api_key: SecretStr | None = None


def _secure(request):
    return request.url.scheme == "https" or bool(
        request.client and request.client.host in ("127.0.0.1", "::1")
    )


@router.post("/provider", operation_id="configureExerciseProvider")
def configure(request: Request, body: ProviderSettings) -> CreatorInfo:
    def change(db):
        actor = pub.administrator(db, request)
        if not vault.managed() or not _secure(request):
            raise Problem(
                403, "PERMISSION_DENIED", "Use the local Windows service or an authorised HTTPS connection."
            )
        if (body.action == "save") != (body.api_key is not None):
            invalid("Supply a new key only when saving.", "api_key")
        key = body.api_key.get_secret_value().strip() if body.api_key is not None else None
        op = Operation(
            actor.user_id, "POST", "/dt/creator/provider", request.headers.get("Idempotency-Key", "")
        )
        stamp = request.app.state.now()

        def perform():
            audit(
                db,
                action="dt.creator.provider." + body.action,
                object_type="provider",
                object_id="deepseek",
                actor=actor.user_id,
                role=actor.role,
                operation_id=operation(request),
                correlation_id=request.state.correlation_id,
                now=stamp,
                new={"configured": key is not None},
            )
            try:
                vault.change(key)
            except OSError, ValueError:
                invalid("Check the key format and Windows user protection.", "api_key")
            return 200, dict(changed=True, data_origin="synthetic")

        # Never place the credential in an audit event, idempotency receipt or response.
        fingerprint = hashlib.sha256((key or "").encode()).hexdigest()
        once(db, op, {"action": body.action, "fingerprint": fingerprint}, stamp, perform)

    _tx(request, change)
    return info(request)


class _Pending(Exception):
    """No existing receipt. Do the work outside SQLite before committing a result."""


def _pending():
    raise _Pending


def _check_replay(db, action, result):
    if (
        action == "save"
        and not db.execute(
            "SELECT 1 FROM dt_exercise_scope WHERE id=? AND active_id=?", (result["id"], result["generation"])
        ).fetchone()
    ):
        raise Problem(
            409, "STALE_GENERATION", "This exercise has since been restored. Open the current generation."
        )
    return result


def _generate(body):
    from .combat_author import wants_game
    from .language import REMOTE, availability, generate

    if body.section != "all" and (not body.current or body.section not in Draft.model_fields):
        invalid("Select one draft field and supply the current draft.", "section")
    ready, provider = availability()
    if body.external_consent:
        ready, provider = vault.configured(), REMOTE
    if not ready:
        raise Problem(503, "MODEL_UNAVAILABLE", "The configured exercise model is unavailable.")
    if provider == REMOTE and not body.external_consent:
        invalid(
            "Approve sending this synthetic description and current draft to the configured external model.",
            "external_consent",
            "EXTERNAL_CONSENT_REQUIRED",
        )
    try:
        include = wants_game(body.description, body.include_combat)
        options = {"include_combat": True} if include and body.section in ("all", "combat") else {}
        generated = generate(
            body.description, body.current, body.section, external_consent=body.external_consent, **options
        )
        if (body.section == "combat" or (body.section == "all" and include)) and not generated.combat:
            raise ValueError("The model did not return a complete practice game. Retry generation.")
        if body.section != "all":
            # Reject collateral edits, even if an adapter returned a complete new exercise.
            generated = Draft.model_validate(
                {**body.current.model_dump(), body.section: getattr(generated, body.section)}
            )
        return GeneratedDraft(draft=generated, provider=provider).model_dump(mode="json")
    except ValueError as exc:
        invalid(
            str(exc)[:240] if type(exc) is ValueError else "Review the exercise description and try again.",
            "description",
            "DRAFT_GENERATION_FAILED",
        )


def _write(request, body, action):
    now = request.app.state.now
    payload = body.model_dump(mode="json")
    source = None if action == "generate" else body.scope_id

    def check(db):
        actor = pub.creator(db, request, source)
        op = Operation(
            actor.user_id, "POST", "/dt/creator/" + action, request.headers.get("Idempotency-Key", "")
        )
        stamp = now()
        try:
            cached = once(db, op, payload, stamp, _pending)[1]
            return actor, op, _check_replay(db, action, cached), []
        except _Pending:
            pass
        if action == "save" and not body.confirmed:
            invalid("Review the draft and team, then confirm creation.", "confirmed")
        members = pub.team(db, body, stamp) if action != "generate" else []
        return actor, op, None, members

    actor, op, cached, members = _tx(request, check)
    if cached is not None:
        return cached
    if not _SLOTS.acquire(blocking=False):
        raise Problem(503, "CREATOR_BUSY", "Other exercises are being prepared. Retry shortly.")
    try:
        package = None
        if action == "generate":
            result = _generate(body)
        else:
            code = body.code if action == "save" else "EX-AI-" + secrets.token_hex(4).upper()
            # Recreate the exact validated calendar even when confirmation takes several minutes.
            origin = now() if action == "validate" else pub.verify(request, actor, body, None, members, now())
            package = pub.compile_draft(body.draft, code, origin)
            if action == "validate":
                pub.trial(package, now())
            else:
                pub.verify(request, actor, body, package, members, now())

        def commit(db):
            person = pub.creator(db, request, source)
            if person != actor:
                raise Problem(403, "PERMISSION_DENIED", "Your permissions changed. Sign in again.")
            stamp = now()

            def perform():
                scope_id = generation = None
                if action == "generate":
                    receipt = result
                else:
                    current = pub.team(db, body, stamp)
                    if current != members:
                        raise Problem(
                            409, "PREVIEW_CHANGED", "Team membership changed. Review the team again."
                        )
                    if action == "validate":
                        pub.available_code(db, package.code)
                        receipt = pub.preview(request, actor, body, package, current, origin)
                        scope_id, generation = body.scope_id, body.generation
                    else:
                        receipt = pub.publish(db, request, actor, body, package, current, stamp)
                        scope_id, generation = receipt["id"], receipt["generation"]
                event = {"generate": "generated", "validate": "validated", "save": "published"}[action]
                audit(
                    db,
                    action="dt.creator." + event,
                    object_type="exercise" if action == "save" else "exercise_draft",
                    object_id=receipt.get("id") or receipt.get("code") or str(uuid4()),
                    actor=actor.user_id,
                    role=actor.role,
                    operation_id=operation(request),
                    correlation_id=request.state.correlation_id,
                    scope_id=scope_id,
                    generation=generation,
                    exercise_xt=origin // 1000 * 1000 if action == "save" else None,
                    new={"code": package.code, "sha256": package.checksum}
                    if package
                    else {"section": body.section},
                    now=stamp,
                )
                return 200, dict(receipt, data_origin="synthetic")

            return _check_replay(db, action, once(db, op, payload, stamp, perform)[1])

        with packages.PUBLISH_LOCK if action == "save" else nullcontext():
            if action == "save":
                # The package library publishes by content hash. A rolled-back write
                # leaves no visible exercise and startup clears orphaned staging files.
                packages.staged(request.app.state.db_path, package)
            return _tx(request, commit)
    except OSError, ArchiveError:
        raise Problem(
            503, "CONTENT_UNAVAILABLE", "Check the offline application storage and free space."
        ) from None
    except ValueError, TypeError, KeyError, OverflowError, sqlite3.IntegrityError:
        raise Problem(
            422, "INVALID_PACKAGE", "The exercise could not be installed. Check the draft and validate again."
        ) from None
    finally:
        _SLOTS.release()


@router.post("/generate", operation_id="generateExerciseDraft")
async def generate_draft(request: Request, body: GenerateDraft) -> GeneratedDraft:
    return await run_in_threadpool(_write, request, body, "generate")


@router.post("/validate", operation_id="validateExerciseDraft")
async def validate_draft(request: Request, body: ValidateDraft) -> DraftPreview:
    return await run_in_threadpool(_write, request, body, "validate")


@router.post("/save", operation_id="saveExerciseDraft")
async def save_draft(request: Request, body: SaveDraft) -> SavedExercise:
    return await run_in_threadpool(_write, request, body, "save")
