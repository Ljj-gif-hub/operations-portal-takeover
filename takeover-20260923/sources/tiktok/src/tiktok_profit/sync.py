from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from .client import TikTokShopClient
from .repository import Repository


def _items(payload: dict[str, Any], key: str) -> list[dict[str, Any]]:
    return (payload.get("data") or {}).get(key) or []


class FinanceSync:
    def __init__(self, client: TikTokShopClient, repository: Repository, shop_id: str, shop_cipher: str):
        self.client = client
        self.repository = repository
        self.shop_id = shop_id
        self.shop_cipher = shop_cipher

    def sync(self, days: int = 30) -> dict[str, int]:
        end = datetime.now(timezone.utc)
        start = end - timedelta(days=days)
        common={"shop_cipher":self.shop_cipher,"sort_order":"ASC"}
        statement_count=transaction_count=order_line_count=payment_count=0
        order_to_statement: dict[str,str]={}
        for statements,_ in self.client.paginate("/finance/202309/statements",params=common|{"statement_time_ge":int(start.timestamp()),"statement_time_lt":int(end.timestamp()),"sort_field":"statement_time"},items_key="statements"):
            for statement in statements:
                self.repository.save_statement(self.shop_id,statement)
                statement_count+=1
                statement_id=str(statement.get("id") or statement.get("statement_id"))
                for transactions,_ in self.client.paginate(
                    f"/finance/202501/statements/{statement_id}/statement_transactions",
                    params={
                        "shop_cipher": self.shop_cipher,
                        "sort_field": "order_create_time",
                        "sort_order": "ASC",
                    },
                    items_key="transactions",
                ):
                    for transaction in transactions:
                        order_id=self.repository.save_statement_transaction(self.shop_id,statement_id,transaction)
                        transaction_count+=1
                        if order_id:
                            order_to_statement[order_id]=statement_id
        for order_id,statement_id in order_to_statement.items():
            payload=self.client.request("GET",f"/finance/202501/orders/{order_id}/statement_transactions",params={"shop_cipher":self.shop_cipher})
            for item in _items(payload,"sku_transactions"):
                self.repository.save_order_transaction(self.shop_id,statement_id,order_id,item)
                order_line_count+=1
        for payments,_ in self.client.paginate("/finance/202605/payments",params=common|{"create_time_ge":int(start.timestamp()),"create_time_lt":int(end.timestamp()),"sort_field":"create_time"},items_key="payments"):
            for payment in payments:
                self.repository.save_payment(self.shop_id,payment)
                payment_count+=1
        return {"statements":statement_count,"statement_transactions":transaction_count,"order_lines":order_line_count,"payments":payment_count}
