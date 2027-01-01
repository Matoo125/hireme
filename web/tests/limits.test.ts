// CV uploads, daily limits and compression: bun test (in web/). Runs the real
// server with a stand-in for the Python scripts that call Claude.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import type { Subprocess } from "bun";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { useOne } from "../lib/usage";

const WEB = path.join(import.meta.dir, "..");
const PORT = 50000 + Math.floor(Math.random() * 9000);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = 999;

let dir: string;
let jwks: ReturnType<typeof Bun.serve>;
let server: Subprocess;
let privateKey: CryptoKey;
let user = 0;
let headers: Record<string, string>;

// Notes each script it's asked to run; scoring takes as long as `hold` exists.
const STUB = `#!/bin/sh
echo "$1 $3" >> "$LOG"
if [ "$1" = fit_scores.py ]; then while [ -e "$LOG.hold" ]; do sleep 0.05; done; fi
`;

async function signIn(id: number) {
  const token = await new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "k" })
    .setSubject(String(id)).setIssuer("http://test").setExpirationTime("1h").sign(privateKey);
  headers = { Authorization: `Bearer ${token}` };
  user = id;
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "hireme-limits-"));
  await mkdir(path.join(dir, "pages"), { recursive: true });
  await Bun.write(path.join(dir, "python"), STUB);
  await chmod(path.join(dir, "python"), 0o755);
  await Bun.write(path.join(dir, "jobs.csv"), "id,title\n" + Array.from({ length: 100 }, (_, i) => `j${i},Title ${i}`).join("\n") + "\n");
  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey as CryptoKey;
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "k", alg: "RS256" };
  jwks = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ keys: [jwk] }) });
  server = Bun.spawn([process.execPath, "server.ts"], {
    cwd: WEB, stdout: "ignore", stderr: "ignore",
    env: {
      ...process.env, PORT: String(PORT), HOST: "127.0.0.1", DATA_DIR: dir, JOBS_CSV: path.join(dir, "jobs.csv"),
      PYTHON: path.join(dir, "python"), LOG: path.join(dir, "log"), ANTHROPIC_API_KEY: "test", FIT_ON_UPLOAD: "1",
      ADMIN_USER_IDS: String(ADMIN), LIMIT_FIT: "2", LIMIT_DRAFT: "2", LIMIT_ADVICE: "1", LIMIT_PAGE: "1",
      AUTH_ISSUER: "http://test", AUTH_JWKS_URL: `http://127.0.0.1:${jwks.port}/`,
    },
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${BASE}/api/jobs`).then((r) => r.ok, () => false)) return;
    await Bun.sleep(50);
  }
  throw new Error("server did not start");
});

afterAll(async () => {
  await rm(path.join(dir, "log.hold"), { force: true });
  server?.kill();
  jwks?.stop(true);
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await rm(path.join(dir, "log.hold"), { force: true });
  await signIn(user >= ADMIN ? 500 : user + 1);
});

const call = (method: string, url: string, body?: string) => fetch(BASE + url, { method, headers, body });
const upload = async (text: string) => {
  const res = await call("POST", "/api/cv?filename=cv.pdf", text);
  return { status: res.status, body: (await res.json()) as any };
};
const runs = async (script: string) => {
  await Bun.sleep(300);
  const log = await Bun.file(path.join(dir, "log")).text().catch(() => "");
  return log.split("\n").filter((l) => l === `${script} ${user}`).length;
};
const drafted = async (job: string) => {
  const res = await call("POST", `/api/applications/${job}/draft`);
  await Bun.sleep(150); // the stand-in finishes
  return res.status;
};

test("only real PDFs are accepted", async () => {
  const bad = await upload("just text");
  expect(bad.status).toBe(400);
  expect(bad.body.error).toContain("isn't a PDF");
  expect((await call("GET", "/api/cv")).status).toBe(404);
  expect((await upload("\n\n%PDF-1.7 fine")).status).toBe(200);
});

test("a new CV is scored right away up to the limit, then left to the daily update", async () => {
  expect((await upload("%PDF-1")).body.scoringNow).toBe(true);
  await Bun.sleep(200);
  expect((await upload("%PDF-2")).body.scoringNow).toBe(true);
  await Bun.sleep(200);
  const third = await upload("%PDF-3");
  expect([third.status, third.body.scoringNow]).toEqual([200, false]);
  expect(await runs("fit_scores.py")).toBe(2);
});

test("a CV uploaded while another is scored gets its own run", async () => {
  await Bun.write(path.join(dir, "log.hold"), "");
  await upload("%PDF-1");
  await upload("%PDF-2");
  expect(await runs("fit_scores.py")).toBe(1);
  await rm(path.join(dir, "log.hold"));
  expect(await runs("fit_scores.py")).toBe(2);
});

test("deleting the CV deletes the fit scores, and doesn't reset the limits", async () => {
  await upload("%PDF-1");
  const fit = path.join(dir, "fit", `${user}.json`);
  await Bun.write(fit, JSON.stringify({ cv: "x", model: "m", scores: { j1: { score: 90, reason: "You were a nurse." } } }));
  expect((await call("GET", "/api/fit")).status).toBe(200);
  await Bun.sleep(200);
  await call("DELETE", "/api/cv");
  expect(await Bun.file(fit).exists()).toBe(false);
  expect((await call("GET", "/api/fit")).status).toBe(404);
  await upload("%PDF-1");
  expect((await upload("%PDF-2")).body.scoringNow).toBe(false);
});

test("drafts, advice and page remakes stop at their limits", async () => {
  await upload("%PDF-1");
  expect([await drafted("j1"), await drafted("j2"), await drafted("j3")]).toEqual([200, 200, 429]);
  expect(await runs("application_draft.py")).toBe(2);
  expect((await call("POST", "/api/cv/advice")).status).toBe(200);
  await Bun.sleep(150);
  const advice = await call("POST", "/api/cv/advice");
  expect(advice.status).toBe(429);
  expect(((await advice.json()) as any).error).toContain("Try again tomorrow");

  const on = (await (await call("PUT", "/api/page", JSON.stringify({ enabled: true, slug: `user-${user}` }))).json()) as any;
  expect(on.status).toBe("generating");
  await Bun.sleep(150);
  expect((await call("POST", "/api/page/remake")).status).toBe(429);
  await upload("%PDF-2");
  expect(((await (await call("GET", "/api/page")).json()) as any).error).toContain("limit of 1 page remakes");
  expect(await runs("pages_cv.py")).toBe(1);
});

test("admins have no limits", async () => {
  await signIn(ADMIN);
  await upload("%PDF-1");
  expect([await drafted("j1"), await drafted("j2"), await drafted("j3")]).toEqual([200, 200, 200]);
});

test("limits are over 24 hours, and hold for requests at once", async () => {
  const at = 1_800_000_000_000;
  const results = await Promise.all(Array.from({ length: 10 }, () => useOne(dir, 12345, "advice", at)));
  expect(results.filter(Boolean).length).toBe(5);
  expect(await useOne(dir, 12345, "advice", at + 86_399_000)).toBe(false);
  expect(await useOne(dir, 12345, "advice", at + 86_400_000)).toBe(true);
});

test("pages, scripts and job lists are compressed, and not sent again unchanged", async () => {
  for (const url of ["/", "/app.js", "/style.css", "/api/jobs", "/api/v1/jobs?limit=100"]) {
    const res = await fetch(BASE + url, { headers: { "Accept-Encoding": "gzip" }, decompress: false } as any);
    expect([url, res.status, res.headers.get("content-encoding"), res.headers.get("vary")]).toEqual([url, 200, "gzip", "Accept-Encoding"]);
    const text = new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await res.arrayBuffer())));
    const plain = await fetch(BASE + url, { headers: { "Accept-Encoding": "identity" } });
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(await plain.text()).toBe(text);
    const again = await fetch(BASE + url, { headers: { "If-None-Match": res.headers.get("etag")! } });
    expect([url, again.status]).toEqual([url, 304]);
  }
  const page = await fetch(BASE + "/");
  expect(page.headers.get("content-type")).toContain("text/html");
  expect((await fetch(BASE + "/nope.js")).status).toBe(404);
});

test("an edited file is served right away", async () => {
  const before = await (await fetch(BASE + "/api/jobs")).json();
  await Bun.write(path.join(dir, "jobs.csv"), "id,title\nnew,New job\n");
  const after = (await (await fetch(BASE + "/api/jobs")).json()) as any[];
  expect((before as any[]).length).toBe(100);
  expect(after.map((j) => j.id)).toEqual(["new"]);
});
