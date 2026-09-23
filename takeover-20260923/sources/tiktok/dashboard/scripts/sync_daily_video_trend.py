from __future__ import annotations

import json
import os
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

DASHBOARD = Path(__file__).resolve().parents[1]
ROOT = DASHBOARD.parent
sys.path.insert(0, str(ROOT / "src"))
os.chdir(ROOT)

from tiktok_profit.client import TikTokShopClient
from tiktok_profit.config import Settings
from tiktok_profit.db import Database
from tiktok_profit.auth import refresh_token
from tiktok_profit.repository import Repository

DATA_DIR = Path(os.environ.get("SYNC_DATA_DIR", str(DASHBOARD / "app/data")))
DATA_PATH = DATA_DIR / "daily_video_trend.json"
SHOP_DATA_PATH = DATA_DIR / "shop_daily_video_trend.json"


def refresh_expiring_access_tokens(settings: Settings, repo: Repository) -> None:
    """Refresh short-lived seller tokens before a scheduled pull.

    The refresh token remains in the local database; only the renewed token
    response is persisted. A temporary refresh failure is non-fatal while the
    existing access token is still valid.
    """
    if os.environ.get("ALLOW_TOKEN_REFRESH") != "1":
        return  # Validation must not rotate the old scheduler's authorization.
    now = int(time.time())
    for seller in repo.sellers():
        expires_at = int(seller["access_token_expire_at"] or 0)
        if expires_at > now + 24 * 60 * 60:
            continue
        try:
            payload = refresh_token(
                settings.auth_base,
                settings.app_key,
                settings.app_secret,
                seller["refresh_token"],
            )
            renewed = payload.get("data") or {}
            renewed["open_id"] = renewed.get("open_id") or seller["open_id"]
            renewed["seller_name"] = renewed.get("seller_name") or seller["seller_name"]
            renewed["seller_base_region"] = renewed.get("seller_base_region") or seller["base_region"]
            repo.save_seller(renewed)
            print(f"Refreshed token for {seller['seller_name'] or seller['open_id']}")
        except Exception as exc:
            message = f"token refresh failed for {seller['seller_name'] or seller['open_id']}: {exc}"
            # Let requests for this seller fail inside the per-shop isolation;
            # one expired authorization must not block every other shop.
            print(f"WARN token refresh failed for {seller['seller_name']}: {type(exc).__name__}; code={getattr(exc, 'code', None)}", file=sys.stderr)


def fetch_day(client: TikTokShopClient, shop: dict, day: date) -> dict:
    params = {
        "shop_cipher": shop["shop_cipher"],
        "start_date_ge": day.isoformat(),
        "end_date_lt": (day + timedelta(days=1)).isoformat(),
        "account_type": "ALL",
        "currency": "USD",
        "page_size": 100,
        "sort_field": "views",
        "sort_order": "DESC",
    }
    videos, page_token, latest, seen = [], None, None, set()
    while True:
        # TikTok API occasionally drops the TLS connection before returning a
        # response. Retry the same read-only request so one transient failure
        # does not skip the whole daily backfill.
        last_error = None
        for attempt in range(3):
            try:
                payload = client.request(
                    "GET",
                    "/analytics/202605/shop_videos/performance",
                    params=params | {"page_token": page_token},
                )
                break
            except Exception as exc:
                last_error = exc
                if attempt == 2:
                    raise
                time.sleep(2 ** attempt)
        else:  # pragma: no cover - loop either breaks or raises
            raise last_error
        data = payload.get("data") or {}
        if data.get("latest_available_date"):
            latest = min(latest or data["latest_available_date"], data["latest_available_date"])
        videos.extend(data.get("videos") or [])
        next_token = data.get("next_page_token")
        if not next_token:
            break
        if next_token in seen:
            raise RuntimeError("API pagination repeated; incomplete result rejected")
        seen.add(next_token)
        page_token = next_token
    return {
        "date": day.isoformat(),
        "views": sum(item.get("views", 0) for item in videos),
        "orders": sum(item.get("sku_orders", 0) for item in videos),
        "latest_available_date": latest,
    }


def main() -> None:
    existing = json.loads(DATA_PATH.read_text()) if DATA_PATH.exists() else []
    history = {row["date"]: row for row in existing}
    settings = Settings.from_env()
    repo = Repository(Database(settings.database_path))
    refresh_expiring_access_tokens(settings, repo)
    # TikTok Shop US analytics are reported by the seller's US day.  The
    # scheduler runs in China time, so date.today() could previously ask for a
    # Los Angeles day that was still in progress and write a misleading 0.
    yesterday = datetime.now(ZoneInfo("America/Los_Angeles")).date() - timedelta(days=1)

    # 首次运行补7天；后续每天重查最近3天，修正平台延迟回传。
    shop_history = json.loads(SHOP_DATA_PATH.read_text()) if SHOP_DATA_PATH.exists() else {}
    failures = []
    successes = 0
    for shop in repo.shops():
        rows = {row["date"]: row for row in shop_history.get(shop["shop_id"], [])}
        client = TikTokShopClient(settings.app_key, settings.app_secret, shop["access_token"], settings.api_base)
        offsets = range(6, -1, -1) if len(rows) < 7 else range(2, -1, -1)
        try:
            for offset in offsets:
                row = fetch_day(client, shop, yesterday - timedelta(days=offset))
                if day_is_available(row):
                    rows[row["date"]] = {k: row[k] for k in ("date", "views", "orders")}
            shop_history[shop["shop_id"]] = sorted(rows.values(), key=lambda row: row["date"])[-90:]
            successes += 1
        except Exception as exc:
            # Preserve the last good history for a temporarily unreachable
            # shop; the next run will backfill the most recent three US days.
            failures.append(f"{shop['shop_name'] or shop['shop_id']}: {type(exc).__name__}, code={getattr(exc, 'code', None)}")
            print(f"WARN sync skipped {failures[-1]}", file=sys.stderr)

    if not successes:
        raise RuntimeError("所有店铺同步失败；未覆盖历史数据。" + " | ".join(failures))

    history = {row["date"]: row for row in shop_history.get("7494292581908252468", [])}

    result = sorted(history.values(), key=lambda row: row["date"])[-90:]
    DATA_PATH.parent.mkdir(parents=True, exist_ok=True)
    DATA_PATH.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    SHOP_DATA_PATH.write_text(json.dumps(shop_history, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"data": result[-7:], "failures": failures}, ensure_ascii=False))
    if failures:
        raise RuntimeError("部分店铺同步失败，已保留历史：" + " | ".join(failures))


def day_is_available(row):
    # Use the API watermark, not nonzero metrics: zero can be a real result.
    return bool(row.get("latest_available_date") and row["date"] <= row["latest_available_date"])


if __name__ == "__main__":
    main()
