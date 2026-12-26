"""Run the synthetic Essential story on a disposable offline four-process installation."""

import json
import secrets
import socket
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import httpx

from aimi.app import DEFAULT_WEB, ROOT
from aimi.cli.demo import start, stop


class Actor:
    def __init__(self, stack, base, name, password, rotate):
        self.web = stack.enter_context(httpx.Client(base_url=base, trust_env=False, timeout=60))
        self.web.headers["X-CSRF-Token"] = self.call("auth/bootstrap")["csrf_token"]
        result = self.call("auth/login", dict(username=name, password=password))
        self.web.headers["X-CSRF-Token"] = result["csrf_token"]
        self.password = password
        if rotate:
            self.password = secrets.token_urlsafe(28)
            self.call("auth/password", dict(current_password=password, new_password=self.password))
            self.web.cookies.clear()
            self.web.headers["X-CSRF-Token"] = self.call("auth/bootstrap")["csrf_token"]
            login = self.call("auth/login", dict(username=name, password=self.password))
            self.web.headers["X-CSRF-Token"] = login["csrf_token"]
        self.bind()

    def call(self, path, body=None, version=None, method=None):
        headers = {"Idempotency-Key": str(uuid4())}
        if version is not None:
            headers["If-Match"] = f'"{version}"'
        if path.startswith("/"):
            headers["X-Generation"] = self.north["generation"]
            path = "dt/exercises/" + self.north["id"] + path
        r = self.web.request(method or ("GET" if body is None else "POST"), path, json=body, headers=headers)
        assert r.status_code < 300, (path, r.status_code, r.json().get("code"))
        assert r.headers["x-data-origin"] == "synthetic"
        return r.json() if r.content else None

    def bind(self):
        self.assignments = {e["code"]: e for e in self.call("dt/exercises")["items"]}
        self.north = self.assignments["EX-NORTH-01"]

    def reach(self, clock):
        self.call("/feed/start", {}, self.call("/feed")["version"])
        until = time.monotonic() + 90
        while time.monotonic() < until:
            status = self.call("/feed")
            if status["state"] == "paused":
                assert status["clock_xt"][11:16] == clock, status
                return
            assert status["state"] != "blocked", status["state"]
            time.sleep(0.3)
        raise TimeoutError(clock)

    def simulate(self, opts):
        begin = time.monotonic()
        queued = self.call("/runs", opts)
        while time.monotonic() - begin < 60:
            status = self.call("/runs/" + queued["id"])
            if status["status"] == "succeeded":
                assert status["speed_ratio"] >= 30
                return status
            assert status["status"] != "failed", status["error_code"]
            time.sleep(0.1)
        raise TimeoutError("Request to durable run result exceeded 60 seconds")


