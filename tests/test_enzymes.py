"""Deterministic provider tests. No credentials or external calls required."""

import json
import os
from unittest import TestCase
from unittest.mock import patch
from xml.etree import ElementTree as ET

from research import enzymes as api


class EnzymeTests(TestCase):
    @patch.object(api, "_fetch", side_effect=AssertionError("unexpected network call"))
    def test_explicit_local_snapshot(self, fetch):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        with TemporaryDirectory() as tmp, patch.object(api, "EC_SNAPSHOT", Path(tmp) / "ec.tsv"):
            self.assertEqual(api.offline_ec("lactase"), [])
            api.EC_SNAPSHOT.write_text(
                "test\n2.7.7.7\tDNA-directed DNA polymerase\n"
                "2.7.1.1\thexokinase\n3.2.1.108\tlactase\n", encoding="utf-8"
            )
            self.check_index_entries(fetch)

    def check_index_entries(self, fetch):
        a = api.offline_ec("EC: 2.7.7.7")
        self.assertEqual(len(a), 1)
        self.assertIn("DNA-directed DNA polymerase", a[0]["text"])
        self.assertTrue(a[0]["release"])
        self.assertEqual(a[0]["source"], "ec_local")
        self.assertEqual(api.offline_ec("乳糖酶")[0]["ec"], "3.2.1.108")
        self.assertEqual(len(api.offline_ec("2.7", 2)), 2)
        fetch.assert_not_called()

    @patch.object(api, "_fetch")
    def test_expasy_record_and_search(self, fetch):
        fetch.return_value = (
            "ID   3.2.1.108\nDE   lactase.\nAN   lactase-phlorizin hydrolase.\n//",
            "",
        )
        card = api.search("ec", "3.2.1.108")[0]
        self.assertEqual(card["title"], "EC 3.2.1.108 · lactase")
        self.assertTrue(card["url"].endswith("/EC/3.2.1.108"))
        self.assertEqual(card["source"], "ec")
        fetch.return_value = (
            'Release of 04-Nov-26 <td><a href= "/EC/3.2.1.23">3.2.1.23</a></td><td><pre>DE   beta-galactosidase.\nAN   lactase.</pre></td><td><a href= "/EC/3.2.1.108">3.2.1.108</a></td><td><pre>DE   lactase.</pre></td>',
            "",
        )
        self.assertEqual(api.search("ec", "lactase", 1)[0]["ec"], "3.2.1.108")
        fetch.return_value = ("No ENZYME entry was found with name containing ...", "")
        self.assertEqual(api.search("ec", "absent"), [])
        api.search("ec", "dehydrogenase (NADP(+))")
        self.assertIn(r"\+", fetch.call_args.kwargs["params"]["query"])
        fetch.return_value = ("bad", "")
        with self.assertRaisesRegex(RuntimeError, "ec_invalid_response"):
            api.search("ec", "lactase")

    @patch.object(api, "_fetch")
    def test_uniprot_scoped_metadata(self, fetch):
        raw = {
            "results": [
                {
                    "primaryAccession": "P09884",
                    "uniProtkbId": "DPOLA_HUMAN",
                    "proteinDescription": {
                        "recommendedName": {
                            "fullName": {"value": "DNA polymerase"},
                            "ecNumbers": [{"value": "2.7.7.7"}],
                        }
                    },
                    "organism": {"scientificName": "Homo sapiens"},
                    "comments": [
                        {
                            "commentType": "FUNCTION",
                            "texts": [
                                {
                                    "value": "test annotation",
                                    "evidences": [
                                        {
                                            "source": "PubMed",
                                            "id": "1234",
                                            "evidenceCode": "ECO:0000269",
                                        }
                                    ],
                                }
                            ],
                        }
                    ],
                    "sequence": {"value": "excluded-input"},
                }
            ]
        }
        fetch.return_value = (json.dumps(raw), "release")
        card = api.search("uniprot", "EC 2.7.7.7", 1)[0]
        params = fetch.call_args.kwargs["params"]
        self.assertIn("ec:2.7.7.7", params["query"])
        self.assertIn("reviewed:true", params["query"])
        self.assertNotIn("sequence", params["fields"])
        self.assertNotIn("excluded-input", str(card))
        self.assertIn("ECO:0000269", card["evidence"])
        self.assertEqual(card["linked_pmids"], "1234")
        self.assertEqual(card["pmid"], "")
        self.assertTrue(all(isinstance(x, str) for x in card.values()))
        self.assertEqual(api.search("uniprot", "P09884", 1)[0]["ec"], "2.7.7.7")
        self.assertEqual(api.search("uniprot", "DNA聚合酶", 1)[0]["release"], "release")
        self.assertIn('protein_name:"DNA polymerase"', fetch.call_args.kwargs["params"]["query"])

    @patch.object(api, "_fetch", side_effect=RuntimeError("enzyme_timeout"))
    def test_live_error_never_substitutes_local(self, fetch):
        for source in ["uniprot", "ec"]:
            with self.assertRaisesRegex(RuntimeError, "enzyme_timeout"):
                api.search(source, "2.7.7.7")

    @patch.object(api, "_fetch")
    def test_missing_auth_and_query_guard(self, fetch):
        with (
            patch.dict(os.environ, {}, clear=True),
            self.assertRaisesRegex(RuntimeError, "brenda_credentials_required"),
        ):
            api.search("brenda", "2.7.7.7")
        for q in ["", '""', "one OR (reviewed:false)", "https://other.invalid/", "0" * 141]:
            with self.assertRaises(ValueError):
                api.search("uniprot", q)
        fetch.assert_not_called()

    @patch.object(api, "_brenda_next", 0.0)
    @patch.object(api, "_fetch")
    def test_brenda_contract_and_sanitized_errors(self, fetch):
        response = f'<S:Envelope xmlns:S="{api.SOAP}"><S:Body><n:getRecommendedNameResponse xmlns:n="ws.brenda"><return><item><ecNumber>3.2.1.108</ecNumber><recommendedName>lactase</recommendedName></item></return></n:getRecommendedNameResponse></S:Body></S:Envelope>'
        fetch.return_value = (response, "")
        with patch.dict(
            os.environ,
            {"BRENDA_EMAIL": "not-a-user@example.invalid", "BRENDA_PASSWORD": "fake-surrogate"},
        ):
            result = api.search("brenda", "EC 3.2.1.108")
        self.assertEqual(result[0]["title"], "EC 3.2.1.108 · lactase")
        self.assertEqual(fetch.call_args.args[0], api.BRENDA)
        soap = fetch.call_args.kwargs["soap"]
        self.assertNotIn(b"fake-surrogate", soap)
        body = ET.fromstring(soap).find("{" + api.SOAP + "}Body")
        self.assertEqual(body[0].tag, "{ws.brenda}getRecommendedName")
        self.assertEqual(body[0].findtext("ecNumber"), "ecNumber*3.2.1.108")
        for page in [
            response.replace("3.2.1.108", "1.1.1.1"),
            "<!DOCTYPE user>",
            f'<s:Envelope xmlns:s="{api.SOAP}"><s:Body><s:Fault><message>private details</message></s:Fault></s:Body></s:Envelope>',
        ]:
            with self.assertRaises(RuntimeError) as err:
                api._parse_soap(page, "3.2.1.108", 1)
            self.assertNotIn("private details", str(err.exception))

    @patch.object(api.requests, "Session")
    def test_network_envelope(self, session):
        req = session.return_value.__enter__.return_value.request
        response = req.return_value.__enter__.return_value
        response.status_code = 302
        with self.assertRaisesRegex(RuntimeError, "enzyme_http_302"):
            api.search("ec", "lactase")
        self.assertFalse(req.call_args.kwargs["allow_redirects"])
        response.status_code = 200
        response.iter_content.return_value = [b" " * 2_000_001]
        with self.assertRaisesRegex(RuntimeError, "enzyme_response_too_large"):
            api.search("uniprot", "lactase")
        req.side_effect = api.requests.Timeout("private details")
        with self.assertRaisesRegex(RuntimeError, "^enzyme_timeout$"):
            api.search("uniprot", "lactase")
