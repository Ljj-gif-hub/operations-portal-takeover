import tempfile
import unittest
from pathlib import Path

from tiktok_profit.db import Database
from tiktok_profit.repository import Repository


class RepositoryTests(unittest.TestCase):
    def test_reconciliation_and_profit(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Database(Path(directory) / "test.db")
            db.initialize()
            repo = Repository(db)
            repo.save_seller({"open_id": "seller", "access_token": "token"})
            repo.save_shop("seller", {"id": "shop", "cipher": "cipher", "name": "US Shop"})
            repo.save_statement(
                "shop",
                {"id": "st1", "settlement_amount": {"value": "10.00", "currency": "USD"}},
            )
            repo.save_statement_transaction(
                "shop",
                "st1",
                {
                    "id": "tx1",
                    "order_id": "o1",
                    "settlement_amount": {"value": "10.00", "currency": "USD"},
                },
            )
            repo.save_order_transaction(
                "shop",
                "st1",
                "o1",
                {
                    "id": "line1",
                    "seller_sku": "SKU-1",
                    "quantity": 2,
                    "settlement_amount": {"value": "10.00", "currency": "USD"},
                },
            )
            with db.connect() as con:
                con.execute(
                    "INSERT INTO sku_costs(seller_sku,unit_product_cost,unit_first_mile_cost,unit_fulfillment_cost) VALUES('SKU-1','2','1','0.5')"
                )
            self.assertTrue(repo.reconciliation("shop")[0]["matched"])
            self.assertEqual(repo.profit("shop")[0]["gross_profit"], "3.0")


if __name__ == "__main__":
    unittest.main()
