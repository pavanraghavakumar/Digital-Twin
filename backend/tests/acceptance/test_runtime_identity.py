"""Exercise live byte/contract comparison without depending on the operator's installation."""

import importlib.util
from pathlib import Path

import httpx
import pytest

from aimi.core.db import REVISION

file = Path(__file__).resolve().parents[3] / "tools" / "verify_runtime.py"
spec = importlib.util.spec_from_file_location("verify_runtime", file)
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


@pytest.mark.parametrize("fault", [None, "api", "asset", "route", "schema", "worker", "missing"])
def test_verify_served_bundle(tmp_path, fault):
    contract = {"paths": {"/changes": {}, "/records": {}}}
    html = '<app-root></app-root><script src="main.js"></script>'
    (tmp_path / "index.html").write_text(html, encoding="utf8")
    if fault != "missing":
        (tmp_path / "main.js").write_text("import('./view.js')", encoding="utf8")
    (tmp_path / "view.js").write_text("export default 42", encoding="utf8")
    requests = []

    def serve(request):
        path = request.url.path
        requests.append(path)
        if path == "/api/v1/health":
            return httpx.Response(
                200,
                json=dict(
                    database="ok",
                    schema=REVISION if fault != "schema" else "older",
                    worker="offline" if fault == "worker" else "running",
                    feed="paused",
                ),
            )
        if path == "/api/v1/openapi.json":
            return httpx.Response(200, json=contract if fault != "api" else {"paths": {}})
        if path.endswith(".js"):
            data = (tmp_path / path[1:]).read_bytes()
            return httpx.Response(200, content=b"stale" if path == "/view.js" and fault == "asset" else data)
        if path == "/dt/exercises" and fault == "route":
            return httpx.Response(200, text="<app-root>old app</app-root>")
        return httpx.Response(200, text=html.replace("<app-root", '<app-root ngCspNonce="ephemeral"'))

    with httpx.Client(transport=httpx.MockTransport(serve), base_url="http://127.0.0.1") as client:
        if fault:
            with pytest.raises(ValueError):
                runtime.compare(client, tmp_path, contract)
        else:
            report = runtime.compare(client, tmp_path, contract)
            assert report["assets"] == report["routes"] == 2
            assert "/view.js" in requests and "/admin/settings" in requests
