// Per-user JSON files under data/. Each request that changes one reads it,
// edits it and writes it back, so changes to the same file take turns, and a
// write replaces the file whole: a reader never sees half of one.

import { mkdir, readdir, rename, unlink } from "fs/promises";
import path from "path";

const queues = new Map<string, Promise<unknown>>();

/** Run `fn` once every earlier call for the same file has finished. */
export function withFile<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const result = (queues.get(file) ?? Promise.resolve()).then(fn);
  const settled = result.catch(() => {}).then(() => {
    if (queues.get(file) === settled) queues.delete(file);
  });
  queues.set(file, settled);
  return result;
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  const f = Bun.file(file);
  return (await f.exists()) ? f.json() : fallback;
}

let writes = 0;

export async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}-${writes++}.tmp`);
  try {
    await Bun.write(tmp, JSON.stringify(data));
    await rename(tmp, file);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

// ── What an application is for ───────────────────────────────────────────────

/** Kept with an application, so it can still be shown once the job is delisted. */
export interface JobInfo {
  title: string;
  organization_name: string;
  link: string;
}

/** JobInfo from a jobs.csv row, a custom job or a request body; null without a title. */
export function jobInfo(raw: any): JobInfo | null {
  const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 2000) : "");
  const title = text(raw?.title);
  if (!title) return null;
  const link = text(raw.link);
  return { title, organization_name: text(raw.organization_name), link: /^https?:\/\//i.test(link) ? link : "" };
}

let historyCache: { key: string; jobs: Map<string, JobInfo> } | null = null;

/** Every job in the scrape's daily snapshots (scrapers/history.py), which have no
 *  links: finds the title of a job delisted before applications kept it. */
export async function historyJobs(dir: string): Promise<Map<string, JobInfo>> {
  const files = (await readdir(dir).catch(() => [] as string[]))
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const key = `${dir}:${files.length}:${files.at(-1)}`;
  if (historyCache?.key !== key) {
    const jobs = new Map<string, JobInfo>();
    for (const file of files) {
      const rows = await readJson<any[]>(path.join(dir, file), []).catch(() => []);
      for (const row of rows) {
        const info = jobInfo(row);
        if (info) jobs.set(row.id, info);
      }
    }
    historyCache = { key, jobs };
  }
  return historyCache.jobs;
}
