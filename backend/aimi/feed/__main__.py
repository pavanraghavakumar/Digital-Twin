"""The Wave 1 adapter observes intent. Scenario publication belongs to #35–37."""

import argparse
import os
import time
from pathlib import Path

import httpx


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--stop-file", required=True, type=Path)
    args = parser.parse_args()
    token = os.environ.pop("AIMI_FEED_TOKEN")
    with httpx.Client(
        base_url=f"http://127.0.0.1:{args.port}/api/v1/",
        timeout=2,
        trust_env=False,
        follow_redirects=False,
        headers={"Authorization": "Bearer " + token},
    ) as client:
        while not args.stop_file.exists():
            try:
                response = client.get("internal/feed/heartbeat")
                if response.status_code in (401, 403):
                    return 1
                response.raise_for_status()
                if response.json().get("intent") not in {"paused", "running"}:
                    return 1
            except httpx.HTTPError:
                pass  # Reconnect only to the original loopback endpoint.
            time.sleep(1)
    return 0


if __name__ == "__main__":
    raise SystemExit(run())
