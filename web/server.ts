// Minimal Bun server: serves the static frontend and a JSON API
// reading the jobs CSV produced by scrape_80000hours_jobs.py.

import { writeFileAtomic } from "./lib/write-file";
import { historyJobs, jobInfo, readJson, withFile, writeJson, type JobInfo } from "./lib/user-data";
import { limitMessage, useOne, type Kind } from "./lib/usage";
import { STARTER_QUESTIONS, answersHash, cleanAnswers, readAnswers, writeAnswers, type SavedAnswer } from "./lib/answers";
import path from "path";
import { mkdir, rm, stat, unlink } from "fs/promises";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { fetchPage, FetchError } from "./lib/fetch-page";
import { parseRows } from "./lib/csv";
import { pythonFor } from "./lib/python";
import { handleV1 } from "./lib/api-v1";
import {
  cleanEdit, cvHash, draftId, findPage, openToWorkPeople, publishContent, publishExistingPages, readContent, readPublished, renderPeople, searchPeople, readSettings, removeContent, renderNotFound, renderPage,
  slugFromHost, slugOwner, slugProblem, tlsAllowed, writeContent, writeSettings, type PageOptions, type PageSettings,
} from "./lib/pages";
import {
  DEFAULT_MIN_FIT, feedItems, findFeed, newToken, readFeed, removeFeed, renderFeed, writeFeed,
  type FeedSettings,
} from "./lib/feed";
import {
  confirmEmail, confirmLimit, emailProblem, findDigest, LINK_PAGE_HEADERS, linkPage, newDigest,
  readDigest, recordConfirmSend, removeDigest, sendEmail, writeDigest, type DigestSettings,
} from "./lib/digest";
import {
  cleanMessage, contactConfirmEmail, findContactByToken, messageEmail, messageLimit, newContact,
  readContact, recordMessage, removeContact, writeContact, type ContactSettings,
} from "./lib/contact";

const PORT = Number(process.env.PORT ?? 4020);
const ROOT = import.meta.dir;
const PUBLIC_DIR = path.join(ROOT, "public");
const CSV_PATH = process.env.JOBS_CSV ?? path.join(ROOT, "..", "jobs.csv");
const DATA_DIR = process.env.DATA_DIR ?? path.join(ROOT, "..", "data");
const CV_DIR = path.join(DATA_DIR, "cv");
const PREFS_DIR = path.join(DATA_DIR, "preferences");
const APPS_DIR = path.join(DATA_DIR, "applications");
const CUSTOM_JOBS_DIR = path.join(DATA_DIR, "custom-jobs");
// The scrape's daily snapshots (scrapers/history.py); read-only here.
const HISTORY_DIR = path.join(DATA_DIR, "history");
// Written by fit_scores.py after each scrape; read-only here.
const FIT_DIR = process.env.FIT_DIR ?? path.join(DATA_DIR, "fit");
// Portfolio pages are served at <slug>.<PAGES_DOMAIN> (lib/pages.ts).
const PAGES_DOMAIN = (process.env.PAGES_DOMAIN ?? "hireme.sk").toLowerCase();

// Where links in feeds point back to (the job board itself).
const SITE_URL = (process.env.SITE_URL ?? `https://${PAGES_DOMAIN}`).replace(/\/$/, "");

// Email digests go out through Resend; without a key the option says it's unavailable.
const RESEND_API_KEY = process.env.RESEND_API_KEY ?? "";
const DIGEST_FROM = process.env.DIGEST_FROM ?? "Hireme <jobs@hireme.sk>";

const MAX_CV_SIZE = 10 * 1024 * 1024; // 10 MB

// Hand corrections (scrapers/overrides.py): who may make them from the grid,
// and the files `python3 -m scrapers.overrides set` reads and writes.
const ADMIN_USER_IDS = new Set(
  (process.env.ADMIN_USER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean).map(Number)
);
const REPO_DIR = path.join(ROOT, "..");
const PYTHON = pythonFor(REPO_DIR);
const OVERRIDES_PATH = process.env.OVERRIDES_PATH ?? path.join(REPO_DIR, "overrides.toml");
const SCRAPED_PATH = process.env.SCRAPED_JSON ?? path.join(REPO_DIR, "data", "scraped.json");
// Commit and push each correction (production), so the checkout stays clean
// for deploys.
const OVERRIDES_COMMIT = process.env.OVERRIDES_COMMIT === "1";

// ── JWT verification ─────────────────────────────────────────────────────────

const AUTH_ISSUER = (process.env.AUTH_ISSUER ?? "https://api.altfresh.sk").replace(/\/$/, "");
const jwks = createRemoteJWKSet(
  new URL(process.env.AUTH_JWKS_URL ?? `${AUTH_ISSUER}/auth/jwks`)
);

async function verifyToken(
  authorization: string | null
): Promise<{ id: number; username: string | null }> {
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) throw new Error("unauthorized");
  const { payload } = await jwtVerify(token, jwks, { issuer: AUTH_ISSUER });
  return {
    id: Number(payload.sub),
    username: typeof payload.username === "string" ? payload.username : null,
  };
}

// ── Hand corrections ─────────────────────────────────────────────────────────

let overridesQueue: Promise<unknown> = Promise.resolve();

/** Run `scrapers.overrides set` for one job, one call at a time. */
function setOverrides(
  jobId: string,
  patch: Record<string, string | null>
): Promise<{ code: number; stdout: string; stderr: string }> {
  const run = async () => {
    const proc = Bun.spawn(
      [
        PYTHON, "-m", "scrapers.overrides", "set", jobId,
        "--jobs", CSV_PATH, "--overrides", OVERRIDES_PATH, "--scraped", SCRAPED_PATH,
        ...(OVERRIDES_COMMIT ? ["--commit"] : []),
      ],
      { cwd: REPO_DIR, stdin: new Blob([JSON.stringify(patch)]), stdout: "pipe", stderr: "pipe" }
    );
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, stdout, stderr };
  };
  const result = overridesQueue.then(run, run);
  overridesQueue = result.catch(() => {});
  return result;
}

// ── Jobs data ────────────────────────────────────────────────────────────────

// jobs.csv parsed once and kept until its mtime or size changes (a scrape or a
// hand correction rewrites it). `version` doubles as the /api/v1 ETag.
let jobsCache: { version: string; rows: Record<string, string>[] } | null = null;

async function loadJobs(): Promise<{ version: string; rows: Record<string, string>[] }> {
  const info = await stat(CSV_PATH);
  const version = `${info.mtimeMs}-${info.size}`;
  if (jobsCache?.version !== version) {
    jobsCache = { version, rows: parseRows(await Bun.file(CSV_PATH).text()) };
  }
  return jobsCache;
}

/** When the last scrape finished: scrape_jobs.py writes data/scraped.json on
 *  every run, and nothing else does (rebuilds after corrections only read it). */
async function scrapedAt(): Promise<string | null> {
  try {
    return (await stat(SCRAPED_PATH)).mtime.toISOString();
  } catch {
    return null;
  }
}

// ── Public API rate limit ────────────────────────────────────────────────────

// Fixed one-minute window per client IP. The server only listens on localhost
// behind Caddy, so X-Forwarded-For is Caddy's and can be trusted.
const API_RATE_LIMIT = Number(process.env.API_RATE_LIMIT ?? 60);
const apiHits = new Map<string, { windowStart: number; count: number }>();

/** Seconds to wait if this request is over the limit, else null. */
function rateLimited(ip: string): number | null {
  const now = Date.now();
  let hit = apiHits.get(ip);
  if (!hit || now - hit.windowStart >= 60_000) {
    if (apiHits.size > 10_000) {
      for (const [key, h] of apiHits) if (now - h.windowStart >= 60_000) apiHits.delete(key);
    }
    hit = { windowStart: now, count: 0 };
    apiHits.set(ip, hit);
  }
  hit.count++;
  return hit.count > API_RATE_LIMIT ? Math.ceil((hit.windowStart + 60_000 - now) / 1000) : null;
}

const API_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "If-None-Match",
  "Access-Control-Expose-Headers": "ETag, Retry-After",
};

// ── CV helpers ───────────────────────────────────────────────────────────────

function cvPdfPath(userId: number): string {
  return path.join(CV_DIR, `${userId}.pdf`);
}

function cvMetaPath(userId: number): string {
  return path.join(CV_DIR, `${userId}.json`);
}

interface CvMeta {
  filename: string;
  size: number;
  uploadedAt: string;
}

async function readCvMeta(userId: number): Promise<CvMeta | null> {
  const file = Bun.file(cvMetaPath(userId));
  if (!(await file.exists())) return null;
  return file.json();
}

