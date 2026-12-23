"""Rebuild the EC name index from ENZYME. Retain active identifiers and official names only."""

import re
from collections import Counter
from pathlib import Path
import sys
import requests

URL = "https://ftp.expasy.org/databases/enzyme/enzyme.dat"
FILE = Path(__file__).resolve().parents[1] / "data" / "ec.tsv"


def extract(lines):
    lookup = {}
    release = None
    for s in lines:
        if s.startswith("CC   Release of "):
            release = s.split("of ", 1)[1]
        elif s.startswith("ID   "):
            key = s[5:].strip()
            assert key not in lookup
            lookup[key] = []
        elif s.startswith("DE   "):
            lookup[key].append(s[5:].strip())
    assert release
    active = []
    for key, parts in lookup.items():
        name = " ".join(parts).removesuffix(".")
        if not name.lower().startswith(("deleted entry", "transferred entry")):
            assert name and re.fullmatch(r"[1-7]\.\d+\.\d+\.n?\d+", key)
            active.append(key + "\t" + name)
    assert len(active) > 6500
    return "\n".join([release, *active]) + "\n"


if __name__ == "__main__":
    FILE.parent.mkdir(parents=True, exist_ok=True)
    if "--refresh" in sys.argv:
        with requests.get(URL, stream=True, timeout=40) as r:
            r.raise_for_status()
            names = extract(s.decode("latin1") for s in r.iter_lines())
        FILE.write_text(names, encoding="utf-8")
    elif "--local" in sys.argv:
        FILE.write_text(extract(Path(sys.argv[-1]).read_text().splitlines()), encoding="utf-8")
    release, *rows = FILE.read_text().splitlines()
    assert len(rows) == len({r.split("\t")[0] for r in rows})
    assert all(r.count("\t") == 1 for r in rows)
    print(release, len(rows), Counter(r[0] for r in rows))
