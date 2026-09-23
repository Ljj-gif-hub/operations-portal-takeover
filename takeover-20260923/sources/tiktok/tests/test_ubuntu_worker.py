import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("worker", Path(__file__).resolve().parents[1] / "ubuntu_worker.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)

def fixture():
    from datetime import date, timedelta
    end = date(2026,9,7)
    return {"schema":1,"sync":{"target_date":"2026-09-07"},
        "trends":{s:[{"date":"2026-09-07","views":0,"orders":0}] for s in worker.SHOPS},
        "ranges":{s:{d:{"shop_id":s,"start_date":(end-timedelta(days=int(d)-1)).isoformat(),"end_date":end.isoformat(),"latest_available_date":end.isoformat(),"synced_at":"2026-09-08T08:00:00Z","sync_status":"ok","total_videos":0,"videos":[],"channels":[],"products":[]} for d in ("1","7","30","60")} for s in worker.SHOPS}}

class WorkerTests(unittest.TestCase):
    def test_real_zero_accepted(self):
        worker.validate_snapshot(fixture())

    def test_missing_shop_rejected(self):
        data=fixture(); data["ranges"].pop(next(iter(worker.SHOPS)))
        with self.assertRaises(ValueError): worker.validate_snapshot(data)

    def test_wrong_window_rejected(self):
        data=fixture(); data["ranges"][next(iter(worker.SHOPS))]["7"]["start_date"]="2026-09-07"
        with self.assertRaises(ValueError): worker.validate_snapshot(data)

    def test_failed_source_rejected(self):
        data=fixture(); data["ranges"][next(iter(worker.SHOPS))]["1"]["sync_status"]="error"
        with self.assertRaises(ValueError): worker.validate_snapshot(data)

    def test_duplicate_trends_rejected(self):
        data=fixture(); rows=data["trends"][next(iter(worker.SHOPS))]; rows.append(rows[0])
        with self.assertRaises(ValueError): worker.validate_snapshot(data)

    def test_publish_rejects_bad_data_preserves_previous(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory); (root/"content").mkdir(); (root/"private").mkdir(); (root/"staging").mkdir()
            data=fixture(); worker.atomic_json(root/"content/snapshot.json",data)
            before=(root/"content/snapshot.json").read_bytes()
            worker.atomic_json(root/"staging/shop_daily_video_trend.json",{})
            worker.atomic_json(root/"staging/content_dashboard_ranges.json",{})
            with patch.object(worker,"STATE",root),self.assertRaises(ValueError): worker.publish(root/"staging",data["sync"])
            self.assertEqual(before,(root/"content/snapshot.json").read_bytes())

    def test_blocked_credentials_do_not_start_api(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(worker,"STATE",Path(directory)), patch.object(worker,"check_credentials",side_effect=ValueError("secret must not appear")), patch.object(worker.subprocess,"run") as run:
            self.assertEqual(worker.run("sync-preview"),1); run.assert_not_called()
            status=(Path(directory)/"content/last-attempt.json").read_text()
            self.assertNotIn("secret must not appear",status)
            self.assertEqual(json.loads(status)["notification"],"not_requested")
