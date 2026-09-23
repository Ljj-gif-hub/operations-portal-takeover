import { createHash } from "node:crypto";
import type { ListingPayload } from "./types";

const MAX_BODY = 32 * 1024 * 1024;
const MAX_IMAGE = 3 * 1024 * 1024;
export class ListingRequestError extends Error {}

async function bodyBytes(request: Request): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_BODY)) throw new ListingRequestError("请求体过大。");
  if (!request.body) throw new ListingRequestError("请求体不能为空。");
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); throw new ListingRequestError("请求体过大。"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

export function requireSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  let parsed: URL;
  try { parsed = new URL(origin || ""); } catch { throw new ListingRequestError("正式提交必须来自本站页面。"); }
  // Nginx may strip the port with Host $host. Permit that only for an explicit
  // deployment origin, never by trusting arbitrary Forwarded headers.
  const configured = (process.env.OPS_LISTING_ALLOWED_ORIGINS || "").split(",").filter(Boolean);
  const configuredProxy = configured.includes(parsed.origin) && (parsed.hostname === host || parsed.host === host);
  const direct = parsed.origin === new URL(request.url).origin && parsed.host === host;
  if (!host || origin !== parsed.origin || !["http:", "https:"].includes(parsed.protocol) || (!direct && !configuredProxy) || parsed.username || parsed.password ||
      (request.headers.get("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")) {
    throw new ListingRequestError("拒绝跨站商品提交。");
  }
}

export async function parseListingRequest(request: Request, requireFiles = false) {
  const bytes = await bodyBytes(request);
  const contentType = request.headers.get("content-type") || "";
  let payload: ListingPayload, assetHashes: string[] = [], confirmed = false;
  const images: Array<{name: string; type: string; bytes: Uint8Array}> = [];
  if (contentType.startsWith("multipart/form-data")) {
    const form = await new Response(Buffer.from(bytes), { headers: { "content-type": contentType } }).formData();
    const raw = form.get("payload");
    if (typeof raw !== "string" || raw.length > 100_000) throw new ListingRequestError("商品资料格式不正确。");
    payload = JSON.parse(raw);
    const files = form.getAll("files");
    if (!Array.isArray(payload?.assets) || !files.length || files.length > 10 || files.length !== payload.assets.length) {
      throw new ListingRequestError("必须上传与资料一致的 1 至 10 张图片。");
    }
    assetHashes = await Promise.all(files.map(async (value, index) => {
      const meta = payload.assets[index];
      if (typeof value === "string" || value.size <= 0 || value.size > MAX_IMAGE ||
          value.name !== meta.name || value.size !== meta.size || value.type !== meta.type) throw new ListingRequestError("图片与预检资料不一致。");
      const image = Buffer.from(await value.arrayBuffer());
      const actualType = image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? "image/jpeg"
        : image.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? "image/png"
          : image.subarray(0, 4).toString() === "RIFF" && image.subarray(8, 12).toString() === "WEBP" ? "image/webp" : "";
      if (!actualType || actualType !== value.type.toLowerCase()) throw new ListingRequestError("图片文件内容与格式不一致。");
      images[index] = { name: value.name, type: value.type, bytes: image };
      return createHash("sha256").update(image).digest("hex");
    }));
    confirmed = form.get("confirmed") === "yes";
  } else if (!requireFiles && contentType.startsWith("application/json")) {
    if (bytes.byteLength > 100_000) throw new ListingRequestError("商品资料过大。");
    payload = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } else throw new ListingRequestError("正式发布必须提交已核对的商品资料和原图。");
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !payload.product || !payload.configs) {
    throw new ListingRequestError("商品资料不完整。");
  }
  return { payload, assetHashes, confirmed, files: images };
}
