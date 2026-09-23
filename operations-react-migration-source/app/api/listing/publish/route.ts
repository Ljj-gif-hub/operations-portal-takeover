import { getConnections } from "@/lib/listing/registry";
import { validateListing } from "@/lib/listing/validation";
import { parseListingRequest, requireSameOrigin, ListingRequestError } from "@/lib/listing/listing-request";
import { createSubmissionPlan, loadApprovedPlan, assertPlanMatches, withPublicationIntent, PublicationPlanError } from "@/lib/listing/publication-plan";
import { createPublicationAdapter, PublicationError } from "@/lib/listing/publication-adapters";
import { loadPublicationTemplate, prepareDirectPublication } from "@/lib/listing/direct-publication";
import type { PublicationIntent } from "@/lib/listing/publication-plan";
import type { ListingPayload } from "@/lib/listing/types";
import type { PublicationImage } from "@/lib/listing/publication-adapters";
import { assertOfficialPayloadMatchesBindings } from "@/lib/listing/official-plan-binding";

export async function POST(request: Request) {
  const results: Array<{ platform: string; store: string; status: string; message: string; remoteId?: string }> = [];
  let writeState: "not_requested" | "submitted" | "outcome_unknown" = "not_requested";
  try {
    requireSameOrigin(request);
    const { payload, assetHashes, confirmed, files } = await parseListingRequest(request, true);
    if (!confirmed) throw new ListingRequestError("请先在页面确认目标 SKU、店铺、售价和库存。");
    const issues = validateListing(payload, "preflight");
    if (issues.some((issue) => issue.severity === "BLOCKING")) {
      return Response.json({ status: "blocked", issues, results, effects: { write_state: "not_requested" } }, { status: 422 });
    }
    if (process.env.OPS_LISTING_MODE === "direct") return await submitDirect(payload, assetHashes, files);
    const connections = getConnections();
    // Validate every server-owned plan before any external write. Browser input
    // can never supply an official payload or change reviewed category/warehouse.
    const targets = await Promise.all(Object.entries(payload.configs).filter(([, target]) => target.selected).map(async ([platform, target]) => {
      if (!((platform === "tiktok" && target.storeId === "7494550958964049423") ||
            (platform === "shein" && target.storeId === "4640053"))) throw new PublicationPlanError("needs_approval", "该店铺尚未完成正式发布配置。", 403);
      const plan = await loadApprovedPlan({ platform, storeId: target.storeId, companySku: payload.product.companySku, listingSku: target.listingSku });
      assertPlanMatches(plan, payload, target, assetHashes);
      assertOfficialPayloadMatchesBindings(plan);
      const connection = connections.find((item) => item.id === platform)!;
      return { plan, adapter: createPublicationAdapter(plan), platform: connection.name,
        store: connection.stores.find((item) => item.id === target.storeId)!.name };
    }));
    for (const target of targets) {
      try {
        const outcome = await withPublicationIntent(target.plan, async (context) => {
          await context.record({ stage: "preflight_and_listing_check" });
          let created;
          try {
            // Adapter rechecks identity/permissions/SKU and TikTok listing_check.
            // It sends at most one create request, using the persisted intent key.
            created = await target.adapter.create({ idempotencyKey: context.idempotencyKey });
          } catch (error) {
            const uncertain = !(error instanceof PublicationError) || error.code === "outcome_unknown";
            if (uncertain) writeState = "outcome_unknown";
            await context.record({ status: uncertain ? "outcome_unknown" : "rejected", stage: uncertain ? "create_uncertain" : "create_rejected" });
            throw error;
          }
          if (writeState !== "outcome_unknown") writeState = "submitted";
          await context.record({ status: "submitted", stage: "submitted", remoteId: created.remoteId });
          try {
            const readback = await target.adapter.readBack(created.remoteId);
            if (readback.status === "verified" && readback.skuVerified && readback.identityVerified) {
              await context.record({ status: "verified", stage: "identity_sku_readback", remoteId: created.remoteId });
              return { status: "submitted_verified", message: "商品已提交，店铺与 SKU 回读一致；这不代表平台审核通过或已开始销售。", remoteId: created.remoteId };
            }
          } catch { /* A known submitted ID must not be resubmitted when read-back lags. */ }
          return { status: "submitted_pending_readback", message: "已取得平台提交编号，回读尚未完成；不要重复提交，需按编号核对平台状态。", remoteId: created.remoteId };
        });
        results.push({ platform: target.platform, store: target.store, ...outcome });
      } catch (error) {
        const uncertain = (error instanceof PublicationPlanError || error instanceof PublicationError) && error.code === "outcome_unknown";
        if (uncertain) writeState = "outcome_unknown";
        results.push({ platform: target.platform, store: target.store, status: uncertain ? "outcome_unknown" : "blocked",
          message: error instanceof PublicationPlanError || error instanceof PublicationError ? error.message : "发布结果未能确认，已停止且未自动重试。" });
      }
    }
    return Response.json({ status: results.every((result) => result.status === "submitted_verified") ? "submitted" : "attention_required",
      results, effects: { write_state: writeState }, audit_approved: false }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = error instanceof PublicationPlanError ? error.status : 400;
    return Response.json({ status: "blocked", message: error instanceof PublicationPlanError || error instanceof ListingRequestError || error instanceof PublicationError
      ? error.message : "发布请求格式不正确。未执行自动重试。", results, effects: { write_state: writeState } }, { status, headers: { "Cache-Control": "no-store" } });
  }
}

// Auth/session/canPublish are enforced by the gateway; same-origin, confirmation,
// field validation and original file verification occur in POST before this path.
async function submitDirect(payload: ListingPayload, assetHashes: string[], files: PublicationImage[]) {
  const connections = getConnections();
  const results: Array<{ platform: string; store: string; status: string; message: string; remoteId?: string }> = [];
  let writeState: "not_requested" | "submitted" | "outcome_unknown" = "not_requested";
  for (const [platform, target] of Object.entries(payload.configs).filter(([, target]) => target.selected)) {
    const connection = connections.find(item => item.id === platform);
    const store = connection?.stores.find(item => item.id === target.storeId);
    const label = { platform: connection?.name || platform, store: store?.name || target.storeId };
    try {
      if (!((platform === "tiktok" && target.storeId === "7494550958964049423") || (platform === "shein" && target.storeId === "4640053"))) {
        throw new PublicationPlanError("unsupported_store", "当前服务器尚未接入该店铺的上架接口。", 403);
      }
      const intent: PublicationIntent = { platform, storeId: target.storeId, companySku: payload.product.companySku, listingSku: target.listingSku };
      // The template holds only product classification/warehouse parameters.
      // Title, price, inventory and images come from this request, without admin approval.
      const template = await loadPublicationTemplate(intent);
      const plan = createSubmissionPlan(intent, payload, target, assetHashes);
      const outcome = await withPublicationIntent(plan, async context => {
        let adapter: ReturnType<typeof createPublicationAdapter>;
        try {
          await context.record({ stage: "upload_images" });
          const prepared = await prepareDirectPublication({ payload, target, platform, files, template });
          if (JSON.stringify(prepared.assetSha256) !== JSON.stringify(assetHashes)) throw new PublicationError("blocked", "上传图片摘要与当前资料不一致。");
          const official = { ...plan, officialPayload: prepared.officialPayload };
          assertOfficialPayloadMatchesBindings(official);
          adapter = createPublicationAdapter(official);
        } catch (error) {
          // This stage never creates a product. Image upload alone cannot be reported as a listing.
          await context.record({ status: "rejected", stage: "preparation_failed" });
          if (error instanceof PublicationError) throw new PublicationPlanError("preparation_failed", error.message, 422);
          throw error;
        }
        let created;
        try {
          await context.record({ stage: "submit_product" });
          created = await adapter.create({ idempotencyKey: context.idempotencyKey });
        } catch (error) {
          const unknown = !(error instanceof PublicationError) || error.code === "outcome_unknown";
          if (unknown) writeState = "outcome_unknown";
          await context.record({ status: unknown ? "outcome_unknown" : "rejected", stage: unknown ? "create_uncertain" : "create_rejected" });
          throw new PublicationPlanError(unknown ? "outcome_unknown" : "rejected", error instanceof PublicationError ? error.message : "平台提交结果不明确，请先核对店铺 SKU，勿重复提交。", 409);
        }
        if (writeState !== "outcome_unknown") writeState = "submitted";
        await context.record({ status: "submitted", stage: "submitted", remoteId: created.remoteId });
        try {
          const readback = await adapter.readBack(created.remoteId);
          if (readback.status === "verified" && readback.skuVerified && readback.identityVerified) {
            await context.record({ status: "verified", stage: "identity_sku_readback", remoteId: created.remoteId });
            return { status: "submitted_verified", message: "已提交平台，店铺和 SKU 回读一致。平台审核及在售状态以店铺后台为准。", remoteId: created.remoteId };
          }
        } catch { /* A submitted ID must never be resubmitted because readback lags. */ }
        return { status: "submitted_pending_readback", message: "平台已返回商品编号，回读尚未完成。请按编号核对，勿重复提交。", remoteId: created.remoteId };
      });
      results.push({ ...label, ...outcome });
    } catch (error) {
      const uncertain = (error instanceof PublicationPlanError || error instanceof PublicationError) && error.code === "outcome_unknown";
      if (uncertain) writeState = "outcome_unknown";
      results.push({ ...label, status: uncertain ? "outcome_unknown" : "blocked", message: error instanceof PublicationPlanError || error instanceof PublicationError ? error.message : "本店铺提交未完成，请核对平台状态；未自动重试。" });
    }
  }
  return Response.json({ status: results.every(result => result.status === "submitted_verified") ? "submitted" : "attention_required",
    results, effects: { write_state: writeState }, audit_approved: false }, { headers: { "Cache-Control": "no-store" } });
}
