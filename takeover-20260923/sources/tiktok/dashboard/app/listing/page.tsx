"use client";

import { ChangeEvent, DragEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import styles from "./listing.module.css";

type ProductDraft = {
  companySku: string;
  productName: string;
  source: "lingxing" | "workspace-cache";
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
  inventory: Array<{ warehouseCode: string; warehouseName: string; available: number; fetchedAt: string }>;
  warnings?: string[];
};

type Connection = {
  id: string;
  name: string;
  label: string;
  status: "ready" | "verified" | "read_only" | "not_authorized";
  statusLabel: string;
  stores: Array<{ id: string; name: string; region: string; publishEnabled: boolean }>;
};

type TargetConfig = {
  selected: boolean;
  storeId: string;
  listingSku: string;
  price: string;
  currency: string;
  inventory: string;
};

type UploadAsset = { id: string; file: File; url: string; role: "main" | "detail" };
type ValidationIssue = { severity: "BLOCKING" | "WARNING" | "INFO"; platform?: string; message: string };
type PublishResult = { platform: string; store: string; status: string; message: string; remoteId?: string };
type SourceConnection = { id: string; status: "connected" | "cache_only"; statusLabel: string };

const fallbackConnections: Connection[] = [
  {
    id: "tiktok",
    name: "TikTok Shop",
    label: "TK",
    status: "verified",
    statusLabel: "API 已验证 · 待聚合接入",
    stores: [
      { id: "7494199220033979767", name: "HomySpace", region: "美国", publishEnabled: false },
      { id: "7494550958964049423", name: "Lotus Bloom", region: "美国", publishEnabled: false },
      { id: "7494292581908252468", name: "YUMIFLY", region: "美国", publishEnabled: false },
      { id: "7496189225174141432", name: "tcxxctfly", region: "美国", publishEnabled: false },
    ],
  },
  {
    id: "shein",
    name: "SHEIN",
    label: "S",
    status: "verified",
    statusLabel: "API 已验证 · 待聚合接入",
    stores: [
      { id: "4640053", name: "yipaneima", region: "美国", publishEnabled: false },
      { id: "6074835", name: "BANNAFLY", region: "美国", publishEnabled: false },
    ],
  },
  {
    id: "walmart",
    name: "Walmart",
    label: "W",
    status: "read_only",
    statusLabel: "只读连接 · Feed 待接入",
    stores: [
      { id: "walmart-a", name: "Banna fly", region: "美国", publishEnabled: false },
      { id: "walmart-b", name: "cheng yi", region: "美国", publishEnabled: false },
    ],
  },
  {
    id: "meli_global",
    name: "美客多跨境",
    label: "MG",
    status: "not_authorized",
    statusLabel: "跨境账号待授权",
    stores: [{ id: "meli-global", name: "Global Selling", region: "拉美", publishEnabled: false }],
  },
  {
    id: "meli_local",
    name: "美客多本土",
    label: "ML",
    status: "verified",
    statusLabel: "本土10店已授权 · 待聚合接入",
    stores: [{ id: "2381502152", name: "本土10店", region: "墨西哥", publishEnabled: false }],
  },
];

const defaultConfig = (connection: Connection): TargetConfig => ({
  selected: false,
  storeId: connection.stores[0]?.id || "",
  listingSku: "",
  price: "",
  currency: connection.id.startsWith("meli") ? "MXN" : "USD",
  inventory: "",
});

export function ListingWorkspace({ embedded = false }: { embedded?: boolean }) {
  const [companySku, setCompanySku] = useState("");
  const [connections, setConnections] = useState<Connection[]>(fallbackConnections);
  const [sourceConnection, setSourceConnection] = useState<SourceConnection>({
    id: "lingxing",
    status: "cache_only",
    statusLabel: "正在检查领星连接",
  });
  const [configs, setConfigs] = useState<Record<string, TargetConfig>>(() =>
    Object.fromEntries(fallbackConnections.map((item) => [item.id, defaultConfig(item)])),
  );
  const [product, setProduct] = useState<ProductDraft | null>(null);
  const [assets, setAssets] = useState<UploadAsset[]>([]);
  const [lookupState, setLookupState] = useState<"idle" | "loading" | "error">("idle");
  const [lookupMessage, setLookupMessage] = useState("");
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [results, setResults] = useState<PublishResult[]>([]);
  const [actionState, setActionState] = useState<"idle" | "validating" | "publishing">("idle");
  const [validated, setValidated] = useState(false);
  const [dragging, setDragging] = useState(false);
  const assetsRef = useRef<UploadAsset[]>([]);

  useEffect(() => {
    fetch("/api/listing/connections", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((payload: { connections: Connection[]; source?: SourceConnection }) => {
        setConnections(payload.connections);
        if (payload.source) setSourceConnection(payload.source);
        setConfigs((current) => {
          const next = { ...current };
          payload.connections.forEach((item) => {
            next[item.id] = next[item.id] || defaultConfig(item);
          });
          return next;
        });
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    assetsRef.current = assets;
  }, [assets]);

  useEffect(() => () => {
    assetsRef.current.forEach((asset) => URL.revokeObjectURL(asset.url));
  }, []);

  const selectedTargets = useMemo(
    () => connections.filter((item) => configs[item.id]?.selected),
    [connections, configs],
  );
  const blockingCount = issues.filter((issue) => issue.severity === "BLOCKING").length;

  const loadProduct = async () => {
    const sku = companySku.trim();
    if (!sku) return;
    setLookupState("loading");
    setLookupMessage("");
    setIssues([]);
    setResults([]);
    setValidated(false);
    try {
      const response = await fetch("/api/listing/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companySku: sku }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message || "没有找到这个公司 SKU");
      const next = payload.product as ProductDraft;
      setProduct(next);
      const available = next.inventory.reduce((sum, row) => sum + row.available, 0);
      setConfigs((current) =>
        Object.fromEntries(
          Object.entries(current).map(([key, config]) => [
            key,
            {
              ...config,
              listingSku: config.listingSku || next.msku || next.companySku,
              inventory: config.inventory || String(available),
            },
          ]),
        ),
      );
      setLookupState("idle");
    } catch (error) {
      setLookupState("error");
      setLookupMessage(error instanceof Error ? error.message : "读取产品失败");
    }
  };

  const addFiles = (files: FileList | File[]) => {
    const accepted = Array.from(files).filter((file) => file.type.startsWith("image/"));
    const next = accepted.map((file, index) => ({
      id: `${file.name}-${file.lastModified}-${index}`,
      file,
      url: URL.createObjectURL(file),
      role: (assets.length === 0 && index === 0 ? "main" : "detail") as "main" | "detail",
    }));
    setAssets((current) => [...current, ...next]);
    setIssues([]);
    setValidated(false);
  };

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) addFiles(event.target.files);
    event.target.value = "";
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const removeAsset = (id: string) => {
    setAssets((current) => {
      const target = current.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.url);
      const next = current.filter((item) => item.id !== id);
      if (next.length && !next.some((item) => item.role === "main")) next[0] = { ...next[0], role: "main" };
      return next;
    });
    setValidated(false);
  };

  const moveAsset = (index: number, direction: -1 | 1) => {
    setAssets((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next.map((item, position) => ({ ...item, role: position === 0 ? "main" : "detail" }));
    });
    setValidated(false);
  };

  const updateProduct = (patch: Partial<ProductDraft>) => {
    setProduct((current) => current ? { ...current, ...patch } : current);
    setIssues([]);
    setResults([]);
    setValidated(false);
  };

  const updateConfig = (id: string, patch: Partial<TargetConfig>) => {
    setConfigs((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
    setIssues([]);
    setResults([]);
    setValidated(false);
  };

  const validate = async () => {
    if (!product) return;
    setActionState("validating");
    setResults([]);
    try {
      const response = await fetch("/api/listing/preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product, assets: assets.map(({ file, role }) => ({ name: file.name, size: file.size, type: file.type, role })), configs }),
      });
      const payload = await response.json();
      setIssues(payload.issues || []);
      setValidated(true);
    } catch {
      setIssues([{ severity: "BLOCKING", message: "预检服务暂时不可用，请稍后重试。" }]);
      setValidated(false);
    } finally {
      setActionState("idle");
    }
  };

  const publish = async () => {
    if (!product || blockingCount) return;
    setActionState("publishing");
    try {
      const assetMetadata = assets.map(({ file, role }) => ({
        name: file.name,
        size: file.size,
        type: file.type,
        role,
      }));
      const form = new FormData();
      form.set("payload", JSON.stringify({ product, configs, assets: assetMetadata }));
      assets.forEach((asset) => form.append("files", asset.file, asset.file.name));
      const response = await fetch("/api/listing/publish", {
        method: "POST",
        body: form,
      });
      const payload = await response.json();
      setResults(payload.results || []);
      if (payload.issues) setIssues(payload.issues);
    } catch {
      setResults(selectedTargets.map((target) => ({
        platform: target.name,
        store: target.stores.find((store) => store.id === configs[target.id]?.storeId)?.name || "目标店铺",
        status: "failed",
        message: "发布服务暂时不可用；没有自动重试。",
      })));
    } finally {
      setActionState("idle");
    }
  };

  return (
    <main className={`${styles.workspace} ${embedded ? styles.embedded : ""}`}>
      {!embedded && <aside className={styles.sidebar}>
        <Link className={styles.brand} href="/">
          <span>LS</span>
          <strong>Listing Studio</strong>
        </Link>
        <nav aria-label="聚合上架导航">
          <Link className={styles.active} href="/listing"><i>01</i>聚合上架</Link>
          <a href="#product"><i>02</i>商品资料</a>
          <a href="#channels"><i>03</i>销售渠道</a>
          <a href="#publish"><i>04</i>发布结果</a>
        </nav>
        <div className={styles.sidebarFoot}>
          <span className={styles.liveDot} />
          <div><strong>API 工作台</strong><small>发布前逐平台查重与校验</small></div>
        </div>
      </aside>}

      <section className={styles.main}>
        <header className={styles.topbar}>
          <div>
            <p className={styles.eyebrow}>MULTI-CHANNEL LISTING</p>
            <h1>多平台聚合上架</h1>
            <p>从公司 SKU 开始，一次整理商品资料，分别提交到目标店铺。</p>
          </div>
          {!embedded && <Link className={styles.backLink} href="/">返回内容罗盘</Link>}
        </header>

        <section className={styles.lookupCard} aria-labelledby="lookup-heading">
          <div className={styles.stepBadge}>1</div>
          <div className={styles.lookupCopy}>
            <h2 id="lookup-heading">输入公司 SKU</h2>
            <p>读取领星产品主数据、包装信息和可售库存快照。</p>
            <span className={`${styles.sourceStatus} ${styles[sourceConnection.status]}`}>{sourceConnection.statusLabel}</span>
          </div>
          <div className={styles.searchBox}>
            <input
              aria-label="公司 SKU"
              value={companySku}
              onChange={(event) => setCompanySku(event.target.value.toUpperCase())}
              onKeyDown={(event) => event.key === "Enter" && loadProduct()}
              placeholder="例如 HO-SSH-12"
            />
            <button onClick={loadProduct} disabled={lookupState === "loading" || !companySku.trim()}>
              {lookupState === "loading" ? "读取中…" : "从领星读取"}
            </button>
          </div>
          {lookupMessage && <p className={styles.lookupError}>{lookupMessage}</p>}
        </section>

        <section className={styles.connectionStrip} aria-label="渠道连接状态">
          {connections.map((item) => (
            <div key={item.id} className={styles.connectionItem}>
              <b data-platform={item.id}>{item.label}</b>
              <span>{item.name}<small className={styles[item.status]}>{item.statusLabel}</small></span>
            </div>
          ))}
        </section>

        {!product ? (
          <section className={styles.emptyState}>
            <div className={styles.emptyVisual}><span>SKU</span><i /></div>
            <div><h2>先读取一个商品</h2><p>商品资料载入后，可上传图片、编辑文案，并配置不同平台的售价和库存。</p></div>
          </section>
        ) : (
          <div className={styles.workgrid}>
            <div className={styles.editorColumn}>
              <section className={styles.card} id="product">
                <div className={styles.cardHead}>
                  <div><span className={styles.sectionIndex}>01</span><div><h2>商品主数据</h2><p>{product.sourceLabel} · {new Date(product.fetchedAt).toLocaleString("zh-CN")}</p></div></div>
                  <span className={styles.sourcePill}>{product.source === "lingxing" ? "领星实时" : "已核验缓存"}</span>
                </div>
                <div className={styles.identityRow}>
                  <div><span>公司 SKU</span><strong>{product.companySku}</strong></div>
                  <div><span>现有 MSKU</span><strong>{product.msku || "未建立"}</strong></div>
                  <div><span>中文品名</span><strong>{product.productName}</strong></div>
                  <div><span>采购成本</span><strong>{product.costCny ? `¥${product.costCny.toFixed(2)}` : "未返回"}</strong></div>
                </div>
                <div className={styles.formGrid}>
                  <label className={styles.full}><span>英文标题 <small>{product.title.length}/150</small></span><input value={product.title} onChange={(event) => updateProduct({ title: event.target.value })} /></label>
                  <label className={styles.full}><span>商品描述 <small>{product.description.length}/5000</small></span><textarea rows={7} value={product.description} onChange={(event) => updateProduct({ description: event.target.value })} /></label>
                  <label><span>包装长（cm）</span><input type="number" min="0" step="0.01" value={product.packageLengthCm ?? ""} onChange={(event) => updateProduct({ packageLengthCm: Number(event.target.value) || undefined })} /></label>
                  <label><span>包装宽（cm）</span><input type="number" min="0" step="0.01" value={product.packageWidthCm ?? ""} onChange={(event) => updateProduct({ packageWidthCm: Number(event.target.value) || undefined })} /></label>
                  <label><span>包装高（cm）</span><input type="number" min="0" step="0.01" value={product.packageHeightCm ?? ""} onChange={(event) => updateProduct({ packageHeightCm: Number(event.target.value) || undefined })} /></label>
                  <label><span>包装重量（g）</span><input type="number" min="0" step="1" value={product.packageWeightG ?? ""} onChange={(event) => updateProduct({ packageWeightG: Number(event.target.value) || undefined })} /></label>
                </div>
                {product.warnings?.map((warning) => <p className={styles.inlineWarning} key={warning}>{warning}</p>)}
              </section>

              <section className={styles.card}>
                <div className={styles.cardHead}>
                  <div><span className={styles.sectionIndex}>02</span><div><h2>商品图片</h2><p>第一张为主图，可调整顺序；发布时按平台规格分别上传。</p></div></div>
                  <span className={styles.countPill}>{assets.length} 张</span>
                </div>
                <label
                  className={`${styles.dropzone} ${dragging ? styles.dragging : ""}`}
                  onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                >
                  <input type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={onFileChange} />
                  <b>拖入图片或点击选择</b><span>PNG、JPG、WEBP · 单张建议不超过 3 MB</span>
                </label>
                {assets.length > 0 && <div className={styles.assetGrid}>
                  {assets.map((asset, index) => <figure key={asset.id}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={asset.url} alt={asset.file.name} />
                    <figcaption><span>{index === 0 ? "主图" : `详情 ${index}`}</span><small>{(asset.file.size / 1024 / 1024).toFixed(2)} MB</small></figcaption>
                    <div className={styles.assetActions}><button aria-label="前移" onClick={() => moveAsset(index, -1)} disabled={index === 0}>←</button><button aria-label="后移" onClick={() => moveAsset(index, 1)} disabled={index === assets.length - 1}>→</button><button aria-label="删除" onClick={() => removeAsset(asset.id)}>×</button></div>
                  </figure>)}
                </div>}
              </section>

              <section className={styles.card} id="channels">
                <div className={styles.cardHead}>
                  <div><span className={styles.sectionIndex}>03</span><div><h2>选择销售渠道</h2><p>每个平台独立校验和提交，一个失败不会影响其他平台。</p></div></div>
                  <span className={styles.countPill}>已选 {selectedTargets.length}</span>
                </div>
                <div className={styles.channelList}>
                  {connections.map((connection) => {
                    const config = configs[connection.id] || defaultConfig(connection);
                    const store = connection.stores.find((item) => item.id === config.storeId) || connection.stores[0];
                    return <article className={`${styles.channelCard} ${config.selected ? styles.channelSelected : ""}`} key={connection.id}>
                      <div className={styles.channelTop}>
                        <button className={styles.channelToggle} onClick={() => updateConfig(connection.id, { selected: !config.selected })} aria-pressed={config.selected}><span>{config.selected ? "✓" : ""}</span></button>
                        <b data-platform={connection.id}>{connection.label}</b>
                        <div><h3>{connection.name}</h3><p className={styles[connection.status]}>{connection.statusLabel}</p></div>
                        <span className={styles.storeCount}>{connection.stores.length} 店</span>
                      </div>
                      {config.selected && <div className={styles.channelFields}>
                        <label><span>目标店铺</span><select value={config.storeId} onChange={(event) => updateConfig(connection.id, { storeId: event.target.value })}>{connection.stores.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.region}</option>)}</select></label>
                        <label><span>上架 SKU</span><input value={config.listingSku} onChange={(event) => updateConfig(connection.id, { listingSku: event.target.value })} /></label>
                        <label><span>{connection.id === "shein" ? "供货价" : "售价"}</span><div className={styles.moneyInput}><input type="number" min="0" step="0.01" value={config.price} onChange={(event) => updateConfig(connection.id, { price: event.target.value })} /><select value={config.currency} onChange={(event) => updateConfig(connection.id, { currency: event.target.value })}><option>USD</option><option>MXN</option></select></div></label>
                        <label><span>发布库存</span><input type="number" min="0" step="1" value={config.inventory} onChange={(event) => updateConfig(connection.id, { inventory: event.target.value })} /></label>
                        {!store?.publishEnabled && <p className={styles.adapterNote}>当前店铺尚未接入统一发布器，预检会给出阻断原因。</p>}
                      </div>}
                    </article>;
                  })}
                </div>
              </section>
            </div>

            <aside className={styles.publishRail} id="publish">
              <section className={styles.summaryCard}>
                <span className={styles.sectionIndex}>04</span><h2>发布检查</h2><p>先检查资料和各平台连接，再提交已通过的店铺。</p>
                <dl>
                  <div><dt>公司 SKU</dt><dd>{product.companySku}</dd></div>
                  <div><dt>商品图片</dt><dd>{assets.length ? `${assets.length} 张` : "待上传"}</dd></div>
                  <div><dt>目标店铺</dt><dd>{selectedTargets.length}</dd></div>
                  <div><dt>库存来源</dt><dd>手动读取快照</dd></div>
                </dl>
                <button className={styles.validateButton} onClick={validate} disabled={!selectedTargets.length || actionState !== "idle"}>{actionState === "validating" ? "检查中…" : "开始预检"}</button>
                <button className={styles.publishButton} onClick={publish} disabled={!validated || blockingCount > 0 || actionState !== "idle"}>{actionState === "publishing" ? "提交中…" : blockingCount ? `还有 ${blockingCount} 项未通过` : "提交已通过平台"}</button>
                <p className={styles.safetyNote}>库存按发布时快照写入，不创建领星自动同步规则。</p>
              </section>

              {issues.length > 0 && <section className={styles.issueCard}>
                <div className={styles.railHead}><h3>预检结果</h3><span>{blockingCount ? `${blockingCount} 项阻断` : "可以提交"}</span></div>
                <ul>{issues.map((issue, index) => <li key={`${issue.message}-${index}`} data-severity={issue.severity}><b>{issue.severity === "BLOCKING" ? "阻断" : issue.severity === "WARNING" ? "提醒" : "信息"}</b><span>{issue.platform && <small>{issue.platform}</small>}{issue.message}</span></li>)}</ul>
              </section>}

              {results.length > 0 && <section className={styles.resultCard}>
                <div className={styles.railHead}><h3>发布结果</h3><span>{results.length} 个渠道</span></div>
                {results.map((result) => <div className={styles.resultRow} key={`${result.platform}-${result.store}`}><i data-status={result.status} /><div><strong>{result.platform} · {result.store}</strong><p>{result.message}</p>{result.remoteId && <small>{result.remoteId}</small>}</div></div>)}
              </section>}
            </aside>
          </div>
        )}
      </section>
    </main>
  );
}

export default function ListingPage() {
  return <ListingWorkspace />;
}
