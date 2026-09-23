export type ProductSource = "lingxing" | "workspace-cache";

export type InventorySnapshot = {
  warehouseCode: string;
  warehouseName: string;
  available: number;
  fetchedAt: string;
};

export type ProductDraft = {
  companySku: string;
  productName: string;
  source: ProductSource;
  sourceLabel: string;
  fetchedAt: string;
  msku?: string;
  costCny?: number;
  title: string;
  description: string;
  packageLengthCm?: number;
  packageWidthCm?: number;
  packageHeightCm?: number;
  packageWeightG?: number;
  inventory: InventorySnapshot[];
  warnings?: string[];
};

export type ConnectionStatus = "ready" | "verified" | "read_only" | "not_authorized" | "unverified";

export type ListingStore = {
  id: string;
  name: string;
  region: string;
  publishEnabled: boolean;
  preflightEnabled?: boolean;
  actionHint?: string;
  publishBlockers?: string[];
};

export type ListingConnection = {
  id: string;
  name: string;
  label: string;
  status: ConnectionStatus;
  statusLabel: string;
  stores: ListingStore[];
};

export type TargetConfig = {
  selected: boolean;
  storeId: string;
  listingSku: string;
  price: string;
  currency: string;
  inventory: string;
};

export type AssetMetadata = {
  name: string;
  size: number;
  type: string;
  role: "main" | "detail";
};

export type ListingPayload = {
  product: ProductDraft;
  assets: AssetMetadata[];
  configs: Record<string, TargetConfig>;
};

export type ValidationIssue = {
  severity: "BLOCKING" | "WARNING" | "INFO";
  platform?: string;
  message: string;
};

export type ChannelPreflightAction = "create_candidate" | "already_exists" | "blocked" | "unavailable";
export type ChannelPreflightResult = {
  platform: string;
  store: string;
  action: ChannelPreflightAction;
  status: "passed" | "info" | "blocked";
  message: string;
  remoteId?: string;
  checkedAt: string;
};
