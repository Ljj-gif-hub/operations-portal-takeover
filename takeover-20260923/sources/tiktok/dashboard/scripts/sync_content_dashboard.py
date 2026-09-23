from __future__ import annotations

import json
import os
import sys
import time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from decimal import Decimal
from pathlib import Path

DASHBOARD = Path(__file__).resolve().parents[1]
ROOT = DASHBOARD.parent
sys.path.insert(0, str(ROOT / "src"))
os.chdir(ROOT)

from tiktok_profit.client import TikTokShopClient
from tiktok_profit.config import Settings
from tiktok_profit.db import Database
from tiktok_profit.repository import Repository
from sync_daily_video_trend import refresh_expiring_access_tokens

DATA_DIR = Path(os.environ.get("SYNC_DATA_DIR", str(DASHBOARD / "app/data")))
OUT = DATA_DIR / "content_dashboard.json"
RANGE_OUT = DATA_DIR / "content_dashboard_ranges.json"
TYPE_NAMES = {"AFFILIATE_ACCOUNTS": "达人账号", "MARKETING_ACCOUNTS": "营销账号", "OFFICIAL_ACCOUNTS": "官方账号"}


def money(value):
    if isinstance(value, dict):
        return Decimal(str(value.get("amount") or value.get("value") or 0))
    return Decimal(str(value or 0))


def collapse_empty_affiliate_rows(rows):
    """Drop zero-valued affiliate copies of the same official/channel video.

    The ALL response can include a populated marketing/official row and an
    empty affiliate row for one video. Keep real zero-view videos and reject
    ambiguous duplicates instead of choosing whichever page arrived first.
    """
    grouped = defaultdict(list)
    for row in rows:
        video_id = str(row.get("id") or "")
        if not video_id:
            raise RuntimeError("API video row is missing its ID")
        if row not in grouped[video_id]:
            grouped[video_id].append(row)

    def same_identity(a, b):
        ca, cb = a.get("creator") or {}, b.get("creator") or {}
        ua = ca.get("user_name") or a.get("username")
        ub = cb.get("user_name") or b.get("username")
        # Video ID is the primary identity; TikTok can omit creator and time
        # on both copies of an official video. Reject conflicting known data.
        pairs = ((ua, ub), (ca.get("open_id"), cb.get("open_id")),
                 (a.get("video_post_time"), b.get("video_post_time")))
        return all(not (left and right) or left == right for left, right in pairs)

    def products_covered(row, other):
        def keys(value):
            return {str(p.get("id") or p.get("name") or "") for p in value.get("products") or []}
        current, covering = keys(row), keys(other)
        return "" not in current and current <= covering

    def empty_affiliate(row):
        metrics = ("views", "sku_orders", "gmv", "items_sold", "avg_customers", "click_through_rate", "gpm")
        return ((row.get("creator") or {}).get("author_type") == "AFFILIATE_ACCOUNTS"
                and all(money(row.get(key)) == 0 for key in metrics))

    result = []
    for video_id, group in grouped.items():
        kept = [row for row in group if not (
            empty_affiliate(row) and any(
                (other.get("creator") or {}).get("author_type") in ("OFFICIAL_ACCOUNTS", "MARKETING_ACCOUNTS")
                and same_identity(row, other) and products_covered(row, other) for other in group
            )
        )]
        if len(kept) != 1:
            raise RuntimeError(f"Conflicting API rows for video {video_id}; previous shop snapshot retained")
        result.extend(kept)
    return result


def fetch_videos(client, shop, days=60, end=None):
    end = end or datetime.now(ZoneInfo("America/Los_Angeles")).date()
    base = {
        "shop_cipher": shop["shop_cipher"],
        "start_date_ge": (end - timedelta(days=days)).isoformat(),
        "end_date_lt": end.isoformat(),
        "account_type": "ALL",
        "currency": "USD",
        "page_size": 100,
        "sort_field": "views",
        "sort_order": "DESC",
    }
    videos, token, seen, latest = [], None, set(), None
    while True:
        for attempt in range(3):
            try:
                payload = client.request("GET", "/analytics/202605/shop_videos/performance", params=base | {"page_token": token})
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(2 ** attempt)
        data = payload.get("data") or {}
        if data.get("latest_available_date"):
            latest = min(latest or data["latest_available_date"], data["latest_available_date"])
        videos.extend(data.get("videos") or [])
        next_token = data.get("next_page_token")
        if not next_token:
            return videos, latest
        if next_token in seen:
            raise RuntimeError("API pagination repeated; incomplete result rejected")
        seen.add(next_token)
        token = next_token


