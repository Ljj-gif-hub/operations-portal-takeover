import type { ListingConnection, ListingStore } from "./types";

function readEnvironment(name: string): string {
  return typeof process !== "undefined" ? (process.env[name] || "").trim() : "";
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
  const enabled = enabledTargets();
  const connections: ListingConnection[] = [
    {
      id: "tiktok",
      name: "TikTok Shop",
      label: "TK",
      status: "verified",
      statusLabel: "API 已验证 · 待聚合接入",
      stores: [
        store("tiktok", "7494199220033979767", "HomySpace", "美国", enabled),
        store("tiktok", "7494550958964049423", "Lotus Bloom", "美国", enabled),
        store("tiktok", "7494292581908252468", "YUMIFLY", "美国", enabled),
        store("tiktok", "7496189225174141432", "tcxxctfly", "美国", enabled),
      ],
    },
    {
      id: "shein",
      name: "SHEIN",
      label: "S",
      status: "verified",
      statusLabel: "API 已验证 · 待聚合接入",
      stores: [
        store("shein", "4640053", "yipaneima", "美国", enabled),
        store("shein", "6074835", "BANNAFLY", "美国", enabled),
      ],
    },
    {
      id: "walmart",
      name: "Walmart",
      label: "W",
      status: "read_only",
      statusLabel: "只读连接 · Feed 待接入",
      stores: [
        store("walmart", "walmart-a", "Banna fly", "美国", enabled),
        store("walmart", "walmart-b", "cheng yi", "美国", enabled),
      ],
    },
    {
      id: "meli_global",
      name: "美客多跨境",
      label: "MG",
      status: "not_authorized",
      statusLabel: "跨境账号待授权",
      stores: [store("meli_global", "meli-global", "Global Selling", "拉美", enabled)],
    },
    {
      id: "meli_local",
      name: "美客多本土",
      label: "ML",
      status: "verified",
      statusLabel: "本土10店已授权 · 待聚合接入",
      stores: [store("meli_local", "2381502152", "本土10店", "墨西哥", enabled)],
    },
  ];

  return connections.map((connection) => {
    if (connection.stores.some((item) => item.publishEnabled)) {
      return { ...connection, status: "ready", statusLabel: "聚合发布已接入" };
    }
    return connection;
  });
}

export function getSourceConnection() {
  const configured = Boolean(readEnvironment("LX_APP_ID") && readEnvironment("LX_APP_SECRET"));
  return {
    id: "lingxing",
    status: configured ? "connected" : "cache_only",
    statusLabel: configured ? "领星 OpenAPI 已配置" : "未配置凭证 · 仅可读取核验缓存",
  } as const;
}

export function getPublisherConfiguration() {
  return {
    url: readEnvironment("LISTING_PUBLISHER_URL"),
    token: readEnvironment("LISTING_PUBLISHER_TOKEN"),
  };
}

