import { lookupProduct, ProductLookupError } from "@/lib/listing/lingxing";

export async function POST(request: Request) {
  try {
    const body = await request.json() as { companySku?: unknown };
    if (typeof body.companySku !== "string") {
      return Response.json({ message: "请提供公司 SKU。" }, { status: 400 });
    }
    const product = await lookupProduct(body.companySku);
    return Response.json({ product }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = error instanceof ProductLookupError ? error.status : 500;
    const message = error instanceof Error ? error.message : "读取产品失败。";
    return Response.json({ message }, { status });
  }
}

