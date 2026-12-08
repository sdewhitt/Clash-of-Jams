"""Request timing for story #68: every page and button should respond quickly.

TimingMiddleware measures how long the API takes to start answering each HTTP request and
reports it two ways:

- a `Server-Timing: app;dur=<ms>` response header, which the browser's Network panel shows
  next to each request, so a slow interaction can be traced to the call behind it;
- a warning log line for any request slower than SLOW_REQUEST_MS (the story's 500 ms budget).

It is plain ASGI rather than BaseHTTPMiddleware so the cost is one perf_counter() call on the
way in and one on the way out. WebSocket and lifespan traffic passes straight through.
"""

import logging
from time import perf_counter

from starlette.types import ASGIApp, Message, Receive, Scope, Send

SLOW_REQUEST_MS = 500.0

logger = logging.getLogger("app.timing")


class TimingMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        start = perf_counter()

        async def send_with_timing(message: Message) -> None:
            if message["type"] == "http.response.start":
                elapsed_ms = (perf_counter() - start) * 1000
                headers = list(message.get("headers", []))
                headers.append((b"server-timing", f"app;dur={elapsed_ms:.1f}".encode()))
                message = {**message, "headers": headers}
                if elapsed_ms > SLOW_REQUEST_MS:
                    logger.warning(
                        "Slow request: %s %s took %.0f ms",
                        scope["method"],
                        scope["path"],
                        elapsed_ms,
                    )
            await send(message)

        await self.app(scope, receive, send_with_timing)
