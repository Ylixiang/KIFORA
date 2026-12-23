"""Local-only bounded document parsing, multilingual retrieval and source attribution."""

import base64, io, re, zipfile, threading
from pathlib import Path
import numpy as np
from .vault import db, now, digest, home, clean

lock = threading.Lock()
model = None


def encode(texts):
    global model
    folder = home() / "minilm"
    if not texts or not (folder / "model_quantized.onnx").is_file():
        return None
    try:
        with lock:
            if model is None:
                from tokenizers import Tokenizer
                import onnxruntime as rt

                tok = Tokenizer.from_file(str(folder / "tokenizer.json"))
                tok.enable_truncation(max_length=128)
                tok.enable_padding(pad_id=tok.token_to_id("<pad>") or 0, pad_token="<pad>")
                options = rt.SessionOptions()
                options.intra_op_num_threads = 3
                sess = rt.InferenceSession(
                    str(folder / "model_quantized.onnx"),
                    sess_options=options,
                    providers=["CPUExecutionProvider"],
                )
                model = (tok, sess)
            tok, sess = model
            result = []
            for start in range(0, len(texts), 16):
                batch = tok.encode_batch(texts[start : start + 16])
                mask = np.array([b.attention_mask for b in batch], dtype="int64")
                inputs = {
                    "input_ids": np.array([b.ids for b in batch], dtype="int64"),
                    "attention_mask": mask,
                    "token_type_ids": np.zeros_like(mask),
                }
                hidden = sess.run(None, inputs)[0]
                v = (hidden * mask[..., None]).sum(1) / mask.sum(1, keepdims=True)
                result.append(
                    (v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-12)).astype("<f4")
                )
            return np.concatenate(result)
    except Exception:
        return None


def plain(value):
    return " ".join(str(value).replace("\x00", " ").split())


def segments(name, data):
    if not data or len(data) > 12_000_000:
        raise ValueError("file_size")
    fmt = Path(name.lower()).suffix
    buf = io.BytesIO(data)
    if fmt in (".docx", ".xlsx"):
        with zipfile.ZipFile(buf) as z:
            if len(z.filelist) > 2500 or sum(i.file_size for i in z.filelist) > 60_000_000:
                raise ValueError("archive_size")
        buf.seek(0)
    if fmt == ".pdf":
        from pypdf import PdfReader

        pdf = PdfReader(buf, strict=False)
        if pdf.is_encrypted or len(pdf.pages) > 300:
            raise ValueError("pdf_unavailable")
        for n, page in enumerate(pdf.pages):
            yield "p. " + str(n + 1), page.extract_text() or ""
    elif fmt == ".docx":
        import docx

        doc = docx.Document(buf)
        for i, p in enumerate(doc.paragraphs, 1):
            yield "¶ " + str(i), p.text
        for n, t in enumerate(doc.tables, 1):
            for i, row in enumerate(t.rows, 1):
                yield f"T{n} · R{i}", " | ".join(k.text for k in row.cells)
    elif fmt == ".xlsx":
        from openpyxl import load_workbook

        wb = load_workbook(buf, read_only=True, data_only=True, keep_links=False)
        try:
            for sh in wb:
                if sh.sheet_state != "visible":
                    continue
                if (sh.max_column or 0) > 512 or (sh.max_row or 0) > 15000:
                    raise ValueError("sheet_size")
                for i, row in enumerate(sh.values, 1):
                    yield sh.title + "!" + str(i), " | ".join(str(v) for v in row if v is not None)
        finally:
            wb.close()
    elif fmt in (".csv", ".tsv", ".md", ".txt"):
        for i, line in enumerate(data.decode("utf-8-sig").splitlines(), 1):
            yield "L" + str(i), line
    else:
        raise ValueError("file_type")


def ingest(p, name, blob):
    name = clean(Path(name).name, 220)
    try:
        data = base64.b64decode(blob, validate=True)
    except Exception:
        raise ValueError("file_type") from None
    sha = digest(data)
    with db() as c:
        if c.execute("SELECT 1 FROM files WHERE project=? AND sha=?", (p, sha)).fetchone():
            return dict(existing=True, sha=sha)
    from .claims import parse

    claims = parse(name, data)
    chunks = []
    try:
        for loc, segment in segments(name, data):
            s = plain(segment)
            for i in range(0, len(s), 540):
                chunks.append((loc + (f" +{i}" if i else ""), s[i : i + 600]))
                if len(chunks) > 900:
                    raise ValueError("chunk_limit")
    except Exception as e:
        if str(e) in [
            "chunk_limit",
            "pdf_unavailable",
            "file_size",
            "sheet_size",
            "archive_size",
            "file_type",
        ]:
            raise
        raise ValueError("file_type") from None
    if not chunks:
        raise ValueError("no_text")
    vecs = encode([s for _, s in chunks])
    with db() as c:
        c.execute(
            "INSERT OR IGNORE INTO files VALUES(?,?,?,?,?)", (p, sha, name, now(), len(chunks))
        )
        c.executemany(
            "INSERT OR IGNORE INTO claims VALUES(?,?,?,?,?,?,?,?)",
            [(p, sha, *rec) for rec in claims],
        )
        c.executemany(
            "INSERT OR IGNORE INTO chunks VALUES(?,?,?,?,?,?)",
            [
                (p, sha, i, l, b, vecs[i].tobytes() if vecs is not None else None)
                for i, (l, b) in enumerate(chunks)
            ],
        )
    return dict(existing=False, sha=sha, parts=len(chunks), semantic=vecs is not None)


def tokens(text):
    s = text.casefold()
    return set(
        re.findall(r"[a-z0-9][a-z0-9._-]+|[\u4e00-\u9fff](?=[\u4e00-\u9fff])[\u4e00-\u9fff]", s)
    ) | {
        s[i : i + 2]
        for i in range(len(s) - 1)
        if "\u4e00" <= s[i] <= "\u9fff" and "\u4e00" <= s[i + 1] <= "\u9fff"
    }


def relevance(q, t):
    a, b = tokens(q), tokens(t)
    return len(a & b) / max(1, len(a))


def lookup(p, q, maxn=6):
    with db() as c:
        rows = c.execute(
            "SELECT name,locator,body,sha,embedding FROM chunks JOIN files USING(project,sha) WHERE project=? ORDER BY chunks.rowid DESC LIMIT 20000",
            (p,),
        ).fetchall()
    if not rows:
        return [], "none"
    query = encode([q]) if any(r["embedding"] for r in rows) else None
    hits = []
    for row in rows:
        vec = row["embedding"]
        lex = relevance(q, row["body"])
        sim = (
            float(np.frombuffer(vec, dtype="<f4") @ query[0]) if vec and query is not None else None
        )
        if not lex and (sim is None or sim < 0.34):
            continue
        hits.append(
            dict(
                name=row["name"],
                locator=row["locator"],
                text=row["body"],
                sha=row["sha"],
                similarity=round(sim, 4) if sim is not None else None,
                score=round(0.55 * lex + 0.45 * (sim or 0), 5),
            )
        )
    return sorted(hits, key=lambda h: -h["score"])[
        :maxn
    ], "MiniLM" if query is not None else "lexical"
