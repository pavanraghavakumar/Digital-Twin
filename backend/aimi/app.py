"""One composition root for API, read-only web assets and local process probes."""

import secrets
import time
from contextlib import closing
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse

from aimi.core.admin.routes import router as administration
from aimi.core.auth.routes import router as auth
from aimi.core.auth.session import SESSION, Challenges, launched_service, session
from aimi.core.db import connect
from aimi.core.db.transaction import immediate, utc_ms
from aimi.core.health import health
from aimi.core.history.routes import router as history
from aimi.core.http import Problem, ProblemBody
from aimi.core.http.middleware import CODES, install, make_logger
from aimi.core.permissions import SERVICE_ID, grants
from aimi.dt.fixture.router import router as fixture

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_WEB = ROOT / "frontend/dist/aimi/browser"


class ContractApp(FastAPI):
    def openapi(self):
        spec = super().openapi()
        spec["components"]["securitySchemes"] = {
            "Session": {"type": "apiKey", "in": "cookie", "name": SESSION},
            "PreLogin": {"type": "apiKey", "in": "cookie", "name": "aimi_prelogin"},
            "CSRF": {"type": "apiKey", "in": "header", "name": "X-CSRF-Token"},
        }
        for obj in spec["paths"].values():
            for method, operation in obj.items():
                name = operation["operationId"]
                if name not in {"getHealth", "bootstrap", "listFixture", "getFixture"}:
                    security = {"PreLogin" if name == "login" else "Session": []}
                    if method not in {"get", "head"}:
                        security["CSRF"] = []
                    operation["security"] = [security]
                if name == "login":
                    operation["responses"]["429"]["headers"] = {
                        "Retry-After": {"description": "Seconds until retry", "schema": {"type": "integer"}}
                    }
                for status, response in operation.get("responses", {}).items():
                    if status.startswith(("4", "5")):
                        response["content"] = {
                            "application/problem+json": {
                                "schema": {"$ref": "#/components/schemas/ProblemBody"}
                            }
                        }
        return spec


def create_app(
    db_path: Path,
    web: Path = DEFAULT_WEB,
    *,
    heartbeat: Path | None = None,
    feed_token: str | None = None,
    log_dir: Path | None = None,
    include_archives: bool = True,
    now=utc_ms,
    verify_factor=None,
) -> FastAPI:
    app = ContractApp(
        title="AIMI Digital Twin",
        version="2.4.0",
        docs_url=None,
        redoc_url=None,
        openapi_url="/api/v1/openapi.json",
        responses={status: {"model": ProblemBody, "description": code} for status, code in CODES.items()},
    )
    state = app.state
    state.db_path = Path(db_path).resolve()
    state.heartbeat = heartbeat or state.db_path.parent / "worker.json"
    state.feed_intent = "paused"
    state.feed_contact = None
    state.feed_token = feed_token
    state.now = now
    state.verify_factor = verify_factor or (lambda user_id, request: None)
    state.challenges = Challenges()
    state.cursor_key = secrets.token_bytes(32)
    state.logger = make_logger(log_dir)
    install(app)
    app.get("/health", include_in_schema=False)(health)
    app.get("/api/v1/health", operation_id="getHealth")(health)
    app.include_router(auth, prefix="/api/v1")
    app.include_router(administration, prefix="/api/v1")
    app.include_router(history, prefix="/api/v1")
    app.include_router(fixture, prefix="/api/v1")
    if include_archives:
        from aimi.core.archives.routes import router as archive

        app.include_router(archive, prefix="/api/v1")

    @app.get("/api/v1/internal/feed/heartbeat", include_in_schema=False)
    def pulse(request: Request):
        if not launched_service(request):
            raise Problem(403, "PERMISSION_DENIED", "Invalid feed identity.")

        def resolve_intent(db):
            if session(db, request)["user_id"] != SERVICE_ID:
                raise Problem(403, "PERMISSION_DENIED", "Invalid feed identity.")
            permitted = {
                grant["generation"]
                for grant in grants(db, SERVICE_ID)
                if "dt.feed.run" in grant["permissions"]
            }
            running = db.execute("SELECT exercise_id FROM core_feed WHERE state='running'")
            return "running" if any(row[0] in permitted for row in running) else "paused"

        with closing(connect(state.db_path)) as db:
            state.feed_intent = immediate(db, resolve_intent, correlation_id=request.state.correlation_id)
        state.feed_contact = time.time_ns() // 1_000_000
        return {"data_origin": "synthetic", "intent": state.feed_intent}

    web = web.resolve()

    @app.get("/{asset:path}", include_in_schema=False)
    def frontend(asset: str, request: Request):
        if asset == "api" or asset.startswith("api/") or "\\" in asset or ":" in asset:
            raise Problem(404, "NOT_FOUND", "Resource unavailable.")
        target = (web / asset).resolve()
        name = target.name.rstrip(" .").casefold()
        if (
            not target.is_relative_to(web)
            or any(p.startswith(".") for p in Path(asset).parts)
            or name in {"credentials.json", "service-credentials.json", "processes.json"}
            or (name.startswith("admin-") and name.endswith(".json"))
            or name.endswith((".sqlite", ".sqlite-wal", ".sqlite-shm", ".db", ".db-wal", ".db-shm", ".jsonl"))
            or "logs" in [part.casefold() for part in Path(asset).parts]
        ):
            raise Problem(404, "NOT_FOUND", "Resource unavailable.")
        if asset and asset != "index.html" and target.is_file():
            return FileResponse(target)
        if "." in Path(asset).name and asset != "index.html" or not (web / "index.html").is_file():
            raise Problem(404, "NOT_FOUND", "Resource unavailable.")
        html = (web / "index.html").read_text(encoding="utf8")
        nonce = request.state.nonce
        hint = ' data-has-session="true"' if request.cookies.get(SESSION) else ""
        html = html.replace("<app-root", f'<app-root ngCspNonce="{nonce}"{hint}', 1)
        return HTMLResponse(html.replace("<style>", f'<style nonce="{nonce}">'))

    return app