/** Whether a run that calls Claude may start for this user; counts it. Admins have no limit. */
async function mayRun(userId: number, kind: Kind): Promise<boolean> {
  return ADMIN_USER_IDS.has(userId) || useOne(DATA_DIR, userId, kind);
}

// ── Fit scores on upload ─────────────────────────────────────────────────────

// A new CV is scored right away (fit_scores.py, every listed job; it saves as
// it goes, so scores show up while it runs) instead of waiting for the daily
// update. fit_scores.py itself keeps one run per user at a time. It writes to
// DATA_DIR/fit, which is FIT_DIR unless FIT_DIR is set elsewhere (tests).
// Off without an Anthropic key, or with FIT_ON_UPLOAD=0.
const FIT_ON_UPLOAD = Boolean(process.env.ANTHROPIC_API_KEY) && process.env.FIT_ON_UPLOAD !== "0";
const fitRuns = new Set<number>();
const fitRerun = new Set<number>(); // a new CV came during the run, which then stops

/** Score a just uploaded CV now, unless it's scored already or the user is over
 *  today's limit: then the daily update does it, and this returns false. */
async function scoreNewCv(userId: number, pdf: Uint8Array): Promise<boolean> {
  if (!FIT_ON_UPLOAD) return true;
  const saved = await readJson<{ cv?: string }>(path.join(FIT_DIR, `${userId}.json`), {});
  if (saved.cv !== cvHash(pdf) && !(await mayRun(userId, "fit"))) return false;
  startFit(userId);
  return true;
}

function startFit(userId: number): void {
  if (fitRuns.has(userId)) {
    fitRerun.add(userId);
    return;
  }
  fitRuns.add(userId);
  const finish = () => {
    fitRuns.delete(userId);
    if (fitRerun.delete(userId)) startFit(userId);
  };
  try {
    const proc = Bun.spawn(
      [PYTHON, "fit_scores.py", "--users", String(userId), "--jobs", CSV_PATH, "--data", DATA_DIR],
      { cwd: REPO_DIR, stdout: "ignore", stderr: "pipe" }
    );
    Promise.all([new Response(proc.stderr).text(), proc.exited])
      .then(([stderr, code]) => {
        // Jobs that failed stay unscored; the daily update retries them.
        if (code !== 0) console.error(`Fit scores for user ${userId} had failures: ${stderr.trim().split("\n").at(-1)}`);
      })
      .finally(finish);
  } catch (exc) {
    console.error(`Fit scores for user ${userId} could not start: ${exc}`);
    finish();
  }
}

// ── CV advice ────────────────────────────────────────────────────────────────

// cv_advice.py compares the CV with the jobs the user likes, tracks or fits
// best, and suggests changes. It runs only when the user asks, one run per user
// at a time; the last failure is kept in memory to show instead of a spinner.
const ADVICE_DIR = path.join(DATA_DIR, "cv-advice");
const adviceJobs = new Set<number>();
const adviceErrors = new Map<number, string>();

function startAdvice(userId: number): void {
  if (adviceJobs.has(userId)) return;
  adviceJobs.add(userId);
  adviceErrors.delete(userId);
  try {
    const proc = Bun.spawn(
      [PYTHON, "cv_advice.py", "--user", String(userId), "--jobs", CSV_PATH, "--data-dir", DATA_DIR],
      { cwd: REPO_DIR, stdout: "pipe", stderr: "pipe" }
    );
    Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
      .then(([stdout, stderr, code]) => {
        if (code !== 0) {
          console.error(`CV advice for user ${userId} failed: ${stderr.trim()}`);
          adviceErrors.set(userId, "Making suggestions failed. Try again in a few minutes.");
        } else if (stdout.includes("no liked, tracked or well-fitting jobs")) {
          adviceErrors.set(userId, "Like or track a few jobs first, so there's something to compare your CV with.");
        }
      })
      .finally(() => adviceJobs.delete(userId));
  } catch (exc) {
    console.error(`CV advice for user ${userId} could not start: ${exc}`);
    adviceErrors.set(userId, "Making suggestions failed. Try again in a few minutes.");
    adviceJobs.delete(userId);
  }
}

async function adviceStatus(userId: number) {
  const pdf = Bun.file(cvPdfPath(userId));
  const file = Bun.file(path.join(ADVICE_DIR, `${userId}.json`));
  const saved = (await file.exists()) ? await file.json() : null;
  let status: "no-cv" | "generating" | "none" | "ready" | "stale";
  if (!(await pdf.exists())) status = "no-cv";
  else if (adviceJobs.has(userId)) status = "generating";
  else if (!saved) status = "none";
  // "stale": made from an earlier CV, still shown until the user asks again.
  else status = saved.cv === cvHash(new Uint8Array(await pdf.arrayBuffer())) ? "ready" : "stale";
  return {
    status,
    error: adviceErrors.get(userId) ?? null,
    generatedAt: saved?.generatedAt ?? null,
    jobTitles: saved?.jobTitles ?? {},
    advice: status === "no-cv" ? null : (saved?.advice ?? null),
  };
}

// ── Application drafts ───────────────────────────────────────────────────────

// application_draft.py writes a cover letter, answers to the posting's
// questions and the CV's gaps for one job (data/drafts/<user>/<job>.json).
// One run per user at a time; the last failure is kept to show the user.
const DRAFTS_DIR = path.join(DATA_DIR, "drafts");
const draftJobs = new Map<number, string>(); // user id → job id being drafted
const draftErrors = new Map<string, string>(); // "<user>/<job>" → message
const DRAFT_JOB_ID = /^[A-Za-z0-9_-]{1,64}$/;

function startDraft(userId: number, jobId: string): void {
  draftJobs.set(userId, jobId);
  const key = `${userId}/${jobId}`;
  draftErrors.delete(key);
  const failed = "Drafting failed. Try again in a few minutes.";
  try {
    const proc = Bun.spawn(
      [PYTHON, "application_draft.py", "--user", String(userId), "--job", jobId, "--jobs", CSV_PATH, "--data-dir", DATA_DIR, "--force"],
      { cwd: REPO_DIR, stdout: "pipe", stderr: "pipe" }
    );
    Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
      .then(([stdout, stderr, code]) => {
        if (code !== 0) {
          console.error(`Draft for user ${userId}, job ${jobId} failed: ${stderr.trim()}`);
          draftErrors.set(key, failed);
        } else if (stdout.includes("not found")) {
          draftErrors.set(key, "This job is no longer listed, so there's nothing to draft from.");
        } else if (stdout.includes("CV changed")) {
          draftErrors.set(key, "Your CV changed while drafting. Try again.");
        }
      })
      .finally(() => draftJobs.delete(userId));
  } catch (exc) {
    console.error(`Draft for user ${userId} could not start: ${exc}`);
    draftErrors.set(key, failed);
    draftJobs.delete(userId);
  }
}

async function draftStatus(userId: number, jobId: string) {
  const pdf = Bun.file(cvPdfPath(userId));
  const file = Bun.file(path.join(DRAFTS_DIR, String(userId), `${jobId}.json`));
  const saved = (await file.exists()) ? await file.json() : null;
  let status: "no-cv" | "generating" | "busy" | "none" | "ready" | "stale";
  let staleAnswers = false;
  if (!(await pdf.exists())) status = "no-cv";
  else if (draftJobs.get(userId) === jobId) status = "generating";
  else if (!saved) status = draftJobs.has(userId) ? "busy" : "none";
  // "stale": made from an earlier CV or other saved answers, still shown until
  // the user asks again. Drafts from before saved answers had none ([]).
  else {
    const sameCv = saved.cv === cvHash(new Uint8Array(await pdf.arrayBuffer()));
    staleAnswers = (saved.answers ?? answersHash([])) !== answersHash(await readAnswers(DATA_DIR, userId));
    status = sameCv && !staleAnswers ? "ready" : "stale";
  }
  return {
    status,
    error: draftErrors.get(`${userId}/${jobId}`) ?? null,
    generatedAt: saved?.generatedAt ?? null,
    fromPosting: saved?.fromPosting ?? false,
    staleAnswers,
    draft: status === "no-cv" ? null : (saved?.draft ?? null),
  };
}

// ── Portfolio page helpers ───────────────────────────────────────────────────

// pages_cv.py makes one user's content at a time. A CV uploaded while a run is
// going asks for another run when it finishes, so the content never stays
// made from the old CV. `force` remakes it even over the user's edits (the
// "Remake from CV" button). The last failure is kept to show the user.
const pageJobs = new Set<number>();
const pageRerun = new Map<number, boolean>(); // user id → force
const pageErrors = new Map<number, string>();

