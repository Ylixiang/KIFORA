"""Exact source transcription checks for optional, user-provided evidence ledgers."""

import csv, io, re
from decimal import Decimal
from collections import defaultdict
from pathlib import Path

COLUMNS = ["claim", "condition", "unit", "source", "value"]


def parse(name, raw):
    ext = Path(name).suffix.lower()
    if ext not in (".csv", ".tsv"):
        return []
    stream = csv.DictReader(
        io.StringIO(raw.decode("utf-8-sig")), delimiter="," if ext == ".csv" else "\t"
    )
    if set(stream.fieldnames or []) != set(COLUMNS):
        return []
    if len(stream.fieldnames) != len(COLUMNS):
        raise ValueError("claim_format")
    group = []
    for row in stream:
        if len(row) != len(COLUMNS) or any(
            not v or not v.strip() or len(v) > 220 for v in row.values()
        ):
            raise ValueError("claim_format")
        fields = [row[col].strip() for col in COLUMNS]
        if not re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)", fields[-1]):
            raise ValueError("claim_format")
        group.append((stream.line_num, *fields))
    return group


def check(rows):
    grouped = defaultdict(list)
    for row in rows:
        k = (row["label"], row["condition"], row["unit"], row["source"])
        grouped[k].append(row)
    alerts = []
    for (name, condition, unit, source), observations in grouped.items():
        values = {Decimal(o["value"]) for o in observations}
        if len(values) < 2:
            continue
        vals = ", ".join(str(v) for v in sorted(values)[:8])
        sources = [
            o["name"] + " · L" + str(o["line"]) + " · " + o["sha"][:10] for o in observations
        ][:12]
        alerts.append(
            dict(
                id="check" + str(len(alerts) + 1),
                level="conflict",
                tags=["consistency"],
                zh=f"同一来源出现不同记录值，需核对转录或精度。{name} · {condition} · {unit} · {source} · {vals}",
                en=f"Different records from the same source. Check precision and transcription. {name} · {condition} · {unit} · {source} · {vals}",
                sources=sources,
            )
        )
    return alerts[:50]
