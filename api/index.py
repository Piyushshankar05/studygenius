"""Vercel Python serverless entrypoint exporting the Starlette ASGI app."""

from pathlib import Path
import sys

ROOT = str(Path(__file__).resolve().parent.parent)
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from server import app  # noqa: E402, F401
