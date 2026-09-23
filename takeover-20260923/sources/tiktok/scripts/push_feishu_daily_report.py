from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import os
import time
import urllib.request
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

from tiktok_profit.client import TikTokShopClient
from tiktok_profit.config import Settings
from tiktok_profit.db import Database
from tiktok_profit.repository import Repository


ROOT = Path(__file__).resolve().parents[1]
TYPE_NAMES = {
    "AFFILIATE_ACCOUNTS": "达人",
    "MARKETING_ACCOUNTS": "渠道账号",
    "OFFICIAL_ACCOUNTS": "官方账号",
}


def env_values() -> dict[str, str]:
    values: dict[str, str] = {}
    for line in Path(os.environ.get("TIKTOK_ENV_FILE", str(ROOT / ".env"))).read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    return values


def decimal(value) -> Decimal:
    try:
        if isinstance(value, dict):
            value = value.get("amount") or value.get("value") or 0
        return Decimal(str(value or 0))
    except Exception:
        return Decimal("0")


def request_with_retry(client, method, path, *, params=None, body=None):
    for attempt in range(3):
        try:
            return client.request(method, path, params=params, body=body)
        except Exception:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def fetch_orders(client, shop, day: date) -> dict:
    tz = ZoneInfo("America/Los_Angeles")
    start = datetime.combine(day, datetime.min.time(), tzinfo=tz)
    end = start + timedelta(days=1)
    body = {"create_time_ge": int(start.timestamp()), "create_time_lt": int(end.timestamp())}
    orders, token, seen = [], None, set()
    while True:
        payload = request_with_retry(
            client,
            "POST",
            "/order/202309/orders/search",
            params={"shop_cipher": shop["shop_cipher"], "page_size": 100, "page_token": token},
            body=body,
        )
        data = payload.get("data") or {}
        orders.extend(data.get("orders") or [])
        next_token = data.get("next_page_token")
        if not next_token:
            break
        if next_token in seen:
            raise RuntimeError("Repeated order pagination; incomplete report rejected")
        seen.add(next_token)
        token = next_token

    def cancelled(order):
        return (order.get("status") or "").upper() in {"CANCELLED", "CANCELED"}

    paid = [order for order in orders if order.get("paid_time") and not cancelled(order)]
    return {
        "orders": len(paid),
        "units": sum(len(order.get("line_items") or []) for order in paid),
        "sales": sum((decimal((order.get("payment") or {}).get("total_amount")) for order in paid), Decimal("0")),
        "cancelled": sum(cancelled(order) for order in orders),
        "total": len(orders),
    }


def fetch_content(client, shop, day: date) -> dict:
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
    sources = defaultdict(int)
    accounts = defaultdict(int)
    token = None
    seen = set()
    latest = None
    while True:
        payload = request_with_retry(
            client,
            "GET",
            "/analytics/202605/shop_videos/performance",
            params=params | {"page_token": token},
        )
        data = payload.get("data") or {}
        latest = data.get("latest_available_date") or latest
        for video in data.get("videos") or []:
            creator = video.get("creator") or {}
            source = TYPE_NAMES.get(creator.get("author_type"), "其他")
            account = creator.get("user_name") or video.get("username") or "未知账号"
            orders = int(video.get("sku_orders") or 0)
            sources[source] += orders
            accounts[account] += orders
        next_token = data.get("next_page_token")
        if not next_token:
            break
        if next_token in seen:
            raise RuntimeError("Repeated content pagination; incomplete report rejected")
        seen.add(next_token)
        token = next_token
    return {"sources": dict(sources), "accounts": dict(accounts), "latest": latest}


def pct(current, previous) -> str:
    if not previous:
        return "—" if not current else "+100%"
    return f"{(current - previous) / previous:+.1%}"


def fetch_latest_content_pair(client, shop, report_day: date) -> tuple[date | None, dict | None, dict | None]:
    """Return the latest complete attribution day and its prior-day comparison.

    Shop orders are available sooner than video attribution.  Discover the
    analytics endpoint's latest available day first, then compare that day to
    its preceding US calendar day instead of treating an unfinished day as 0.
    """
    probe = fetch_content(client, shop, report_day)
    raw_latest = probe.get("latest")
    if not raw_latest:
        return None, None, None
    try:
        latest_day = min(date.fromisoformat(raw_latest), report_day)
    except ValueError:
        return None, None, None
    current = probe if latest_day == report_day else fetch_content(client, shop, latest_day)
    previous = fetch_content(client, shop, latest_day - timedelta(days=1))
    return latest_day, current, previous


