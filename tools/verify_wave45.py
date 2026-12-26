"""Reconcile the saved engineering evidence without a network, secrets or a running demo.

This checks internal consistency and the worked examples. It cannot certify the device,
supply a human assessment or replace running the original rehearsal against a new build.
"""

import json
from hashlib import sha256
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKET = ROOT / "docs/phase-reviews/waves-4-5"


def load(name):
    return json.loads((PACKET / (name + ".json")).read_bytes())


def checklist():
    rows = load("verification")["issues"]
    assert sorted(row["number"] for row in rows) == [*range(52, 81), 108]
    order = {row["number"]: row["step"] for row in rows}
    for row in rows:
        assert row["step"][0] == ("4" if row["number"] <= 65 else "5")
        assert all(key not in order or order[key] < row["step"] for key in row["dependencies"])
        assert row["verification_sources"] and all((ROOT / p).is_file() for p in row["verification_sources"])
        criteria = row["acceptance_criteria"]
        assert criteria and all(
            c["number"] == i and c["criterion"].strip() for i, c in enumerate(criteria, 1)
        )
    # The packet is a dated review. New issue criteria require a fresh evidence mapping.
    count = sum(len(row["acceptance_criteria"]) for row in rows)
    assert count == 164
    return count


def north():
    results = load("essential")
    assert results["restart_verified"] and results["reset_count"] == 2
    stories = results["walkthroughs"]
    for key in ("generation", "decision_id", "execution_id", "note_id", "follow_up_id"):
        assert len({row[key] for row in stories}) == 3
    assert [row["plan"] for row in stories] == ["Fast", "Fast", "Lean"]
    assert len({row["verified_rollback"] for row in stories[:2]}) == 2
    for row in stories:
        assert len(set(row["snapshots"])) == 2 and 0 < row["elapsed_seconds"] <= 480
        assert row["decided_xt"][11:16] == "09:30" and row["note_xt"] == row["actual_finish_xt"]
        expected = ("09:54", 136, 6) if row["plan"] == "Fast" else ("09:59", 83, 1)
        assert (row["actual_finish_xt"][11:16], row["staff_min"], row["remaining_min"]) == expected
        for name, finish, effort in (("Current", "10:15", 75), ("Fast", "09:50", 120), ("Lean", "09:55", 75)):
            run = row["projections"][name]
            assert run["speed_ratio"] >= 30 and run["elapsed_us"] > 0
            assert run["completion_xt"][11:16] == finish and run["staff_min"] == effort
            assert run["objective_met"] == (name != "Current")
            assert len(bytes.fromhex(run["result_sha256"])) == 32


def feed():
    for name, seconds, speed, minimum in (("continuous", 60, 1, 18), ("soak", 1800, 4, 540)):
        test = load(name)
        assert (test["wall_seconds"], test["speed"], test["untouched_exercises"]) == (seconds, speed, 2)
        assert len(test["active"]) == len({r["generation"] for r in test["active"]}) == 2
        for record in test["active"]:
            assert record["confirmed"] >= minimum and record["first_delivery_ms"] <= 2000
            assert record["gaps"] == record["missing_or_duplicate_reports"] == 0
            assert (
                record["last_interval_xt"] - record["first_interval_xt"]
                == record["confirmed"] * 90000 * speed
            )
            assert record["last_stream_seq"] > record["first_stream_seq"]
    recovery = load("interruption")
    before, *stages = recovery["phases"]
    assert [r["stage"] for r in [before, *stages]] == [
        "reserved",
        "part_1",
        "part_2",
        "rolled_back",
        "reply_lost",
        "reconnect",
    ]
    assert [r["missing_parts"] for r in [before, *stages]] == [2, 1, 0, 0, 0, 0]
    for r in [before, *stages[:-2]]:
        assert r["state"] == "pending" and not r["published"]
        assert (r["clock_xt"], r["committed_seq"]) == (before["clock_xt"], before["committed_seq"])
    assert recovery["other_generation_unchanged"]
    refs = recovery["source_refs"]
    assert len(refs) == len(set(refs)) == 204
    for r in stages[-2:]:
        assert r["state"] == "confirmed" and r["published"] == len(refs)
        assert r["clock_xt"] - before["clock_xt"] == 360000
        assert r["committed_seq"] - before["committed_seq"] == len(refs)


def rendering():
    trial = load("asset-trial")
    assert len({(r["key"], r["level"]) for r in trial["rows"]}) == 20
    assert sha256((PACKET / "asset-trial.png").read_bytes()).hexdigest() == trial["screenshot_sha256"]
    scene = load("ground-scene")
    assert scene["cycles"] == 7 and scene["families"] == 30 and scene["minimap_pick"] == "GY-GEN-01"
    samples = scene["settled"]
    assert samples[-1]["JSEventListeners"] == samples[0]["JSEventListeners"]
    assert samples[-1]["JSHeapUsedSize"] <= samples[-4]["JSHeapUsedSize"] * 1.10


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without Python optimization so evidence assertions stay enabled.")
    total = checklist()
    north()
    feed()
    rendering()
    print(f"Reconciled {total} checklist items, North Hall, feed recovery and rendering evidence.")
