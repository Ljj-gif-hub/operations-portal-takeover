# TikTok Shop 多店铺利润系统（MVP）

这是第一阶段后端：通过 TikTok Shop 官方 Finance API 同步店铺、结算单、结算交易、SKU 交易和付款数据，以官方 `settlement_amount` 为结算事实，并提供基础利润与对账结果。

当前版本只使用 Python 标准库和 SQLite，便于先验证真实店铺数据。后续可以将存储层迁移到 PostgreSQL，并增加领星 API/Excel 导入、广告费和网页看板。

## 已实现

- TikTok Shop HMAC-SHA256 官方签名算法
- 美国 Seller Authorization 链接和授权码换 Token
- Token 刷新、授权店铺同步
- 多店铺 Statement 分页同步
- Statement Transaction v202501 分页同步
- Order Transaction v202501 SKU 明细同步
- Payment v202605 同步（2026-08-15 起替代 v202309）
- 原始 JSON 留存、幂等更新
- Statement 汇总差异检查
- SKU 成本导入和结算毛利润计算
- SQLite 数据库迁移和命令行工具

## 快速开始

```bash
cp .env.example .env
python3 -m venv .venv
source .venv/bin/activate
pip install -e .
tiktok-profit init-db
```

运行测试：

```bash
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

填写 `.env` 后启动本地授权回调服务并生成授权链接：

```bash
tiktok-profit serve-auth
```

打开终端中显示的链接并完成卖家授权，Token 会自动保存。然后同步店铺：

```bash
tiktok-profit sync-shops
tiktok-profit list-shops
```

同步最近 30 天结算：

```bash
tiktok-profit sync-finance --shop-id YOUR_SHOP_ID --days 30
```

查看 Statement 对账：

```bash
tiktok-profit reconcile --shop-id YOUR_SHOP_ID
```

导入 SKU 标准成本（CSV列：`seller_sku,unit_product_cost,unit_first_mile_cost,unit_fulfillment_cost,currency`）：

```bash
tiktok-profit import-costs --file costs.csv
tiktok-profit profit --shop-id YOUR_SHOP_ID
```

## 财务口径

```text
平台结算事实 = TikTok API settlement_amount
基础结算毛利润 = SKU结算金额 - 商品成本 - 头程成本 - 履约成本
```

退款成本恢复、海外仓、广告和店铺期间费用尚未加入本阶段利润公式，不能把当前结果直接作为最终会计净利润。

## 安全注意事项

- 不要提交 `.env`、App Secret、Token 或真实店铺原始数据。
- 当前 SQLite 中会保存 Token，生产环境应改用云密钥管理或字段加密。
- TikTok access token 到期前应定时刷新。
