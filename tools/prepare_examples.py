"""Opt-in, additive planning examples for the local training collection. Use the running API and worker."""

import argparse
import getpass
import json
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

import httpx

from aimi.dt.collection import CODES
from aimi.feed.__main__ import sign_in

NORTH = "EX-NORTH-01"
SUPPORTED = (*CODES, NORTH)
FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"
PREFIX = "Training · "
LEGACY_PREFIX = "Demo · "


class PreparationError(Exception):
    """A missing prerequisite, rejected request or incomplete worker result."""


def checked(response, generation=None):
    if not response.is_success:
        raise PreparationError(f"{response.request.url.path} returned HTTP {response.status_code}")
    result = response.json()
    if result.get("data_origin") != "synthetic" or (generation and result.get("generation") != generation):
        raise PreparationError("Unexpected data origin or changed exercise generation")
    return result


def pages(fetch):
    seen = set()
    cursor = None
    while True:
        page = fetch({"cursor": cursor} if cursor else {})
        yield from page["items"]
        cursor = page.get("next_cursor")
        if not cursor:
            return
        if cursor in seen:
            raise PreparationError("Repeated page cursor")
        seen.add(cursor)


class Examples:
    """Pin every call to one generation. Never edit packages, feeds, approvals, or live records."""

    def __init__(self, client, row):
        self.client = client
        self.row = row
        self.base = "dt/exercises/" + row["id"]
        self.generation = row["generation"]
        self.extended = False
        self.recovery = False

    def get(self, path, params=None):
        return checked(
            self.client.get(self.base + "/" + path, params=params, headers={"X-Generation": self.generation}),
            self.generation,
        )

    def items(self, path):
        return list(pages(lambda params: self.get(path, params)))

    def add(self, path, body, *, key="", version=None):
        # Stable receipts also protect against interruption between POST and the first status read.
        study = "recovery" if self.recovery else "staffing" if self.extended else "demo"
        token = uuid5(NAMESPACE_URL, f"{study}-v1/{self.generation}/{path}/{key}")
        headers = {"X-Generation": self.generation, "Idempotency-Key": str(token)}
        if version is not None:
            headers["If-Match"] = f'"{version}"'
        return checked(self.client.post(self.base + "/" + path, json=body, headers=headers), self.generation)

    def wait(self, path, *, study=False):
        end = time.monotonic() + 120
        while time.monotonic() < end:
            result = self.get(path)
            if "finished" in result:
                if result["finished"]:
                    if not result["total"] or result["evaluated"] != result["total"]:
                        raise PreparationError(f"{path} has missing or failed cases")
                    return result
            elif result["status"] not in {"running", "queued", "pending"}:
                if result["status"] != ("complete" if study else "succeeded"):
                    raise PreparationError(f"{path} ended with {result['status']}")
                return result
            time.sleep(0.5)
        raise PreparationError(f"Waiting for {path} timed out. Check worker health before resuming")

    def prepare(self, *, apply=False, extended=False, recovery=False):
        if extended and recovery:
            raise PreparationError("Select only one study per request")
        self.extended = extended
        self.recovery = recovery
        row = self.row
        code = row["code"]
        if code not in SUPPORTED or row.get("data_origin") != "synthetic" or row["status"] != "open":
            return "skipped · outside the open synthetic planning collection"
        meta = json.loads((FIXTURES / code / "exercise.json").read_text(encoding="utf-8"))
        versions = {"1.0.0", meta["version"]} if code == NORTH else {meta["version"]}
        if row["name"] != meta["name"] or row["package_version"] not in versions:
            return "skipped · package differs from the bundled example"
        if row["feed"]["state"] != "paused":
            return "skipped · feed is not paused"
        # Existing snapshots pin the original request bodies and idempotency receipts.
        # Resume those series without renaming any evidence or starting a second series.
        snapshots = self.items("baselines")
        series = row["name"] + " snapshot"
        legacy = len(snapshots) == 1 and snapshots[0]["name"] == LEGACY_PREFIX + series
        prefix = LEGACY_PREFIX if legacy else PREFIX
        baseline_name = prefix + series
        original = prefix + row["name"] + " comparison"
        stress = prefix + row["name"] + " staffing stress test"
        recovery_name = prefix + row["name"] + " delayed handover"
        comparison_name = recovery_name if recovery else stress if extended else original
        comparisons = self.items("comparisons")
        if any(item["name"] == comparison_name for item in comparisons):
            return "already prepared"
        first = next((item for item in comparisons if item["name"] == original), None)
        if (extended or recovery) and not first:
            return "skipped · prepare the original example first"
        if (extended or recovery) and (not snapshots or self.items("decisions")):
            return "skipped · missing original snapshot or decision already made"
        if (
            any(item["name"] not in (original, stress, recovery_name) for item in comparisons)
            or len(snapshots) > 1
            or (snapshots and snapshots[0]["name"] != baseline_name)
        ):
            return "skipped · existing planning work"
        if snapshots:
            age = datetime.now(timezone.utc) - datetime.fromisoformat(snapshots[0]["created_at"])
            if age >= timedelta(hours=23):
                return "skipped · old partial example requires review"
        objectives = self.items("objectives")
        options = sorted(self.items("options"), key=lambda item: not item["is_reference"])
        if (
            len(objectives) != 1
            or not objectives[0]["current"]
            or not options
            or not options[0]["is_reference"]
        ):
            return "skipped · planning inputs differ from the original exercise"
        if any(o["version"] != 1 or o["status"] != "candidate" for o in options):
            return "skipped · edited or dismissed plans"
        if extended or recovery:
            # Resume with the two original pinned versions, even if the solver has already saved alternatives.
            existing = {item["option_version_id"] for item in first["runs"]}
            options = [item for item in options if item["head"]["id"] in existing]
            if len(options) != 2 or not options[0]["is_reference"]:
                return "skipped · original comparison inputs changed"
        if code == NORTH:
            if len(options) != 1 and not (
                snapshots and len(options) == 2 and options[1]["name"] == prefix + "Parallel checks"
            ):
                return "skipped · existing alternatives"
        elif len(options) != 2:
            return "skipped · unexpected plan count"
        preview = self.get("baselines/preview")
        if not preview["record_count"] or preview["clock_xt"] != row["clock_xt"]:
            return "skipped · empty or changing picture"
        if datetime.fromisoformat(preview["clock_xt"]) > datetime.fromisoformat(objectives[0]["deadline_xt"]):
            return "skipped · objective deadline has passed"
        if not apply:
            return "ready to resume" if snapshots else "ready to prepare"

        base = (
            snapshots[0]
            if snapshots
            else self.add(
                "baselines",
                {
                    "name": baseline_name,
                    "assumption_ids": [],
                    "committed_seq": preview["committed_seq"],
                },
            )
        )
        start = datetime.fromisoformat(base["baseline_xt"])
        horizon = (start + timedelta(minutes=meta["horizon_min"])).isoformat()
        conditions = dict(baseline_id=base["id"], objective_id=objectives[0]["id"], horizon_xt=horizon)
        if recovery:
            conditions["horizon_xt"] = (start + timedelta(minutes=90)).isoformat()
            deadline = datetime.fromisoformat(objectives[0]["deadline_xt"])
            conditions["deadline_xt"] = (deadline + timedelta(minutes=15)).isoformat()
        if code == NORTH and len(options) == 1:
            # This is a prospective staffing alternative. A reported limitation remains a limitation.
            plan = [dict(step) for step in options[0]["head"]["plan"]]
            for step in plan:
                if step["code"] == "INSPECT":
                    step.update(staff=4, duration_min=15)
                elif step["code"] == "EQUIP":
                    step.update(staff=5, duration_min=9, predecessors=[])
            options.append(
                self.add(
                    "options",
                    dict(
                        name=prefix + "Parallel checks",
                        plan=plan,
                        reason="Compare concurrent inspection and equipment checks using the original recorded availability.",
                    ),
                )
            )
        if extended:
            conditions["max_concurrent_staff"] = max(1, (objectives[0]["max_concurrent_staff"] or 8) - 1)
            generated = self.add("option-generations", conditions)
            # A shortage may leave no feasible alternative. Simulate the original options honestly in that case.
            options.extend(generated["options"])
        versions = [o["head"]["id"] for o in options]
        runs = [self.add("runs", dict(conditions, option_version_id=v), key=v) for v in versions]
        ids = [run["id"] for run in runs]
        for rid in ids:
            self.wait("runs/" + rid)
        activity = options[0]["head"]["plan"][-1 if recovery else 1 if extended else 0]["code"]
        self.analyse(
            conditions, versions, meta["scenario_seed"] + (2 if recovery else int(extended)), activity, prefix
        )
        self.rehearse(conditions, versions, start)
        model = self.get("adversary/model")["model"]
        if model:
            job = self.add(
                "adversary/runs",
                dict(
                    baseline_id=base["id"],
                    model_version=model["model_version"],
                    model_sha256=model["model_sha256"],
                    config=dict(
                        waiting=preview["record_count"] * (3 if extended else 1),
                        arrivals_per_minute=0 if recovery else 3 if extended else 1,
                        duration_min=10 if recovery else 30 if extended else 15,
                    ),
                ),
            )
            self.wait("adversary/runs/" + job["id"])
            self.get("adversary/runs/" + job["id"] + "/result")
        # Save the decision-ready comparison last. No approval, decision or historical outcome is invented.
        pair = self.add("comparisons", dict(name=comparison_name, reference_run_id=ids[0], run_ids=ids))
        self.get("comparisons/" + pair["id"])
        return "prepared" if model else "prepared · contention model unavailable"

    def analyse(self, conditions, versions, seed, activity, prefix):
        ranges = [dict(kind="duration", code=activity, unit="min", distribution="uniform", low=0, high=12)]
        if self.recovery:
            ranges = [
                dict(
                    kind="duration",
                    code=activity,
                    unit="min",
                    distribution="discrete",
                    values=[0, 5, 15, 25],
                    weights=[0.25, 0.35, 0.25, 0.15],
                )
            ]
        if self.extended:
            limit = conditions["max_concurrent_staff"]
            ranges.append(
                dict(
                    kind="headcount",
                    unit="people",
                    distribution="discrete",
                    values=[max(1, limit - 2), limit, limit + 1],
                    weights=[0.25, 0.5, 0.25],
                )
            )
        cases = self.add(
            "case-sets/sample",
            dict(
                name=prefix + activity + (" staffing and delay" if self.extended else " delay"),
                seed=seed,
                count=12,
                ranges=ranges,
            ),
        )
        study = dict(conditions, option_version_ids=versions, case_set_id=cases["id"])
        batch = self.add("batches", study, version=cases["version"])
        self.wait("batches/" + batch["id"])
        result = self.get("batches/" + batch["id"] + "/analysis")
        if result["evaluated"] != cases["count"] * len(versions) or len(result["alternatives"]) != len(
            versions
        ):
            raise PreparationError("Incomplete paired analysis")
        advice = self.add("recommendations", study)
        saved = self.get("recommendations/" + advice["id"])
        if not saved["approval_required"] or saved["result_sha256"] != advice["result_sha256"]:
            raise PreparationError("Saved recommendation did not verify")

    def rehearse(self, conditions, versions, start):
        events = self.get("event-templates")["items"]
        code = "UNAVAILABLE" if self.recovery else "REDUCED" if self.extended else None
        template = next(
            (
                item
                for item in events
                if (item["code"] == code if code else item["effect_kind"] == "delay_activity")
            ),
            None,
        )
        if template is None:
            return
        event = self.add(
            "injections",
            dict(
                event_template_id=template["id"],
                baseline_id=conditions["baseline_id"],
                at_xt=(start + timedelta(minutes=1)).isoformat(),
                horizon_xt=conditions["horizon_xt"],
            ),
        )
        trial = self.add(
            "rehearsals", dict(conditions, injection_id=event["id"], option_version_id=versions[0])
        )
        path = "rehearsals/" + trial["id"]
        saved = self.wait(path, study=True)
        if not saved["revised"]:
            self.add(path + "/revision", dict(option_version_id=versions[-1]), version=saved["version"])
            self.wait(path, study=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--username", default="planner")
    parser.add_argument("--code", choices=SUPPORTED, action="append")
    study = parser.add_mutually_exclusive_group()
    study.add_argument("--recovery", action="store_true", help="Add the delayed handover and recovery study.")
    study.add_argument(
        "--extended", action="store_true", help="Add a staffing stress test to a prepared exercise."
    )
    parser.add_argument(
        "--apply", action="store_true", help="Create examples in eligible assigned exercises."
    )
    args = parser.parse_args()
    with httpx.Client(base_url="http://127.0.0.1:8765/api/v1/", trust_env=False, timeout=30) as client:
        password = getpass.getpass("Local planner password: ")
        client.headers["X-CSRF-Token"] = sign_in(client, dict(username=args.username, password=password))
        try:
            rows = pages(lambda params: checked(client.get("dt/exercises", params=params)))
            for row in rows:
                if row["code"] in (args.code or SUPPORTED):
                    result = Examples(client, row).prepare(
                        apply=args.apply, extended=args.extended, recovery=args.recovery
                    )
                    print(row["code"], result, flush=True)
        finally:
            client.post("auth/logout").raise_for_status()


if __name__ == "__main__":
    main()
