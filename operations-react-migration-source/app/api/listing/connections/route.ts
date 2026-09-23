import { getConnections, getSourceConnection } from "@/lib/listing/registry";

export function GET() {
  return Response.json(
    { connections: getConnections(), source: getSourceConnection() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

