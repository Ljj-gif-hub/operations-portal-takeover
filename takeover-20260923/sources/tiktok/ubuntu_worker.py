"""Ubuntu validation worker. No scheduling, token rotation, or message sending."""
from __future__ import annotations
import argparse
import fcntl
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
STATE = Path(os.environ.get("OPS_STATE_DIR", "/state"))
SHOPS = {"7494292581908252468", "7494199220033979767", "7496189225174141432", "7494550958964049423"}
FILES = ("daily_video_trend.json", "shop_daily_video_trend.json", "content_dashboard.json", "content_dashboard_ranges.json")


def atomic_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=".pending-", dir=path.parent)
    try:
        with os.fdopen(fd, "w") as stream:
            json.dump(data, stream, ensure_ascii=False)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(name, 0o640)
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def check_credentials():
    from tiktok_profit.config import Settings
    settings = Settings.from_env()
    settings.require_api_credentials()
    # No token values or rows are ever returned to logs.
    with sqlite3.connect(f"file:{settings.database_path}?mode=ro", uri=True) as db:
        shops = {str(row[0]) for row in db.execute("SELECT shop_id FROM shops")}
        if shops != SHOPS:
            raise ValueError("Expected exactly the four authorized US shops")
        expired = db.execute("SELECT COUNT(*) FROM sellers WHERE access_token IS NULL OR access_token='' OR access_token_expire_at IS NULL OR access_token_expire_at < ?", (int(datetime.now(timezone.utc).timestamp()) + 900,)).fetchone()[0]
        if expired:
            raise ValueError("Authorization expired or near expiry; refresh at the authoritative source")
    return settings


def validate_snapshot(data):
    if data.get("schema") != 1 or set(data["trends"]) != SHOPS or set(data["ranges"]) != SHOPS:
        raise ValueError("Incomplete shop scope")
    target = date.fromisoformat(data["sync"]["target_date"])
    for shop in SHOPS:
        rows = data["trends"][shop]
        if not rows or [r["date"] for r in rows] != sorted({r["date"] for r in rows}):
            raise ValueError("Missing, duplicate, or unsorted trend dates")
        for row in rows:
            if date.fromisoformat(row["date"]) > target or any(not isinstance(row[k], (int, float)) or row[k] < 0 for k in ("views", "orders")):
                raise ValueError("Invalid trend metric or future date")
        windows = data["ranges"][shop]
        if set(windows) != {"1", "7", "30", "60"}:
            raise ValueError("Incomplete range scope")
        ends = set()
        for days, item in windows.items():
            start, end = date.fromisoformat(item["start_date"]), date.fromisoformat(item["end_date"])
            if (end-start).days != int(days)-1 or end > target or item.get("sync_status") not in ("ok", "delayed"):
                raise ValueError("Invalid window or unsuccessful source")
            if str(item["shop_id"]) != shop or not item.get("synced_at") or end > date.fromisoformat(item["latest_available_date"]):
                raise ValueError("Invalid identity or source watermark")
            if item["total_videos"] != len(item["videos"]) or len({str(v["id"]) for v in item["videos"]}) != len(item["videos"]):
                raise ValueError("Video count mismatch or duplicate IDs")
            for field in ("channels", "products", "videos"):
                if not isinstance(item[field], list):
                    raise ValueError("Invalid collection")
            ends.add(end)
        if len(ends) != 1:
            raise ValueError("Inconsistent window end dates")
    return data


def publish(staging, status):
    snapshot = validate_snapshot({"schema": 1, "trends": json.loads((staging / FILES[1]).read_text()), "ranges": json.loads((staging / FILES[3]).read_text()), "sync": status})
    target = STATE / "content/snapshot.json"
    if target.exists():
        previous = json.loads(target.read_text())
        for shop in SHOPS:
            if snapshot["trends"][shop][-1]["date"] < previous["trends"][shop][-1]["date"] or any(snapshot["ranges"][shop][d]["end_date"] < previous["ranges"][shop][d]["end_date"] for d in ("1", "7", "30", "60")):
                raise ValueError("Source watermark regression; previous snapshot retained")
        shutil.copy2(target, STATE / "private/previous-snapshot.json")
    atomic_json(target, snapshot)
    return snapshot


