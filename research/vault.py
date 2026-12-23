"""Per-user evidence storage. Only public queries share a response cache."""

from pathlib import Path
import os, json, sqlite3, hashlib, uuid, contextlib, time, re
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]


def home():
    return Path(
        os.environ.get("KIFORA_HOME", Path.home() / ".kifora-agent")
    ).expanduser()


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def digest(s):
    return hashlib.sha256(s if isinstance(s, bytes) else s.encode()).hexdigest()


def token():
    return uuid.uuid4().hex


def clean(s, limit=120, allow_empty=False):
    if (
        not isinstance(s, str)
        or len(s) > limit
        or any(ord(c) < 32 and c not in "\t\r\n" for c in s)
    ):
        raise ValueError("invalid_field")
    s = " ".join(s.split())
    if not s and not allow_empty:
        raise ValueError("empty_field")
    return s


def project(s):
    return clean(s, 64)


@contextlib.contextmanager
def db():
    root = home() / "vault"
    root.mkdir(exist_ok=True, parents=True, mode=0o700)
    with contextlib.closing(sqlite3.connect(root / "evidence.sqlite3", timeout=10)) as c:
        c.row_factory = sqlite3.Row
        c.executescript("""
        CREATE TABLE IF NOT EXISTS cache(k TEXT PRIMARY KEY,stamp REAL, created TEXT,rows TEXT);
        CREATE TABLE IF NOT EXISTS files(project TEXT,sha TEXT,name TEXT,created TEXT,parts INTEGER,PRIMARY KEY(project,sha));
        CREATE TABLE IF NOT EXISTS chunks(project TEXT,sha TEXT,idx INTEGER,locator TEXT,body TEXT,embedding BLOB,PRIMARY KEY(project,sha,idx));
        CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY, project TEXT,created TEXT,question TEXT,mode TEXT,body TEXT);
        CREATE TABLE IF NOT EXISTS claims(project TEXT,sha TEXT,line INTEGER,label TEXT,condition TEXT,unit TEXT,source TEXT,value TEXT,PRIMARY KEY(project,sha,line));
        CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,project TEXT,created TEXT,report TEXT,body TEXT);
        CREATE TABLE IF NOT EXISTS edges(project TEXT,report TEXT,src TEXT,kind TEXT,dst TEXT,UNIQUE(project,report,src,kind,dst));
        CREATE INDEX IF NOT EXISTS report_scope ON reports(project);
        """)
        with c:
            yield c


def cached(source, q, n, fetch, refresh=False):
    key = digest(dump([source, q, n, "5.1"]))
    with db() as c:
        prior = c.execute("SELECT * FROM cache WHERE k=?", (key,)).fetchone()
    if not refresh and prior and 0 <= time.time() - prior["stamp"] < 86400:
        return json.loads(prior["rows"]), "cached", prior["created"], ""
    try:
        rows = fetch(source, q, n)
        if not isinstance(rows, list):
            raise RuntimeError("invalid_response")
        mode = "live" if rows else "empty"
    except Exception as e:
        msg = str(e)
        if re.search(r"\b429\b|_429|rate limit", msg, re.I):
            reason = "rate_limit"
        elif "credential" in msg.lower() or "missing_key" in msg.lower():
            reason = "credentials"
        elif "timeout" in msg.lower():
            reason = "timeout"
        elif re.fullmatch(r"HTTP \d{3}|enzyme_http_\d{3}|[a-z_]{1,60}", msg):
            reason = msg
        else:
            reason = "unavailable"
        if prior:
            return json.loads(prior["rows"]), "stale", prior["created"], reason
        return [], "failed", now(), reason
    stamp = now()
    if rows:
        with db() as c:
            c.execute(
                "INSERT OR REPLACE INTO cache VALUES(?,?,?,?)",
                (key, time.time(), stamp, dump(rows)),
            )
    return rows, mode, stamp, ""


def save_report(report):
    with db() as c:
        c.execute(
            "INSERT INTO reports VALUES(?,?,?,?,?,?)",
            (
                report["id"],
                report["project"],
                report["created"],
                report["question"],
                report["mode"],
                dump(report),
            ),
        )
        c.executemany(
            "INSERT OR IGNORE INTO edges VALUES(?,?,?,?,?)",
            [(report["project"], report["id"], *edge) for edge in report["edges"]],
        )
    return report


def get_report(p, rid):
    with db() as c:
        r = c.execute(
            "SELECT body FROM reports WHERE project=? AND id=?", (p, clean(rid))
        ).fetchone()
    if not r:
        raise ValueError("missing_report")
    return json.loads(r[0])


def overview(p, query=""):
    with db() as c:

        def many(q, args=()):
            return [dict(x) for x in c.execute(q, args)]

        projects = [
            r[0]
            for r in c.execute(
                "SELECT project FROM files UNION SELECT project FROM reports UNION SELECT project FROM notes ORDER BY 1"
            )
        ]
        history = many(
            "SELECT id,created,question,mode FROM reports WHERE project=? AND instr(lower(question),lower(?))>0 ORDER BY rowid DESC LIMIT 100",
            (p, query),
        )
        files = many(
            "SELECT name,created,sha,parts FROM files WHERE project=? ORDER BY rowid DESC", (p,)
        )
        notes = many("SELECT * FROM notes WHERE project=? ORDER BY rowid DESC LIMIT 100", (p,))
        count = c.execute("SELECT COUNT(*) FROM edges WHERE project=?", (p,)).fetchone()[0]
    return dict(
        project=p, projects=projects, history=history, files=files, notes=notes, edges=count
    )


def remember(p, rid, body):
    if rid:
        get_report(p, rid)
    with db() as c:
        c.execute(
            "INSERT INTO notes VALUES(?,?,?,?,?)", (token(), p, now(), rid, clean(body, 2500))
        )
    return overview(p)


def prior(p, mode):
    with db() as c:
        row = c.execute(
            "SELECT body FROM reports WHERE project=? AND mode=? ORDER BY rowid DESC LIMIT 1",
            (p, mode),
        ).fetchone()
    return json.loads(row[0]) if row else None