def summarize(shop, rows, latest_date):
    source_row_count = len(rows)
    rows = collapse_empty_affiliate_rows(rows)
    channels = defaultdict(lambda: {"videos": 0, "views": 0, "orders": 0, "gmv": Decimal("0")})
    products = defaultdict(lambda: {"videos": 0, "views": 0, "orders": 0})
    video_rows = []
    for row in rows:
        creator = row.get("creator") or {}
        account = creator.get("user_name") or row.get("username") or "未知账号"
        channel = channels[(account, TYPE_NAMES.get(creator.get("author_type"), creator.get("author_type") or "其他账号"))]
        channel["videos"] += 1
        channel["views"] += int(row.get("views") or 0)
        channel["orders"] += int(row.get("sku_orders") or 0)
        channel["gmv"] += money(row.get("gmv"))
        linked = row.get("products") or []
        product_name = linked[0].get("name") if linked else "未关联商品"
        for product in linked or [{"name": product_name}]:
            p = products[product.get("name") or "未命名商品"]
            p["videos"] += 1
            p["views"] += int(row.get("views") or 0)
            p["orders"] += int(row.get("sku_orders") or 0)
        video_rows.append({
            "shop": shop["shop_name"], "account": account, "product": product_name,
            "time": row.get("video_post_time") or "—", "id": str(row.get("id") or ""),
            "views": int(row.get("views") or 0), "orders": int(row.get("sku_orders") or 0),
        })
    channel_rows = [
        {"account": account, "type": kind, "videos": v["videos"], "views": v["views"], "orders": v["orders"], "gmv": f"${v['gmv']:.2f}"}
        for (account, kind), v in channels.items()
    ]
    channel_rows.sort(key=lambda row: row["views"], reverse=True)
    product_rows = [{"name": name, **value} for name, value in products.items()]
    product_rows.sort(key=lambda row: row["views"], reverse=True)
    return {"shop_id": shop["shop_id"], "shop_name": shop["shop_name"], "latest_available_date": latest_date, "total_videos": len(rows), "source_row_count": source_row_count, "duplicate_rows_removed": source_row_count - len(rows), "channels": channel_rows, "videos": video_rows, "products": product_rows}


def sync_shop(client, shop, yesterday):
    # Probe the platform watermark before selecting windows; a pending day is
    # not a genuine zero. All ranges for a shop use the same inclusive end day.
    probe, latest = fetch_videos(client, shop, 1, yesterday + timedelta(days=1))
    if not latest:
        raise RuntimeError("API did not return latest_available_date")
    anchor = min(date.fromisoformat(latest), yesterday)
    end = anchor + timedelta(days=1)
    ranges = {}
    stamp = datetime.now(timezone.utc).isoformat()
    for days in (1, 7, 30, 60):
        rows, watermark = (probe, latest) if days == 1 and anchor == yesterday else fetch_videos(client, shop, days, end)
        if not watermark or date.fromisoformat(watermark) < anchor:
            raise RuntimeError("API watermark moved backwards; preserving previous shop snapshot")
        summary = summarize(shop, rows, watermark)
        summary.update(start_date=(end - timedelta(days=days)).isoformat(), end_date=anchor.isoformat(),
                       target_date=yesterday.isoformat(), synced_at=stamp,
                       sync_status="delayed" if anchor < yesterday else "ok")
        ranges[str(days)] = summary
        print(f"{shop['shop_name']} {days}d through {anchor}: {len(rows)} videos", flush=True)
    return ranges


def write_json(path, value):
    temporary = path.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")
    temporary.replace(path)


def main():
    settings = Settings.from_env()
    repo = Repository(Database(settings.database_path))
    refresh_expiring_access_tokens(settings, repo)
    result = json.loads(OUT.read_text()) if OUT.exists() else {}
    ranged = json.loads(RANGE_OUT.read_text()) if RANGE_OUT.exists() else {}
    yesterday = datetime.now(ZoneInfo("America/Los_Angeles")).date() - timedelta(days=1)
    failures = []
    for shop in repo.shops():
        client = TikTokShopClient(settings.app_key, settings.app_secret, shop["access_token"], settings.api_base)
        try:
            fresh = sync_shop(client, shop, yesterday)
            ranged[shop["shop_id"]] = fresh
            result[shop["shop_id"]] = fresh["60"]
        except Exception as exc:
            failures.append(shop["shop_name"])
            # Never publish exception bodies: they can contain credentials.
            print(f"WARN {shop['shop_name']}: {type(exc).__name__}, code={getattr(exc, 'code', None)}, request_id={getattr(exc, 'request_id', None)}", flush=True)
            for snapshot in ranged.get(shop["shop_id"], {}).values():
                snapshot["sync_status"] = "error"
            if shop["shop_id"] in result:
                result[shop["shop_id"]]["sync_status"] = "error"
    write_json(OUT, result)
    write_json(RANGE_OUT, ranged)
    if failures:
        raise RuntimeError("Content sync failed; previous data retained for: " + ", ".join(failures))


if __name__ == "__main__":
    main()
