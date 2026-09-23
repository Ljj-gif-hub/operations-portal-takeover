from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator


SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS sellers (
  open_id TEXT PRIMARY KEY,
  seller_name TEXT,
  base_region TEXT,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  access_token_expire_at INTEGER,
  refresh_token_expire_at INTEGER,
  granted_scopes_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS shops (
  shop_id TEXT PRIMARY KEY,
  seller_open_id TEXT NOT NULL REFERENCES sellers(open_id),
  shop_cipher TEXT NOT NULL,
  shop_name TEXT,
  region TEXT,
  currency TEXT,
  raw_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS statements (
  statement_id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(shop_id),
  statement_time INTEGER,
  payment_status TEXT,
  settlement_value TEXT,
  settlement_currency TEXT,
  raw_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_statements_shop_time ON statements(shop_id, statement_time);
CREATE TABLE IF NOT EXISTS statement_transactions (
  transaction_key TEXT PRIMARY KEY,
  statement_id TEXT NOT NULL REFERENCES statements(statement_id),
  shop_id TEXT NOT NULL REFERENCES shops(shop_id),
  transaction_type TEXT,
  order_id TEXT,
  adjustment_id TEXT,
  settlement_value TEXT,
  settlement_currency TEXT,
  raw_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_stx_statement ON statement_transactions(statement_id);
CREATE INDEX IF NOT EXISTS idx_stx_order ON statement_transactions(order_id);
CREATE TABLE IF NOT EXISTS order_transactions (
  line_key TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(shop_id),
  statement_id TEXT,
  order_id TEXT NOT NULL,
  sku_id TEXT,
  seller_sku TEXT,
  quantity INTEGER NOT NULL DEFAULT 1,
  settlement_value TEXT,
  settlement_currency TEXT,
  raw_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_otx_shop_order ON order_transactions(shop_id, order_id);
CREATE TABLE IF NOT EXISTS payments (
  payment_id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(shop_id),
  create_time INTEGER,
  status TEXT,
  amount_value TEXT,
  amount_currency TEXT,
  raw_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sku_costs (
  seller_sku TEXT PRIMARY KEY,
  unit_product_cost TEXT NOT NULL DEFAULT '0',
  unit_first_mile_cost TEXT NOT NULL DEFAULT '0',
  unit_fulfillment_cost TEXT NOT NULL DEFAULT '0',
  currency TEXT NOT NULL DEFAULT 'USD',
  effective_from TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id TEXT,
  sync_type TEXT NOT NULL,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'RUNNING',
  records_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);
"""


class Database:
    def __init__(self, path: Path):
        self.path = path

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def initialize(self) -> None:
        with self.connect() as connection:
            connection.executescript(SCHEMA)

