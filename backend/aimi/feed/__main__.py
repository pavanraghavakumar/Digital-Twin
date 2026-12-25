"""Authenticate over loopback, renew on expiry and observe only assigned work."""

import argparse
import hashlib
import json
import os
import time
from pathlib import Path
from uuid import uuid4

import httpx


def sign_in(client: httpx.Client, credentials: dict[str, str]) -> str:
    challenge = client.get("auth/bootstrap").raise_for_status().json()
    result = (
        client.post("auth/login", json=credentials, headers={"X-CSRF-Token": challenge["csrf_token"]})
        .raise_for_status()
        .json()
    )
    if result["must_change_password"]:
        raise ValueError("Unattended sign-in unavailable.")
    return result["csrf_token"]


def poll(client: httpx.Client, credentials: dict[str, str], csrf: str | None) -> tuple[str, str]:
    if not csrf:
        csrf = sign_in(client, credentials)
    response = client.get("internal/feed/heartbeat")
    if response.status_code == 401:
        csrf = sign_in(client, credentials)
        response = client.get("internal/feed/heartbeat")
    intent = response.raise_for_status().json()["intent"]
    if intent not in {"paused", "running"}:
        raise ValueError("Unexpected feed state.")
    return csrf, intent


def checksum(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    ).hexdigest()


def transfer(client, csrf, assignment):
    base = "dt/exercises/" + assignment["id"] + "/"
    generation = assignment["generation"]

    def send(route, payload, key):
        headers = {"X-Generation": generation, "X-CSRF-Token": csrf, "Idempotency-Key": key}
        return client.post(base + route, json=payload, headers=headers).raise_for_status().json()

    batch = send("feed/next", {}, str(uuid4()))
    if batch["state"] == "confirmed":
        return batch["receipt"]
    manifest = batch["manifest"]
    bid = batch["id"]
    route = "feed/batches/" + bid + "/"
    proof = {k: batch[k] for k in ("attempt", "lease_token", "digest")}
    # A replacement lease may resume an existing immutable part. Include its
    # fingerprint in retry keys so an expired proof is never replayed.
    prefix = bid + "-" + checksum(proof)[:16]
    try:
        valid = (
            manifest["generation"] == generation
            and checksum(manifest) == batch["digest"]
            and manifest["event_ids"] == [r["source"] + "/" + r["external_ref"] for r in manifest["reports"]]
        )
    except KeyError, ValueError, TypeError:
        valid = False
    if not valid:
        send(
            route + "cancel",
            {**proof, "reason": "The reservation does not match the assignment."},
            prefix + "-cancel",
        )
        raise ValueError("The reservation does not match the assignment.")
    try:
        for n in batch["missing_parts"]:
            size = manifest["part_size"]
            span = slice((n - 1) * size, n * size)
            rows = manifest["reports"][span]
            send(
                "reports",
                {
                    **proof,
                    "batch_id": bid,
                    "reports": rows,
                    "part_no": n,
                    "event_ids": manifest["event_ids"][span],
                    "checksum": checksum(rows),
                },
                prefix + "-part-" + str(n),
            )
        return send(route + "confirm", proof, prefix + "-confirm")
    except httpx.TransportError:
        current = (
            client.get(base + route.rstrip("/"), headers={"X-Generation": generation})
            .raise_for_status()
            .json()
        )
        return current["receipt"]  # Missing parts are rediscovered on the next cycle.
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (409, 422) and exc.response.json().get("code") in (
            "SCENARIO_CHANGED",
            "PART_MISMATCH",
            "INVALID_MANIFEST",
            "VALIDATION_FAILED",
        ):
            send(
                route + "cancel",
                {**proof, "reason": "Pinned scenario or staged content failed validation."},
                prefix + "-cancel",
            )
        raise


def step(client, credentials, csrf=None):
    csrf, _ = poll(client, credentials, csrf)
    reply = client.get("dt/feed/assignments")
    if reply.status_code == 401:
        csrf = sign_in(client, credentials)
        reply = client.get("dt/feed/assignments")
    for item in reply.raise_for_status().json()["items"]:
        try:
            transfer(client, csrf, item)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 401:
                csrf = sign_in(client, credentials)
        except httpx.TransportError, ValueError, KeyError, TypeError:
            # A blocked or unavailable assignment must not stop other feeds.
            continue
    return csrf


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--credentials", required=True, type=Path)
    parser.add_argument("--stop-file", required=True, type=Path)
    args = parser.parse_args()
    token = os.environ.pop("AIMI_FEED_TOKEN")
    try:
        credentials = json.loads(args.credentials.read_text(encoding="utf8"))
        if set(credentials) != {"username", "password"}:
            return 1
    except OSError, TypeError, ValueError:
        return 1
    csrf = None
    with httpx.Client(
        base_url=f"http://127.0.0.1:{args.port}/api/v1/",
        timeout=10,
        trust_env=False,
        follow_redirects=False,
        headers={"Authorization": "Bearer " + token},
    ) as client:
        while not args.stop_file.exists():
            due = time.monotonic() + 3
            try:
                csrf = step(client, credentials, csrf)
            except httpx.HTTPStatusError as exc:
                response = exc.response
                delay = response.headers.get("Retry-After", "")
                if response.status_code in (401, 429) and delay.isdecimal() and len(delay) <= 3:
                    # Disabled and temporarily locked identities stay offline. Reauthenticate
                    # with a new challenge after the server's delay, without blocking shutdown.
                    csrf = None
                    retry_at = time.monotonic() + max(1, int(delay))
                    while not args.stop_file.exists() and time.monotonic() < retry_at:
                        time.sleep(0.25)
                    continue
                if response.status_code < 500:
                    return 1
            except KeyError, TypeError, ValueError:
                return 1
            except httpx.HTTPError:
                pass  # Reconnect only to the original loopback endpoint.
            while not args.stop_file.exists() and time.monotonic() < due:
                time.sleep(min(0.1, max(0, due - time.monotonic())))
        if csrf:
            try:
                client.post("auth/logout", headers={"X-CSRF-Token": csrf})
            except httpx.HTTPError:
                pass  # An unavailable server still enforces the idle and absolute limits.
    return 0


if __name__ == "__main__":
    raise SystemExit(run())
