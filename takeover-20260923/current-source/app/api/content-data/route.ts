import { readSnapshot } from "../../../lib/runtime-data";
const headers = {"Cache-Control": "no-store"};
export async function GET() {
  try { return Response.json(await readSnapshot(), {headers}); }
  catch { return Response.json({status:"blocked",reason:"snapshot_unavailable"}, {status:503,headers}); }
}
