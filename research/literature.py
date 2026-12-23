"""Read-only public bibliographic services. Only the explicit public query leaves this module.

PMC uses the OAI-PMH front-matter format, not a bulk or full-text download.
Absence of an update flag never establishes that a paper has not been corrected.
"""

from __future__ import annotations

import html
import json
import os
import re
import threading
import time
import xml.etree.ElementTree as ET
from urllib.parse import quote

import requests


class LiteratureError(RuntimeError):
    """Public error message. Never include a URL, query, credential or response body."""


# Hosts and paths are fixed; provider-supplied links are never followed.
_ENDPOINTS = {
    "europepmc": "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
    "pubmed": "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi",
    "efetch": "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi",
    "crossref": "https://api.crossref.org/works",
    "openalex": "https://api.openalex.org/works",
    "pmc": "https://pmc.ncbi.nlm.nih.gov/api/oai/v1/mh/",
}
_INTERVAL = {"ncbi": 0.4, "europepmc": 0.5, "crossref": 1.0, "openalex": 1.0}
_LOCKS = {k: threading.Lock() for k in _INTERVAL}
_NEXT = {k: 0.0 for k in _INTERVAL}
_MAX_BYTES = 4_000_000


def _get(api, params, doi=""):
    family = "ncbi" if api in ("pubmed", "efetch", "pmc") else api
    url = _ENDPOINTS[api]
    if doi:
        assert api in ("crossref", "openalex")
        url += ("/" if api == "crossref" else "/https://doi.org/") + quote(doi, safe="")
    headers = {"User-Agent": "KIFORA/5.1 (scholarly metadata)"}
    token = os.environ.get("OPENALEX_API_KEY", "").strip()
    if api == "openalex" and token:
        headers["Authorization"] = "Bearer " + token
    with _LOCKS[family]:
        now = time.monotonic()
        pause = _NEXT[family] - now
        if pause > 2:
            raise LiteratureError("HTTP 429")
        if pause > 0:
            time.sleep(pause)
        start = time.monotonic()
        _NEXT[family] = start + _INTERVAL[family]
        try:
            # Do not let .netrc silently attach user credentials to a literature request.
            with requests.get(
                url,
                params=params,
                headers=headers,
                auth=lambda req: req,
                timeout=(9, 12),
                allow_redirects=False,
                stream=True,
            ) as response:
                if response.status_code == 429:
                    delay = response.headers.get("Retry-After", "")
                    delay = int(delay) if re.fullmatch(r"[0-9]{1,6}", delay) else 60
                    _NEXT[family] = time.monotonic() + max(delay, 1)
                if response.status_code != 200:
                    raise LiteratureError(f"HTTP {response.status_code}")
                buf = bytearray()
                for chunk in response.iter_content(chunk_size=32768):
                    if len(buf) + len(chunk) > _MAX_BYTES:
                        raise LiteratureError("response size limit")
                    if time.monotonic() - start > 24:
                        raise LiteratureError("timeout")
                    buf.extend(chunk)
                return bytes(buf)
        except requests.Timeout:
            raise LiteratureError("timeout") from None
        except requests.RequestException:
            raise LiteratureError("connection error") from None


def _xml(payload):
    # NCBI efetch includes a public DOCTYPE. ElementTree does not fetch external
    # DTDs. Forbid internal entity declarations and non-UTF8 payloads as well.
    doc = payload.decode("utf-8-sig")
    if "\x00" in doc or "<!ENTITY" in doc:
        raise LiteratureError("invalid XML")
    root = ET.fromstring(doc)
    for node in root.iter():
        node.tag = node.tag.rsplit("}", 1)[-1]
    return root


def _clean(value, length=500):
    text = html.unescape(str(value or ""))
    return " ".join(re.sub(r"<[^>]{1,800}>", "", text).split())[:length]


def _txt(node):
    return "".join(node.itertext()).strip() if node is not None else ""


def _doi(value):
    string = re.sub(
        r"^(?:doi:\s*|https?://(?:dx\.)?doi\.org/)",
        "",
        str(value or "").strip(),
        flags=re.IGNORECASE,
    )
    if re.fullmatch(r"""10\.\d{4,9}/[^\s\x00-\x1f<>"\\]{1,300}""", string):
        return string.lower()
    return ""


def _pmid(value):
    s = str(value or "").rstrip("/").split("/")[-1]
    return s if re.fullmatch(r"[1-9][0-9]{0,10}", s) else ""


