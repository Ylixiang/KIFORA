"""Read-only enzyme nomenclature and annotation sources.

Only the given public query goes online. The optional local ENZYME index is exposed
separately so an unavailable database never looks like a successful lookup.
"""

import hashlib
import json
import os
import re
import threading
import time
from html import unescape
from pathlib import Path
from xml.etree import ElementTree as ET

import requests

EC_SNAPSHOT = Path(__file__).resolve().parents[1] / "data/ec.tsv"
EXPASY = "https://enzyme.expasy.org"
UNIPROT = "https://rest.uniprot.org/uniprotkb/search"
# RPC parameters, namespace, action and target as published in brenda_zeep.wsdl.
BRENDA = "https://www.brenda-enzymes.org/soap/brenda_server_zeep.php"
SOAP = "http://schemas.xmlsoap.org/soap/envelope/"
ENC = "http://schemas.xmlsoap.org/soap/encoding/"
EC_CODE = r"[1-7]\.\d{1,3}\.\d{1,3}\.n?\d{1,5}"
ACCESSION = r"(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})"
ALIASES = {
    "DNA聚合酶": "DNA polymerase",
    "脱氧核糖核酸聚合酶": "DNA polymerase",
    "乳糖酶": "lactase",
    "溶菌酶": "lysozyme",
    "淀粉酶": "amylase",
    "脂肪酶": "lipase",
    "葡萄糖氧化酶": "glucose oxidase",
    "漆酶": "laccase",
    "纤维素酶": "cellulase",
    "碱性磷酸酶": "alkaline phosphatase",
    "过氧化氢酶": "catalase",
    "蛋白酶": "protease",
}
_brenda_lock = threading.Lock()
_brenda_next = 0.0


def _clean(value):
    return " ".join(str(value or "").split())


def _parameters(query, limit):
    if not isinstance(query, str) or type(limit) is not int or not 1 <= limit <= 20:
        raise ValueError("invalid_enzyme_query")
    q = _clean(query)
    q = ALIASES.get(q.replace(" ", "").upper(), q)
    q = re.sub(r"^EC\s*:?\s*(?=[1-7]\.)", "", q, flags=re.IGNORECASE)
    if not re.fullmatch(r"[\w \-+.,()′'αβγ/]{1,140}", q) or not any(c.isalnum() for c in q):
        raise ValueError("invalid_enzyme_query")
    return q, limit


def _fetch(url, *, params=None, soap=None):
    """Fixed HTTPS endpoints only. Disallow redirects and cap decoded body size."""
    headers = {"User-Agent": "KIFORA/5.1 (enzyme metadata review)"}
    if soap is not None:
        headers.update(
            {
                "Content-Type": "text/xml; charset=utf-8",
                "SOAPAction": '"ws.brenda#getRecommendedName"',
            }
        )
    try:
        with requests.Session() as session:
            if soap is not None:
                session.trust_env = False
            with session.request(
                "POST" if soap is not None else "GET",
                url,
                params=params,
                data=soap,
                headers=headers,
                timeout=(4, 9),
                allow_redirects=False,
                stream=True,
            ) as resp:
                if resp.status_code == 404 and url.startswith(EXPASY + "/EC/"):
                    return "", ""
                if resp.status_code != 200:
                    raise RuntimeError(f"enzyme_http_{int(resp.status_code)}")
                raw = bytearray()
                start = time.monotonic()
                for block in resp.iter_content(16384):
                    raw.extend(block)
                    if len(raw) > 2_000_000:
                        raise RuntimeError("enzyme_response_too_large")
                    if time.monotonic() - start > 14:
                        raise RuntimeError("enzyme_timeout")
                if not raw:
                    raise RuntimeError("enzyme_empty_response")
                try:
                    value = raw.decode("utf-8-sig")
                except UnicodeDecodeError:
                    if not url.startswith(EXPASY + "/"):
                        raise RuntimeError("enzyme_invalid_encoding") from None
                    value = raw.decode("latin1")
                return value, _clean(resp.headers.get("x-uniprot-release", ""))[:45]
    except requests.Timeout:
        raise RuntimeError("enzyme_timeout") from None
    except requests.RequestException:
        raise RuntimeError("enzyme_network_error") from None


def _card(title, url, text, source, **extra):
    return dict(
        title=title,
        url=url,
        text=text,
        source=source,
        kind="enzyme",
        doi="",
        pmid="",
        pmcid="",
        year="",
        status="",
        **extra,
    )


def _ec_card(ec, name, release, source="ec", aliases=""):
    line = f"EC {ec} · {name}"
    text = "ENZYME · IUBMB nomenclature · " + line
    if aliases:
        text += " · " + aliases
    return _card(
        line,
        EXPASY + "/EC/" + ec,
        text,
        source,
        ec=ec,
        release=release,
        evidence="Nomenclature only · SIB/ExPASy ENZYME",
    )


