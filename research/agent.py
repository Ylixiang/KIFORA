"""Read-only evidence planner. Only an explicit public query or public registry ID can leave the host."""

import re, json, subprocess, threading, concurrent.futures as cf
from pathlib import Path
from . import literature, enzymes, reading, interpreter
from .vault import (
    home,
    token,
    now,
    clean,
    project,
    cached,
    save_report,
    prior,
    overview,
)
from .index import lookup, encode, relevance

LIT = ("pubmed", "europepmc", "openalex", "crossref", "pmc")
ENZ = ("uniprot", "ec", "brenda")
PLANS = {
    "association": r"Q30|准确|关联|相关|吸附|adsorption|quality|correlat|association",
    "controls": r"重复|对照|误差|复核|更正|一致性|control|replicat|\bsd\b",
    "kinetics": r"动力学|催化|SPR|kinetic",
    "memory": r"决策|上次|以往|历史记录|previous|last time|decision",
    "activity": r"活性|数量|activity|coverage|分布",
    "annotation": r"\bEC\b|注释|annotat|nomenclature",
    "literature": r"文献|论文|引用|DOI|PubMed|articles|papers|literature",
    "review": r".",
}
LOCK = threading.Semaphore(1)


def planner_installed():
    return (home() / "qwen3/model.safetensors").exists() and (
        home() / "planner-env/bin/python"
    ).is_file()


def decide(question, allow_model):
    if allow_model and planner_installed():
        try:
            with LOCK:
                proc = subprocess.run(
                    [
                        str(home() / "planner-env/bin/python"),
                        "-IB",
                        str(Path(__file__).with_name("planner_worker.py")),
                        str(home() / "qwen3"),
                    ],
                    input=json.dumps({"question": question[:1000]}),
                    capture_output=True,
                    timeout=38,
                    text=True,
                    check=True,
                )
            result = json.loads(proc.stdout.strip().splitlines()[-1])["intent"]
            if result in PLANS:
                return result, "Qwen3 1.7B · MLX"
        except (ValueError, TypeError, OSError, KeyError, IndexError, subprocess.SubprocessError):
            pass
    return next(
        (k for k, reg in PLANS.items() if re.search(reg, question, re.I)), "review"
    ), "rules"


def pair(zh, en):
    return {"zh": zh, "en": en}


def notice(level, zh, en, *refs):
    return dict(level=level, refs=list(refs), **pair(zh, en))


def validate_public(q):
    if re.search(
        r"(?i)https?://(?!doi\.org/)|@|(?:/Users/|/home/)|password|token=|\b(?:BP\d|PV\d{2})\b|[ACDEFGHIKLMNPQRSTVWY]{30,}",
        q,
    ):
        raise ValueError("public_terms_only")
    return q


def collect(source, q, n, force):
    provider = (
        enzymes.search
        if source in ENZ
        else reading.fulltext
        if source == "pmc_body"
        else literature.search
    )
    rows, state, stamp, error = cached(source, q, n, provider, force)
    return rows, dict(source=source, term=q, state=state, at=stamp, error=error, count=len(rows))


def merge(rows):
    # Link by registry identifiers, never collapse distinct results just by keywords.
    groups = []
    for row in rows:
        keys = {(k, str(row[k]).lower()) for k in ("doi", "pmcid", "pmid") if row.get(k)} or {
            ("url", row["url"])
        }
        matching = [g for g in groups if g[0] & keys]
        pack = [row]
        for g in matching:
            keys |= g[0]
            pack = g[1] + pack
            groups.remove(g)
        groups.append((keys, pack))
    result = []
    for identifiers, items in groups:
        r = dict(items[0])
        r["via"] = []
        r["flags"] = []
        for item in items:
            for k, v in item.items():
                if v and (
                    not r.get(k)
                    or item["source"] == "pmc_body"
                    and k in ("author", "excerpt", "section", "license")
                ):
                    r[k] = v
            if item.get("status") and item["status"] not in r["flags"]:
                r["flags"].append(item["status"])
            r["via"].append({k: item.get(k, "") for k in ("source", "url", "release", "kind")})
        if any(
            len({s for field, s in identifiers if field == key}) > 1
            for key in ("doi", "pmid", "pmcid")
        ):
            r["flags"].append("identifier conflict")
        r["status"] = " · ".join(r["flags"])
        if any(i["kind"] == "review" for i in items):
            r["kind"] = "review"
        result.append(r)
    return result


