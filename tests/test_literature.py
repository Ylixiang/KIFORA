"""Offline contract checks for bibliographic providers. No network or personal data."""

import json
import os
import unittest
from unittest.mock import MagicMock, patch

from research import literature as lit


def packet(data):
    return json.dumps(data).encode()


class PublicLiterature(unittest.TestCase):
    def test_api_contract_and_rejections(self):
        for args in (("bad", "term"), ("pubmed", ""), ("pubmed", "q", 11), ("pmc", "anything")):
            with self.assertRaises(lit.LiteratureError):
                lit.search(*args)
        with (
            patch.object(lit, "_get", return_value=b"<broken>"),
            self.assertRaisesRegex(lit.LiteratureError, "invalid response"),
        ):
            lit.search("pmc", "PMC1")
        with self.assertRaises(lit.LiteratureError):
            lit._xml(b'<!DOCTYPE x [<!ENTITY x "test">]><x>&x;</x>')

    def test_pubmed_search_fetch_and_updates(self):
        result = packet({"esearchresult": {"idlist": ["45"]}})
        xml = b"""<PubmedArticleSet><PubmedArticle><MedlineCitation>
          <PMID>45</PMID><Article><Journal><Title>Journal</Title><JournalIssue>
           <PubDate><MedlineDate>2019-2020</MedlineDate></PubDate>
           </JournalIssue></Journal><ArticleTitle>First <i>study</i>.</ArticleTitle>
          </Article><CommentsCorrectionsList><CommentsCorrections RefType="RetractionIn">
          <PMID>46</PMID></CommentsCorrections></CommentsCorrectionsList></MedlineCitation>
          <PubmedData><ArticleIdList><ArticleId IdType="doi">10.9999/TEST01</ArticleId>
           <ArticleId IdType="pmc">PMC1</ArticleId></ArticleIdList></PubmedData>
          </PubmedArticle></PubmedArticleSet>"""
        with patch.object(lit, "_get", side_effect=[result, xml]) as call:
            (row,) = lit.search("pubmed", "first study")
            self.assertEqual(call.call_args_list[1].args[1]["id"], "45")
        self.assertEqual(row["year"], "2019")
        self.assertEqual(row["title"], "First study.")
        self.assertEqual(row["doi"], "10.9999/test01")
        self.assertEqual(row["pmcid"], "PMC1")
        self.assertIn("retracted", row["status"])
        self.assertTrue(all(isinstance(x, str) for x in row.values()))

    def test_europepmc_license_and_type(self):
        obj = {"source": "PPR", "id": "PPR4", "title": "Paper", "abstractText": "Sample excerpt"}
        with patch.object(lit, "_get", return_value=packet({"resultList": {"result": [obj]}})):
            (row,) = lit.search("europepmc", "paper")
            self.assertNotIn("excerpt", row["text"])
            self.assertEqual(row["kind"], "preprint")
            self.assertEqual(row["status"], "")
        obj.update({"license": "cc by", "pmcid": "PMC9"})
        with patch.object(
            lit, "_get", return_value=packet({"resultList": {"result": [obj]}})
        ) as call:
            (row,) = lit.search("europepmc", "PMC9")
            self.assertEqual(call.call_args.args[1]["query"], "PMCID:PMC9")
            self.assertIn("excerpt", row["text"])

    def test_pmc_match_and_rights(self):
        doc = b"""<OAI-PMH xmlns="a"><GetRecord><record><metadata><article xmlns="b" article-type="review-article">
        <front><article-meta>
          <article-id pub-id-type="pmcid">PMC99</article-id>
          <title-group><article-title>Title</article-title></title-group>
          <permissions><license><license_ref>https://creativecommons.org/licenses/by/4.0/</license_ref></license></permissions>
          <abstract>Source abstract.</abstract>
        </article-meta></front></article></metadata></record></GetRecord></OAI-PMH>"""
        with patch.object(lit, "_get", return_value=doc) as call:
            (row,) = lit.search("pmc", "pmc99")
            self.assertEqual(call.call_args.args[1]["metadataPrefix"], "pmc_fm")
            self.assertEqual(row["kind"], "review")
            self.assertEqual(row["license"], "https://creativecommons.org/licenses/by/4.0/")
            with self.assertRaisesRegex(lit.LiteratureError, "mismatched PMCID"):
                lit.search("pmc", "PMC101")

    def test_crossref_update_direction_and_doi(self):
        x = {
            "title": ["Work"],
            "DOI": "10.1234/abc",
            "updated-by": [{"DOI": "10.1234/xyz", "type": "correction"}],
        }
        y = {
            "title": ["Correction"],
            "DOI": "10.1234/xyz",
            "update-to": [{"DOI": "10.1234/abc", "type": "correction"}],
        }
        with patch.object(lit, "_get", return_value=packet({"message": {"items": [x, y]}})):
            article, notice = lit.search("crossref", "Work")
            self.assertEqual(article["kind"], "article")
            self.assertEqual(notice["kind"], "notice")
            self.assertIn("updated-by correction", article["status"])
            self.assertIn("update-to correction", notice["status"])
        with patch.object(lit, "_get", return_value=packet({"message": x})):
            (row,) = lit.search("crossref", "https://doi.org/10.1234/ABC")
            self.assertEqual(row["doi"], "10.1234/abc")
            with self.assertRaises(lit.LiteratureError):
                lit.search("crossref", "10.1234/xyz")

    def test_openalex_retraction_and_ids(self):
        data = {
            "title": "Second",
            "ids": {"pmid": "https://pubmed.ncbi.nlm.nih.gov/4/"},
            "publication_year": 2020,
            "is_retracted": True,
            "doi": "https://doi.org/10.1234/abc",
        }
        with patch.object(lit, "_get", return_value=packet({"results": [data]})):
            (row,) = lit.search("openalex", "second")
            self.assertEqual(row["pmid"], "4")
            self.assertEqual(row["status"], "retracted")
            self.assertEqual(row["year"], "2020")
            self.assertEqual(row["url"], "https://doi.org/10.1234/abc")

    @patch.dict(os.environ, {"OPENALEX_API_KEY": "fake-test-token"})
    def test_network_allowlist_headers_redirect_and_no_sensitive_errors(self):
        with (
            patch.dict(lit._NEXT, dict.fromkeys(lit._NEXT, 0)),
            patch.object(lit.requests, "get") as call,
        ):
            response = call.return_value.__enter__.return_value
            response.status_code = 429
            response.headers = {"Retry-After": "2"}
            with self.assertRaisesRegex(lit.LiteratureError, "^HTTP 429$"):
                lit.search("openalex", "not-to-log")
            self.assertEqual(call.call_args.args[0], "https://api.openalex.org/works")
            self.assertNotIn("api_key", call.call_args.kwargs["params"])
            self.assertFalse(call.call_args.kwargs["allow_redirects"])
            self.assertEqual(
                call.call_args.kwargs["headers"]["Authorization"], "Bearer fake-test-token"
            )
            response.status_code = 302
            with self.assertRaisesRegex(lit.LiteratureError, "^HTTP 302$"):
                lit.search("crossref", "10.1234/foo")
            self.assertNotIn("Authorization", call.call_args.kwargs["headers"])
            call.side_effect = lit.requests.ConnectionError("fake credential leak")
            with self.assertRaisesRegex(lit.LiteratureError, "^connection error$"):
                lit.search("europepmc", "paper")

    def test_payload_cap(self):
        stub = MagicMock()
        stub.__enter__.return_value = stub
        stub.status_code = 200
        stub.iter_content.return_value = [b"abc", b"de"]
        with (
            patch.dict(lit._NEXT, {"crossref": 0}),
            patch.object(lit, "_MAX_BYTES", 4),
            patch.object(lit.requests, "get", return_value=stub),
            self.assertRaisesRegex(lit.LiteratureError, "size limit"),
        ):
            lit.search("crossref", "paper")
