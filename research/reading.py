"""Verify licensed full text through NCBI OAI and retain a short, attributed excerpt."""

import re
from . import literature as lit
from .index import relevance
from .vault import digest


def fulltext(source, pmcid, limit):
    ident = lit._pmcid(pmcid)
    if not ident:
        raise ValueError("pmcid_required")
    raw = lit._get(
        "pmc",
        {
            "verb": "GetRecord",
            "identifier": "oai:pubmedcentral.nih.gov:" + ident[3:],
            "metadataPrefix": "pmc",
        },
    )
    doc = lit._xml(raw)
    art = doc.find("./GetRecord/record/metadata/article")
    if art is None:
        return []
    front = art.find("front/article-meta")
    ids = {x.get("pub-id-type"): lit._txt(x) for x in front.findall("article-id")}
    if lit._pmcid(ids.get("pmcid") or ("PMC" + ids.get("pmc", ""))) != ident:
        raise ValueError("invalid_pmc")
    license_node = front.find("permissions/license")
    if license_node is None:
        return []
    licenses = [
        license_node.get("{http://www.w3.org/1999/xlink}href", ""),
        lit._txt(license_node.find(".//license_ref")),
    ]
    allowed = next((x for x in licenses if permitted(x)), None)
    if not allowed:
        return []
    body = art.find("body")
    if body is None:
        return []
    authors = [lit._txt(x) for x in front.findall("contrib-group/contrib/name/surname")]
    entries = []
    for i, sec in enumerate(body.findall(".//sec"), 1):
        title = lit._clean(lit._txt(sec.find("title")), 130)
        if not title or re.search(r"methods|materials|protocol|procedure|supplement", title, re.I):
            continue
        for j, para in enumerate(sec.findall("p"), 1):
            t = lit._txt(para)
            if len(t) < 80:
                continue
            entries.append((title, j, t))
    if not entries:
        return []
    text = lit._clean(lit._txt(front.find("title-group/article-title")), 950)
    # Summarise document scope without exporting copyrighted full text.
    terms = [
        "Q30",
        "sequencing quality",
        "accuracy",
        "adsorption",
        "enzyme activity",
        "sequencing by synthesis",
    ]
    mentioned = [
        t
        for t in terms
        if any(re.search(r"\b" + re.escape(t) + r"\b", x[2], re.I) for x in entries)
    ]
    candidate = max(entries, key=lambda r: relevance(text, r[0] + " " + r[2][:250]))
    lead = " ".join(candidate[2].split()[:20])
    return [
        dict(
            source="pmc_body",
            pmcid=ident,
            pmid=lit._pmid(ids.get("pmid")),
            doi=lit._doi(ids.get("doi")),
            title=text,
            url=f"https://pmc.ncbi.nlm.nih.gov/articles/{ident}/",
            license=allowed,
            year="",
            kind="article",
            status="",
            text="",
            excerpt=lead + "…",
            author=", ".join(authors[:4]) + (" et al." if len(authors) > 4 else ""),
            section=candidate[0] + " · ¶" + str(candidate[1]),
            paragraphs=len(entries),
            mentioned=mentioned,
            body_sha=digest(raw),
        )
    ]


def permitted(s):
    return bool(
        re.fullmatch(
            r"https?://creativecommons\.org/(?:licenses/by|publicdomain/zero)/[0-9.]+/?",
            s or "",
            re.I,
        )
    )
