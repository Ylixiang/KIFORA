"""Immutable objective review snapshots in the existing local research vault.

The first version registers a project note. Its unique ID scopes this project's
versions, even if an old project is later removed and its name is reused.
No decisions are inferred from the snapshot or copied from its parent.
"""

import json

_MAX_BYTES = 2 * 1024 * 1024

# Scope both sides of each lookup. A removed registration note cannot match
# a new note just because the two projects have the same display name.
_SUMMARY = """
SELECT v.id, v.created, v.title, v.cutoff, v.parent, v.digest,
       COALESCE(d.status, 'pending') AS status
"""
_SCOPE = """
FROM objective_versions v
JOIN notes n ON n.id = v.anchor AND n.project = v.project
LEFT JOIN objective_decisions d ON d.id = v.id
WHERE v.project = ?
"""


def _init(c):
    c.execute("""
        CREATE TABLE IF NOT EXISTS objective_versions (
            id TEXT PRIMARY KEY, project TEXT NOT NULL, anchor TEXT NOT NULL,
            created TEXT NOT NULL, title TEXT NOT NULL,
            cutoff INTEGER NOT NULL CHECK(cutoff > 0),
            parent TEXT, digest TEXT NOT NULL, body TEXT NOT NULL
        )
    """)
    c.execute("""
        CREATE INDEX IF NOT EXISTS objective_project ON objective_versions(project)
    """)
    c.execute("""
        CREATE TABLE IF NOT EXISTS objective_decisions (
            id TEXT PRIMARY KEY,
            status TEXT NOT NULL CHECK(status IN ('accepted','rejected')),
            reason TEXT NOT NULL, created TEXT NOT NULL
        )
    """)


def _snapshot(vault, snap):
    if (
        not isinstance(snap, dict)
        or type(snap.get("cutoff")) is not int
        or not 1 <= snap["cutoff"] <= 2**53 - 1
        or not isinstance(snap.get("case"), dict)
        or not isinstance(snap.get("report"), dict)
    ):
        raise ValueError("invalid_snapshot")
    title = vault.clean(snap.get("title"), 300)
    try:
        body = json.dumps(
            snap,
            ensure_ascii=False,
            allow_nan=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        size = len(body.encode("utf-8"))
    except (ValueError, TypeError, RecursionError) as exc:
        raise ValueError("invalid_snapshot") from exc
    if size > _MAX_BYTES:
        raise ValueError("snapshot_too_large")
    return title, snap["cutoff"], body


def _item(vault, c, project, ident):
    row = c.execute(
        _SUMMARY + ", v.body, d.created AS decided, d.reason " + _SCOPE + " AND v.id=?",
        (project, vault.clean(ident, 64)),
    ).fetchone()
    if row is None:
        raise ValueError("missing_version")
    item = dict(row)
    body = item.pop("body")
    if item["digest"] != vault.digest(body):
        raise ValueError("invalid_digest")
    snapshot = json.loads(body)
    if snapshot["cutoff"] != item["cutoff"] or vault.clean(snapshot["title"], 300) != item["title"]:
        raise ValueError("invalid_digest")
    created, reason = item.pop("decided"), item.pop("reason")
    decision = {"status": item["status"], "reason": reason, "created": created} if created else None
    return dict(item, project=project, snapshot=snapshot, decision=decision)


def _note(vault, c, project, text):
    # Use this transaction, not vault.remember(), which opens another connection.
    key = vault.token()
    c.execute(
        "INSERT INTO notes(id,project,created,report,body) VALUES(?,?,?,?,?)",
        (key, project, vault.now(), "", vault.clean(text, 2500)),
    )
    return key


def _save(vault, c, project, payload):
    title, cutoff, body = _snapshot(vault, payload.get("snapshot"))
    parent = payload.get("parent")
    if parent not in ("", None):
        parent = _item(vault, c, project, parent)["id"]
    else:
        parent = None
    row = c.execute("SELECT v.anchor " + _SCOPE + " LIMIT 1", (project,)).fetchone()
    anchor = (
        row[0]
        if row
        else _note(
            vault,
            c,
            project,
            "已建立目标复核版本记录。 / Objective review history started.",
        )
    )
    ident = vault.token()
    c.execute(
        """INSERT INTO objective_versions
           (id,project,anchor,created,title,cutoff,parent,digest,body)
           VALUES(?,?,?,?,?,?,?,?,?)""",
        (
            ident,
            project,
            anchor,
            vault.now(),
            title,
            cutoff,
            parent,
            vault.digest(body),
            body,
        ),
    )
    return ident


def _decide(vault, c, project, payload):
    item = _item(vault, c, project, payload.get("id"))
    if item["decision"]:
        raise ValueError("already_decided")
    status = payload.get("status")
    if status not in ("accepted", "rejected"):
        raise ValueError("invalid_field")
    reason = vault.clean(payload.get("reason"), 1800)
    c.execute(
        "INSERT INTO objective_decisions(id,status,reason,created) VALUES(?,?,?,?)",
        (item["id"], status, reason, vault.now()),
    )
    label = "已接受 / Accepted" if status == "accepted" else "已驳回 / Rejected"
    _note(
        vault,
        c,
        project,
        f"目标复核 / Objective review · {item['title']} · R{item['cutoff']} · "
        f"{label} · {reason} · {item['id']}",
    )
    return item["id"]


def handle(vault, payload):
    """Dispatch a local project RPC. All IDs are checked inside the project."""
    if not isinstance(payload, dict):
        raise ValueError("invalid_field")  # noqa: TRY004 - RPC maps ValueError codes.
    project = vault.project(payload.get("project"))
    op = payload.get("op")
    if op not in ("o_list", "o_get", "o_save", "o_decide"):
        raise ValueError("invalid_op")
    with vault.db() as c:
        if op in ("o_save", "o_decide"):
            # Serialize parent lookup and insertion, including first-save races.
            c.execute("BEGIN IMMEDIATE")
        _init(c)
        if op == "o_list":
            rows = c.execute(_SUMMARY + _SCOPE + " ORDER BY v.rowid DESC", (project,))
            return {"items": [dict(row) for row in rows]}
        if op == "o_save":
            ident = _save(vault, c, project, payload)
        elif op == "o_decide":
            ident = _decide(vault, c, project, payload)
        else:
            ident = payload.get("id")
        return {"item": _item(vault, c, project, ident)}
