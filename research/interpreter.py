"""Ground intent in bounded local evidence. No arbitrary text-to-tool calls."""

import re
from .index import encode, relevance
from . import enzymes


def suggest(q):
    """Propose bibliographic keywords locally. User edits them before any provider sees them."""
    names = {
        **enzymes.ALIASES,
        "聚合酶": "DNA polymerase",
        "葡萄糖异构酶": "glucose isomerase",
        "木聚糖酶": "xylanase",
        "荧光素酶": "luciferase",
        "磷酸酶": "phosphatase",
        "半乳糖苷酶": "galactosidase",
    }
    tag = next(
        (
            v
            for k, v in sorted(names.items(), key=lambda x: -len(x[0]))
            if k in q or v.casefold() in q.casefold()
        ),
        "",
    )
    code = re.search(r"(?<!\d)" + enzymes.EC_CODE + r"(?!\d)", q)
    if code:
        rows = enzymes.offline_ec(code.group(), 1)
        if rows:
            tag = rows[0]["title"].partition(" · ")[2]
    if not tag:
        for term in re.findall(r"[a-zA-Z-]{4,36}ase\b", q):
            rows = enzymes.offline_ec(term, 1)
            if rows:
                tag = term
                break
    flags = {
        "sequencing by synthesis": r"测序|Q30|sequencing",
        "thermal stability": r"热稳定|thermostability|thermal stability",
        "specific activity": r"比活|specific activity",
        "kinetics": r"动力学|kinetic",
        "assay reproducibility": r"重复性|reproducibility",
        "enzyme assay": r"筛选|screening|测量|assay",
    }
    topic = next((t for t, exp in flags.items() if re.search(exp, q, re.I)), "")
    return {
        "terms": " AND ".join('"' + name + '"' for name in (tag, topic) if name),
        "enzyme": code.group() if code else tag,
    }


def shortlist(q, refs, local):
    items = []
    for z in refs:
        if z.get("status"):
            continue
        name = z["title"]
        desc = z.get("excerpt", "")
        if z.get("kind") == "enzyme":
            desc = z.get("text", "")
        items.append((z["id"], name, desc))
    for f in local:
        items.append((f["id"], f["name"] + " · " + f["locator"], f["text"]))
    if not items:
        return [], "none"
    mat = encode([q] + [" ".join([u[1], u[2]]) for u in items])
    matches = []
    for idx, (key, title, desc) in enumerate(items, 1):
        m = float(mat[0] @ mat[idx]) if mat is not None else None
        lex = relevance(q, title + " " + desc)
        score = 0.75 * m + 0.25 * lex if m is not None else lex
        matches.append((score, dict(id=key, similarity=round(m, 3) if m is not None else None)))
    matches.sort(key=lambda i: -i[0])
    return [rec for score, rec in matches if score >= 0.19][
        :4
    ], "MiniLM" if mat is not None else "lexical"


def review_evidence(r):
    """Conservative, linked statements. No rank or text match can become a causal claim."""
    out = []

    def add(zh, en, k, level="record"):
        out.append(dict(zh=zh, en=en, level=level, refs=[k]))

    for z in r["refs"]:
        if not z.get("paragraphs") or z["status"]:
            continue
        terms = z["mentioned"]
        if "Q30" not in terms and ("Q30" in r["question"].upper() or r["files"]):
            add(
                f"核对的 {z['paragraphs']} 段正文中没有匹配到 Q30 字样。不能用这篇论文证明项目中的 Q30 关系。",
                f"No literal Q30 match in the {z['paragraphs']} paragraphs checked. This paper cannot establish the project-specific Q30 association.",
                z["id"],
                "caution",
            )
        if terms:
            add(
                "开放正文中出现的术语包括 "
                + ", ".join(terms)
                + "。这些是词项匹配，不能据此认定论文支持该假设。",
                "Terms present in the licensed text include "
                + ", ".join(terms)
                + ". Matching a term does not establish support for a hypothesis.",
                z["id"],
            )
    if r["findings"]:
        z = r["findings"][0]
        add(
            "本地原文摘录 · " + z["text"][:250] + ("…" if len(z["text"]) > 250 else ""),
            "Local excerpt · " + z["text"][:250] + ("…" if len(z["text"]) > 250 else ""),
            z["id"],
        )
    if not r["files"] and not r["findings"] and r["matches"]:
        top = r["matches"][0]["id"]
        ref = next(x for x in r["refs"] if x["id"] == top)
        add(
            "可先核对这条来源的原始表述 · " + ref["title"],
            "Relevant source to check · " + ref["title"],
            top,
        )
    return out
