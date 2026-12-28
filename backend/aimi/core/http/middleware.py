"""Loopback-only HTTP admission, safe error translation, origin and audit."""

import json
import logging
import re
import secrets
import sqlite3
import time
from contextlib import closing
from datetime import UTC, datetime
from logging.handlers import RotatingFileHandler
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from starlette.middleware.base import BaseHTTPMiddleware

from aimi.core.db import Conflict, connect
from aimi.core.history import Actor, reject

from . import Problem, ProblemBody

CODES = {
    400: "VALIDATION_FAILED",
    401: "SESSION_EXPIRED",
    403: "PERMISSION_DENIED",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    409: "VERSION_CONFLICT",
    413: "FILE_TOO_LARGE",
    415: "FILE_TYPE_REJECTED",
    422: "VALIDATION_FAILED",
    429: "TOO_MANY_ATTEMPTS",
    500: "INTERNAL_ERROR",
    503: "DATABASE_BUSY",
    507: "INSUFFICIENT_STORAGE",
}
MAX_BODY = 2 * 1024 * 1024
SINGLETON_HEADERS = (
    "host",
    "origin",
    "content-length",
    "content-type",
    "x-correlation-id",
    "authorization",
    "x-csrf-token",
    "idempotency-key",
    "if-match",
    "x-generation",
    "last-event-id",
)
SECURITY_CODES = {
    "SESSION_EXPIRED",
    "PERMISSION_DENIED",
    "CSRF_FAILED",
    "PACKAGE_INVALID",
    "CHECKSUM_FAILED",
    "TOO_MANY_ATTEMPTS",
    "LOGIN_FAILED",
    "PASSWORD_CHANGE_REQUIRED",
    "CURRENT_PASSWORD_INVALID",
}


def make_logger(log_dir):
    logger = logging.Logger("aimi.local", level=logging.INFO)
    if log_dir is not None:
        log_dir.mkdir(parents=True, exist_ok=True)
        logger.addHandler(
            RotatingFileHandler(log_dir / "api.jsonl", maxBytes=2**20, backupCount=4, encoding="utf8")
        )
    else:
        logger.addHandler(logging.NullHandler())
    return logger


def validate_json(body: bytearray) -> None:
    """Reject ambiguous JSON before Pydantic or retry comparison loses a field."""

    def unique_fields(pairs):
        record = {}
        for key, value in pairs:
            if key in record:
                raise ValueError
            record[key] = value
        return record

    def invalid_constant(_):
        raise ValueError

    try:
        json.loads(body.decode("utf8"), object_pairs_hook=unique_fields, parse_constant=invalid_constant)
    except ValueError, RecursionError:
        raise Problem(
            400,
            "VALIDATION_FAILED",
            "Send valid UTF-8 JSON.",
            errors=[{"field": "body", "message": "Use unique field names and valid JSON values."}],
        ) from None


def log_event(request, event, status, elapsed):
    # Resolve to a template. Neither parameters nor arbitrary URLs enter the log.
    route = getattr(request.scope.get("route"), "path", "unmatched")
    fields = dict(
        time=datetime.now(UTC).isoformat(),
        level="warning" if status >= 400 else "info",
        event=event,
        correlation_id=request.state.correlation_id,
        user_id=getattr(request.state, "user_id", None),
        route=route,
        duration_ms=round(elapsed * 1000, 2),
        result=status,
    )
    request.app.state.logger.info(json.dumps(fields, separators=(",", ":")))


def data_origin(request: Request):
    # Derive provenance from a fixed local route, never a caller-supplied header.
    if re.fullmatch(r"/api/v1/dt/exercises/[^/]+/information(?:/.*)?", request.url.path):
        return "operational"
    return "synthetic"


def response_for(request: Request, error: Problem) -> JSONResponse:
    request.state.event = error.code
    body = ProblemBody(
        data_origin=data_origin(request),
        type="urn:aimi:problem:" + error.code,
        title=error.detail,
        status=error.status,
        correlation_id=request.state.correlation_id,
        code=error.code,
        errors=error.errors,
        current_version=error.current_version,
    )
    return JSONResponse(
        body.model_dump(exclude_none=True), status_code=error.status, media_type="application/problem+json"
    )


