"""Thin compatibility entrypoint delegating to backend.server."""

from __future__ import annotations

import asyncio

from backend.server import (
    FAVICON_SVG,
    HERE,
    HOST_KEY,
    HTTP_CLIENT_KEY,
    STATIC_ROOT_FILES,
    CanvasHost,
    run_host,
)

__all__ = [
    "CanvasHost",
    "FAVICON_SVG",
    "HERE",
    "HOST_KEY",
    "HTTP_CLIENT_KEY",
    "STATIC_ROOT_FILES",
    "run_host",
]

if __name__ == "__main__":
    try:
        asyncio.run(run_host())
    except KeyboardInterrupt:
        pass
