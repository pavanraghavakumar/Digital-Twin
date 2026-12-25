"""One composition root for API, read-only web assets and local process probes."""

import secrets
import time
from contextlib import closing
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse

from aimi.core.db import connect
from aimi.core.health import health
from aimi.core.http import Problem, ProblemBody
from aimi.core.http.middleware import CODES, install, make_logger
from aimi.dt.fixture.router import router as fixture

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_WEB = ROOT / "frontend/dist/aimi/browser"


class ContractApp(FastAPI):
    def openapi(self):
        spec = super().openapi()
        for obj in spec["paths"].values():
            for operation in obj.values():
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
    state.cursor_key = secrets.token_bytes(32)
    state.logger = make_logger(log_dir)
    install(app)
    app.get("/health", include_in_schema=False)(health)
    app.get("/api/v1/health", operation_id="getHealth")(health)
    app.include_router(fixture, prefix="/api/v1")
    if include_archives:
        from aimi.core.archives.routes import router as archive

        app.include_router(archive, prefix="/api/v1")

    @app.get("/api/v1/internal/feed/heartbeat", include_in_schema=False)
    def pulse(request: Request):
        # A per-launch secret identifies the isolated feed process, never an interactive user.
        auth = request.headers.get("Authorization", "")
        if not feed_token or not secrets.compare_digest(auth.encode(), ("Bearer " + feed_token).encode()):
            raise Problem(403, "PERMISSION_DENIED", "Invalid feed identity.")
        with closing(connect(state.db_path)) as db:
            active = db.execute("""SELECT 1 FROM core_feed f JOIN dt_exercise_scope s ON s.active_id=f.exercise_id
                                WHERE f.state='running' LIMIT 1""").fetchone()
            state.feed_intent = "running" if active else "paused"
        state.feed_contact = time.time_ns() // 1_000_000
        return {"data_origin": "synthetic", "intent": state.feed_intent}

    web = web.resolve()

    @app.get("/{asset:path}", include_in_schema=False)
    def frontend(asset: str, request: Request):
        if asset == "api" or asset.startswith("api/") or "\\" in asset or ":" in asset:
            raise Problem(404, "NOT_FOUND", "Resource unavailable.")
        target = (web / asset).resolve()
        if not target.is_relative_to(web) or any(p.startswith(".") for p in Path(asset).parts):
            raise Problem(404, "NOT_FOUND", "Resource unavailable.")
        if asset and asset != "index.html" and target.is_file():
            return FileResponse(target)
        if "." in Path(asset).name and asset != "index.html" or not (web / "index.html").is_file():
            raise Problem(404, "NOT_FOUND", "Resource unavailable.")
        html = (web / "index.html").read_text(encoding="utf8")
        nonce = request.state.nonce
        html = html.replace("<app-root", f'<app-root ngCspNonce="{nonce}"', 1)
        return HTMLResponse(html.replace("<style>", f'<style nonce="{nonce}">'))

    return app
