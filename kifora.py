#!/usr/bin/env python3
"""KIFORA research agent. Serve the local interface and evidence API."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
import webbrowser

from research.service import Service

UI = Path(__file__).resolve().parent / "ui"
ASSETS = {
    "/": "index.html",
    **{f"/{n}.css": f"{n}.css" for n in ("style", "research", "objectives")},
    **{f"/{n}.js": f"{n}.js" for n in (
        "trends", "audit", "bench", "feedback52", "desk", "objectives", "research", "start"
    )},
}
MIME = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}
MAX_BODY = 16_100_000


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # Questions, document names and request paths stay out of request logs.
        pass

    def send(self, value, code=200, mime="application/json"):
        if not isinstance(value, bytes):
            value = json.dumps(value, ensure_ascii=False, allow_nan=False).encode()
        self.send_response(code)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; "
            "form-action 'none'",
        )
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(value)))
        self.end_headers()
        self.wfile.write(value)

    def allowed(self):
        host = f"127.0.0.1:{self.server.server_port}"
        return self.headers.get("Host") == host and self.headers.get("Origin") in (
            None, "http://" + host
        )

    def do_GET(self):
        if not self.allowed():
            return self.send({"error": "local_only"}, 403)
        path = urlsplit(self.path).path
        if path == "/favicon.ico":
            return self.send(b"", 204)
        if path not in ASSETS:
            return self.send({"error": "not_found"}, 404)
        f = UI / ASSETS[path]
        return self.send(f.read_bytes(), mime=MIME[f.suffix])

    def do_POST(self):
        if self.path != "/api/research":
            return self.send({"error": "not_found"}, 404)
        if (
            not self.allowed()
            or self.headers.get("X-KIFORA-Research") != "5.1"
            or self.headers.get_content_type() != "application/json"
        ):
            return self.send({"error": "local_only"}, 403)
        try:
            n = int(self.headers.get("Content-Length", 0))
            if not 0 < n <= MAX_BODY:
                raise ValueError("file_size")
            result = self.server.service.handle(json.loads(self.rfile.read(n)))
        except Exception as exc:
            code = str(exc) if isinstance(exc, ValueError) and re.fullmatch(
                r"[a-z_]{1,34}", str(exc)
            ) else "request_failed"
            return self.send({"error": code}, 400)
        return self.send(result)


class AgentServer(ThreadingHTTPServer):
    def __init__(self, port=0):
        super().__init__(("127.0.0.1", port), Handler)
        self.service = Service()

    def server_close(self):
        super().server_close()
        if hasattr(self, "service"):
            self.service.close()


def main():
    parser = argparse.ArgumentParser(description="KIFORA research agent")
    parser.add_argument("--port", type=int, default=0, help="Local port (default: automatic)")
    parser.add_argument("--open", action="store_true", help="Open the agent in your browser")
    args = parser.parse_args()
    with AgentServer(args.port) as http:
        url = f"http://127.0.0.1:{http.server_port}/"
        print(url, flush=True)
        if args.open:
            webbrowser.open(url)
        try:
            http.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
