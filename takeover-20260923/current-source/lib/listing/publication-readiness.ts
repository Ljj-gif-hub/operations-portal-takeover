import { loadPublicationTemplate } from "./direct-publication.ts";
import { loadApprovedPlan, assertPlanMatches, PublicationPlanError } from "./publication-plan.ts";
import type { ListingPayload } from "./types";
import { assertOfficialPayloadMatchesBindings } from "./official-plan-binding.ts";
import { PublicationError } from "./publication-adapters.ts";

export async function publicationReadiness(payload: ListingPayload, assetHashes: string[]) {
  const targets: Array<{ platform: string; storeId: string; ready: boolean; message: string }> = [];
  for (const [platform, target] of Object.entries(payload.configs || {})) {
    if (!target?.selected) continue;
    try {
      if (!((platform === "tiktok" && target.storeId === "7494550958964049423") ||
            (platform === "shein" && target.storeId === "4640053"))) throw new PublicationPlanError("unsupported_store", "当前服务器未接入该店铺的发布接口；请先配置店铺连接。", 403);
      if (process.env.OPS_LISTING_MODE === "direct") {
        await loadPublicationTemplate({platform, storeId: target.storeId, companySku: payload.product.companySku});
        targets.push({platform,storeId:target.storeId,ready:true,message:"平台类目和发货仓资料已配置，点击上架即可提交；无需人工审核。"});
        continue;
      }
      const plan = await loadApprovedPlan({ platform, storeId: target.storeId, companySku: payload.product.companySku, listingSku: target.listingSku });
      assertPlanMatches(plan, payload, target, assetHashes);
      assertOfficialPayloadMatchesBindings(plan);
      targets.push({ platform, storeId: target.storeId, ready: true, message: "本商品的店铺、售价、库存、类目仓库及图片审核计划匹配；提交时仍将重新查重。" });
    } catch (error) {
      targets.push({ platform, storeId: target.storeId, ready: false,
        message: error instanceof PublicationPlanError || error instanceof PublicationError ? error.message : "该店铺尚无通过审核的正式发布配置。" });
    }
  }
  return { ready: targets.length > 0 && targets.every((target) => target.ready), targets };
}
