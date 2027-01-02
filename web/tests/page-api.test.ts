// Drafts, preview and publishing of portfolio pages: bun test (in web/). Runs
// the real server with a stand-in for pages_cv.py.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import type { Subprocess } from "bun";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const WEB = path.join(import.meta.dir, "..");
const PORT = 40000 + Math.floor(Math.random() * 9000);
const BASE = `http://127.0.0.1:${PORT}`;

// Writes content for the CV it started with, even if that's gone by the end.
// Keeps the user's edits unless --force, like the real one.
// Waits while a `hold` file exists; fails if a `fail` file does.
const STUB = `#!/bin/sh
[ "$1" = pages_cv.py ] || exit 0
user="$3"; data="$5"
if [ "$6" != --force ] && grep -q '"edited": true' "$data/page-content/$user.json" 2>/dev/null; then exit 0; fi
hash=$(sha256sum "$data/cv/$user.pdf" | cut -d' ' -f1)
while [ -e "$data/hold" ]; do sleep 0.05; done
[ -e "$data/fail" ] && exit 1
mkdir -p "$data/page-content"
echo '{"cv":"'$hash'","model":"m","generatedAt":"'$(date +%s%N)'","content":{"name":"Jane Example","headline":"","summary":"","skills":[],"experience":[],"education":[],"projects":[],"links":[]}}' > "$data/page-content/$user.json"
`;

let data: string;
let jwks: ReturnType<typeof Bun.serve>;
let server: Subprocess;
let privateKey: CryptoKey;
let nextUser = 1;
let headers: Record<string, string>;
let slug: string;

beforeAll(async () => {
  data = await mkdtemp(path.join(tmpdir(), "hireme-page-api-"));
  await Bun.write(path.join(data, "python"), STUB);
  await chmod(path.join(data, "python"), 0o755);
  await Bun.write(path.join(data, "jobs.csv"), "id,title\nj1,Title\n");
  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey as CryptoKey;
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "k", alg: "RS256" };
  jwks = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ keys: [jwk] }) });
  server = Bun.spawn([process.execPath, "server.ts"], {
    cwd: WEB, stdout: "ignore", stderr: "ignore",
    env: {
      ...process.env, PORT: String(PORT), HOST: "127.0.0.1", DATA_DIR: data, JOBS_CSV: path.join(data, "jobs.csv"),
      PYTHON: path.join(data, "python"), PAGES_DOMAIN: "hireme.sk", LIMIT_PAGE: "20", FIT_ON_UPLOAD: "",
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
  server?.kill();
  jwks?.stop(true);
  await rm(data, { recursive: true, force: true });
});

// A fresh user for each test.
beforeEach(async () => {
  await rm(path.join(data, "hold"), { force: true });
  await rm(path.join(data, "fail"), { force: true });
  const id = nextUser++;
  slug = `user-${id}`;
  const token = await new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "k" })
    .setSubject(String(id)).setIssuer("http://test").setExpirationTime("1h").sign(privateKey);
  headers = { Authorization: `Bearer ${token}` };
});

const call = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(BASE + url, { method, headers, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};
const upload = (cv: string) => call("POST", "/api/cv?filename=cv.pdf", `%PDF-1.4 ${cv}`);
const info = async () => (await call("GET", "/api/page")).body;
const draft = async () => (await call("GET", "/api/page/preview")).body.draft;
const publish = async (id?: string) => call("POST", "/api/page/publish", { draft: id ?? (await draft()) });
const publicPage = async () => {
  const res = await fetch(`${BASE}/`, { headers: { Host: `${slug}.hireme.sk` } });
  return { status: res.status, html: await res.text() };
};

async function settled() {
  for (let i = 0; i < 100; i++) {
    const page = await info();
    if (page.status !== "generating") return page;
    await Bun.sleep(50);
  }
  throw new Error("still generating");
}

async function makeDraft() {
  expect((await upload("one")).status).toBe(200);
  expect((await call("PUT", "/api/page", { enabled: true, slug })).status).toBe(200);
  return settled();
}

test("a page is public only once published, and comes down when turned off", async () => {
  expect(await makeDraft()).toMatchObject({ status: "review", live: false });
  expect((await publicPage()).status).toBe(404);
  const preview = (await call("GET", "/api/page/preview")).body;
  expect(preview.html).toContain("Jane Example");
  expect((await publish()).body).toMatchObject({ status: "ready", live: true });
  expect((await publicPage()).html).toBe(preview.html);
  await call("PUT", "/api/page", { enabled: false });
  expect((await publicPage()).status).toBe(404);
  expect((await publish()).status).toBe(409);
});

test("edits wait for publishing, and a stale preview can't publish them", async () => {
  await makeDraft();
  await publish();
  const before = await draft();
  const { content } = (await call("GET", "/api/page/content")).body;
  const saved = await call("PUT", "/api/page/content", { content: { ...content, headline: "Edited headline" } });
  expect(saved.body).toMatchObject({ status: "review", live: true, edited: true });
  expect((await publicPage()).html).not.toContain("Edited headline");
  expect((await publish(before)).status).toBe(409);
  expect((await publish()).body.status).toBe("ready");
  expect((await publicPage()).html).toContain("Edited headline");
  await upload("two");
  expect((await settled()).status).toBe("outdated");
});

test("a new CV's draft waits while the published version stays up", async () => {
  await makeDraft();
  await publish();
  await upload("two");
  expect(await settled()).toMatchObject({ status: "review", live: true });
  expect((await publicPage()).status).toBe(200);
  expect((await publish()).body.status).toBe("ready");
});

test("nothing can be published while content is being made", async () => {
  await makeDraft();
  const id = await draft();
  await Bun.write(path.join(data, "hold"), "");
  await call("POST", "/api/page/remake");
  expect((await publish(id)).status).toBe(409);
});

test("a failed remake leaves the published page up", async () => {
  await makeDraft();
  await publish();
  await Bun.write(path.join(data, "fail"), "");
  await call("POST", "/api/page/remake");
  const after = await settled();
  expect(after).toMatchObject({ status: "ready", live: true });
  expect(after.error).toContain("failed");
  expect((await publicPage()).status).toBe(200);
});

test("deleting the CV takes the page down for good, also during a run", async () => {
  await makeDraft();
  await publish();
  await Bun.write(path.join(data, "hold"), "");
  await call("POST", "/api/page/remake");
  await call("DELETE", "/api/cv");
  await rm(path.join(data, "hold"));
  await Bun.sleep(300); // the stand-in writes its content regardless
  expect((await info()).status).toBe("no-cv");
  expect((await call("GET", "/api/page/preview")).status).toBe(404);
  await upload("two");
  expect(await settled()).toMatchObject({ status: "review", live: false });
  expect((await publicPage()).status).toBe(404);
});

test("preview and publish need sign-in", async () => {
  headers = {};
  expect((await call("GET", "/api/page/preview")).status).toBe(401);
  expect((await call("POST", "/api/page/publish", {})).status).toBe(401);
});