def _sorted_ec(records, q, limit):
    def rank(row):
        name = row["title"].partition(" · ")[2].casefold()
        key = q.casefold()
        return (name != key, key not in name, not name.startswith(key), len(name))

    return sorted(records, key=rank)[:limit]


def offline_ec(query, limit=5):
    """Search the optional local name index, including EC prefixes."""
    q, limit = _parameters(query, limit)
    if not EC_SNAPSHOT.is_file():
        return []
    release, *rows = EC_SNAPSHOT.read_text(encoding="utf-8").splitlines()
    out = []
    for row in rows:
        code, name = row.split("\t", 1)
        if code == q or code.startswith(q.rstrip(".") + ".") or q.casefold() in name.casefold():
            out.append(_ec_card(code, name, release, "ec_local"))
    return _sorted_ec(out, q, limit)


def _ec_record(code, values, release):
    values = unescape(re.sub(r"<[^>]{1,64}>", "", values))
    name = _clean(" ".join(re.findall(r"^DE   (.+)$", values, re.MULTILINE))).removesuffix(".")
    if not name or name.casefold().startswith(("deleted entry", "transferred entry")):
        return None
    aliases = _clean(" ".join(re.findall(r"^AN   (.+)$", values, re.MULTILINE)))[:250]
    return _ec_card(code, name, release, aliases=aliases)


def _ec(q, limit):
    if re.fullmatch(EC_CODE, q):
        page, _ = _fetch(EXPASY + "/EC/" + q + ".txt")
        if not page:
            return []
        if not page.startswith("ID   " + q + "\n") and not page.startswith("ID   " + q + "\r\n"):
            if re.search(
                r"no (?:such |ENZYME )?entry|not found|does not exist", page, re.IGNORECASE
            ):
                return []
            raise RuntimeError("ec_invalid_response")
        record = _ec_record(q, page, "")
        return [record] if record else []
    # This endpoint interprets each space-delimited token as a regular expression.
    literal = " ".join(re.escape(part) for part in q.split())
    page, _ = _fetch(EXPASY + "/cgi-bin/enzyme/enzyme-search-de", params={"query": literal})
    if "No ENZYME entry was found" in page:
        return []
    rel = re.search(r"Release of (\d{2}-\w{3}-\d{2,4})", page)
    matches = re.findall(
        r'href=\s*["\']/EC/('
        + EC_CODE
        + r')["\'][^>]*>[^<]*</a>\s*</td>\s*<td>\s*<pre>(.*?)</pre>',
        page,
        re.IGNORECASE | re.DOTALL,
    )
    if not matches:
        raise RuntimeError("ec_invalid_response")
    rows = [_ec_record(code, block, rel.group(1) if rel else "") for code, block in matches]
    return _sorted_ec([r for r in rows if r], q, limit)


def _uniprot(q, limit):
    if re.fullmatch(EC_CODE, q):
        term = "ec:" + q
    elif re.fullmatch(ACCESSION, q.upper()):
        term = "accession:" + q.upper()
    else:
        term = 'protein_name:"' + q + '"'
    # Reviewed records from cellular organisms. No sequences or mutation fields.
    raw, release = _fetch(
        UNIPROT,
        params={
            "query": f"({term}) AND (reviewed:true) AND (taxonomy_id:131567)",
            "fields": "accession,id,protein_name,organism_name,ec,cc_function",
            "format": "json",
            "size": limit,
        },
    )
    try:
        results = json.loads(raw)["results"]
        if not isinstance(results, list):
            raise TypeError
        out = []
        for item in results[:limit]:
            acc = item["primaryAccession"]
            if not isinstance(acc, str) or not re.fullmatch(ACCESSION, acc):
                raise ValueError
            main = item["proteinDescription"].get("recommendedName", {})
            name = main.get("fullName", {}).get("value") or item["uniProtkbId"]
            org = item["organism"]["scientificName"]
            ecs = sorted(
                {v["value"] for v in main.get("ecNumbers", []) if re.fullmatch(EC_CODE, v["value"])}
            )
            texts = [
                entry
                for c in item.get("comments", [])
                if c.get("commentType") == "FUNCTION"
                for entry in c.get("texts", [])
                if entry.get("value")
            ]
            first = texts[0] if texts else {}
            function = _clean(first.get("value", ""))
            if len(function) > 620:
                function = function[:617] + "…"
            evidence = first.get("evidences", [])
            eco = sorted({_clean(e.get("evidenceCode")) for e in evidence if e.get("evidenceCode")})
            refs = sorted(
                {
                    _clean(e["id"])
                    for e in evidence
                    if e.get("source") == "PubMed" and str(e.get("id", "")).isdigit()
                }
            )
            desc = " · ".join(filter(None, [acc, org, ", ".join("EC " + x for x in ecs), function]))
            out.append(
                _card(
                    f"{name} · {org} [{acc}]",
                    f"https://www.uniprot.org/uniprotkb/{acc}/entry",
                    desc,
                    "uniprot",
                    accession=acc,
                    ec=", ".join(ecs),
                    organism=org,
                    release=release,
                    linked_pmids=", ".join(refs[:12]),
                    evidence="UniProtKB/Swiss-Prot · cellular organisms"
                    + (" · " + ", ".join(eco) if eco else ""),
                )
            )
        return out
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
        raise RuntimeError("uniprot_invalid_response") from None


