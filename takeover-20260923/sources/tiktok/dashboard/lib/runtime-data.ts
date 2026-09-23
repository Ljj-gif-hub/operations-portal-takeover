import { readFile } from "node:fs/promises";
import { join } from "node:path";
type WindowSnapshot = {start_date: string; end_date: string; synced_at: string; sync_status?: string; total_videos: number; channels: unknown[]; products: unknown[]};
export type Snapshot = {schema: 1; trends: Record<string, {date: string; views: number; orders: number}[]>; ranges: Record<string, Record<string, WindowSnapshot>>; sync: Record<string, unknown>};
// One atomically replaced document: readers cannot mix two daily generations.
export async function readSnapshot(): Promise<Snapshot> {
  const data = JSON.parse(await readFile(join(process.env.CONTENT_DATA_DIR || "/data/content", "snapshot.json"), "utf8"));
  if(data.schema !== 1 || !data.trends || !data.ranges || !data.sync || !Object.keys(data.ranges).length) throw new Error("Unavailable snapshot");
  try {
    const attempt = JSON.parse(await readFile(join(process.env.CONTENT_DATA_DIR || "/data/content", "last-attempt.json"), "utf8"));
    if (attempt.status !== "succeeded") data.sync = {...data.sync, status:"error", last_attempt:attempt.finished_at};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") data.sync = {...data.sync,status:"error"};
  }
  return data;
}
