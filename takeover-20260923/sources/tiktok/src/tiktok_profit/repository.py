from __future__ import annotations

import hashlib
import json
from decimal import Decimal
from typing import Any

from .db import Database


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def _money(obj: dict[str, Any], *keys: str) -> tuple[str | None, str | None]:
    for key in keys:
        value = obj.get(key)
        if isinstance(value, dict):
            return str(value.get("value")) if value.get("value") is not None else None, value.get("currency")
        if value is not None and not isinstance(value, (list, dict)):
            return str(value), obj.get("currency")
    return None, None


def _stable_key(prefix: str, obj: dict[str, Any], fields: tuple[str, ...]) -> str:
    natural = "|".join(str(obj.get(field) or "") for field in fields)
    if natural.strip("|"):
        return f"{prefix}:{natural}"
    return f"{prefix}:sha256:{hashlib.sha256(_json(obj).encode()).hexdigest()}"


class Repository:
    def __init__(self, db: Database):
        self.db = db

    def save_seller(self, data: dict[str, Any]) -> None:
        open_id = data.get("open_id")
        if not open_id:
            raise ValueError("Token响应缺少 open_id")
        with self.db.connect() as con:
            con.execute("""INSERT INTO sellers(open_id,seller_name,base_region,access_token,refresh_token,access_token_expire_at,refresh_token_expire_at,granted_scopes_json)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(open_id) DO UPDATE SET seller_name=excluded.seller_name,base_region=excluded.base_region,access_token=excluded.access_token,refresh_token=excluded.refresh_token,access_token_expire_at=excluded.access_token_expire_at,refresh_token_expire_at=excluded.refresh_token_expire_at,granted_scopes_json=excluded.granted_scopes_json,updated_at=CURRENT_TIMESTAMP""",
            (open_id,data.get("seller_name"),data.get("seller_base_region"),data["access_token"],data.get("refresh_token"),data.get("access_token_expire_in"),data.get("refresh_token_expire_in"),_json(data.get("granted_scopes") or [])))

    def sellers(self):
        with self.db.connect() as con:
            return con.execute("SELECT * FROM sellers ORDER BY seller_name, open_id").fetchall()

    def save_shop(self, seller_open_id: str, shop: dict[str, Any]) -> None:
        shop_id = str(shop.get("id") or shop.get("shop_id") or "")
        cipher = shop.get("cipher") or shop.get("shop_cipher")
        if not shop_id or not cipher:
            raise ValueError(f"店铺响应缺少 id/cipher: {shop}")
        with self.db.connect() as con:
            con.execute("""INSERT INTO shops(shop_id,seller_open_id,shop_cipher,shop_name,region,currency,raw_json) VALUES(?,?,?,?,?,?,?)
            ON CONFLICT(shop_id) DO UPDATE SET seller_open_id=excluded.seller_open_id,shop_cipher=excluded.shop_cipher,shop_name=excluded.shop_name,region=excluded.region,currency=excluded.currency,raw_json=excluded.raw_json,updated_at=CURRENT_TIMESTAMP""",
            (shop_id,seller_open_id,cipher,shop.get("name") or shop.get("shop_name"),shop.get("region"),shop.get("currency"),_json(shop)))

    def shops(self):
        with self.db.connect() as con:
            return con.execute("SELECT shops.*, sellers.access_token FROM shops JOIN sellers ON sellers.open_id=shops.seller_open_id ORDER BY shop_name,shop_id").fetchall()

    def shop(self, shop_id: str):
        with self.db.connect() as con:
            row = con.execute("SELECT shops.*, sellers.access_token FROM shops JOIN sellers ON sellers.open_id=shops.seller_open_id WHERE shop_id=?",(shop_id,)).fetchone()
        if not row:
            raise ValueError(f"未找到店铺: {shop_id}")
        return row

    def save_statement(self, shop_id: str, item: dict[str, Any]) -> None:
        statement_id = str(item.get("id") or item.get("statement_id") or "")
        amount, currency = _money(item, "settlement_amount", "total_settlement_amount")
        with self.db.connect() as con:
            con.execute("""INSERT INTO statements(statement_id,shop_id,statement_time,payment_status,settlement_value,settlement_currency,raw_json) VALUES(?,?,?,?,?,?,?)
            ON CONFLICT(statement_id) DO UPDATE SET statement_time=excluded.statement_time,payment_status=excluded.payment_status,settlement_value=excluded.settlement_value,settlement_currency=excluded.settlement_currency,raw_json=excluded.raw_json,updated_at=CURRENT_TIMESTAMP""",
            (statement_id,shop_id,item.get("statement_time"),item.get("payment_status"),amount,currency,_json(item)))

    def save_statement_transaction(self, shop_id: str, statement_id: str, item: dict[str, Any]) -> str | None:
        order_id = item.get("order_id")
        key = _stable_key(f"{statement_id}", item, ("id","transaction_id","order_id","adjustment_id","type"))
        amount, currency = _money(item, "settlement_amount", "total_settlement_amount")
        with self.db.connect() as con:
            con.execute("""INSERT INTO statement_transactions(transaction_key,statement_id,shop_id,transaction_type,order_id,adjustment_id,settlement_value,settlement_currency,raw_json) VALUES(?,?,?,?,?,?,?,?,?)
            ON CONFLICT(transaction_key) DO UPDATE SET transaction_type=excluded.transaction_type,order_id=excluded.order_id,adjustment_id=excluded.adjustment_id,settlement_value=excluded.settlement_value,settlement_currency=excluded.settlement_currency,raw_json=excluded.raw_json,updated_at=CURRENT_TIMESTAMP""",
            (key,statement_id,shop_id,item.get("type") or item.get("transaction_type"),order_id,item.get("adjustment_id"),amount,currency,_json(item)))
        return str(order_id) if order_id else None

    def save_order_transaction(self, shop_id: str, statement_id: str | None, order_id: str, item: dict[str, Any]) -> None:
        sku_id = item.get("sku_id") or item.get("product_sku_id")
        seller_sku = item.get("seller_sku") or item.get("sku_name")
        key = _stable_key(f"{shop_id}:{order_id}",item,("id","transaction_id","sku_id","product_sku_id","seller_sku"))
        amount, currency = _money(item,"settlement_amount","total_settlement_amount")
        with self.db.connect() as con:
            con.execute("""INSERT INTO order_transactions(line_key,shop_id,statement_id,order_id,sku_id,seller_sku,quantity,settlement_value,settlement_currency,raw_json) VALUES(?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(line_key) DO UPDATE SET statement_id=excluded.statement_id,sku_id=excluded.sku_id,seller_sku=excluded.seller_sku,quantity=excluded.quantity,settlement_value=excluded.settlement_value,settlement_currency=excluded.settlement_currency,raw_json=excluded.raw_json,updated_at=CURRENT_TIMESTAMP""",
            (key,shop_id,statement_id,order_id,sku_id,seller_sku,int(item.get("quantity") or 1),amount,currency,_json(item)))

    def save_payment(self, shop_id: str, item: dict[str, Any]) -> None:
        payment_id = str(item.get("id") or item.get("payment_id") or _stable_key(shop_id,item,("create_time","status")))
        amount,currency = _money(item,"payment_amount","amount")
        with self.db.connect() as con:
            con.execute("""INSERT INTO payments(payment_id,shop_id,create_time,status,amount_value,amount_currency,raw_json) VALUES(?,?,?,?,?,?,?)
            ON CONFLICT(payment_id) DO UPDATE SET create_time=excluded.create_time,status=excluded.status,amount_value=excluded.amount_value,amount_currency=excluded.amount_currency,raw_json=excluded.raw_json,updated_at=CURRENT_TIMESTAMP""",
            (payment_id,shop_id,item.get("create_time"),item.get("status") or item.get("payment_status"),amount,currency,_json(item)))

    def statements_for_shop(self, shop_id: str):
        with self.db.connect() as con:
            return con.execute("SELECT * FROM statements WHERE shop_id=? ORDER BY statement_time DESC",(shop_id,)).fetchall()

    def reconciliation(self, shop_id: str):
        with self.db.connect() as con:
            rows = con.execute("""SELECT s.statement_id,s.statement_time,s.settlement_currency,s.settlement_value,
            COALESCE(SUM(CAST(t.settlement_value AS NUMERIC)),0) transaction_total,COUNT(t.transaction_key) transaction_count
            FROM statements s LEFT JOIN statement_transactions t ON t.statement_id=s.statement_id
            WHERE s.shop_id=? GROUP BY s.statement_id ORDER BY s.statement_time DESC""",(shop_id,)).fetchall()
        result=[]
        for row in rows:
            expected=Decimal(row["settlement_value"] or "0")
            actual=Decimal(str(row["transaction_total"] or "0"))
            result.append(dict(row)|{"difference":str(expected-actual),"matched":expected==actual})
        return result

    def profit(self, shop_id: str):
        with self.db.connect() as con:
            rows=con.execute("""SELECT o.seller_sku,o.settlement_currency,
            SUM(CAST(o.settlement_value AS NUMERIC)) settlement,
            SUM(o.quantity) quantity,
            SUM(o.quantity*(CAST(COALESCE(c.unit_product_cost,'0') AS NUMERIC)+CAST(COALESCE(c.unit_first_mile_cost,'0') AS NUMERIC)+CAST(COALESCE(c.unit_fulfillment_cost,'0') AS NUMERIC))) cost,
            SUM(CASE WHEN c.seller_sku IS NULL THEN 1 ELSE 0 END) missing_cost_lines
            FROM order_transactions o LEFT JOIN sku_costs c
              ON c.seller_sku=COALESCE(o.sku_id,o.seller_sku)
            WHERE o.shop_id=? GROUP BY o.seller_sku,o.settlement_currency ORDER BY settlement DESC""",(shop_id,)).fetchall()
        return [dict(row)|{"gross_profit":str(Decimal(str(row["settlement"] or 0))-Decimal(str(row["cost"] or 0)))} for row in rows]