function startPageContent(userId: number, force = false): void {
  if (pageJobs.has(userId)) {
    pageRerun.set(userId, force || (pageRerun.get(userId) ?? false));
    return;
  }
  pageJobs.add(userId);
  pageErrors.delete(userId);
  const finish = () => {
    pageJobs.delete(userId);
    const rerun = pageRerun.get(userId);
    pageRerun.delete(userId);
    if (rerun !== undefined) startPageContent(userId, rerun);
  };
  const failed = (detail: string) => {
    console.error(`Page content for user ${userId} failed: ${detail}`);
    pageErrors.set(userId, "Making your page from your CV failed. Try again in a few minutes.");
  };
  try {
    const proc = Bun.spawn(
      [PYTHON, "pages_cv.py", "--user", String(userId), "--data-dir", DATA_DIR, ...(force ? ["--force"] : [])],
      { cwd: REPO_DIR, stdout: "pipe", stderr: "pipe" }
    );
    Promise.all([new Response(proc.stderr).text(), proc.exited])
      .then(([stderr, code]) => {
        if (code !== 0) failed(stderr.trim());
      })
      .finally(finish);
  } catch (exc) {
    failed(`could not start: ${exc}`);
    finish();
  }
}

/** Make the page after it's turned on or a new CV comes, if that needs a run and the user has one left today. */
async function updatePage(userId: number): Promise<void> {
  const content = await readContent(DATA_DIR, userId);
  const pdf = new Uint8Array(await Bun.file(cvPdfPath(userId)).arrayBuffer());
  const needsRun = !content?.edited && content?.cv !== cvHash(pdf);
  if (needsRun && !pageJobs.has(userId) && !(await mayRun(userId, "page"))) {
    pageErrors.set(userId, limitMessage("page"));
    return;
  }
  startPageContent(userId);
}

async function pageStatus(userId: number, settings: PageSettings | null) {
  const pdf = Bun.file(cvPdfPath(userId));
  const content = await readContent(DATA_DIR, userId);
  const current = content && (await pdf.exists()) && content.cv === cvHash(new Uint8Array(await pdf.arrayBuffer()));
  const published = await readPublished(DATA_DIR, userId);
  // "review": the draft isn't published. "outdated": the user edited the page,
  // then uploaded a new CV; their edits stay until they ask for a remake.
  let status: "off" | "no-cv" | "generating" | "review" | "ready" | "pending" | "outdated";
  if (!settings?.enabled) status = "off";
  else if (!(await pdf.exists())) status = "no-cv";
  else if (pageJobs.has(userId)) status = "generating";
  else if (!content || !(current || content.edited)) status = "pending";
  else if (!published || draftId(content) !== draftId(published)) status = "review";
  else status = current ? "ready" : "outdated";
  return {
    enabled: settings?.enabled ?? false,
    slug: settings?.slug ?? "",
    openToWork: settings?.openToWork ?? false,
    url: settings?.enabled ? `https://${settings.slug}.${PAGES_DOMAIN}/` : null,
    status,
    // Whether a published version is up, maybe an older one than the draft.
    live: status !== "off" && status !== "no-cv" && published !== null,
    // Content to show and edit: there is some, and it's for a CV the user still has.
    hasContent: Boolean(content) && status !== "no-cv",
    edited: content?.edited ?? false,
    error: pageErrors.get(userId) ?? null,
    generatedAt: content?.generatedAt ?? null,
    editedAt: content?.editedAt ?? null,
  };
}

const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  // A page is text and inline styles only: nothing from elsewhere runs or loads.
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  // Turning a page off or editing it has to show right away.
  "Cache-Control": "no-cache",
};

// ── Job feeds ────────────────────────────────────────────────────────────────

async function readFitScores(userId: number): Promise<Record<string, { score: number; reason: string }> | null> {
  const file = Bun.file(path.join(FIT_DIR, `${userId}.json`));
  return (await file.exists()) ? (await file.json()).scores : null;
}

async function feedStatus(userId: number, feed: FeedSettings | null) {
  return {
    enabled: feed !== null,
    url: feed ? `${SITE_URL}/feed/${feed.token}.xml` : null,
    minFit: feed?.minFit ?? DEFAULT_MIN_FIT,
    scored: (await readFitScores(userId)) !== null,
  };
}

async function serveFeed(token: string): Promise<Response> {
  const found = await findFeed(DATA_DIR, token);
  if (!found) return new Response("No such feed", { status: 404 });
  const { rows } = await loadJobs();
  const scores = (await readFitScores(found.userId)) ?? {};
  const today = new Date().toISOString().slice(0, 10);
  const items = feedItems(rows, scores, found.feed.minFit, today);
  return new Response(renderFeed(items, SITE_URL, found.feed.minFit), {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "private, max-age=300",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
    },
  });
}

// ── Email digests ────────────────────────────────────────────────────────────

async function digestStatus(userId: number, digest: DigestSettings | null) {
  return {
    email: digest?.email ?? "",
    status: !digest ? "off" : digest.confirmed ? "on" : "pending",
    minFit: digest?.minFit ?? DEFAULT_MIN_FIT,
    reminders: digest ? digest.reminders !== false : true,
    scored: (await readFitScores(userId)) !== null,
    available: RESEND_API_KEY !== "",
  };
}

/** Email the confirmation link, if the limits allow; returns the digest to save. */
async function sendConfirmation(digest: DigestSettings): Promise<DigestSettings> {
  const now = Date.now();
  const problem = confirmLimit(digest, now);
  if (problem) throw new Error(problem);
  const url = `${SITE_URL}/digest/confirm/${digest.confirmToken}`;
  await sendEmail(confirmEmail(digest.email, url, SITE_URL), { apiKey: RESEND_API_KEY, from: DIGEST_FROM, url: process.env.RESEND_API_URL });
  return recordConfirmSend(digest, now);
}

/** /digest/confirm/<token> and /digest/unsubscribe/<token>: a button on GET, the change on POST. */
async function serveDigestLink(kind: "confirm" | "unsubscribe", token: string, req: Request): Promise<Response> {
  const page = (message: string, status = 200, button?: { action: string; label: string }) =>
    new Response(linkPage(message, SITE_URL, button), { status, headers: LINK_PAGE_HEADERS });
  const found = await findDigest(DATA_DIR, kind === "confirm" ? "confirmToken" : "unsubscribeToken", token);
  const action = `/digest/${kind}/${token}`;

  if (kind === "confirm") {
    if (!found) return page("This link has expired. Turn the digest on again from Hireme to get a new one.", 404);
    if (req.method === "POST") {
      if (!found.digest.confirmed) {
        await writeDigest(DATA_DIR, found.userId, {
          ...found.digest, confirmed: true, confirmedAt: new Date().toISOString(),
        });
      }
      return page(`Confirmed. ${found.digest.email} will get an email when new jobs fit your CV.`);
    }
    if (found.digest.confirmed) return page(`${found.digest.email} is already confirmed.`);
    return page(`Send new jobs that fit your CV to ${found.digest.email}?`, 200, { action, label: "Confirm" });
  }

  // Unsubscribe. A one-click POST from a mail client gets a bare 200.
  if (req.method === "POST") {
    if (found) await removeDigest(DATA_DIR, found.userId);
    return page("Unsubscribed. No more digests will be sent.");
  }
  if (!found) return page("You're not subscribed: no digests will be sent.");
  return page(`Stop sending job digests to ${found.digest.email}?`, 200, { action, label: "Unsubscribe" });
}

// Contact form posts per visitor IP (behind Caddy: X-Forwarded-For), in memory.
const CONTACT_POSTS_PER_HOUR = 5;
const contactPosts = new Map<string, number[]>();