def walk(users, branch):
    planner, owner, reviewer = users.values()
    start_at = time.monotonic()
    get = planner.call
    assert get("/summary")["counts"] == dict(
        known_available=7, known_limited=0, known_unavailable=2, unknown=1
    )
    assert get("/records")["total"] == 10
    item = get("/updates")["items"][0]
    get("/updates/" + item["id"] + "/apply", {}, item["version"])
    get("/feed/speed", dict(speed=4), get("/feed")["version"], "PUT")
    planner.reach("09:24")
    assert get("/summary")["counts"] == dict(
        known_available=6, known_limited=1, known_unavailable=2, unknown=1
    )
    (issue,) = get("/conflicts")["items"]
    assumption = get(
        "/records/" + issue["entity_id"] + "/assumptions",
        dict(
            field_code="availability",
            value="known_available",
            reason="The restriction is confined to the car park.",
            conflict_id=issue["id"],
        ),
    )
    planner.reach("09:30")
    snapshots = [
        get("/baselines", dict(name=name + " 09:30", assumption_ids=ids))
        for name, ids in (("Restricted", []), ("Readiness", [assumption["id"]]))
    ]
    for snap in snapshots:
        assert len(snap["records"]) == 10 and len(snap["gaps"]) == 3
    current = get("/options")["items"][0]
    common = dict(
        baseline_id=snapshots[1]["id"],
        objective_id=get("/objectives")["items"][0]["id"],
        horizon_xt="2026-12-25T10:30:00Z",
    )
    blocked = planner.simulate(
        dict(common, baseline_id=snapshots[0]["id"], option_version_id=current["head"]["id"])
    )
    assert not blocked["objective_met"] and blocked["completion_xt"] is None
    options = get("/option-generations", common)["options"]
    runs = {}
    expected = {"Current": ("10:15", 75, False), "Fast": ("09:50", 120, True), "Lean": ("09:55", 75, True)}
    for option in (current, *options):
        result = planner.simulate(dict(common, option_version_id=option["head"]["id"]))
        actual = result["completion_xt"][11:16], result["staff_min"], result["objective_met"]
        label = next(name for name, values in expected.items() if actual == values)
        runs[label] = result
        assert result["activities"] == get("/runs/" + result["id"] + "/playback")["activities"]
    assert set(runs) == set(expected)
    ids = [r["id"] for r in runs.values()]
    compare = get("/comparisons", dict(name="Readiness", reference_run_id=runs["Current"]["id"], run_ids=ids))
    assert [(r["delta_min"], r["delta_staff_min"]) for r in compare["runs"]] == [(0, 0), (-25, 45), (-20, 0)]
    chosen = runs[branch]
    decision = owner.call(
        "/decisions",
        dict(
            comparison_id=compare["id"],
            option_version_id=chosen["option_version_id"],
            primary_run_id=chosen["id"],
            run_ids=ids,
            outstanding_assumptions=["TF-02 restriction affects the car park only."],
            rationale="Meet the deadline within available staffing.",
            reconsider_condition="TF-02 reported unavailable.",
        ),
    )
    assert decision["decided_xt"][11:16] == "09:30"
    clock, effort, margin = ("09:54", 136, 6) if branch == "Fast" else ("09:59", 83, 1)
    planner.reach(clock)
    decision_path = "/decisions/" + decision["id"] + "/review"
    result = reviewer.call(decision_path)
    assert result["actual_finish_xt"][11:16] == clock
    assert (result["actual_staff_min"], result["delta_min"], result["remaining_min"]) == (effort, 4, margin)
    assert len(result["sources"]) == 3 and {s["run_id"] for s in result["sources"]} == {chosen["id"]}
    for minute, conflict, source in (("30", True, "AER-1"), ("40", True, "STF-1"), ("45", False, "AER-1")):
        replay = get(f"/replay?at=2026-12-25T09:{minute}:00Z")
        hall = next(r for r in replay["records"] if r["exercise_ref"] == "TF-02")
        assert (hall["conflict"], hall["source"]) == (conflict, source)
    note = reviewer.call(
        "/review-notes", dict(kind="lesson", decision_id=decision["id"], body="Verify the report on arrival.")
    )
    responsible = next(
        user for user in reviewer.call("/review-owners")["items"] if user["username"] == "demo-planner"
    )
    follow = reviewer.call(
        "/review-notes",
        dict(
            kind="follow_up",
            decision_id=decision["id"],
            body="Confirm the car park restriction with the source.",
            owner_user_id=responsible["id"],
            due_date="2027-01-02",
        ),
    )
    assert {n["id"] for n in reviewer.call(decision_path)["notes"]} == {note["id"], follow["id"]}
    elapsed = round(time.monotonic() - start_at, 3)
    assert elapsed <= 480
    return dict(
        plan=branch,
        elapsed_seconds=elapsed,
        generation=planner.north["generation"],
        decision_id=decision["id"],
        decided_xt=decision["decided_xt"],
        execution_id=result["execution"]["id"],
        note_id=note["id"],
        note_xt=note["created_xt"],
        follow_up_id=follow["id"],
        follow_up_due=follow["due_date"],
        actual_finish_xt=result["actual_finish_xt"],
        staff_min=effort,
        remaining_min=margin,
        snapshots=[s["content_sha256"] for s in snapshots],
        projections={
            k: {
                f: r[f]
                for f in (
                    "completion_xt",
                    "staff_min",
                    "objective_met",
                    "result_sha256",
                    "speed_ratio",
                    "elapsed_us",
                )
            }
            for k, r in runs.items()
        },
    )


def rehearse(home):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    names = ["demo-planner", "demo-owner", "reviewer"]
    results = []
    try:
        base = start(home, DEFAULT_WEB, port, 150) + "/api/v1/"
        keys = json.loads((home / "credentials.json").read_bytes())
        with ExitStack() as stack:
            users = {name: Actor(stack, base, name, keys[name], True) for name in names}
            for branch in ("Fast", "Fast", "Lean"):
                planner = users["demo-planner"]
                if results:
                    x = planner.call("/status")
                    other = planner.assignments["EX-YARD-01"]["generation"]
                    reset = planner.call("/feed/reset", {"confirm": x["name"]}, x["version"])
                    for actor in users.values():
                        actor.bind()
                        assert actor.north["generation"] == reset["generations"][x["id"]] != x["generation"]
                        assert actor.assignments["EX-YARD-01"]["generation"] == other
                    assert planner.call("/decisions")["total"] == 0
                    results[-1]["verified_rollback"] = reset["rollback_id"]
                outcome = walk(users, branch)
                results.append(outcome)
                print(
                    branch,
                    outcome["actual_finish_xt"],
                    outcome["staff_min"],
                    outcome["elapsed_seconds"],
                    flush=True,
                )
            passwords = {name: actor.password for name, actor in users.items()}
        stop(home)
        base = start(home, DEFAULT_WEB, port, 150) + "/api/v1/"
        with ExitStack() as stack:
            for name in names:
                actor = Actor(stack, base, name, passwords[name], False)
                evidence = actor.call("/decisions/" + outcome["decision_id"] + "/review")
                assert evidence["decision"]["decided_xt"] == outcome["decided_xt"]
                assert evidence["execution"]["id"] == outcome["execution_id"]
                notes = {n["id"]: n for n in evidence["notes"]}
                assert notes[outcome["note_id"]]["created_xt"] == outcome["note_xt"]
                assert notes[outcome["follow_up_id"]]["due_date"] == outcome["follow_up_due"]
                assert notes[outcome["follow_up_id"]]["owner_name"] == "demo-planner"
        return dict(
            data_origin="synthetic",
            mode="automated HTTP",
            walkthroughs=results,
            reset_count=2,
            restart_verified=True,
            human_review=None,
        )
    finally:
        stop(home)


if __name__ == "__main__":
    with TemporaryDirectory(prefix="aimi-essential-") as folder:
        report = rehearse(Path(folder))
    target = ROOT / "artifacts" / "essential-rehearsal.json"
    target.parent.mkdir(exist_ok=True)
    target.write_text(json.dumps(report, indent=2) + "\n", encoding="utf8", newline="\n")
    print("Rehearsal and offline restart verified.", flush=True)