def _pmcid(value):
    s = str(value or "").strip().rstrip("/").split("/")[-1].upper()
    return s if re.fullmatch(r"PMC[1-9][0-9]{0,10}", s) else ""


def _year(value):
    match = re.search(r"\b(?:18|19|20)\d{2}\b", str(value or ""))
    return match[0] if match else ""


def _first(values):
    return (values or [""])[0]


def _row(
    source,
    title,
    *,
    doi="",
    pmid="",
    pmcid="",
    journal="",
    year="",
    kind="article",
    status="",
    terms=(),
    license_info="",
    abstract="",
    fallback_url="",
):
    title = _clean(title, 950)
    doi, pmid, pmcid = _doi(doi), _pmid(pmid), _pmcid(pmcid)
    url = fallback_url
    if doi:
        url = "https://doi.org/" + quote(doi, safe="/:();")
    if pmid and (source == "pubmed" or not url):
        url = f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/"
    if pmcid and (source == "pmc" or not url):
        url = f"https://pmc.ncbi.nlm.nih.gov/articles/{pmcid}/"
    if not url or not title:
        return None
    journal = _clean(journal, 180)
    year = _year(year)
    license_info = _clean(license_info, 220)
    keywords = list(dict.fromkeys(_clean(k, 75) for k in terms if k))[:10]
    # Avoid redistributing article bodies or arbitrary copyrighted abstracts.
    parts = [journal, year, ", ".join(keywords)]
    if license_info:
        parts.append(license_info)
    excerpt = ""
    if abstract and re.fullmatch(
        r"(?:cc[ -]?by|cc0|https?://creativecommons\.org/(?:licenses/by|publicdomain/zero)/[0-9.]+/?)",
        license_info,
        flags=re.IGNORECASE,
    ):
        excerpt = " ".join(_clean(abstract, 480).split()[:22])
        if excerpt:
            parts.append(excerpt + "…")
    return {
        "source": source,
        "title": title,
        "url": url,
        "doi": doi,
        "pmid": pmid,
        "pmcid": pmcid,
        "year": year,
        "text": " · ".join(filter(None, parts)),
        "journal": journal,
        "kind": kind,
        "status": _clean(status, 320),
        "license": license_info,
        "excerpt": excerpt,
    }


def _pubkind(pubtypes):
    names = {str(k).lower() for k in pubtypes}
    if names & {"published erratum", "retraction of publication", "expression of concern"}:
        return "notice"
    if "preprint" in names:
        return "preprint"
    if names & {"review", "systematic review", "meta-analysis"}:
        return "review"
    return "article"


def _epmc(query, limit):
    if _doi(query):
        query = 'DOI:"' + _doi(query).replace('"', "") + '"'
    elif _pmcid(query):
        query = "PMCID:" + _pmcid(query)
    elif _pmid(query):
        query = "EXT_ID:" + _pmid(query) + " AND SRC:MED"
    raw = json.loads(
        _get(
            "europepmc", {"query": query, "format": "json", "resultType": "core", "pageSize": limit}
        )
    )
    records = raw["resultList"].get("result") or []
    for doc in records:
        source, key = str(doc["source"]), str(doc["id"])
        fallback = f"https://europepmc.org/article/{quote(source, safe='')}/{quote(key, safe='')}"
        pubtypes = (doc.get("pubTypeList") or {}).get("pubType", [])
        journal = ((doc.get("journalInfo") or {}).get("journal") or {}).get("title", "")
        status = (
            "retracted" if "retracted publication" in {str(k).lower() for k in pubtypes} else ""
        )
        if str(doc.get("isRetracted", "")).lower() in ("true", "yes", "y"):
            status = "retracted"
        yield _row(
            "europepmc",
            doc.get("title"),
            doi=doc.get("doi"),
            pmid=doc.get("pmid") or (key if source == "MED" else ""),
            pmcid=doc.get("pmcid"),
            year=doc.get("pubYear"),
            journal=journal,
            terms=(doc.get("keywordList") or {}).get("keyword", []),
            kind="preprint" if source == "PPR" else _pubkind(pubtypes),
            status=status,
            license_info=doc.get("license"),
            abstract=doc.get("abstractText"),
            fallback_url=fallback,
        )


