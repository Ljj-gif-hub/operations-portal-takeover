import { validateListing } from "@/lib/listing/validation";
import { getConnections } from "@/lib/listing/registry";
import { runChannelPreflights } from "@/lib/listing/platform-preflight";
import { parseListingRequest } from "@/lib/listing/listing-request";
import { publicationReadiness } from "@/lib/listing/publication-readiness";

export async function POST(request: Request) {
  try {
    const { payload, assetHashes } = await parseListingRequest(request);
    const localIssues = validateListing(payload, "preflight");
    // One unavailable channel must not suppress live checks for other valid targets.
    const eligibleConfigs = Object.fromEntries(Object.entries(payload.configs).filter(([platform, target]) =>
      target?.selected && !validateListing({ ...payload, configs: { [platform]: target } }, "preflight")
        .some((item) => item.severity === "BLOCKING")));
    const remote = Object.keys(eligibleConfigs).length
      ? await runChannelPreflights({ ...payload, configs: eligibleConfigs }, getConnections())
      : { results: [], issues: [] };
    const issues = [...localIssues, ...remote.issues];
    const publication = await publicationReadiness(payload, assetHashes);
    const selectedCount = Object.values(payload.configs).filter((target) => target?.selected).length;
    const publishEnabled = publication.ready && !issues.some((item) => item.severity === "BLOCKING") &&
      remote.results.length === selectedCount && remote.results.every((result) => result.action === "create_candidate");
    return Response.json({
      ok: !issues.some((item) => item.severity === "BLOCKING"),
      checkedAt: new Date().toISOString(),
      issues,
      channelChecks: remote.results,
      publication,
      publishEnabled,
    });
  } catch {
    return Response.json({ message: "预检请求格式不正确。", issues: [] }, { status: 400 });
  }
}
