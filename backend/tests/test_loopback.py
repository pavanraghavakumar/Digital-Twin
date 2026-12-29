"""Check connection reuse across the actual five-second story refresh boundary."""

import select
import socket
import time
from contextlib import closing
from http.client import HTTPConnection
from threading import Thread

import uvicorn

from aimi.app import create_app
from aimi.cli.server import loopback_config
from aimi.core.db import initialize


def test_idle_transport_survives_story_refresh_but_does_not_grant_access(tmp_path):
    path = tmp_path / "test.sqlite"
    initialize(path).close()
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        config = loopback_config(create_app(path), listener.getsockname()[1])
        assert config.host == "127.0.0.1" and not config.proxy_headers and not config.server_header
        server = uvicorn.Server(config)
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 20
            while not server.started:
                assert thread.is_alive() and time.monotonic() < deadline
                time.sleep(0.025)
            with closing(HTTPConnection(config.host, config.port, timeout=10)) as client:
                client.request("GET", "/api/v1/health")
                health = client.getresponse()
                health.read()
                assert health.status == 200 and not health.will_close
                connection = client.sock
                # No reconnecting HTTP library here. A readable idle socket
                # before our next request means a premature close or reset.
                assert not select.select([connection], [], [], 5.25)[0], "Socket closed at refresh boundary"
                client.request("GET", "/api/v1/dt/exercises/EX-LANTERN-01/scenes/lantern-basin/stories")
                protected = client.getresponse()
                body = protected.read()
                assert protected.status == 401 and b"story_a" not in body
                assert client.sock is connection
        finally:
            server.should_exit = True
            thread.join(10)
            assert not thread.is_alive()
