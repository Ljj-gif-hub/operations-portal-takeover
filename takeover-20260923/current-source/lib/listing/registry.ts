import type { ListingConnection, ListingStore } from "./types";
import { credential, hasCredentials } from "./credentials.ts";

function readEnvironment(name: string): string {
  return credential(name);
}

function enabledTargets(): Set<string> {
  const hasExecutor = Boolean(
    readEnvironment("LISTING_PUBLISHER_URL") && readEnvironment("LISTING_PUBLISHER_TOKEN"),
  );
  if (!hasExecutor) return new Set();
  return new Set(
    readEnvironment("LISTING_ENABLED_TARGETS")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

function store(
  platform: string,
  id: string,
  name: string,
  region: string,
  enabled: Set<string>,
): ListingStore {
  return { id, name, region, publishEnabled: enabled.has(`${platform}:${id}`) };
}

export function getConnections(): ListingConnection[] {
  // Capability describes an installed adapter; platform checks still run at submission.
  const enabled = new Set<string>();
  const lotus = hasCredentials("TIKTOK_APP_KEY", "TIKTOK_APP_SECRET", "TIKTOK_LOTUS_ACCESS_TOKEN", "TIKTOK_LOTUS_SHOP_CIPHER");
  const yipaneima = hasCredentials("SHEIN_STORE_A_OPEN_KEY_ID", "SHEIN_STORE_A_SECRET_KEY");
  const direct = process.env.OPS_LISTING_MODE === "direct" && Boolean(process.env.OPS_LISTING_STATE_DIR?.trim());
  if (direct && lotus) enabled.add("tiktok:7494550958964049423");
  if (direct && yipaneima) enabled.add("shein:4640053");
  const connections: ListingConnection[] = [
    {
      id: "tiktok",
      name: "TikTok Shop",
      label: "TK",
      status: "unverified",
      statusLabel: lotus ? "接口凭据已配置 · 提交时自动校验" : "接口凭据待接入",
      stores: [
        store("tiktok", "7494199220033979767", "HomySpace", "美国", enabled),
        { ...store("tiktok", "7494550958964049423", "Lotus Bloom", "美国", enabled), preflightEnabled: lotus, actionHint: "提交时自动核验店铺、上传图片并检查重复 SKU" },
        store("tiktok", "7494292581908252468", "YUMIFLY", "美国", enabled),
        store("tiktok", "7496189225174141432", "tcxxctfly", "美国", enabled),
      ],
    },
    {
      id: "shein",
      name: "SHEIN",
      label: "S",
      status: "unverified",
      statusLabel: yipaneima ? "接口凭据已配置 · 提交时自动校验" : "接口凭据待接入",
      stores: [
        { ...store("shein", "4640053", "yipaneima", "美国", enabled), preflightEnabled: yipaneima, actionHint: "提交时自动核验店铺、上传图片并检查重复 SKU" },
        store("shein", "6074835", "BANNAFLY", "美国", enabled),
      ],
    },
    {
      id: "walmart",
      name: "Walmart",
      label: "W",
      status: "read_only",
      statusLabel: "当前站点尚未接入凭据及 Feed 发布器",
      stores: [
        store("walmart", "walmart-a", "Banna fly", "美国", enabled),
        store("walmart", "walmart-b", "cheng yi", "美国", enabled),
      ],
    },
    {
      id: "meli_global",
      name: "美客多跨境",
      label: "MG",
      status: "unverified",
      statusLabel: "已有账号记录 · 当前站点授权待核验",
      stores: [store("meli_global", "3155526007", "JIYANG 跨境店", "Global Selling · USD", enabled)],
    },
    {
      id: "meli_local",
      name: "美客多本土",
      label: "ML",
      status: "unverified",
      statusLabel: "已有账号记录 · 当前站点授权待核验",
      stores: [store("meli_local", "2381502152", "本土10店", "墨西哥", enabled)],
    },
  ];

  return connections.map((connection) => {
    if (connection.stores.some((item) => item.publishEnabled)) {
      return { ...connection, status: "ready", statusLabel: "直接上架 · 提交时自动校验" };
    }
    return connection;
  });
}

export function getSourceConnection() {
  const configured = Boolean(readEnvironment("LX_APP_ID") && readEnvironment("LX_APP_SECRET"));
  return {
    id: "lingxing",
    status: configured ? "connected" : "cache_only",
    statusLabel: configured ? "领星凭据已配置 · 读取商品时实时核验" : "领星凭据未配置",
  } as const;
}

export function getPublisherConfiguration() {
  return {
    url: readEnvironment("LISTING_PUBLISHER_URL"),
    token: readEnvironment("LISTING_PUBLISHER_TOKEN"),
  };
}