def _envelope(ec, email, password):
    body = ET.Element(
        "soapenv:Envelope",
        {
            "xmlns:soapenv": SOAP,
            "xmlns:svc": "ws.brenda",
            "xmlns:xsd": "http://www.w3.org/2001/XMLSchema",
            "xmlns:xsi": "http://www.w3.org/2001/XMLSchema-instance",
        },
    )
    op = ET.SubElement(
        ET.SubElement(body, "soapenv:Body"),
        "svc:getRecommendedName",
        {"soapenv:encodingStyle": ENC},
    )
    for k, v in (
        ("email", email),
        ("password", hashlib.sha256(password.encode("utf-8")).hexdigest()),
        ("ecNumber", "ecNumber*" + ec),
        ("organism", "organism*"),
        ("recommendedName", "recommendedName*"),
        ("goNumber", "goNumber*"),
    ):
        ET.SubElement(op, k, {"xsi:type": "xsd:string"}).text = v
    return ET.tostring(body, xml_declaration=True, encoding="utf-8")


def _parse_soap(xml, ec, limit):
    if re.search(r"<!DOCTYPE|<!ENTITY", xml, re.IGNORECASE):
        raise RuntimeError("brenda_invalid_response")
    try:
        tree = ET.fromstring(xml)
    except ET.ParseError:
        raise RuntimeError("brenda_invalid_response") from None
    body = tree.find("{" + SOAP + "}Body")
    if body is None or body.find("{" + SOAP + "}Fault") is not None:
        raise RuntimeError("brenda_soap_error")
    if not any(n.tag.split("}")[-1] == "getRecommendedNameResponse" for n in body):
        raise RuntimeError("brenda_invalid_response")
    out = []
    seen = set()
    for row in body.iter():
        fields = {c.tag.split("}")[-1]: _clean(c.text) for c in row}
        name = fields.get("recommendedName")
        if not name or fields.get("ecNumber") != ec or name in seen:
            continue
        seen.add(name)
        go = fields.get("goNumber")
        desc = " · ".join(filter(None, ["BRENDA", "EC " + ec, name, go]))
        out.append(
            _card(
                f"EC {ec} · {name}",
                f"https://www.brenda-enzymes.org/enzyme.php?ecno={ec}",
                desc,
                "brenda",
                ec=ec,
                evidence="BRENDA · getRecommendedName",
            )
        )
        if len(out) == limit:
            break
    if not out:
        ret = next((x for x in body.iter() if x.tag.split("}")[-1] == "return"), None)
        if ret is None or _clean(ret.text) or len(ret):
            raise RuntimeError("brenda_unverified_response")
    return out


def _brenda(q, limit):
    global _brenda_next
    email = os.environ.get("BRENDA_EMAIL", "").strip()
    password = os.environ.get("BRENDA_PASSWORD", "")
    if not email or not password:
        raise RuntimeError("brenda_credentials_required")
    if not re.fullmatch(EC_CODE, q):
        raise ValueError("brenda_ec_required")
    if not _brenda_lock.acquire(timeout=1):
        raise RuntimeError("brenda_busy")
    try:
        delay = _brenda_next - time.monotonic()
        if delay > 0:
            time.sleep(delay)
        _brenda_next = time.monotonic() + 1.1
        xml, _ = _fetch(BRENDA, soap=_envelope(q, email, password))
        return _parse_soap(xml, q, limit)
    finally:
        _brenda_lock.release()


def search(source, query, limit=5):
    """Return records from one live provider. No silent offline replacements."""
    q, limit = _parameters(query, limit)
    if source == "ec":
        return _ec(q, limit)
    if source == "uniprot":
        return _uniprot(q, limit)
    if source == "brenda":
        return _brenda(q, limit)
    raise ValueError("unknown_enzyme_source")
