"""Local-only review persistence and concurrent decision tests."""

import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from tempfile import TemporaryDirectory
from threading import Barrier
from unittest import TestCase
from unittest.mock import patch

from research import ledger52, vault


class ReviewLedger(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, KIFORA_HOME=folder.name)
        env.start()
        self.addCleanup(env.stop)
        self.snapshot = {
            "cutoff": 2,
            "title": "历史记录 / Archived records",
            "case": {"title": ["案例", "Case"], "values": [0.2, None, 1, False]},
            "report": {"en": "Recorded", "zh": "记录"},
        }

    def rpc(self, op, project="A", **kwargs):
        return ledger52.handle(vault, dict(op="o_" + op, project=project, **kwargs))

    def test_roundtrip_digest_and_parent(self):
        self.assertEqual(self.rpc("list")["items"], [])
        item = self.rpc("save", snapshot=self.snapshot)["item"]
        self.assertEqual(self.rpc("get", id=item["id"])["item"], item)
        self.assertEqual(item["snapshot"], self.snapshot)
        self.assertEqual(item["status"], "pending")
        self.assertIsNone(item["decision"])
        raw = json.dumps(self.snapshot, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        self.assertEqual(item["digest"], hashlib.sha256(raw.encode()).hexdigest())
        self.assertIn("A", vault.overview("A")["projects"])
        decided = self.rpc("decide", id=item["id"], status="accepted", reason="Reviewed 条件")[
            "item"
        ]
        self.assertEqual(decided["digest"], item["digest"])
        self.assertEqual(decided["decision"]["status"], "accepted")
        self.assertEqual(decided["decision"]["reason"], "Reviewed 条件")
        self.assertTrue(decided["decision"]["created"].endswith("Z"))
        self.assertIn(item["id"], vault.overview("A")["notes"][0]["body"])
        child = self.rpc("save", snapshot=dict(self.snapshot, cutoff=3), parent=item["id"])["item"]
        self.assertEqual(child["parent"], item["id"])
        self.assertEqual(child["status"], "pending")
        self.assertIsNone(child["decision"])
        self.assertEqual(self.rpc("get", id=item["id"])["item"], decided)
        summaries = self.rpc("list")["items"]
        self.assertEqual([x["cutoff"] for x in summaries], [3, 2])
        self.assertEqual([x["status"] for x in summaries], ["pending", "accepted"])
        self.assertNotIn("snapshot", summaries[0])
        self.assertEqual(len(vault.overview("A")["notes"]), 2)

    def test_isolation_and_name_reuse(self):
        ident = self.rpc("save", snapshot=self.snapshot)["item"]["id"]
        self.assertEqual(self.rpc("list", "B")["items"], [])
        self.rpc("save", "B", snapshot=self.snapshot)
        for op, args in (
            ("get", {"id": ident}),
            ("decide", {"id": ident, "status": "accepted", "reason": "test"}),
            ("save", {"snapshot": self.snapshot, "parent": ident}),
        ):
            with self.assertRaisesRegex(ValueError, "missing_version"):
                self.rpc(op, "B", **args)
        self.assertEqual(len(self.rpc("list", "B")["items"]), 1)
        self.assertEqual(self.rpc("get", id=ident)["item"]["status"], "pending")
        with vault.db() as c:
            c.execute("DELETE FROM notes WHERE project='A'")
        self.assertEqual(self.rpc("list")["items"], [])
        self.rpc("save", snapshot=self.snapshot)
        with self.assertRaisesRegex(ValueError, "missing_version"):
            self.rpc("get", id=ident)
        self.assertEqual(len(self.rpc("list")["items"]), 1)

    def test_rejects_bad_snapshots_and_decisions(self):
        for bad in (
            None,
            [],
            {},
            {"cutoff": True},
            {"cutoff": 0},
            {"cutoff": -1},
            {"case": None},
            {"report": []},
            {"title": ""},
            {"report": {"x": float("inf")}},
        ):
            snap = dict(self.snapshot, **bad) if isinstance(bad, dict) and bad else bad
            with self.assertRaises(ValueError):
                self.rpc("save", snapshot=snap)
        with self.assertRaisesRegex(ValueError, "snapshot_too_large"):
            self.rpc("save", snapshot=dict(self.snapshot, extra="文" * 700_000))
        self.assertEqual(vault.overview("A")["notes"], [])
        ident = self.rpc("save", snapshot=self.snapshot)["item"]["id"]
        for status, reason in (
            ("noop", "bad"),
            ("pending", "pending"),
            ("accepted", "   "),
        ):
            with self.assertRaises(ValueError):
                self.rpc("decide", id=ident, status=status, reason=reason)
        self.assertEqual(self.rpc("list")["items"][0]["status"], "pending")
        self.assertEqual(len(vault.overview("A")["notes"]), 1)

    def test_corrupted_body_rejected(self):
        ident = self.rpc("save", snapshot=self.snapshot)["item"]["id"]
        with vault.db() as c:
            c.execute("UPDATE objective_versions SET body='{}' WHERE id=?", (ident,))
        for op in ("get", "decide"):
            with self.assertRaisesRegex(ValueError, "invalid_digest"):
                self.rpc(op, id=ident, status="accepted", reason="Test")

    def test_decision_rolls_back_if_note_fails(self):
        ident = self.rpc("save", snapshot=self.snapshot)["item"]["id"]
        with (
            patch.object(ledger52, "_note", side_effect=ValueError("test")),
            self.assertRaisesRegex(ValueError, "test"),
        ):
            self.rpc("decide", id=ident, status="accepted", reason="Test")
        self.assertEqual(self.rpc("get", id=ident)["item"]["status"], "pending")
        self.assertEqual(len(vault.overview("A")["notes"]), 1)

    def test_simultaneous_first_save_and_decision(self):
        gate = Barrier(4)

        def save(_):
            gate.wait(timeout=10)
            return self.rpc("save", snapshot=self.snapshot)["item"]["id"]

        def decide(status):
            gate.wait(timeout=10)
            try:
                return self.rpc("decide", status=status, id=ident, reason="Checked")["item"][
                    "status"
                ]
            except ValueError as exc:
                return str(exc)

        with ThreadPoolExecutor(max_workers=4) as pool:
            ids = list(pool.map(save, range(4)))
            self.assertEqual(len(set(ids)), 4)
            self.assertEqual(len(vault.overview("A")["notes"]), 1)
            ident = ids[0]
            results = list(pool.map(decide, ["rejected", "accepted"] * 2))
        self.assertEqual(results.count("already_decided"), 3)
        self.assertEqual(len(vault.overview("A")["notes"]), 2)
        final = self.rpc("get", id=ident)["item"]["status"]
        self.assertIn(final, ("accepted", "rejected"))
        self.assertIn(final, results)
