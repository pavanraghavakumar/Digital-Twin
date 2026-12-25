import argparse
import asyncio
import os
from pathlib import Path

import uvicorn

from aimi.app import create_app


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
    config = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=args.port,
        access_log=False,
        log_level="warning",
        proxy_headers=False,
        server_header=False,
        timeout_graceful_shutdown=5,
    )
    server = uvicorn.Server(config)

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
