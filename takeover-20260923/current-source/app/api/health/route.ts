export function GET() {
  const direct = process.env.OPS_LISTING_MODE === "direct";
  return Response.json({status:"ok",service:"operations-portal",mode:"operations",
    listing_mode: direct ? "direct_submission" : "reviewed_plan_required",
    release:process.env.OPS_WEB_RELEASE || "local",send_enabled:false,publish_enabled:direct,
    publish_gate: direct ? "authenticated_user_confirmation" : "per_sku_server_approval",
    publication_adapters:["tiktok_lotus","shein_yipaneima"]}, {headers:{"Cache-Control":"no-store"}});
}
