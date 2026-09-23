"""Single daily entrypoint for NAS and Sites; never sends a Feishu message."""
from pathlib import Path
import fcntl
import subprocess
import sys
import json
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

SCRIPTS = Path(__file__).resolve().parent


def main():
    with (SCRIPTS.parent / ".sync-dashboard.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        codes = {}
        for script in ("sync_daily_video_trend.py", "sync_content_dashboard.py"):
            print(f"Starting {script}", flush=True)
            codes[script] = subprocess.run([sys.executable, "-u", str(SCRIPTS / script)]).returncode
        status = {
            "synced_at": datetime.now(timezone.utc).isoformat(),
            "target_date": (datetime.now(ZoneInfo("America/Los_Angeles")).date() - timedelta(days=1)).isoformat(),
            "timezone": "America/Los_Angeles",
            "status": "error" if any(codes.values()) else "ok",
            "steps": codes,
        }
        path = SCRIPTS.parent / "app/data/sync_status.json"
        temporary = path.with_suffix(".json.tmp")
        temporary.write_text(json.dumps(status, ensure_ascii=False, indent=2) + "\n")
        temporary.replace(path)
        return int(any(codes.values()))


if __name__ == "__main__":
    sys.exit(main())