function visitorLimited(ip: string, now: number): boolean {
  const recent = (contactPosts.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  contactPosts.set(ip, recent);
  if (recent.length >= CONTACT_POSTS_PER_HOUR) return true;
  recent.push(now);
  return false;
}

async function servePage(slug: string, req: Request): Promise<Response> {
  const pathname = new URL(req.url).pathname;
  const isPost = pathname === "/contact" && req.method === "POST";
  const page = (pathname === "/" && !isPost) || isPost ? await findPage(DATA_DIR, slug) : null;
  if (!page) return new Response(renderNotFound(), { status: 404, headers: PAGE_HEADERS });

  const contact = await readContact(DATA_DIR, page.userId);
  const contactable = Boolean(contact?.confirmed && RESEND_API_KEY);
  const headers = contactable
    ? { ...PAGE_HEADERS, "Content-Security-Policy": PAGE_HEADERS["Content-Security-Policy"].replace("form-action 'none'", "form-action 'self'") }
    : PAGE_HEADERS;
  const render = (contactResult?: PageOptions["contactResult"], status = 200) =>
    new Response(renderPage(page.content, slug, { openToWork: page.settings.openToWork, contact: contactable, contactResult }), {
      status,
      headers: isPost ? { ...headers, "Cache-Control": "no-store" } : headers,
    });
  if (!isPost) return render();
  if (!contactable) return new Response(renderNotFound(), { status: 404, headers: PAGE_HEADERS });

  const form = await req.formData().catch(() => new FormData());
  const values = Object.fromEntries(["name", "email", "message"].map((k) => [k, String(form.get(k) ?? "")]));
  const msg = cleanMessage(form);
  if ("error" in msg) return msg.error === "spam" ? render({ sent: true }) : render({ error: msg.error, values }, 400);
  const now = Date.now();
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  if (visitorLimited(ip, now)) return render({ error: "Too many messages from you; try again in an hour", values }, 429);
  const limit = messageLimit(contact!, now);
  if (limit) return render({ error: limit, values }, 429);
  try {
    await sendEmail(messageEmail(contact!.email, msg, `https://${slug}.${PAGES_DOMAIN}/`, SITE_URL), {
      apiKey: RESEND_API_KEY, from: DIGEST_FROM, url: process.env.RESEND_API_URL,
    });
  } catch (err) {
    console.error(`Contact email failed: ${err instanceof Error ? err.message : err}`);
    return render({ error: "Couldn't send your message; try again later", values }, 502);
  }
  await writeContact(DATA_DIR, page.userId, recordMessage(contact!, now));
  return render({ sent: true });
}

/** /people: published pages of users open to work, searchable. */
async function servePeople(url: URL): Promise<Response> {
  const query = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
  const people = await openToWorkPeople(DATA_DIR);
  return new Response(renderPeople(searchPeople(people, query), query, people.length, PAGES_DOMAIN, SITE_URL), {
    headers: { ...PAGE_HEADERS, "Content-Security-Policy": PAGE_HEADERS["Content-Security-Policy"].replace("form-action 'none'", "form-action 'self'") },
  });
}

function contactStatus(contact: ContactSettings | null) {
  return {
    email: contact?.email ?? "",
    status: !contact ? "off" : contact.confirmed ? "on" : "pending",
    available: RESEND_API_KEY !== "",
  };
}

/** /contact/confirm/<token>: a button on GET (mail scanners follow links), the change on POST. */
async function serveContactConfirm(token: string, req: Request): Promise<Response> {
  const page = (message: string, status = 200, button?: { action: string; label: string }) =>
    new Response(linkPage(message, SITE_URL, button), { status, headers: LINK_PAGE_HEADERS });
  const found = await findContactByToken(DATA_DIR, token);
  if (!found) return page("This link has expired. Turn messages on again from Hireme to get a new one.", 404);
  if (req.method === "POST") {
    if (!found.contact.confirmed) {
      await writeContact(DATA_DIR, found.userId, { ...found.contact, confirmed: true, confirmedAt: new Date().toISOString() });
    }
    return page(`Confirmed. Messages from your page will go to ${found.contact.email}.`);
  }
  if (found.contact.confirmed) return page(`${found.contact.email} is already confirmed.`);
  return page(`Send messages from your Hireme page to ${found.contact.email}?`, 200, { action: `/contact/confirm/${token}`, label: "Confirm" });
}

// ── Preferences helpers ──────────────────────────────────────────────────────

function prefsPath(userId: number): string {
  return path.join(PREFS_DIR, `${userId}.json`);
}

function appsPath(userId: number): string {
  return path.join(APPS_DIR, `${userId}.json`);
}

// ── Custom (user-added) jobs ─────────────────────────────────────────────────

interface CustomJob {
  id: string;
  source: string;
  title: string;
  link: string;
  publication_date: string;
  close_date: string;
  organization_name: string;
  organization_url: string;
  organization_description: string;
  description: string;
  salary_range: string;
  tags: string;
}

function customJobsPath(userId: number): string {
  return path.join(CUSTOM_JOBS_DIR, `${userId}.json`);
}

async function readCustomJobs(userId: number): Promise<CustomJob[]> {
  return readJson(customJobsPath(userId), []);
}

/** What `jobId` is, if it's listed now or the user added it. */
async function findJobInfo(userId: number, jobId: string): Promise<JobInfo | null> {
  const { rows } = await loadJobs().catch(() => ({ rows: [] as Record<string, string>[] }));
  return jobInfo(rows.find((r) => r.id === jobId) ?? (await readCustomJobs(userId)).find((j) => j.id === jobId));
}

// Strips tracking params and a trailing slash, so re-adding the same posting
// (with a different tracking suffix) finds the one already added. The rest of
// the query and the #fragment stay: careers pages name the job there
// (/careers?ashby_jid=..., /careers#role-cook). Keep the list in step with
// TRACKING_RE in scrapers/dedupe.py.
const TRACKING_PARAM = /^(utm_.*|_ga|_gl|gclid|fbclid|mc_[ce]id|ref|referrer|referral-source|source|src|int_campaign|rcm|usp|embed|lang|language)$/i;
function normalizeLink(link: string): string {
  const url = new URL(link);
  const kept = [...url.searchParams].filter(([name]) => !TRACKING_PARAM.test(name)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = kept.length ? `?${new URLSearchParams(kept)}` : "";
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "") + query + (url.hash === "#" ? "" : url.hash);
}

function customJobId(normalizedLink: string): string {
  return `custom-${Bun.hash(normalizedLink).toString(36)}`;
}

function extractTitle(html: string): string | null {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i)
    ?? html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:title["']/i);
  if (og?.[1]) return og[1].trim();
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  if (title?.[1]) return title[1].trim();
  return null;
}

// ── Editor bundle ────────────────────────────────────────────────────────────
//
// The notes and motivation-letter editor (@research/editor, shared with
// bookmarks) is bundled here, once at startup, rather than by a build step:
// the rest of the frontend is plain files served as they are, and a deploy
// only restarts this process. Served gzipped (Caddy doesn't compress this
// site) with an ETag, so a browser downloads it once per deploy. If the
// bundle fails, the page keeps its plain textareas.

interface Asset {
  body: Uint8Array;
  gzip: Uint8Array;
  etag: string;
  type: string;
}

async function buildEditorAssets(): Promise<Map<string, Asset>> {
  const result = await Bun.build({
    entrypoints: [Bun.resolveSync("@research/editor", ROOT)],
    target: "browser",
    format: "esm",
    minify: true,
  });
  if (!result.success) throw new AggregateError(result.logs, "editor bundle failed");
  const css = Bun.file(Bun.resolveSync("@research/editor/editor.css", ROOT));
  const files: [string, Uint8Array, string][] = [
    ["/editor.js", new Uint8Array(await result.outputs[0]!.arrayBuffer()), "text/javascript; charset=utf-8"],
    ["/editor.css", new Uint8Array(await css.arrayBuffer()), "text/css; charset=utf-8"],
  ];
  return new Map(files.map(([name, body, type]) => [
    name,
    { body, gzip: Bun.gzipSync(body), etag: `"${Bun.hash(body).toString(36)}"`, type },
  ]));
}

const editorAssets = buildEditorAssets().catch((err) => {
  console.error("Could not bundle the editor; notes stay plain textareas:", err);
  return new Map<string, Asset>();
});

// ── Spreadsheet bundle ───────────────────────────────────────────────────────
//
// The table layout's grid is Jspreadsheet CE (MIT), with its jSuites and
// formula dependencies. They're UMD builds that find each other as globals,
// so they're concatenated in load order into one /sheet.js rather than
// bundled; the page loads it the first time the table layout is shown.

function toAsset(body: Uint8Array, type: string): Asset {
  return { body, gzip: Bun.gzipSync(body), etag: `"${Bun.hash(body).toString(36)}"`, type };
}

async function buildSheetAssets(): Promise<Map<string, Asset>> {
  const concat = async (files: string[]) => {
    const parts = await Promise.all(files.map((f) => Bun.file(Bun.resolveSync(f, ROOT)).text()));
    return new TextEncoder().encode(parts.join("\n;\n"));
  };
  const js = await concat([
    "jsuites/dist/jsuites.js",
    "@jspreadsheet/formula/dist/index.js",
    "jspreadsheet-ce/dist/index.js",
  ]);
  const css = new TextEncoder().encode((await Promise.all([
    "jsuites/dist/jsuites.css",
    "jspreadsheet-ce/dist/jspreadsheet.css",
    "jspreadsheet-ce/dist/jspreadsheet.themes.css",
  ].map((f) => Bun.file(Bun.resolveSync(f, ROOT)).text()))).join("\n"));
  return new Map([
    ["/sheet.js", toAsset(js, "text/javascript; charset=utf-8")],
    ["/sheet.css", toAsset(css, "text/css; charset=utf-8")],
  ]);
}

const sheetAssets = buildSheetAssets().catch((err) => {
  console.error("Could not load the spreadsheet library; the table stays read-only:", err);
  return new Map<string, Asset>();
});

function serveAsset(req: Request, asset: Asset): Response {
  const headers: Record<string, string> = {
    "Content-Type": asset.type,
    ETag: asset.etag,
    "Cache-Control": "no-cache",
    Vary: "Accept-Encoding",
  };
  if (req.headers.get("if-none-match") === asset.etag) return new Response(null, { status: 304, headers });
  if (/\bgzip\b/.test(req.headers.get("accept-encoding") ?? "")) {
    return new Response(asset.gzip, { headers: { ...headers, "Content-Encoding": "gzip" } });
  }
  return new Response(asset.body, { headers });
}

// The page's own files, compressed once per change of the file.
const staticAssets = new Map<string, { version: string; asset: Asset }>();
const COMPRESSIBLE = /^(text\/|application\/(json|javascript)|image\/svg)/;

async function serveStatic(req: Request, filePath: string): Promise<Response> {
  const file = Bun.file(filePath);
  if (!(await file.exists())) return new Response("Not found", { status: 404 });
  if (!COMPRESSIBLE.test(file.type)) return new Response(file);
  const info = await stat(filePath);
  const version = `${info.mtimeMs}-${info.size}`;
  let cached = staticAssets.get(filePath);
  if (cached?.version !== version) {
    cached = { version, asset: toAsset(new Uint8Array(await file.arrayBuffer()), file.type) };
    staticAssets.set(filePath, cached);
  }
  return serveAsset(req, cached.asset);
}

let jobsAsset: { version: string; asset: Asset } | null = null;

/** A JSON response compressed, if the client takes that and it's big enough to matter. */
async function compressed(req: Request, res: Response): Promise<Response> {
  res.headers.set("Vary", "Accept-Encoding");
  if (!/\bgzip\b/.test(req.headers.get("accept-encoding") ?? "")) return res;
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.byteLength < 1024) return new Response(body, res);
  const headers = new Headers(res.headers);
  headers.set("Content-Encoding", "gzip");
  return new Response(Bun.gzipSync(body), { status: res.status, headers });
}

