from unittest import TestCase
from unittest.mock import patch
from tempfile import TemporaryDirectory
import base64, os, io
from research import agent, index, vault, interpreter, reading


class EvidenceTests(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, KIFORA_HOME=folder.name)
        env.start()
        self.addCleanup(env.stop)

    def test_metadata_only_and_followup(self):
        calls = []

        def fixture(src, q, n):
            calls.append((src, q))
            return [
                dict(
                    source=src,
                    kind="article",
                    url="https://doi.org/10.0000/foo",
                    doi="10.0000/foo",
                    pmid="123",
                    pmcid="PMC123",
                    text="title",
                    title="paper",
                    status="",
                    license="",
                )
            ]

        with patch("research.literature.search", fixture):
            data = dict(
                mode="agent",
                question="private project 123",
                project="X",
                terms="test literature",
                sources=["pubmed", "crossref", "pmc"],
            )
            r = agent.run(data)
            self.assertEqual(len(r["refs"]), 1)
            self.assertEqual(len(r["refs"][0]["via"]), 3)
            self.assertCountEqual(
                calls,
                [("pubmed", "test literature"), ("crossref", "10.0000/foo"), ("pmc", "PMC123")],
            )
            second = agent.run(data)
            self.assertEqual(len(calls), 3)
            self.assertTrue(all(c["state"] == "cached" for c in second["calls"]))
            self.assertEqual(second["comparison"]["previous"], r["id"])

    def test_corruption_and_private_fields(self):
        with patch("research.agent.gather", side_effect=AssertionError("no external calls")):
            for q in ["PV99 study", "user@example.org", "BP9 data", "/Users/tmp", "token=123"]:
                with self.assertRaises(ValueError):
                    agent.run(dict(question="test", terms=q, project="X", sources=["pubmed"]))

    def test_cache_has_explicit_stale_state(self):
        a, b, _, _ = vault.cached("test", "keyword", 1, lambda *a: ["sample"])
        self.assertEqual((a, b), (["sample"], "live"))

        def fail(*args):
            raise RuntimeError("HTTP 429")

        self.assertEqual(
            vault.cached("test", "keyword", 1, fail, True)[1::2], ("stale", "rate_limit")
        )
        self.assertEqual(vault.cached("test", "unseen", 1, fail)[1], "failed")

    def test_isolated_projects_and_conflicts(self):
        body = "claim,condition,unit,source,value\nTest,AAA,u,X,3.0\nTest,AAA,u,X,3\nTest,AAA,u,Y,2\nTest,BBB,u,X,2\n"

        def add(d):
            return index.ingest("A", "test.csv", base64.b64encode(d.encode()))

        self.assertFalse(add(body)["existing"])
        self.assertTrue(add(body)["existing"])
        self.assertEqual(agent.run(dict(question="Test", project="A"))["facts"], [])
        add(body + "Test,AAA,u,X,12\n")
        result = agent.run(dict(question="Test", project="A"))
        self.assertEqual([f["level"] for f in result["facts"]], ["conflict"])
        self.assertEqual(index.lookup("B", "Test")[0], [])
        vault.remember("A", result["id"], "lab check")
        self.assertFalse(vault.overview("B")["notes"])
        with self.assertRaises(ValueError):
            vault.get_report("B", result["id"])
        self.assertEqual(vault.get_report("A", result["id"])["memory"], [])
        resumed = agent.run(dict(question="last review", project="A"))
        self.assertEqual(resumed["memory"][0]["body"], "lab check")

    def test_local_files(self):
        from openpyxl import Workbook
        import docx
        from pypdf import PdfWriter

        f = io.BytesIO()
        d = docx.Document()
        d.add_paragraph("reliability")
        d.save(f)
        self.assertEqual(list(index.segments("paper.docx", f.getvalue()))[0][1], "reliability")
        f = io.BytesIO()
        wb = Workbook()
        wb.active.append(["Measured", "Control"])
        wb.save(f)
        self.assertEqual(
            list(index.segments("data.xlsx", f.getvalue()))[0][1], "Measured | Control"
        )
        f = io.BytesIO()
        w = PdfWriter()
        w.add_blank_page(150, 150)
        w.write(f)
        with self.assertRaisesRegex(ValueError, "no_text"):
            index.ingest("X", "paper.pdf", base64.b64encode(f.getvalue()))

    def test_licensing(self):
        self.assertTrue(reading.permitted("https://creativecommons.org/licenses/by/4.0/"))
        self.assertFalse(reading.permitted("https://creativecommons.org/licenses/by-nc/4.0/"))
        self.assertFalse(reading.permitted(""))

    def test_public_suggestions_and_explicit_comparisons(self):
        self.assertEqual(interpreter.suggest("帮我查一下乳糖酶")["enzyme"], "lactase")
        self.assertEqual(agent.revise_plan("activity vs Q30", "activity"), "association")
        self.assertEqual(agent.revise_plan("复核历史参照", "activity"), "controls")