def gather(terms, ec, providers, force, progress):
    calls = []
    rows = []

    def invoke(queries, stage):
        if not queries:
            return
        progress(stage)
        with cf.ThreadPoolExecutor(max_workers=5) as pool:
            jobs = [pool.submit(collect, src, q, n, force) for src, q, n in queries]
            for f in jobs:
                data, record = f.result()
                calls.append(record)
                rows.extend(data)

    initial = []
    for src in ("pubmed", "europepmc", "openalex"):
        if terms and src in providers:
            initial.append((src, terms, 4))
    if ec:
        for src in ENZ:
            if src in providers:
                initial.append((src, ec, 3))
    invoke(initial, "providers")
    papers = [r for r in merge(rows) if r["kind"] != "enzyme" and not r["status"]]

    def match_score(r):
        def core(text):
            return re.sub(
                r"\b(and|or|not|the)\b",
                "",
                text.casefold().replace("polymerases", "polymerase").replace("-", " "),
            )

        return relevance(core(terms), core(r["title"]))

    papers.sort(key=lambda r: (-match_score(r), -bool(r.get("pmcid")), -len(r["via"])))

    def found(key):
        return next((r[key] for r in papers if r.get(key)), "")

    follow = []
    if "crossref" in providers and terms:
        doi = literature._doi(terms) or found("doi")
        follow.append(("crossref", doi or terms, 1 if doi else 4))
    if "pmc" in providers and terms:
        pmc = literature._pmcid(terms) or found("pmcid")
        if pmc:
            follow.append(("pmc", pmc, 1))
        else:
            calls.append(
                dict(source="pmc", term="", state="skipped", at=now(), error="no_pmcid", count=0)
            )
    invoke(follow, "verify")
    allowed = next(
        (
            r
            for r in rows
            if r["source"] == "pmc" and not r.get("status") and reading.permitted(r.get("license"))
        ),
        None,
    )
    if not allowed and "pmc" in providers and terms and not literature._pmcid(terms):
        back = [p["pmcid"] for p in papers if p.get("pmcid") and p["pmcid"] != pmc]
        if back:
            invoke([("pmc", back[0], 1)], "verify")
            allowed = next(
                (
                    r
                    for r in rows
                    if r["source"] == "pmc"
                    and not r.get("status")
                    and reading.permitted(r.get("license"))
                ),
                None,
            )
    if allowed:
        invoke([("pmc_body", allowed["pmcid"], 1)], "read")
    if ec and "ec" in providers and not any(r["source"] == "ec" for r in rows):
        try:
            cached_ec = enzymes.offline_ec(ec, 3)
        except Exception:
            cached_ec = []
        rows.extend(cached_ec)
        calls.append(
            dict(
                source="ec_local", state="local", at=now(), term=ec, count=len(cached_ec), error=""
            )
        )
    refs = merge(rows)
    refs.sort(
        key=lambda r: (
            bool(r["status"]),
            r["kind"] == "enzyme",
            -len(r["via"]),
            -relevance(terms, r["title"]),
        )
    )
    for i, r in enumerate(refs, 1):
        r["id"] = f"S{i}"
    return refs, calls


