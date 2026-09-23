from __future__ import annotations

import argparse
import csv
import json
import sys

from .auth import authorization_url, exchange_token, make_state
from .client import TikTokShopClient
from .config import Settings
from .db import Database
from .oauth_server import serve_oauth
from .repository import Repository
from .sync import FinanceSync


def _context():
    settings=Settings.from_env(); db=Database(settings.database_path); db.initialize(); return settings,Repository(db)


def _print(value):
    print(json.dumps(value,ensure_ascii=False,indent=2,default=str))


def main(argv=None):
    parser=argparse.ArgumentParser(description="TikTok Shop多店铺利润系统")
    sub=parser.add_subparsers(dest="command",required=True)
    sub.add_parser("init-db")
    sub.add_parser("auth-url")
    sub.add_parser("serve-auth")
    exchange=sub.add_parser("exchange-token"); exchange.add_argument("--code",required=True)
    sub.add_parser("sync-shops")
    sub.add_parser("list-shops")
    finance=sub.add_parser("sync-finance"); finance.add_argument("--shop-id",required=True); finance.add_argument("--days",type=int,default=30)
    recon=sub.add_parser("reconcile"); recon.add_argument("--shop-id",required=True)
    costs=sub.add_parser("import-costs"); costs.add_argument("--file",required=True)
    profit=sub.add_parser("profit"); profit.add_argument("--shop-id",required=True)
    args=parser.parse_args(argv)
    settings,repo=_context()
    try:
        if args.command=="init-db": print(f"数据库已初始化: {settings.database_path}")
        elif args.command=="auth-url":
            if not settings.service_id or not settings.state_secret: raise ValueError("请配置 TIKTOK_SERVICE_ID 和 TIKTOK_STATE_SECRET")
            print(authorization_url(settings.service_id,make_state(settings.state_secret)))
        elif args.command=="serve-auth":
            serve_oauth(settings,repo)
        elif args.command=="exchange-token":
            settings.require_api_credentials(); payload=exchange_token(settings.auth_base,settings.app_key,settings.app_secret,args.code); repo.save_seller(payload["data"]); print("Token已安全保存到本地数据库")
        elif args.command=="sync-shops":
            settings.require_api_credentials(); count=0
            for seller in repo.sellers():
                client=TikTokShopClient(settings.app_key,settings.app_secret,seller["access_token"],settings.api_base)
                for shop in (client.authorized_shops().get("data") or {}).get("shops") or []: repo.save_shop(seller["open_id"],shop); count+=1
            print(f"已同步 {count} 家店铺")
        elif args.command=="list-shops": _print([{k:r[k] for k in ("shop_id","shop_name","region","currency","seller_open_id")} for r in repo.shops()])
        elif args.command=="sync-finance":
            settings.require_api_credentials(); shop=repo.shop(args.shop_id); client=TikTokShopClient(settings.app_key,settings.app_secret,shop["access_token"],settings.api_base); _print(FinanceSync(client,repo,shop["shop_id"],shop["shop_cipher"]).sync(args.days))
        elif args.command=="reconcile": _print(repo.reconciliation(args.shop_id))
        elif args.command=="import-costs":
            with repo.db.connect() as con,open(args.file,encoding="utf-8-sig",newline="") as handle:
                rows=list(csv.DictReader(handle))
                for row in rows: con.execute("""INSERT INTO sku_costs(seller_sku,unit_product_cost,unit_first_mile_cost,unit_fulfillment_cost,currency) VALUES(?,?,?,?,?) ON CONFLICT(seller_sku) DO UPDATE SET unit_product_cost=excluded.unit_product_cost,unit_first_mile_cost=excluded.unit_first_mile_cost,unit_fulfillment_cost=excluded.unit_fulfillment_cost,currency=excluded.currency,updated_at=CURRENT_TIMESTAMP""",(row["seller_sku"],row.get("unit_product_cost") or "0",row.get("unit_first_mile_cost") or "0",row.get("unit_fulfillment_cost") or "0",row.get("currency") or "USD"))
            print(f"已导入 {len(rows)} 条SKU成本")
        elif args.command=="profit": _print(repo.profit(args.shop_id))
    except Exception as exc:
        print(f"错误: {exc}",file=sys.stderr); return 1
    return 0


if __name__=="__main__": raise SystemExit(main())
