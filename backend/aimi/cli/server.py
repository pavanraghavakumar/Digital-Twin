import argparse
import asyncio
import os
from pathlib import Path

import uvicorn

from aimi.app import create_app


def loopback_config(app, port: int) -> uvicorn.Config:
    """Use the same local transport in the shipped server and browser trials."""
    return uvicorn.Config(
        app,
        host="127.0.0.1",
        port=port,
        access_log=False,
        log_level="warning",
        proxy_headers=False,
        server_header=False,
        # Story access is rechecked every five seconds. The default 5 s
        # idle expiry can race the next GET. Leave room for two intervals
        # and scheduling jitter without changing session or request expiry.
        timeout_keep_alive=12,
        timeout_graceful_shutdown=5,
    )


async def serve():
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--heartbeat", type=Path, required=True)
    parser.add_argument("--web", type=Path, required=True)
    parser.add_argument("--stop-file", type=Path, required=True)
    args = parser.parse_args()
    app = create_app(
        args.db,
        args.web,
        heartbeat=args.heartbeat,
        feed_token=os.environ.pop("AIMI_FEED_TOKEN"),
        log_dir=args.db.parent / "logs",
    )
    server = uvicorn.Server(loopback_config(app, args.port))

    async def watch():
        while not args.stop_file.exists():
            await asyncio.sleep(0.25)
        server.should_exit = True

    watcher = asyncio.create_task(watch())
    try:
        await server.serve()
    finally:
        watcher.cancel()


if __name__ == "__main__":
    asyncio.run(serve())