def assess(report):
    refs, findings, calls = report["refs"], report["findings"], report["calls"]
    facts = report["facts"]
    intent = report["intent"]
    results = []

    def add(*a):
        results.append(notice(*a))

    for f in facts:
        if f["id"].startswith("check"):
            add(f["level"], f["zh"], f["en"], f["id"])
    if intent == "memory":
        if not report["memory"]:
            add("caution", "项目尚无决策备注。", "No saved decisions exist for this project.")
        for item in report["memory"][:3]:
            add(
                "record", "项目记录 · " + item["body"], "Project note · " + item["body"], item["id"]
            )
    if findings:
        add(
            "record",
            f"在本地资料中找到 {len(findings)} 条相关片段。文本相似度只用于定位原文。",
            f"{len(findings)} local passages match the question. Text similarity only locates passages.",
            *(r["id"] for r in findings[:3]),
        )
    papers = [r for r in refs if r["kind"] != "enzyme"]
    enzymes_ = [r for r in refs if r["kind"] == "enzyme"]
    if intent == "annotation" and enzymes_:
        lead = next((x for x in enzymes_ if x["source"] in ("ec", "ec_local")), enzymes_[0])
        add(
            "observed",
            "数据库注释 · " + lead["title"],
            "Database annotation · " + lead["title"],
            lead["id"],
        )
    if papers:
        duplicate = sum(len(r["via"]) - 1 for r in papers)
        add(
            "record",
            f"按标识符合并后保留 {len(papers)} 条文献，合并了 {duplicate} 条重复来源记录。数据库间互相引用同一论文只计一次。",
            f"{len(papers)} distinct publications after merging {duplicate} repeat records by identifier. Multiple databases can refer to the same study.",
            *(r["id"] for r in papers[:2]),
        )
        for r in papers:
            if r.get("paragraphs"):
                add(
                    "record",
                    f"核对了开放正文的 {r['paragraphs']} 段。匹配到的术语见原文卡片。文献仅供背景核对，未用作项目实测值。",
                    f"Checked {r['paragraphs']} eligible paragraphs in licensed full text. Matched terms appear on the source card. The article provides context only.",
                    r["id"],
                )
            if r["status"]:
                add(
                    "caution",
                    "该记录存在出版更新或元数据警示，需检查原文。",
                    "Check the publication update or metadata warning before relying on this record.",
                    r["id"],
                )
    if enzymes_:
        add(
            "caution",
            "酶分类和数据库条目只能说明功能背景，无法确认项目样本的身份或实测性能。",
            "Enzyme classifications and annotation records cannot establish project sample identity or measured performance.",
            *(r["id"] for r in enzymes_[:2]),
        )
    if (not facts and not findings and intent not in ("literature", "annotation", "memory")) or (
        not results and not refs
    ):
        add(
            "caution",
            "当前证据不足以回答实验问题。请核对项目资料、检索词和数据来源。",
            "Insufficient evidence for an experimental conclusion. Check the project files, search terms and sources.",
        )
    missing = [c for c in calls if c["state"] in ("failed", "stale")]
    if missing:
        add(
            "caution",
            "部分接口未返回新结果，不能据此判断缺乏相关研究。",
            "Some services did not provide fresh results. This does not imply absence of research.",
        )
    return results


def graph(r):
    edges = []
    for f in r["facts"]:
        edges.append(["project", "reviews", f["id"]])
        for loc in f["sources"]:
            path = loc.split(" · ")[0]
            key = next((q["id"] for q in r["files"] if q["name"] == path), None)
            if key:
                edges.append([f["id"], "from", key])
    for ref in r["refs"]:
        edges.append(["project", "context", ref["id"]])
        for via in ref["via"]:
            edges.append([ref["id"], "indexed", via["source"]])
    for f in r["findings"]:
        edges.append(["project", "passage", f["id"]])
    for n in r["memory"]:
        edges.append(["project", "note", n["id"]])
    for m in r["matches"]:
        edges.append(["project", "related", m["id"]])
    return [list(z) for z in dict.fromkeys(map(tuple, edges))]


