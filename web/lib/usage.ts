// Daily limits on what costs money: each run that calls Claude for a user is
// counted in data/usage/<id>.json, over the last 24 hours. Anyone can sign up,
// so without these one account could run up any bill.

import path from "path";
import { readJson, withFile, writeJson } from "./user-data";

export type Kind = "fit" | "draft" | "advice" | "page";

const DAY_MS = 86_400_000;
const setting = (name: string, fallback: number) => {
  const value = Number(process.env[name] || fallback);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

/** Runs a day per user. A "fit" run scores a new CV against every listed job. */
export const DAILY_LIMITS: Record<Kind, number> = {
  fit: setting("LIMIT_FIT", 3),
  draft: setting("LIMIT_DRAFT", 20),
  advice: setting("LIMIT_ADVICE", 5),
  page: setting("LIMIT_PAGE", 5),
};

const WHAT: Record<Kind, string> = {
  fit: "CV scorings", draft: "drafts", advice: "CV suggestions", page: "page remakes",
};

export const limitMessage = (kind: Kind) =>
  `That's the limit of ${DAILY_LIMITS[kind]} ${WHAT[kind]} a day. Try again tomorrow.`;

/** Count one run, or return false if the user has had today's. */
export async function useOne(dir: string, userId: number, kind: Kind, now = Date.now()): Promise<boolean> {
  const file = path.join(dir, "usage", `${userId}.json`);
  return withFile(file, async () => {
    const usage = await readJson<Partial<Record<Kind, number[]>>>(file, {});
    const recent = (usage[kind] ?? []).filter((t) => now - t < DAY_MS);
    if (recent.length >= DAILY_LIMITS[kind]) return false;
    await writeJson(file, { ...usage, [kind]: [...recent, now] });
    return true;
  });
}
