import { readSnapshot } from "../../../lib/runtime-data";
const headers = {"Cache-Control": "no-store"};
export async function GET() {
  try {
    const {trends,ranges,sync} = await readSnapshot();
    const shops = Object.entries(ranges).map(([id, windows]) => ({
      id, trend_date: trends[id]?.at(-1)?.date,
      ranges: Object.fromEntries(Object.entries(windows).map(([days,s]) => [days, {
        start_date:s.start_date, end_date:s.end_date, synced_at:s.synced_at,
        status:s.sync_status, videos:s.total_videos, accounts:s.channels.length, products:s.products.length,
      }])),
    }));
    return Response.json({sync, shops}, {headers});
  } catch {
    return Response.json({status:"blocked", reason:"snapshot_unavailable", shops:[]}, {status:503,headers});
  }
}