// ── Server ───────────────────────────────────────────────────────────────────

await publishExistingPages(DATA_DIR);

Bun.serve({
  port: PORT,
  hostname: process.env.HOST ?? "127.0.0.1",
  async fetch(req, server) {
    const url = new URL(req.url);

    // ── Portfolio pages: <slug>.hireme.sk ──────────────────────────────────
    const pageSlug = slugFromHost(req.headers.get("host"), PAGES_DOMAIN);
    if (pageSlug) return servePage(pageSlug, req);

    // Caddy's on-demand TLS check for *.hireme.sk: 200 lets it get a
    // certificate for ?domain=, anything else refuses (lib/pages.ts tlsAllowed).
    if (url.pathname === "/internal/tls-ask" && req.method === "GET") {
      const ok = await tlsAllowed(DATA_DIR, url.searchParams.get("domain"), PAGES_DOMAIN);
      return new Response(ok ? "ok" : "no", { status: ok ? 200 : 404 });
    }

    if (url.pathname === "/people" && req.method === "GET") return servePeople(url);

    const contactLink = url.pathname.match(/^\/contact\/confirm\/([^/]+)$/);
    if (contactLink) {
      if (req.method !== "GET" && req.method !== "POST") return new Response("Method not allowed", { status: 405 });
      return serveContactConfirm(contactLink[1], req);
    }

    // GET → {email, status: off|pending|on, available}. PUT {email}: send a
    // confirmation link; messages go there once confirmed. DELETE: turn off.
    if (url.pathname === "/api/page/contact") {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      const current = await readContact(DATA_DIR, user.id);
      if (req.method === "GET") return Response.json(contactStatus(current));
      if (req.method === "DELETE") {
        await removeContact(DATA_DIR, user.id);
        return Response.json(contactStatus(null));
      }
      if (req.method === "PUT") {
        if (!RESEND_API_KEY) return Response.json({ error: "Email isn't set up on this server" }, { status: 503 });
        const body = await req.json().catch(() => null);
        const email = typeof body?.email === "string" ? body.email.trim() : "";
        const problem = emailProblem(email);
        if (problem) return Response.json({ error: problem }, { status: 400 });
        const sameAddress = current?.email.toLowerCase() === email.toLowerCase();
        if (sameAddress && current?.confirmed) return Response.json(contactStatus(current));
        let contact = sameAddress && current ? current : newContact(email, current, new Date());
        const now = Date.now();
        const limit = confirmLimit(contact, now);
        if (limit) return Response.json({ error: limit }, { status: 429 });
        try {
          await sendEmail(contactConfirmEmail(email, `${SITE_URL}/contact/confirm/${contact.confirmToken}`, SITE_URL), {
            apiKey: RESEND_API_KEY, from: DIGEST_FROM, url: process.env.RESEND_API_URL,
          });
        } catch (err) {
          console.error(`Contact confirmation email failed: ${err instanceof Error ? err.message : err}`);
          return Response.json({ error: "Could not send the confirmation email; try again later" }, { status: 502 });
        }
        contact = recordConfirmSend(contact, now);
        await writeContact(DATA_DIR, user.id, contact);
        return Response.json(contactStatus(contact));
      }
      return new Response("Method not allowed", { status: 405 });
    }

    // ── Jobs API ───────────────────────────────────────────────────────────
    if (url.pathname === "/api/jobs") {
      try {
        const { version, rows } = await loadJobs();
        if (jobsAsset?.version !== version) {
          jobsAsset = { version, asset: toAsset(new TextEncoder().encode(JSON.stringify(rows)), "application/json;charset=utf-8") };
        }
        return serveAsset(req, jobsAsset.asset);
      } catch (err) {
        return Response.json(
          { error: `Could not read ${CSV_PATH}: ${err}` },
          { status: 500 }
        );
      }
    }

    // ── Public API v1 (read-only, any origin) ──────────────────────────────
    if (url.pathname === "/api" || url.pathname === "/api/") {
      return new Response(Bun.file(path.join(PUBLIC_DIR, "api.html")));
    }
    if (url.pathname.startsWith("/api/v1/")) {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: API_CORS });
      if (req.method !== "GET" && req.method !== "HEAD") {
        return Response.json(
          { error: { code: "method_not_allowed", message: "The public API is read-only" } },
          { status: 405, headers: { ...API_CORS, Allow: "GET, OPTIONS" } }
        );
      }
      const ip =
        req.headers.get("x-forwarded-for")?.split(",")[0].trim() || server.requestIP(req)?.address || "unknown";
      const wait = rateLimited(ip);
      if (wait !== null) {
        return Response.json(
          { error: { code: "rate_limited", message: `Over ${API_RATE_LIMIT} requests a minute; retry in ${wait}s` } },
          { status: 429, headers: { ...API_CORS, "Retry-After": String(wait) } }
        );
      }
      if (url.pathname === "/api/v1/openapi.json") {
        return new Response(Bun.file(path.join(PUBLIC_DIR, "openapi.json")), {
          headers: { ...API_CORS, "Content-Type": "application/json" },
        });
      }
      let jobs;
      try {
        jobs = await loadJobs();
      } catch (err) {
        console.error(`Could not read ${CSV_PATH}: ${err}`);
        return Response.json(
          { error: { code: "unavailable", message: "Job data could not be read" } },
          { status: 500, headers: API_CORS }
        );
      }
      const etag = `W/"${jobs.version}"`;
      const headers = { ...API_CORS, ETag: etag, "Cache-Control": "public, max-age=300" };
      if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
      const res = handleV1(url, { rows: jobs.rows, scrapedAt: await scrapedAt() });
      for (const [key, value] of Object.entries(res.ok ? headers : API_CORS)) res.headers.set(key, value);
      return compressed(req, res);
    }

    // ── Admin: hand corrections ────────────────────────────────────────────

    if (url.pathname === "/api/admin" || url.pathname.startsWith("/api/overrides/")) {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      const admin = ADMIN_USER_IDS.has(user.id);

      if (url.pathname === "/api/admin" && req.method === "GET") {
        return Response.json({ admin });
      }

      // PUT /api/overrides/:jobId  {field: value, field: null (undo)}
      const jobId = decodeURIComponent(url.pathname.slice("/api/overrides/".length));
      if (jobId && req.method === "PUT") {
        if (!admin) return Response.json({ error: "forbidden" }, { status: 403 });
        if (!/^[\w-]{1,64}$/.test(jobId)) {
          return Response.json({ error: "Invalid job id" }, { status: 400 });
        }
        let patch: unknown;
        try {
          patch = await req.json();
        } catch {
          return Response.json({ error: "Expected JSON" }, { status: 400 });
        }
        if (
          !patch || typeof patch !== "object" || Array.isArray(patch) ||
          !Object.keys(patch).length ||
          !Object.values(patch).every((v) => v === null || typeof v === "string")
        ) {
          return Response.json({ error: "Expected {field: text or null}" }, { status: 400 });
        }
        const { code, stdout, stderr } = await setOverrides(jobId, patch as Record<string, string | null>);
        if (code === 0) {
          if (stderr.trim()) console.warn(`overrides ${jobId}: ${stderr.trim()}`);
          return new Response(stdout, { headers: { "Content-Type": "application/json" } });
        }
        const error = stderr.trim().split("\n").pop() || `exit ${code}`;
        if (code !== 2 && code !== 3) console.error(`overrides ${jobId}: ${stderr.trim()}`);
        const status = code === 2 ? 400 : code === 3 ? 404 : 500;
        return Response.json({ error }, { status });
      }

      return new Response("Method not allowed", { status: 405 });
    }

    // ── CV endpoints ───────────────────────────────────────────────────────

    if (url.pathname === "/api/cv" || url.pathname === "/api/cv/file") {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }

      // POST /api/cv — upload/replace
      if (url.pathname === "/api/cv" && req.method === "POST") {
        const filename = url.searchParams.get("filename") ?? "";
        if (!filename.toLowerCase().endsWith(".pdf")) {
          return Response.json({ error: "Only PDF files are accepted" }, { status: 400 });
        }

        const body = new Uint8Array(await req.arrayBuffer());
        if (body.byteLength === 0) {
          return Response.json({ error: "Empty body" }, { status: 400 });
        }
        if (body.byteLength > MAX_CV_SIZE) {
          return Response.json({ error: "File too large (max 10 MB)" }, { status: 413 });
        }
        // Some PDFs have a few bytes before the header; readers allow 1 kB.
        if (!Buffer.from(body.subarray(0, 1024)).includes("%PDF-")) {
          return Response.json({ error: "This file isn't a PDF. Export your CV as PDF and upload that." }, { status: 400 });
        }

        await mkdir(CV_DIR, { recursive: true });
        await writeFileAtomic(cvPdfPath(user.id), body);
        const meta: CvMeta = {
          filename,
          size: body.byteLength,
          uploadedAt: new Date().toISOString(),
        };
        await writeFileAtomic(cvMetaPath(user.id), JSON.stringify(meta));
        if ((await readSettings(DATA_DIR, user.id))?.enabled) await updatePage(user.id);
        const scoringNow = await scoreNewCv(user.id, body);
        return Response.json({ ...meta, scoringNow });
      }

      // GET /api/cv/file — download
      if (url.pathname === "/api/cv/file" && req.method === "GET") {
        const meta = await readCvMeta(user.id);
        if (!meta) return Response.json({ error: "No CV uploaded" }, { status: 404 });
        const file = Bun.file(cvPdfPath(user.id));
        if (!(await file.exists())) return Response.json({ error: "No CV uploaded" }, { status: 404 });
        return new Response(file, {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="${meta.filename}"`,
          },
        });
      }

      // GET /api/cv — metadata
      if (url.pathname === "/api/cv" && req.method === "GET") {
        const meta = await readCvMeta(user.id);
        if (!meta) return Response.json({ error: "No CV uploaded" }, { status: 404 });
        return Response.json(meta);
      }

      // DELETE /api/cv
      if (url.pathname === "/api/cv" && req.method === "DELETE") {
        try { await unlink(cvPdfPath(user.id)); } catch {}
        try { await unlink(cvMetaPath(user.id)); } catch {}
        // The page was made from this CV; take its content down with it.
        await removeContent(DATA_DIR, user.id);
        pageErrors.delete(user.id);
        // So was the advice, which quotes it.
        try { await unlink(path.join(ADVICE_DIR, `${user.id}.json`)); } catch {}
        // And the application drafts.
        await rm(path.join(DRAFTS_DIR, String(user.id)), { recursive: true, force: true });
        // And the fit scores, whose reasons describe the person. A run still
        // going sees that the CV is gone and saves nothing.
        try { await unlink(path.join(FIT_DIR, `${user.id}.json`)); } catch {}
        return Response.json({ ok: true });
      }

      return new Response("Method not allowed", { status: 405 });
    }

    // GET /api/cv/advice → {status, error, generatedAt, jobTitles, advice}
    // POST /api/cv/advice → start making suggestions; returns the same, "generating"
    if (url.pathname === "/api/cv/advice") {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      if (req.method === "GET") return Response.json(await adviceStatus(user.id));
      if (req.method === "POST") {
        if (!(await Bun.file(cvPdfPath(user.id)).exists())) {
          return Response.json({ error: "Upload a CV first" }, { status: 400 });
        }
        if (!adviceJobs.has(user.id) && !(await mayRun(user.id, "advice"))) {
          return Response.json({ error: limitMessage("advice") }, { status: 429 });
        }
        startAdvice(user.id);
        return Response.json(await adviceStatus(user.id));
      }
      return new Response("Method not allowed", { status: 405 });
    }

    // ── Preferences endpoints ───────────────────────────────────────────────

    // GET/PUT /api/answers: saved answers to common application questions.
    if (url.pathname === "/api/answers") {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      if (req.method === "GET") {
        return Response.json({ answers: await readAnswers(DATA_DIR, user.id), starters: STARTER_QUESTIONS });
      }
      if (req.method === "PUT") {
        let answers: SavedAnswer[];
        try {
          answers = cleanAnswers(await req.json().catch(() => null));
        } catch (err) {
          return Response.json({ error: (err as Error).message }, { status: 400 });
        }
        await writeAnswers(DATA_DIR, user.id, answers);
        return Response.json({ answers });
      }
      return new Response("Method not allowed", { status: 405 });
    }

    if (url.pathname === "/api/preferences") {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }

      // GET /api/preferences
      if (req.method === "GET") {
        const file = Bun.file(prefsPath(user.id));
        if (!(await file.exists())) {
          return Response.json({ error: "No preferences" }, { status: 404 });
        }
        return Response.json(await file.json());
      }

      // PUT /api/preferences
      if (req.method === "PUT") {
        const body = await req.json();
        const liked = Array.isArray(body.liked) ? body.liked : [];
        const hidden = Array.isArray(body.hidden) ? body.hidden : [];
        // The last two days the user visited, for "new since your last visit".
        const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
        const visits = { last: date(body.visits?.last), previous: date(body.visits?.previous) };
        const data = { liked, hidden, ...(visits.last ? { visits } : {}) };
        await mkdir(PREFS_DIR, { recursive: true });
        await withFile(prefsPath(user.id), () => writeJson(prefsPath(user.id), data));
        return Response.json(data);
      }

      return new Response("Method not allowed", { status: 405 });
    }

    // ── Applications endpoints ───────────────────────────────────────────

    if (
      url.pathname === "/api/applications" ||
      url.pathname.startsWith("/api/applications/")
    ) {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }

      const VALID_STATUSES = [
        "interested",
        "applied",
        "interviewing",
        "offered",
        "rejected",
        "withdrawn",
      ];

      // GET /api/applications/:jobId/draft → {status, error, generatedAt, fromPosting, draft}
      // POST: draft (again) from the CV; one job per user at a time.
      const draftFor = url.pathname.match(/^\/api\/applications\/([^/]+)\/draft$/)?.[1];
      if (draftFor !== undefined) {
        if (!DRAFT_JOB_ID.test(draftFor)) return Response.json({ error: "Unknown job" }, { status: 404 });
        if (req.method === "GET") return Response.json(await draftStatus(user.id, draftFor));
        if (req.method === "POST") {
          if (!(await Bun.file(cvPdfPath(user.id)).exists())) {
            return Response.json({ error: "Upload a CV first" }, { status: 400 });
          }
          const running = draftJobs.get(user.id);
          if (running && running !== draftFor) {
            return Response.json({ error: "Another draft is being written; try again in a minute" }, { status: 409 });
          }
          if (!running) {
            if (!(await mayRun(user.id, "draft"))) {
              return Response.json({ error: limitMessage("draft") }, { status: 429 });
            }
            // Another request may have started one meanwhile.
            if (!draftJobs.has(user.id)) startDraft(user.id, draftFor);
          }
          return Response.json(await draftStatus(user.id, draftFor));
        }
        return new Response("Method not allowed", { status: 405 });
      }

      const jobId = url.pathname.slice("/api/applications/".length);

      // GET /api/applications
      if (url.pathname === "/api/applications" && req.method === "GET") {
        const file = appsPath(user.id);
        const apps = await withFile(file, async () => {
          const apps = await readJson<Record<string, any> | null>(file, null);
          // Saved before applications kept what job they're for: fill it in.
          const missing = Object.keys(apps ?? {}).filter((id) => !apps![id].job);
          let found = false;
          for (const id of missing) {
            const job = (await findJobInfo(user.id, id)) ?? (await historyJobs(HISTORY_DIR)).get(id);
            if (job) { apps![id].job = job; found = true; }
          }
          if (found) await writeJson(file, apps);
          return apps;
        });
        if (!apps) return Response.json({ error: "No applications" }, { status: 404 });
        return Response.json(apps);
      }

      // PUT /api/applications/:jobId
      if (jobId && req.method === "PUT") {
        const body = await req.json().catch(() => null);
        if (!body || typeof body !== "object") {
          return Response.json({ error: "Expected JSON" }, { status: 400 });
        }
        if (body.status && !VALID_STATUSES.includes(body.status)) {
          return Response.json({ error: "Invalid status" }, { status: 400 });
        }
        // The kit's checklist items the user ticked.
        if (body.checked !== undefined && !(Array.isArray(body.checked) && body.checked.length <= 50
            && body.checked.every((c: unknown) => typeof c === "string" && c.length <= 300))) {
          return Response.json({ error: "checked must be a list of at most 50 items" }, { status: 400 });
        }
        const file = appsPath(user.id);
        const saved = await withFile(file, async () => {
          const apps = await readJson<Record<string, any>>(file, {});
          const existing = apps[jobId];
          const now = new Date().toISOString();
          const job = (await findJobInfo(user.id, jobId)) ?? existing?.job ?? jobInfo(body.job);
          apps[jobId] = {
            status: body.status ?? existing?.status ?? "interested",
            notes: body.notes ?? existing?.notes ?? "",
            motivationLetter:
              body.motivationLetter ?? existing?.motivationLetter ?? "",
            checked: body.checked ?? existing?.checked ?? [],
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
            ...(job ? { job } : {}),
          };
          await writeJson(file, apps);
          return apps[jobId];
        });
        return Response.json(saved);
      }

      // DELETE /api/applications/:jobId
      if (jobId && req.method === "DELETE") {
        const file = appsPath(user.id);
        await withFile(file, async () => {
          const apps = await readJson<Record<string, any>>(file, {});
          if (!(jobId in apps)) return;
          delete apps[jobId];
          await writeJson(file, apps);
        });
        return Response.json({ ok: true });
      }

      return new Response("Method not allowed", { status: 405 });
    }

    // ── Custom (user-added) jobs ─────────────────────────────────────────

    if (
      url.pathname === "/api/custom-jobs" ||
      url.pathname.startsWith("/api/custom-jobs/")
    ) {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }

      // GET /api/custom-jobs
      if (url.pathname === "/api/custom-jobs" && req.method === "GET") {
        return Response.json(await readCustomJobs(user.id));
      }

      // POST /api/custom-jobs — add by link
      if (url.pathname === "/api/custom-jobs" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const rawLink = typeof body.link === "string" ? body.link.trim() : "";

        let normalized: string;
        try {
          const parsed = new URL(rawLink);
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            throw new Error("not http(s)");
          }
          normalized = normalizeLink(rawLink);
        } catch {
          return Response.json({ error: "Invalid URL" }, { status: 400 });
        }

        const id = customJobId(normalized);
        // By link too: ids made before the query counted differ from today's.
        const isSame = (j: CustomJob) => j.id === id || normalizeLink(j.link) === normalized;
        const existing = (await readCustomJobs(user.id)).find(isSame);
        if (existing) return Response.json(existing);

        let title = typeof body.title === "string" ? body.title.trim() : "";
        if (!title) {
          try {
            const { html } = await fetchPage(rawLink, { timeoutMs: 8000 });
            title = extractTitle(html) ?? "";
          } catch (err) {
            // Fetching/parsing the page is best-effort: a slow, blocked, or
            // non-HTML page shouldn't stop the user from adding the link.
            console.error(`Could not fetch title for ${rawLink}:`, err instanceof FetchError ? err.message : err);
          }
        }
        if (!title) title = new URL(normalized).hostname;

        const job: CustomJob = {
          id,
          source: "custom",
          title,
          link: rawLink,
          publication_date: new Date().toISOString().slice(0, 10),
          close_date: "",
          organization_name: typeof body.organization_name === "string" ? body.organization_name.trim() : "",
          organization_url: "",
          organization_description: "",
          description: "",
          salary_range: "",
          tags: "",
        };
        // Read again: fetching the title took a while, and others may have been added.
        const file = customJobsPath(user.id);
        const added = await withFile(file, async () => {
          const jobs = await readCustomJobs(user.id);
          const already = jobs.find(isSame);
          if (!already) await writeJson(file, [...jobs, job]);
          return already;
        });
        return added ? Response.json(added) : Response.json(job, { status: 201 });
      }

      // DELETE /api/custom-jobs/:id
      if (req.method === "DELETE") {
        const id = url.pathname.slice("/api/custom-jobs/".length);
        const file = customJobsPath(user.id);
        await withFile(file, async () => {
          const jobs = await readCustomJobs(user.id);
          await writeJson(file, jobs.filter((j) => j.id !== id));
        });
        return Response.json({ ok: true });
      }

      return new Response("Method not allowed", { status: 405 });
    }

    // ── Fit scores ─────────────────────────────────────────────────────────
    // GET /api/fit → {model, scores: {jobId: {score, reason, scored_at}}, scoring}
    // (scoring: a run started by a CV upload is still going; scores so far
    // are included, and there may be none yet.)
    if (url.pathname === "/api/fit") {
      let user;
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
      const file = Bun.file(path.join(FIT_DIR, `${user.id}.json`));
      const scoring = fitRuns.has(user.id);
      if (!(await file.exists())) {
        if (scoring) return Response.json({ model: null, scores: {}, scoring });
        return Response.json({ error: "No fit scores" }, { status: 404 });
      }
      const { model, scores, unreadable = false } = await file.json();
      return Response.json({ model, scores, scoring, unreadable });
    }

    // ── Portfolio page settings ────────────────────────────────────────────
    if (url.pathname === "/api/page") {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }

      if (req.method === "GET") {
        return Response.json(await pageStatus(user.id, await readSettings(DATA_DIR, user.id)));
      }

      // PUT {enabled, slug?, openToWork?}: turn the page on or off, optionally choosing its
      // address and whether it says the user is open to work.
      if (req.method === "PUT") {
        const body = await req.json().catch(() => null);
        if (typeof body?.enabled !== "boolean") {
          return Response.json({ error: "enabled must be true or false" }, { status: 400 });
        }
        if (body.openToWork !== undefined && typeof body.openToWork !== "boolean") {
          return Response.json({ error: "openToWork must be true or false" }, { status: 400 });
        }
        const current = await readSettings(DATA_DIR, user.id);
        // Turning a page off must always work, so it ignores any address sent along.
        const turningOff = current?.enabled === true && !body.enabled;
        const slug = typeof body.slug === "string" && !turningOff
          ? body.slug.trim().toLowerCase() : (current?.slug ?? "");
        if (!slug && body.enabled) {
          return Response.json({ error: "Choose an address for your page" }, { status: 400 });
        }
        if (slug && !turningOff) {
          const problem = slugProblem(slug);
          if (problem) return Response.json({ error: problem }, { status: 400 });
          const owner = await slugOwner(DATA_DIR, slug);
          if (owner !== null && owner !== user.id) {
            return Response.json({ error: "That address is taken" }, { status: 409 });
          }
        }
        const settings: PageSettings = {
          enabled: body.enabled, slug, openToWork: body.openToWork ?? current?.openToWork ?? false, updatedAt: new Date().toISOString(),
        };
        await writeSettings(DATA_DIR, user.id, settings);
        if (settings.enabled && (await Bun.file(cvPdfPath(user.id)).exists())) await updatePage(user.id);
        return Response.json(await pageStatus(user.id, settings));
      }

      return new Response("Method not allowed", { status: 405 });
    }

    // GET /api/page/content → {content, edited, generatedAt, editedAt}
    // PUT /api/page/content {content} → save the user's edits, as a draft
    // POST /api/page/remake → make the content from the CV again, replacing edits
    if (url.pathname === "/api/page/content" || url.pathname === "/api/page/remake") {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      const hasCv = await Bun.file(cvPdfPath(user.id)).exists();

      if (url.pathname === "/api/page/remake") {
        if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
        const settings = await readSettings(DATA_DIR, user.id);
        if (!settings?.enabled) return Response.json({ error: "Turn your page on first" }, { status: 400 });
        if (!hasCv) return Response.json({ error: "Upload a CV first" }, { status: 400 });
        if (!(await mayRun(user.id, "page"))) {
          return Response.json({ error: limitMessage("page") }, { status: 429 });
        }
        startPageContent(user.id, true);
        return Response.json(await pageStatus(user.id, settings));
      }

      const saved = hasCv ? await readContent(DATA_DIR, user.id) : null;
      if (req.method === "GET") {
        if (!saved) return Response.json({ error: "Your page hasn't been made yet" }, { status: 404 });
        const { content, edited = false, generatedAt, editedAt = null } = saved;
        return Response.json({ content, edited, generatedAt, editedAt });
      }
      if (req.method === "PUT") {
        if (!saved) return Response.json({ error: "Your page hasn't been made yet" }, { status: 404 });
        // A run going now would be skipped or overwrite these edits; wait for it.
        if (pageJobs.has(user.id)) {
          return Response.json({ error: "Your page is being made from your CV. Try again when it's done." }, { status: 409 });
        }
        const raw = await req.text();
        if (raw.length > 200_000) return Response.json({ error: "Too long" }, { status: 413 });
        let body: { content?: unknown } | null = null;
        try { body = JSON.parse(raw); } catch {}
        const cleaned = cleanEdit(body?.content);
        if ("error" in cleaned) return Response.json({ error: cleaned.error }, { status: 400 });
        await writeContent(DATA_DIR, user.id, {
          ...saved, content: cleaned.content, edited: true, editedAt: new Date().toISOString(),
        });
        return Response.json(await pageStatus(user.id, await readSettings(DATA_DIR, user.id)));
      }
      return new Response("Method not allowed", { status: 405 });
    }

    // GET /api/page/preview → {draft, html}: the draft as it would be published
    // POST /api/page/publish {draft} → publish it, if it's still the one previewed
    if (url.pathname === "/api/page/preview" || url.pathname === "/api/page/publish") {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      const publishing = url.pathname === "/api/page/publish";
      if (req.method !== (publishing ? "POST" : "GET")) return new Response("Method not allowed", { status: 405 });
      const body = publishing ? await req.json().catch(() => null) : null;
      const settings = await readSettings(DATA_DIR, user.id);
      const { status } = await pageStatus(user.id, settings);
      const content = await readContent(DATA_DIR, user.id);

      if (!publishing) {
        if (!content || status === "no-cv") {
          return Response.json({ error: "Your page hasn't been made yet" }, { status: 404 });
        }
        const contact = await readContact(DATA_DIR, user.id);
        const html = renderPage(content, settings?.slug ?? "", {
          openToWork: settings?.openToWork, contact: Boolean(contact?.confirmed && RESEND_API_KEY),
        });
        return Response.json({ draft: draftId(content), html }, { headers: { "Cache-Control": "no-store" } });
      }

      if (!content || !["review", "ready", "outdated"].includes(status) || body?.draft !== draftId(content)) {
        return Response.json({ error: "Your page has changed. Check the preview again." }, { status: 409 });
      }
      await publishContent(DATA_DIR, user.id, content);
      pageErrors.delete(user.id);
      return Response.json(await pageStatus(user.id, settings));
    }

    // ── Job feed: private RSS of new, well-fitting jobs ────────────────────
    // GET /feed/<token>.xml needs no login: the token is the secret.
    const feedToken = url.pathname.match(/^\/feed\/([^/]+)\.xml$/)?.[1];
    if (feedToken !== undefined) {
      if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
      try {
        return await serveFeed(feedToken);
      } catch (err) {
        console.error(`Feed failed: ${err}`);
        return new Response("Feed unavailable", { status: 500 });
      }
    }

    // ── Email digest links (no login: the token is the secret) ─────────────
    const digestLink = url.pathname.match(/^\/digest\/(confirm|unsubscribe)\/([^/]+)$/);
    if (digestLink) {
      if (req.method !== "GET" && req.method !== "POST") return new Response("Method not allowed", { status: 405 });
      return serveDigestLink(digestLink[1] as "confirm" | "unsubscribe", digestLink[2], req);
    }

    // GET → {email, status: off|pending|on, minFit, scored, available}.
    // PUT {email}: a new address (or the same one, unconfirmed) gets a
    // confirmation email; nothing else is sent until it's confirmed.
    // DELETE: stop the digest.
    if (url.pathname === "/api/digest") {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      const current = await readDigest(DATA_DIR, user.id);
      if (req.method === "GET") return Response.json(await digestStatus(user.id, current));
      if (req.method === "DELETE") {
        await removeDigest(DATA_DIR, user.id);
        return Response.json(await digestStatus(user.id, null));
      }
      if (req.method === "PUT") {
        if (!RESEND_API_KEY) return Response.json({ error: "Email digests aren't set up on this server" }, { status: 503 });
        const body = await req.json().catch(() => null);
        // {reminders} alone: turn deadline reminders on or off, keeping the address.
        if (typeof body?.reminders === "boolean" && body.email === undefined) {
          if (!current) return Response.json({ error: "Turn the digest on first" }, { status: 400 });
          const updated = { ...current, reminders: body.reminders };
          await writeDigest(DATA_DIR, user.id, updated);
          return Response.json(await digestStatus(user.id, updated));
        }
        const email = typeof body?.email === "string" ? body.email.trim() : "";
        const problem = emailProblem(email);
        if (problem) return Response.json({ error: problem }, { status: 400 });
        const sameAddress = current?.email.toLowerCase() === email.toLowerCase();
        if (sameAddress && current?.confirmed) return Response.json(await digestStatus(user.id, current));
        let digest = sameAddress && current ? current : newDigest(email, current?.minFit ?? DEFAULT_MIN_FIT, current, new Date());
        try {
          digest = await sendConfirmation(digest);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const limited = message.startsWith("Too many") || message.startsWith("Wait");
          if (!limited) console.error(`Confirmation email failed: ${message}`);
          return Response.json(
            { error: limited ? message : "Could not send the confirmation email; try again later" },
            { status: limited ? 429 : 502 }
          );
        }
        await writeDigest(DATA_DIR, user.id, digest);
        return Response.json(await digestStatus(user.id, digest));
      }
      return new Response("Method not allowed", { status: 405 });
    }

    // GET → {enabled, url, minFit, scored}; PUT {enabled, rotate?} turns the
    // feed on or off, or (rotate) replaces its link so the old one stops working.
    if (url.pathname === "/api/feed") {
      let user: { id: number; username: string | null };
      try {
        user = await verifyToken(req.headers.get("authorization"));
      } catch {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      if (req.method === "GET") return Response.json(await feedStatus(user.id, await readFeed(DATA_DIR, user.id)));
      if (req.method === "PUT") {
        const body = await req.json().catch(() => null);
        if (typeof body?.enabled !== "boolean") {
          return Response.json({ error: "enabled must be true or false" }, { status: 400 });
        }
        if (!body.enabled) {
          await removeFeed(DATA_DIR, user.id);
          return Response.json(await feedStatus(user.id, null));
        }
        const current = await readFeed(DATA_DIR, user.id);
        const feed: FeedSettings =
          current && body.rotate !== true
            ? current
            : { token: newToken(), minFit: current?.minFit ?? DEFAULT_MIN_FIT, createdAt: new Date().toISOString() };
        if (feed !== current) await writeFeed(DATA_DIR, user.id, feed);
        return Response.json(await feedStatus(user.id, feed));
      }
      return new Response("Method not allowed", { status: 405 });
    }

    // ── Editor bundle ──────────────────────────────────────────────────────
    if (url.pathname === "/editor.js" || url.pathname === "/editor.css") {
      const asset = (await editorAssets).get(url.pathname);
      return asset ? serveAsset(req, asset) : new Response("Editor unavailable", { status: 503 });
    }

    // ── Spreadsheet bundle ─────────────────────────────────────────────────
    if (url.pathname === "/sheet.js" || url.pathname === "/sheet.css") {
      const asset = (await sheetAssets).get(url.pathname);
      return asset ? serveAsset(req, asset) : new Response("Spreadsheet unavailable", { status: 503 });
    }

    // ── Static files ───────────────────────────────────────────────────────
    const relPath = url.pathname === "/" ? "/index.html" : url.pathname;
    const filePath = path.join(PUBLIC_DIR, relPath);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      return new Response("Not found", { status: 404 });
    }
    return serveStatic(req, filePath);
  },
});

console.log(`Job board running at http://localhost:${PORT}`);
console.log(`Reading jobs from ${CSV_PATH}`);
