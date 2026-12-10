"""Story #68: the request timer must measure accurately and add next to no cost."""

import asyncio
import logging
import re
import time
from time import perf_counter

from fastapi import FastAPI, WebSocket
from fastapi.testclient import TestClient

from app import timing
from app.timing import TimingMiddleware


def _timed_app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(TimingMiddleware)

    @app.get("/sleep/{ms}")
    def sleep(ms: int) -> dict:
        time.sleep(ms / 1000)
        return {"ok": True}

    @app.websocket("/ws")
    async def ws(socket: WebSocket):
        await socket.accept()
        await socket.send_text("hi")
        await socket.close()

    return app


def _duration_ms(response) -> float:
    match = re.fullmatch(r"app;dur=([\d.]+)", response.headers["server-timing"])
    assert match, response.headers["server-timing"]
    return float(match.group(1))


def test_reports_how_long_the_request_took():
    with TestClient(_timed_app()) as client:
        response = client.get("/sleep/50")

    assert response.status_code == 200
    # sleep() can overrun but never undershoots; the upper bound allows for a busy CI runner.
    assert 50 <= _duration_ms(response) < 150


def test_fast_requests_report_a_small_duration():
    with TestClient(_timed_app()) as client:
        response = client.get("/sleep/0")

    assert _duration_ms(response) < 50


def test_slow_requests_are_logged(caplog, monkeypatch):
    monkeypatch.setattr(timing, "SLOW_REQUEST_MS", 10.0)
    with caplog.at_level(logging.WARNING, logger="app.timing"), TestClient(_timed_app()) as client:
        client.get("/sleep/0")
        assert not caplog.records
        client.get("/sleep/30")

    assert len(caplog.records) == 1
    assert "GET /sleep/30" in caplog.records[0].getMessage()


def test_websockets_pass_through_untouched():
    with TestClient(_timed_app()) as client, client.websocket_connect("/ws") as socket:
        assert socket.receive_text() == "hi"


def test_adds_negligible_overhead():
    """Time the middleware itself, without HTTP or a test client in the way."""

    async def inner(scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    async def receive():
        return {"type": "http.request"}

    async def send(_message):
        return None

    scope = {"type": "http", "method": "GET", "path": "/"}
    wrapped = TimingMiddleware(inner)
    calls = 5_000

    async def run(app) -> float:
        start = perf_counter()
        for _ in range(calls):
            await app(scope, receive, send)
        return (perf_counter() - start) * 1000 / calls

    bare_ms = asyncio.run(run(inner))
    timed_ms = asyncio.run(run(wrapped))

    # Well under a millisecond per request, against a 500 ms budget.
    assert timed_ms - bare_ms < 0.2


def test_the_api_sends_server_timing(client):
    response = client.get("/health")

    assert "server-timing" in response.headers