def on_problem(request: Request, error: Problem):
    if (
        (
            error.code in SECURITY_CODES
            or error.status in (401, 403)
            or (error.status in (404, 409, 422) and hasattr(request.state, "user_id"))
        )
        and not getattr(request.state, "reject_recorded", False)
        and request.app.state.db_path.is_file()
    ):
        try:
            with closing(connect(request.app.state.db_path)) as db:
                actor = Actor(
                    getattr(request.state, "user_id", None),
                    getattr(request.state, "role", None),
                    getattr(request.state, "operation_id", None) or str(uuid4()),
                    request.state.correlation_id,
                    getattr(request.state, "scope_id", None),
                    getattr(request.state, "generation", None),
                    getattr(request.state, "exercise_xt", None),
                )
                reject(
                    db,
                    actor,
                    code=error.code,
                    route=getattr(request.scope.get("route"), "path", "unmatched"),
                    now=request.app.state.now(),
                    on_rejection=getattr(request.state, "on_rejection", None),
                )
        except sqlite3.Error, RuntimeError:
            log_event(request, "security.audit_unavailable", 503, 0)
            return response_for(
                request, Problem(503, "DATABASE_BUSY", "Security history is unavailable. Retry later.")
            )
    return response_for(request, error)


def install(app: FastAPI) -> None:
    app.add_exception_handler(Problem, on_problem)

    @app.exception_handler(Conflict)
    def conflict(request, exc):
        return on_problem(
            request,
            Problem(
                exc.status,
                exc.code,
                "Refresh state and retry the operation.",
                current_version=exc.current_version,
            ),
        )

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        response = response_for(
            request,
            Problem(
                exc.status_code,
                CODES.get(exc.status_code, "REQUEST_FAILED"),
                "This request is unavailable. Check the action and try again.",
            ),
        )
        for name, value in (exc.headers or {}).items():
            if name.lower() in {"allow", "retry-after", "www-authenticate"}:
                response.headers[name] = value
        return response

    @app.exception_handler(RequestValidationError)
    async def validation(request, exc):
        # Pydantic error inputs can contain secrets. Emit only safe field paths and categories.
        errors = []
        for item in exc.errors()[:30]:
            name = ".".join(str(p) for p in item["loc"] if re.fullmatch(r"[a-zA-Z0-9_-]{1,48}", str(p)))
            errors.append({"field": name or "request", "message": item["type"].replace("_", " ")})
        return response_for(
            request, Problem(422, "VALIDATION_FAILED", "Correct the indicated fields.", errors=errors)
        )

    app.add_middleware(Boundary)


