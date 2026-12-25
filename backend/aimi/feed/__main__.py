"""Authenticate over loopback, renew on expiry and observe only assigned work."""

import argparse
import json
import os
import time
from pathlib import Path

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
        timeout=2,
        trust_env=False,
        follow_redirects=False,
        headers={"Authorization": "Bearer " + token},
    ) as client:
        while not args.stop_file.exists():
            try:
                csrf, _ = poll(client, credentials, csrf)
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
            time.sleep(1)
        if csrf:
            try:
                client.post("auth/logout", headers={"X-CSRF-Token": csrf})
            except httpx.HTTPError:
                pass  # An unavailable server still enforces the idle and absolute limits.
    return 0


if __name__ == "__main__":
    raise SystemExit(run())
