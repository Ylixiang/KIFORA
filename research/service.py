"""Same-origin RPC for the local-only knowledge library and research assistant."""

import os, threading, time
from concurrent.futures import ThreadPoolExecutor
from . import agent, vault, index


class Service:
    def __init__(self):
        self.pool = ThreadPoolExecutor(max_workers=2)
        self.lock = threading.Lock()
        self.pending = {}

    def submit(self, p, data):
        with self.lock:
            self.pending = {
                k: v
                for k, v in self.pending.items()
                if not v["future"].done() or time.monotonic() - v["time"] < 900
            }
            if len([j for j in self.pending.values() if not j["future"].done()]) >= 4:
                raise ValueError("busy")
            key = vault.token()
            state = {"time": time.monotonic(), "step": "queue", "project": p}
            self.pending[key] = state
            if data["op"] == "upload":
                state["step"] = "index"
                state["future"] = self.pool.submit(
                    index.ingest, p, data["name"], data["blob"]
                )
            else:
                state["future"] = self.pool.submit(
                    agent.run, data, lambda step: state.update(step=step)
                )
        return dict(ticket=key)

    def handle(self, data):
        if not isinstance(data, dict):
            raise ValueError("invalid_field")
        p = vault.project(data.get("project", ""))
        op = data.get("op")
        if op in ("o_list", "o_get", "o_save", "o_decide"):
            from . import ledger52

            return ledger52.handle(vault, data)
        if op == "overview":
            out = vault.overview(p, vault.clean(data.get("query", ""), 160, True))
            return dict(
                **out,
                available=dict(
                    planner=agent.planner_installed(),
                    semantic=(vault.home() / "minilm/model_quantized.onnx").exists(),
                    brenda=bool(
                        os.getenv("BRENDA_EMAIL") and os.getenv("BRENDA_PASSWORD")
                    ),
                    openalex=bool(os.getenv("OPENALEX_API_KEY")),
                ),
            )
        if op == "suggest":
            return agent.interpreter.suggest(vault.clean(data["question"], 1200))
        if op == "note":
            return vault.remember(p, data.get("id", ""), data["body"])
        if op == "get":
            return vault.get_report(p, data["id"])
        if op in ("run", "upload"):
            return self.submit(p, data)
        if op == "status":
            with self.lock:
                j = self.pending.get(data["ticket"])
            if not j or j["project"] != p:
                raise ValueError("missing_report")
            if not j["future"].done():
                return dict(done=False, step=j["step"])
            return dict(done=True, result=j["future"].result())
        raise ValueError("invalid_op")

    def close(self):
        self.pool.shutdown(wait=True, cancel_futures=True)
