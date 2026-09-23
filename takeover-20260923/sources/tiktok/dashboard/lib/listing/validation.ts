import { getConnections } from "./registry";
import type { ListingPayload, ValidationIssue } from "./types";

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

function issue(
  severity: ValidationIssue["severity"],
  message: string,
  platform?: string,
): ValidationIssue {
  return { severity, message, ...(platform ? { platform } : {}) };
}

function positive(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function validateListing(payload: ListingPayload): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const { product, assets, configs } = payload;
  const connections = getConnections();

  if (!product?.companySku?.trim()) issues.push(issue("BLOCKING", "公司 SKU 不能为空。"));
  if (!product?.title?.trim()) issues.push(issue("BLOCKING", "请填写英文标题。"));
  else if (product.title.length > 150) issues.push(issue("BLOCKING", "英文标题不能超过 150 个字符。"));
  if (!product?.description?.trim()) issues.push(issue("BLOCKING", "请填写商品描述。"));
  else if (product.description.length > 5000) issues.push(issue("BLOCKING", "商品描述不能超过 5000 个字符。"));

  if (!positive(product?.packageLengthCm) || !positive(product?.packageWidthCm) || !positive(product?.packageHeightCm)) {
    issues.push(issue("BLOCKING", "包装长、宽、高必须填写并大于 0；请勿用产品尺寸代替包装尺寸。"));
  }
  if (!positive(product?.packageWeightG)) issues.push(issue("BLOCKING", "包装重量必须填写并大于 0。"));

  if (!assets.length) {
    issues.push(issue("BLOCKING", "至少上传 1 张商品图片。"));
  } else {
    if (!assets.some((asset) => asset.role === "main")) issues.push(issue("BLOCKING", "请指定一张主图。"));
    for (const asset of assets) {
      if (!/^image\/(jpeg|png|webp)$/i.test(asset.type)) {
        issues.push(issue("BLOCKING", `${asset.name} 不是支持的 JPG、PNG 或 WEBP 图片。`));
      }
      if (asset.size > MAX_IMAGE_BYTES) {
        issues.push(issue("BLOCKING", `${asset.name} 超过 3 MB，请压缩后再上传。`));
      }
    }
  }

  if (product?.source === "workspace-cache") {
    issues.push(issue("WARNING", "当前商品来自已核验缓存；正式发布前建议配置领星凭证并重新读取。", "领星"));
  }
  const staleInventory = product?.inventory?.some((row) => {
    const time = Date.parse(row.fetchedAt);
    return !Number.isFinite(time) || Date.now() - time > 10 * 60 * 1000;
  });
  if (!product?.inventory?.length) {
    issues.push(issue("WARNING", "领星产品主数据未返回实时库存，请确认发布库存来自最新后台快照。", "库存"));
  } else if (staleInventory) {
    issues.push(issue("WARNING", "库存快照已超过 10 分钟，请在实际提交前刷新库存。", "库存"));
  }

  const selected = Object.entries(configs || {}).filter(([, config]) => config?.selected);
  if (!selected.length) issues.push(issue("BLOCKING", "至少选择一个销售渠道。"));

  for (const [platformId, config] of selected) {
    const connection = connections.find((item) => item.id === platformId);
    const platform = connection?.name || platformId;
    if (!connection) {
      issues.push(issue("BLOCKING", "未知的销售渠道。", platform));
      continue;
    }
    const targetStore = connection.stores.find((item) => item.id === config.storeId);
    if (!targetStore) issues.push(issue("BLOCKING", "请选择有效的目标店铺。", platform));
    if (!config.listingSku?.trim()) issues.push(issue("BLOCKING", "上架 SKU 不能为空。", platform));
    if (!(Number(config.price) > 0)) issues.push(issue("BLOCKING", "售价必须大于 0。", platform));
    if (!Number.isInteger(Number(config.inventory)) || Number(config.inventory) < 0) {
      issues.push(issue("BLOCKING", "发布库存必须为不小于 0 的整数。", platform));
    }

    const expectedCurrency = platformId === "meli_local" ? "MXN" : "USD";
    if (config.currency !== expectedCurrency) {
      issues.push(issue("BLOCKING", `当前店铺币种应为 ${expectedCurrency}。`, platform));
    }
    if (targetStore && !targetStore.publishEnabled) {
      const reason = platformId === "walmart"
        ? "商品 Feed 发布接口尚未接入。"
        : platformId === "meli_global"
          ? "跨境账号尚未完成授权。"
          : "统一发布适配器尚未在当前站点启用。";
      issues.push(issue("BLOCKING", reason, `${platform} · ${targetStore.name}`));
    }
    if (platformId === "shein") {
      issues.push(issue("INFO", "SHEIN 将按店铺业务模式确认供货价字段、类目属性和仓库。", platform));
    }
    if (platformId === "walmart") {
      issues.push(issue("INFO", "Walmart 建品、价格和库存将通过独立 Feed 提交并按 feedId 回查。", platform));
    }
  }

  return issues;
}