class Boundary(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        start = time.monotonic()
        request.state.request_ns = time.perf_counter_ns()
        request.state.request_epoch = time.time_ns()
        cid = request.headers.get("X-Correlation-ID", "")
        request.state.correlation_id = cid if re.fullmatch(r"[a-zA-Z0-9_.-]{1,80}", cid) else str(uuid4())
        request.state.nonce = secrets.token_urlsafe(24)
        try:
            from aimi.core.auth.session import BOOT, SESSION

            seen = set()
            for header in request.headers.getlist("cookie"):
                for item in header.split(";"):
                    name = item.partition("=")[0].strip()
                    if name in (SESSION, BOOT):
                        if name in seen:
                            raise Problem(
                                403, "CSRF_FAILED", "Remove duplicate sign-in cookies and try again."
                            )
                        seen.add(name)
            for name in SINGLETON_HEADERS:
                if len(request.headers.getlist(name)) > 1:
                    raise Problem(
                        400,
                        "VALIDATION_FAILED",
                        "Use one value per request header.",
                        errors=[{"field": name, "message": "Repeated header."}],
                    )
            if not re.fullmatch(
                r"(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?", request.headers.get("host", ""), re.I
            ):
                raise Problem(403, "PERMISSION_DENIED", "Use the local application address.")
            if request.method not in ("GET", "HEAD", "OPTIONS"):
                origin = request.headers.get("origin")
                if origin is not None and origin != str(request.base_url).rstrip("/"):
                    raise Problem(403, "CSRF_FAILED", "Open this action from the local application.")
            length = request.headers.get("content-length", "0")
            if not length.isdecimal() or len(length) > 12:
                raise Problem(400, "VALIDATION_FAILED", "Invalid request length.")
            package = request.method == "POST" and request.url.path == "/api/v1/dt/packages"
            limit = 64 * 1024**2 if package else MAX_BODY
            if int(length) > limit:
                raise Problem(413, "FILE_TOO_LARGE", "Use a smaller request.")
            if (
                int(length)
                or request.headers.get("transfer-encoding")
                or request.method not in ("GET", "HEAD")
            ):
                buf = bytearray()
                async for chunk in request.stream():
                    if len(buf) + len(chunk) > limit:
                        raise Problem(413, "FILE_TOO_LARGE", "Use a smaller request.")
                    buf.extend(chunk)
                if buf and request.headers.get("content-type", "").split(";")[0].strip().lower() != (
                    "application/zip" if package else "application/json"
                ):
                    raise Problem(
                        415,
                        "FILE_TYPE_REJECTED",
                        "Send an .aimiex ZIP file." if package else "Send a JSON request.",
                    )
                if buf and not package:
                    validate_json(buf)
                # Starlette forwards the buffered body even for a chunked request.
                request._body = bytes(buf)
            response = await call_next(request)
        except Problem as error:
            from starlette.concurrency import run_in_threadpool

            if request.method == "POST" and request.url.path == "/api/v1/auth/login":
                request.app.state.challenges.discard(request)
            response = await run_in_threadpool(on_problem, request, error)
        except Exception:
            response = response_for(
                request, Problem(500, "INTERNAL_ERROR", "Use the correlation ID to report this error.")
            )
        response.headers.setdefault("X-Correlation-ID", request.state.correlation_id)
        request.state.correlation_id = response.headers["X-Correlation-ID"]
        response.headers["X-Data-Origin"] = data_origin(request)
        if (
            hasattr(request.state, "information_processing_ns")
            and hasattr(request.state, "information_durable_ns")
            and response.status_code < 300
        ):
            state = request.state
            # One monotonic clock for intake, validation/processing and durable commit.
            cuts = (
                state.request_ns,
                state.information_processing_ns,
                state.information_commit_ns,
                state.information_durable_ns,
            )
            phases = [
                f"{name};dur={(end - begin) / 1e6:.4f}"
                for name, begin, end in zip(("intake", "processing", "persistence"), cuts, cuts[1:])
            ]
            # Admission and the scope guard are parts of intake and processing.
            # Session commit comes after journal durability. Keep the original
            # three boundaries and the publication timestamp unchanged.
            for name in ("admission", "guard", "session"):
                elapsed = getattr(state, f"information_{name}_ns", None)
                if elapsed is not None:
                    phases.append(f"{name};dur={elapsed / 1e6:.4f}")
            response.headers["Server-Timing"] = ", ".join(phases)
            response.headers["X-Committed-At-Ms"] = f"{(state.request_epoch + cuts[-1] - cuts[0]) / 1e6:.3f}"
        if hasattr(request.state, "retry_after"):
            response.headers["Retry-After"] = str(request.state.retry_after)
        if hasattr(request.state, "idle_expires_at") and response.status_code < 400:
            response.headers["X-Idle-Expires-At"] = request.state.idle_expires_at
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = "no-store"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; "
            "form-action 'self'; connect-src 'self'; "
            f"style-src 'self' 'nonce-{request.state.nonce}'; script-src 'self' 'nonce-{request.state.nonce}'"
        )
        log_event(
            request, getattr(request.state, "event", "http"), response.status_code, time.monotonic() - start
        )
        return response