def _pubmed(query, limit):
    if _pmid(query) and not _doi(query):
        ids = [_pmid(query)]
    else:
        term = f'"{_doi(query)}"[doi]' if _doi(query) else query
        obj = json.loads(
            _get(
                "pubmed",
                {
                    "db": "pubmed",
                    "term": term,
                    "retmode": "json",
                    "retmax": limit,
                    "sort": "relevance",
                    "tool": "KIFORA",
                },
            )
        )
        ids = obj["esearchresult"]["idlist"][:limit]
    if not ids:
        return
    if not all(_pmid(n) == n for n in ids):
        raise LiteratureError("invalid PMID")
    doc = _xml(
        _get("efetch", {"db": "pubmed", "retmode": "xml", "id": ",".join(ids), "tool": "KIFORA"})
    )
    if doc.tag != "PubmedArticleSet" or doc.find("ERROR") is not None:
        raise LiteratureError("invalid PubMed response")
    for record in doc.findall("PubmedArticle"):
        entry = record.find("MedlineCitation")
        art = entry.find("Article")
        journal = art.find("Journal")
        year = (
            _txt(journal.find("JournalIssue/PubDate/Year"))
            or _txt(art.find("ArticleDate/Year"))
            or _txt(journal.find("JournalIssue/PubDate/MedlineDate"))
        )
        numbers = {
            a.get("IdType"): _txt(a) for a in record.findall("PubmedData/ArticleIdList/ArticleId")
        }
        kinds = [_txt(n) for n in art.findall("PublicationTypeList/PublicationType")]
        flags = {"retracted"} if "Retracted Publication" in kinds else set()
        for c in entry.findall("CommentsCorrectionsList/CommentsCorrections"):
            flag = {
                "RetractionIn": "retracted",
                "ErratumIn": "correction",
                "ExpressionOfConcernIn": "expression of concern",
                "RetractionOf": "retraction notice",
                "ErratumFor": "correction notice",
            }.get(c.get("RefType"))
            if flag:
                flags.add(
                    flag + (" PMID " + _txt(c.find("PMID")) if c.find("PMID") is not None else "")
                )
        yield _row(
            "pubmed",
            _txt(art.find("ArticleTitle")),
            doi=numbers.get("doi"),
            pmid=_txt(entry.find("PMID")),
            pmcid=numbers.get("pmc"),
            year=year,
            journal=_txt(journal.find("Title")),
            kind=_pubkind(kinds),
            status="; ".join(sorted(flags)),
            terms=[_txt(k) for k in entry.findall("KeywordList/Keyword")],
        )


def _crossref(query, limit):
    doi = _doi(query)
    args = {} if doi else {"query.bibliographic": query, "rows": limit}
    body = json.loads(_get("crossref", args, doi))
    message = body["message"]
    for entry in [message] if doi else message["items"]:
        title = _first(entry.get("title"))
        date = entry.get("published") or entry.get("issued") or {}
        year = _first(_first(date.get("date-parts")))
        kind = {
            "posted-content": "preprint",
            "dataset": "dataset",
            "book-chapter": "book-chapter",
            "book": "book",
        }.get(entry.get("type"), "article")
        flags = []
        for field in ("updated-by", "update-to"):
            for update in entry.get(field) or []:
                cat = _clean(update.get("type"), 45) or "update"
                counterpart = _doi(update.get("DOI") or update.get("doi"))
                flags.append(f"{field} {cat} {counterpart}".strip())
                if field == "update-to":
                    kind = "notice"
        if doi and _doi(entry.get("DOI")) != doi:
            raise LiteratureError("mismatched DOI")
        yield _row(
            "crossref",
            title,
            doi=entry.get("DOI"),
            year=year,
            journal=_first(entry.get("container-title")),
            terms=entry.get("subject") or [],
            kind=kind,
            status="; ".join(flags),
        )