def run(mode, report_date=None):
    os.umask(0o027)
    for directory in ("content", "private", "working", "staging"):
        (STATE / directory).mkdir(parents=True, exist_ok=True)
    with (STATE / "run.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(json.dumps({"status":"blocked", "reason":"already_running"})); return 75
        now = datetime.now(timezone.utc).isoformat()
        day = report_date or (datetime.now(ZoneInfo("America/Los_Angeles")).date()-timedelta(days=1)).isoformat()
        status = {"job": mode, "started_at": now, "target_date": day, "timezone":"America/Los_Angeles", "status":"blocked", "notification":"not_requested", "shops":sorted(SHOPS), "steps":{}}
        try:
            check_credentials()
            status["steps"]["credentials"] = "passed"
            env = dict(os.environ, PYTHONPATH=str(ROOT / "src"), ALLOW_TOKEN_REFRESH="0")
            if mode == "check":
                status["status"] = "succeeded"
            elif mode == "report-preview":
                preview = STATE / "private/report-preview.pending.json"
                with preview.open("w") as output, (STATE / "private/report-error.log").open("w") as errors:
                    result = subprocess.run([sys.executable, str(ROOT / "scripts/push_feishu_daily_report.py"), "--dry-run", "--date", day], env=env, cwd=ROOT, stdout=output, stderr=errors, timeout=1800)
                if result.returncode or not isinstance(json.loads(preview.read_text()), list):
                    raise ValueError("Report preview failed")
                preview.replace(STATE / f"private/report-{day}.json")
                status["status"] = "succeeded"
                status["steps"]["preview"] = "generated_not_business_approved"
            else:
                with tempfile.TemporaryDirectory(dir=STATE / "staging") as directory:
                    staging = Path(directory)
                    for name in FILES:
                        previous = STATE / "working" / name
                        if previous.exists(): shutil.copy2(previous, staging / name)
                    env["SYNC_DATA_DIR"] = str(staging)
                    with (STATE / "private/sync.log").open("w") as log:
                        for script in ("sync_daily_video_trend.py", "sync_content_dashboard.py"):
                            result = subprocess.run([sys.executable, str(ROOT / "dashboard/scripts" / script)], env=env, cwd=ROOT, stdout=log, stderr=log, timeout=1800)
                            status["steps"][script] = result.returncode
                    if any(code != 0 for key, code in status["steps"].items() if key.endswith(".py")):
                        raise ValueError("Source sync incomplete; previous published snapshot retained")
                    sync = {"synced_at":datetime.now(timezone.utc).isoformat(), "target_date":day, "timezone":"America/Los_Angeles", "status":"ok"}
                    publish(staging, sync)
                    for name in FILES:
                        if (staging / name).exists(): shutil.copy2(staging / name, STATE / "working" / name)
                    status["status"] = "succeeded"
                    status["steps"]["snapshot"] = "validated_published"
        except Exception as exc:
            status["status"] = "failed" if status["steps"].get("credentials") == "passed" else "blocked"
            status["error_type"] = type(exc).__name__  # Never log exception bodies/tokens.
        status["finished_at"] = datetime.now(timezone.utc).isoformat()
        atomic_json(STATE / "private" / f"{mode}-status.json", status)
        if mode == "sync-preview": atomic_json(STATE / "content/last-attempt.json", status)
        print(json.dumps(status))
        return 0 if status["status"] == "succeeded" else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("check", "sync-preview", "report-preview"), nargs="?", default="check")
    parser.add_argument("--date")
    args = parser.parse_args()
    if args.date:
        if args.mode != "report-preview": parser.error("--date only applies to report-preview")
        parsed = date.fromisoformat(args.date)
        if parsed >= datetime.now(ZoneInfo("America/Los_Angeles")).date(): parser.error("Report date must be a completed Los Angeles day")
    sys.exit(run(args.mode, args.date))
