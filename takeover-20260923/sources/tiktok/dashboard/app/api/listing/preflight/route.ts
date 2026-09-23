import { validateListing } from "@/lib/listing/validation";
import type { ListingPayload } from "@/lib/listing/types";

export async function POST(request: Request) {
  try {
    const payload = await request.json() as ListingPayload;
    const issues = validateListing(payload);
    return Response.json({
      ok: !issues.some((item) => item.severity === "BLOCKING"),
      checkedAt: new Date().toISOString(),
      issues,
    });
  } catch {
    return Response.json({ message: "预检请求格式不正确。", issues: [] }, { status: 400 });
  }
}