def build_shop_markdown(shop, report_day, previous_day, current_orders, previous_orders, content_day, current_content, previous_content):
    source_lines = []
    if current_content and previous_content:
        for source in ("达人", "渠道账号", "官方账号"):
            before = previous_content["sources"].get(source, 0)
            current = current_content["sources"].get(source, 0)
            source_lines.append(f"{source} {before}→{current}（{current-before:+d}）")

    declines = []
    for account in set((previous_content or {}).get("accounts", {})) | set((current_content or {}).get("accounts", {})):
        before = previous_content["accounts"].get(account, 0)
        current = current_content["accounts"].get(account, 0)
        if current < before:
            declines.append((current - before, account, before, current))
    declines.sort()
    alert = "；".join(f"@{account} {before}→{current}（{change}）" for change, account, before, current in declines[:3])

    cancel_rate = current_orders["cancelled"] / current_orders["total"] if current_orders["total"] else 0
    before_cancel_rate = previous_orders["cancelled"] / previous_orders["total"] if previous_orders["total"] else 0
    lines = [
        f"**{shop['shop_name']}**",
        f"有效订单：{previous_orders['orders']} → **{current_orders['orders']}**（{pct(current_orders['orders'], previous_orders['orders'])}）",
        f"销售件数：{previous_orders['units']} → **{current_orders['units']}**（{pct(current_orders['units'], previous_orders['units'])}）",
        f"实付销售额：${previous_orders['sales']:.2f} → **${current_orders['sales']:.2f}**（{pct(current_orders['sales'], previous_orders['sales'])}）",
        f"取消率：{before_cancel_rate:.2%} → **{cancel_rate:.2%}**",
        (
            f"内容归因（{(content_day - timedelta(days=1)).isoformat()} → {content_day.isoformat()}）："
            + "｜".join(source_lines)
            if content_day and source_lines
            else "内容归因：平台尚未返回可对比的完整日期数据"
        ),
    ]
    if content_day and content_day < report_day:
        lines.append(f"ℹ️ 内容归因按最新可用日期 {content_day.isoformat()} 统计；订单仍按 {previous_day.isoformat()} → {report_day.isoformat()} 对比")
    if alert:
        lines.append("⚠️ 主要下降账号：" + alert)
    return "\n".join(lines)


def send_card(webhook: str, secret: str, report_day: date, elements: list[dict]) -> None:
    timestamp = str(int(time.time()))
    sign_key = f"{timestamp}\n{secret}".encode()
    sign = base64.b64encode(hmac.new(sign_key, digestmod=hashlib.sha256).digest()).decode()
    payload = {
        "timestamp": timestamp,
        "sign": sign,
        "msg_type": "interactive",
        "card": {
            "config": {"wide_screen_mode": True},
            "header": {
                "template": "blue",
                "title": {"tag": "plain_text", "content": f"TikTok 店铺日报｜{report_day.isoformat()}"},
            },
            "elements": elements,
        },
    }
    request = urllib.request.Request(
        webhook,
        data=json.dumps(payload, ensure_ascii=False).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        result = json.loads(response.read().decode())
    if result.get("code") not in (None, 0) or result.get("StatusCode") not in (None, 0):
        raise RuntimeError(f"飞书推送失败：{result}")


def main() -> None:
    # Hard guard for the migration image; there is no production-send command.
    import sys
    if "--dry-run" not in sys.argv:
        raise SystemExit("Migration validation only: --dry-run is required; send is disabled.")
    parser = argparse.ArgumentParser()
    parser.add_argument("--date", help="美国洛杉矶当地日期，格式 YYYY-MM-DD")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    report_day = date.fromisoformat(args.date) if args.date else datetime.now(ZoneInfo("America/Los_Angeles")).date() - timedelta(days=1)
    previous_day = report_day - timedelta(days=1)
    settings = Settings.from_env()
    repo = Repository(Database(settings.database_path))
    elements = [
        {"tag": "markdown", "content": f"对比日期：{previous_day.isoformat()} → {report_day.isoformat()}（美国洛杉矶时间）"},
        {"tag": "hr"},
    ]

    for index, shop in enumerate(repo.shops()):
        client = TikTokShopClient(settings.app_key, settings.app_secret, shop["access_token"], settings.api_base)
        previous_orders = fetch_orders(client, shop, previous_day)
        current_orders = fetch_orders(client, shop, report_day)
        content_day, current_content, previous_content = fetch_latest_content_pair(client, shop, report_day)
        elements.append({"tag": "markdown", "content": build_shop_markdown(shop, report_day, previous_day, current_orders, previous_orders, content_day, current_content, previous_content)})
        if index < len(repo.shops()) - 1:
            elements.append({"tag": "hr"})

    dashboard_url = env_values().get("CONTENT_DASHBOARD_URL", "http://localhost:3080/")
    elements.append({"tag": "action", "actions": [{"tag": "button", "text": {"tag": "plain_text", "content": "打开内容后台"}, "url": dashboard_url, "type": "primary"}]})
    if args.dry_run:
        print(json.dumps(elements, ensure_ascii=False, indent=2, default=str))
        return

    env = env_values()
    send_card(env["FEISHU_WEBHOOK_URL"], env["FEISHU_SIGNING_SECRET"], report_day, elements)
    print(f"飞书日报推送成功：{report_day.isoformat()}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        import sys
        print(f"Report preview failed: {type(exc).__name__}", file=sys.stderr)
        sys.exit(1)
