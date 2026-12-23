"""Exercise the browser entry point and local RPC with a fresh project."""

from http.client import HTTPConnection
from html.parser import HTMLParser
import json
import os
from tempfile import TemporaryDirectory
from threading import Thread
from unittest import TestCase
from unittest.mock import patch

from kifora import AgentServer


class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag in {"link", "script"}:
            values = dict(attrs)
            self.links.append(values.get("src") or values["href"])


class TestLocalAgent(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = AgentServer()
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def request(self, path, payload=None, headers=None):
        client = HTTPConnection(*self.server.server_address, timeout=5)
        try:
            client.request(
                "GET" if payload is None else "POST", path,
                None if payload is None else json.dumps(payload), headers or {}
            )
            response = client.getresponse()
            return response.status, response.read()
        finally:
            client.close()

    def test_assets_and_exclusions(self):
        status, page = self.request("/")
        self.assertEqual(status, 200)
        assets = Assets()
        assets.feed(page.decode())
        self.assertIn("/start.js", assets.links)
        for link in assets.links:
            self.assertEqual(self.request(link)[0], 200)
        for path in ("/research/vault.py", "/kifora.py", "/api/runs", "/.git/config"):
            self.assertEqual(self.request(path)[0], 404)

    def test_fresh_agent(self):
        headers = {"Content-Type": "application/json", "X-KIFORA-Research": "5.1"}
        with TemporaryDirectory() as work, patch.dict(os.environ, KIFORA_HOME=work):
            payload = {"project": "default", "op": "overview"}
            status, body = self.request("/api/research", payload, headers)
            self.assertEqual(status, 200)
            result = json.loads(body)
            for k in ("files", "history", "notes", "projects"):
                self.assertEqual(result[k], [])
            self.assertEqual(self.request("/api/research", payload)[0], 403)
            headers["Origin"] = "https://example.org"
            self.assertEqual(self.request("/api/research", payload, headers)[0], 403)
