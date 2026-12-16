"""Read-only approval and export checks for the local Codex automations (macOS)."""
import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import uuid
from zoneinfo import ZoneInfo

ZONE = ZoneInfo("Europe/Amsterdam")


def eligible(db, vault):
    config = {k: json.loads(v) for k, v in db.execute(
        "SELECT name,value FROM assistant_config WHERE name IN ('vault','access')")}
    if config.get("vault") != str(vault.resolve()):
        raise ValueError("Selected vault does not match the approval destination")
    policy = config.get("access")
    # Never infer a wider scope from absent or malformed settings.
    if not (isinstance(policy, dict)
            and isinstance(policy.get("excluded"), list)
            and all(isinstance(f, str) and re.fullmatch(r"[\w-]{1,64}", f, re.ASCII)
                    for f in policy["excluded"])
            and all(isinstance(policy.get(k), str) and
                    (not policy[k] or re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", policy[k]))
                    for k in ("from", "until"))):
        raise ValueError("Check and save AI app permissions in Yogurt Local before retrying")
    try:
        for key in ("from", "until"):
            if policy[key]:
                dt.date.fromisoformat(policy[key])
        if policy["until"] and policy["from"] > policy["until"]:
            raise ValueError
    except ValueError as error:
        raise ValueError("Check the date range in AI app permissions") from error
    excluded = set(policy["excluded"])
    result = {}
    for mid, start in db.execute("""
        SELECT id,started_at FROM meetings WHERE trashed_at IS NULL
        AND state IN ('done','stopped') AND id NOT IN (SELECT meeting_id FROM private_meetings)
    """):
        day = dt.datetime.fromtimestamp(start / 1000, ZONE).date().isoformat()
        if day < policy["from"] or (policy["until"] and day > policy["until"]):
            continue
        if any(f in excluded for f, in db.execute(
                "SELECT folder_id FROM folder_meetings WHERE meeting_id=?", (mid,))):
            continue
        result[mid] = start
    return result


def approvals(db, vault):
    visible = eligible(db, vault)
    log = (vault / "Wiki/Log.md").read_text()
    groups = {}
    for mid, key, raw in db.execute("""
        SELECT meeting_id,key,data FROM assistant_tracked
        WHERE json_extract(data,'$.decision') = 'approved'
    """):
        record = json.loads(raw)
        aid = record["approvalId"]
        if uuid.UUID(aid).version != 4 or str(uuid.UUID(aid)) != aid:
            raise ValueError("Invalid approval ID")
        if record["vault"] != str(vault.resolve()) or record["handled"] is not True:
            continue
        if f"%% yogurt-approval: {aid} %%" in log:
            continue
        if aid not in groups:
            groups[aid] = (key, record, set())
        old_key, old, ids = groups[aid]
        if old != record or old_key != key:
            raise ValueError("Conflicting approval receipts")
        ids.add(mid)
    pending = []
    blocked = 0
    for key, record, ids in groups.values():
        if ids != set(record["sources"]) or not ids.issubset(visible):
            blocked += 1
            continue
        pending.append(dict(approvalId=record["approvalId"], actionKey=key,
                            acceptedAt=dt.datetime.fromtimestamp(record["at"]/1000, ZONE).isoformat(),
                            action=record["text"], distinctFrom=record["distinctFrom"],
                            sources=["yogurt://meeting/" + mid for mid in sorted(ids)]))
    return {"pending": pending, "blocked": blocked}


def exports(db, vault):
    visible = eligible(db, vault)
    folder = vault.parent / "MEETINGS"
    if not folder.is_dir() or folder.is_symlink():
        raise ValueError("Missing or linked export folder")
    allowed = []
    blocked = 0
    for p in sorted(folder.rglob("*")):
        if p.suffix.lower() != ".md" or p.is_symlink() or not p.is_file():
            continue
        # Inspect only the frontmatter until the meeting is verified.
        ids = []
        with p.open("rb") as f:
            if f.readline(128).strip() == b"---":
                for _ in range(256):
                    line = f.readline(8192).strip()
                    if line == b"---":
                        break
                    if line.startswith(b"yogurt-id:"):
                        ids.append(line.split(b":", 1)[1].strip().strip(b"\"'").decode())
                else:
                    ids.clear()
            if len(ids) != 1 or ids[0] not in visible:
                blocked += 1
                continue
            f.seek(0)
            allowed.append(dict(file=str(p), meeting=ids[0], sha256=hashlib.sha256(f.read()).hexdigest()))
    return {"eligible": allowed, "blocked": blocked}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["pending", "exports"])
    parser.add_argument("--vault", type=Path, default=Path.home() / "Desktop/FE CHAPTER/FE Chapter Vault")
    args = parser.parse_args()
    path = Path.home() / "Library/Application Support/Yogurt/yogurt.db"
    with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        print(json.dumps((exports if args.mode == "exports" else approvals)(db, args.vault)))
