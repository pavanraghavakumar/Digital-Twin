"""Deterministic minute-resolution scheduling. No wall clock, database, process or network access."""

from heapq import heapify, heappop, heappush

from ..picture.common import checksum

ENGINE = "readiness-1"
MINUTE = 60_000


def _blocked(step, finished, now, available, free):
    pending = sorted(set(step["predecessors"]) - finished)
    if pending:
        return "predecessor:" + ",".join(pending)
    if step.get("earliest_xt") is not None and now < step["earliest_xt"]:
        return "earliest_start"
    for ref in sorted(step.get("required_refs", [])):
        value = available.get(ref, "unknown")
        if value != "known_available" and not (value == "known_limited" and step.get("accepts_limited")):
            return f"unavailable:{ref}"
    if step["staff"] > free:
        return "staff"
    return None


def _nominal(steps, start):
    """Dependency-only schedule, before limited staff, events or blocking evidence."""
    bounds = {}
    pending = dict(steps)
    while pending:
        ready = sorted(code for code, row in pending.items() if set(row["predecessors"]) <= bounds.keys())
        if not ready:
            raise ValueError("Cyclic or missing predecessor")
        for code in ready:
            step = pending.pop(code)
            begin = max(
                start, step.get("earliest_xt") or start, *(bounds[p][1] for p in step["predecessors"])
            )
            bounds[code] = begin, begin + step["duration_min"] * MINUTE
    return bounds


def simulate(data):
    """Compute only from the frozen dictionary. Native times are integer exercise milliseconds."""
    c = data["conditions"]
    start, stop = c["baseline_xt"], c["horizon_xt"]
    steps = {row["code"]: row.copy() for row in data["plan"]}
    if not steps or len(steps) != len(data["plan"]) or stop <= start:
        raise ValueError("A nonempty unique plan and positive horizon are required")
    if any(
        type(row[key]) is not int or row[key] <= 0
        for row in steps.values()
        for key in ("staff", "duration_min")
    ):
        raise ValueError("Staff and duration must be positive integers")
    free = c.get("max_concurrent_staff") or sum(a["staff"] for a in steps.values())
    available = data.get("availability", {}).copy()
    changes = []
    for event in c.get("changes", []):
        if event["kind"] == "duration":
            steps[event["code"]]["duration_min"] += event["minutes"]
        elif event["kind"] == "headcount":
            free = min(free, event["people"])
        else:
            changes.append(event)
            # Prepared temporary events inhibit new starts only. On expiry
            # restore the pre-injection capacity or captured decision value.
            if "duration_min" in event:
                release = event["at_xt"] + event["duration_min"] * MINUTE
                if event["kind"] == "reduce_staff":
                    changes.append(dict(kind="staff", at_xt=release, amount=event["amount"]))
                else:
                    ref = event["ref"]
                    changes.append(dict(kind="availability", at_xt=release, ref=ref, value=available[ref]))
    # A temporary shortage receives credit only if an otherwise eligible
    # activity could have started without it. Never expose internal event IDs
    # in the pure result digest.
    temporary = next((e for e in changes if "duration_min" in e), None)
    waits = {}
    planned = _nominal(steps, start)
    pending = set(steps)
    finished = set()
    running = {}
    starts, ends, causes = {}, {}, {}
    # 0 finishes release people before 1 changes and 2 wake-ups at a shared instant.
    events = [(start, 2, "", 0), (stop, 2, "", 0)]
    for code, row in steps.items():
        earliest = row.get("earliest_xt")
        if earliest is not None and start < earliest < stop:
            events.append((earliest, 2, code, 0))
    for i, event in enumerate(changes):
        events.append((event.get("at_xt", start), 1, event.get("code", ""), i))
    heapify(events)
    while events and (running or pending):
        now = events[0][0]
        while events and events[0][0] == now:
            _, kind, code, i = heappop(events)
            if kind == 0:
                if running.get(code) == now:
                    free += steps[code]["staff"]
                    finished.add(code)
                    ends[code] = now
                    del running[code]
            elif kind == 1:
                event = changes[i]
                effect = event["kind"]
                if effect == "delay_activity" and code not in finished:
                    duration = event["minutes"] * MINUTE
                    if code in running:
                        running[code] += duration
                        heappush(events, (running[code], 0, code, 0))
                    else:
                        step = steps[code]
                        step["earliest_xt"] = max(now, step.get("earliest_xt") or now) + duration
                        heappush(events, (step["earliest_xt"], 2, code, 0))
                    causes[code] = "delay_activity"
                elif effect in ("staff", "reduce_staff"):
                    free += event["amount"] * (-1 if effect == "reduce_staff" else 1)
                elif effect in ("availability", "record_unavailable"):
                    available[event["ref"]] = event.get("value", "known_unavailable")
        if now >= stop:
            break
        for code in sorted(pending):
            step = steps[code]
            blocked = _blocked(step, finished, now, available, free)
            if blocked:
                if blocked not in ("earliest_start",) and not blocked.startswith("predecessor:"):
                    causes[code] = blocked
                    if (
                        temporary
                        and temporary["at_xt"]
                        <= now
                        < temporary["at_xt"] + temporary["duration_min"] * MINUTE
                    ):
                        previous = data.get("availability", {})
                        nominal_free = free + temporary.get("amount", 0)
                        if not _blocked(step, finished, now, previous, nominal_free):
                            waits[code] = blocked
                continue
            pending.remove(code)
            starts[code] = now
            free -= step["staff"]
            running[code] = now + step["duration_min"] * MINUTE
            heappush(events, (running[code], 0, code, 0))
    activities = []
    for code, step in sorted(steps.items()):
        staff = step["staff"]
        status = "completed" if code in finished else "incomplete" if code in running else "not_started"
        cause = causes.get(code)
        if code in pending:
            cause = _blocked(step, finished, stop, available, free) or "horizon"
            if cause == "earliest_start" and causes.get(code) == "delay_activity":
                cause = "delay_activity"
        elif code in running and cause is None:
            cause = "horizon"
        elif not cause and starts[code] > planned[code][0]:
            cause = "predecessor_delay"
        elapsed = ends.get(code, stop) - starts[code] if code in starts else 0
        activities.append(
            dict(
                activity_code=code,
                status=status,
                start_xt=starts.get(code),
                end_xt=ends.get(code),
                planned_start_xt=planned[code][0],
                planned_end_xt=planned[code][1],
                staff=staff,
                staff_min=elapsed * staff // MINUTE,
                delay_cause=f"temporary:{waits[code]}" if code in waits else cause,
            )
        )
    effort = sum(row["staff_min"] for row in activities)
    completion = max(ends.values()) if len(finished) == len(steps) else None
    needed = set(c["completion"])
    reasons = []
    if (c.get("max_staff_min") is not None and effort > c["max_staff_min"]) or any(
        a["status"] == "not_started"
        and (a["delay_cause"] == "staff" or a["delay_cause"].startswith(("unavailable:", "temporary:")))
        for a in activities
    ):
        reasons.append("insufficient_resources")
    if not needed <= finished:
        reasons.append("incomplete_activity")
    if any(ends[code] > c["deadline_xt"] for code in needed & finished):
        reasons.append("timing")
    result = dict(
        activities=activities,
        staff_min=effort,
        completion_xt=completion,
        objective_met=not reasons,
        failure_reasons=reasons,
    )
    return {**result, "result_sha256": checksum(result)}


def speed_ratio(represented_ms, elapsed_us):
    return represented_ms * 1000 / max(elapsed_us, 1)