def _openalex(query, limit):
    doi = _doi(query)
    params = (
        {}
        if doi
        else {
            "search": query,
            "per_page": limit,
            "select": "id,ids,doi,title,publication_year,primary_location,type,is_retracted,keywords",
        }
    )
    obj = json.loads(_get("openalex", params, doi))
    for entry in [obj] if doi else obj["results"]:
        ids = entry.get("ids") or {}
        location = entry.get("primary_location") or {}
        journal = (location.get("source") or {}).get("display_name", "")
        address = entry.get("id") or ""
        if not re.fullmatch(r"https://openalex.org/W[0-9]+", address):
            address = ""
        if doi and _doi(entry.get("doi")) != doi:
            raise LiteratureError("mismatched DOI")
        yield _row(
            "openalex",
            entry.get("title"),
            doi=entry.get("doi"),
            pmid=ids.get("pmid"),
            pmcid=ids.get("pmcid"),
            year=entry.get("publication_year"),
            journal=journal,
            terms=[kw.get("display_name") for kw in entry.get("keywords") or []],
            status="retracted" if entry.get("is_retracted") is True else "",
            kind=entry.get("type")
            if entry.get("type") in ("preprint", "review", "dataset")
            else "article",
            license_info=location.get("license"),
            fallback_url=address,
        )


def _pmc(query, limit):
    ident = _pmcid(query)
    if not ident:
        raise LiteratureError("PMCID required")
    base_id = "oai:pubmedcentral.nih.gov:" + ident[3:]
    root = _xml(
        _get("pmc", {"verb": "GetRecord", "identifier": base_id, "metadataPrefix": "pmc_fm"})
    )
    if root.find("error") is not None:
        if root.find("error").get("code") == "idDoesNotExist":
            return
        raise LiteratureError("PMC record unavailable")
    article = root.find("./GetRecord/record/metadata/article")
    if article is None:
        raise LiteratureError("invalid PMC response")
    front = article.find("front")
    meta = front.find("article-meta")
    ids = {x.get("pub-id-type"): _txt(x) for x in meta.findall("article-id")}
    if _pmcid(ids.get("pmcid") or ("PMC" + ids.get("pmc", ""))) != ident:
        raise LiteratureError("mismatched PMCID")
    statement = meta.find("permissions/license")
    license_url = ""
    if statement is not None:
        for path in [
            _txt(statement.find(".//license_ref")),
            statement.get("{http://www.w3.org/1999/xlink}href", ""),
        ]:
            if re.fullmatch(
                r"https?://creativecommons\.org/(?:licenses|publicdomain)/[a-z0-9-]+/[0-9.]+/?",
                path,
                re.IGNORECASE,
            ):
                license_url = path
                break
    art_type = article.get("article-type")
    kind = {
        "review-article": "review",
        "correction": "notice",
        "retraction": "notice",
        "preprint": "preprint",
    }.get(art_type, "article")
    flags = [art_type + " notice"] if kind == "notice" else []
    for item in meta.findall("related-article"):
        relation = item.get("related-article-type")
        if relation in {
            "correction-forward",
            "retracted-article",
            "retraction-forward",
            "expression-of-concern-forward",
        }:
            flags.append(relation)
    yield _row(
        "pmc",
        _txt(meta.find("title-group/article-title")),
        pmid=ids.get("pmid"),
        doi=ids.get("doi"),
        pmcid=ident,
        year=_txt(meta.find("pub-date/year")),
        journal=_txt(front.find(".//journal-title")),
        kind=kind,
        status="; ".join(flags),
        terms=[_txt(k) for k in meta.findall("kwd-group/kwd")],
        license_info=license_url,
        abstract=_txt(meta.find("abstract")),
    )


_PROVIDERS = {
    "pubmed": _pubmed,
    "europepmc": _epmc,
    "crossref": _crossref,
    "openalex": _openalex,
    "pmc": _pmc,
}


def search(source: str, query: str, limit: int = 5) -> list[dict[str, str]]:
    """One public query, 1–10 bibliographic records. PMC requires a known PMCID.

    Only pass public bibliographic terms or an article identifier. A missing
    license or update flag means unknown. No user files or project state are read.
    """
    if not isinstance(source, str) or source not in _PROVIDERS:
        raise LiteratureError("unsupported source")
    if not isinstance(query, str) or not query.strip() or len(query) > 400:
        raise LiteratureError("invalid query")
    if type(limit) is not int or not 1 <= limit <= 10:
        raise LiteratureError("invalid result count")
    try:
        rows = []
        for item in _PROVIDERS[source](" ".join(query.split()), limit):
            if item and (not _doi(query) or item["doi"] == _doi(query)):
                rows.append(item)
                if len(rows) == limit:
                    break
        return rows
    except LiteratureError:
        raise
    except (
        ValueError,
        TypeError,
        KeyError,
        AttributeError,
        IndexError,
        ET.ParseError,
        OverflowError,
        RecursionError,
    ):
        raise LiteratureError("invalid response") from None