def run(payload, progress=lambda _: None):
    p = project(payload["project"])
    mode = payload.get("mode", "agent")
    if mode not in ("agent", "library"):
        raise ValueError("bad_mode")
    terms = validate_public(clean(payload.get("terms", ""), 280, True))
    ec = validate_public(clean(payload.get("enzyme", ""), 140, True))
    q = clean(payload.get("question", ""), 1200, True) or terms or ec
    if not q:
        raise ValueError("empty_field")
    use = payload.get("sources", [])
    if not isinstance(use, list) or any(x not in LIT + ENZ for x in use):
        raise ValueError("sources")
    use = list(dict.fromkeys(use))
    if use and not ((terms and set(use) & set(LIT)) or (ec and set(use) & set(ENZ))):
        raise ValueError("public_terms_required")
    previous = prior(p, mode)
    log = []

    def step(name):
        progress(name)
        log.append(dict(action=name, at=now()))

    step("plan")
    with cf.ThreadPoolExecutor(max_workers=2) as pool:
        future = pool.submit(decide, q, payload.get("planner") is True) if mode == "agent" else None
        docs = pool.submit(lookup, p, q)
        assessment = dict(facts=[], files=[], stats={})
        step("local")
        refs, calls = gather(terms, ec, use, payload.get("force") is True, step)
        if not use:
            refs, calls = archived_references(p, q)
        findings, engine = docs.result()
        intent, model = (
            future.result() if future else ("literature" if terms else "annotation", "catalog")
        )
    rawintent = intent
    if mode == "agent":
        intent = revise_plan(q, intent)
    for i, f in enumerate(findings, 1):
        f["id"] = f"D{i}"
    from . import claims
    from .vault import db

    with db() as c:
        ledger = c.execute(
            "SELECT name,line,label,condition,unit,source,value,sha FROM claims JOIN files USING(project,sha) WHERE project=? ORDER BY name,line",
            (p,),
        ).fetchall()
    assessment["facts"].extend(claims.check(ledger))
    memory = overview(p)["notes"][:5]
    step("review")
    report = dict(
        **assessment,
        id=token(),
        project=p,
        created=now(),
        mode=mode,
        question=q,
        terms=terms,
        enzyme=ec,
        calls=calls,
        refs=refs,
        findings=findings,
        memory=memory,
        engine=engine,
        planner=model,
        initial=rawintent,
        intent=intent,
        log=log,
    )
    if previous:
        report["comparison"] = {
            "previous": previous["id"], "at": previous["created"]
        }
    report["matches"], report["retrieval"] = interpreter.shortlist(q, refs, findings)
    report["answers"] = assess(report) + interpreter.review_evidence(report)
    report["edges"] = graph(report)
    step("archive")
    return save_report(report)


def revise_plan(question, intent):
    # A model may name just one intent in a compound question. Preserve explicit comparisons.
    comparison = bool(
        re.search(
            r"排序|关联|相关|关系|一致|compare|relat|correlat|ranking|consistent|vs\.?",
            question,
            re.I,
        )
    )
    paired = bool(
        re.search(r"Q30|测序质量|sequencing quality", question, re.I)
        and re.search(r"活性|activity|吸附|adsorption", question, re.I)
    )
    if paired and comparison:
        return "association"
    if re.search(r"历史参照|historical control|重复次数", question, re.I):
        return "controls"
    if re.search(r"动力学|催化效率|SPR|kinetics?", question, re.I):
        return "kinetics"
    if re.search(r"上次|决策记录|last (review|time)|previous decisions?", question, re.I):
        return "memory"
    return intent


def archived_references(p, q):
    # Reuse public citations, with the original retrieval timestamp and no further external calls.
    from .vault import db

    with db() as c:
        prior_rows = c.execute(
            "SELECT body,created FROM reports WHERE project=? ORDER BY rowid DESC LIMIT 20", (p,)
        ).fetchall()
    found = {}
    for old in prior_rows:
        prior_run = json.loads(old["body"])
        for record in prior_run["refs"]:
            key = record.get("doi") or record["url"]
            if key not in found:
                found[key] = dict(record, archived=record.get("archived", old["created"]))
    if not found:
        return [], []
    choices = list(found.values())[:150]
    vec = encode([q] + [r["title"] for r in choices])
    for i, r in enumerate(choices):
        lex = relevance(q, r["title"] + " " + r.get("text", ""))
        sim = max(0, float(vec[i + 1] @ vec[0])) if vec is not None else 0
        r["_rank"] = max(lex, sim)
    hits = [r for r in sorted(choices, key=lambda a: -a["_rank"]) if r["_rank"] > 0.27][:8]
    for i, r in enumerate(hits, 1):
        r["id"] = f"S{i}"
        r.pop("_rank", None)
    return hits, [
        dict(source="library", term="", count=len(hits), at=now(), state="archive", error="")
    ]
