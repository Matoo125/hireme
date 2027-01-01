// /api/page and the CV endpoints together: bun test (in web/). Runs the real
// server with a local key for sign-in and a stand-in for `python3 pages_cv.py`.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import type { Subprocess } from "bun";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const WEB = path.join(import.meta.dir, "..");
const PORT = 20000 + Math.floor(Math.random() * 20000);
const BASE = `http://127.0.0.1:${PORT}`;

// Writes content for the CV it started with, as a run does. Waits while a
// `hold` file exists; fails if a `fail` file does.
const STUB = `#!/bin/sh
user="$3"; data="$5"
hash=$(sha256sum "$data/cv/$user.pdf" | cut -d' ' -f1)
while [ -e "$data/hold" ]; do sleep 0.05; done
[ -e "$data/fail" ] && exit 1
mkdir -p "$data/page-content"
echo '{"cv":"'$hash'","model":"m","generatedAt":"'$(date +%s%N)'","content":{"name":"Jane Example","headline":"","summary":"","skills":[],"experience":[],"education":[],"projects":[],"links":[]}}' > "$data/page-content/$user.json"
`;

let dir: string;
let data: string;
let jwks: ReturnType<typeof Bun.serve>;
let server: Subprocess;
let privateKey: CryptoKey;
let nextUser = 1;
let auth: Record<string, string>;
let slug: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "hireme-page-api-"));
  data = path.join(dir, "data");
  await mkdir(path.join(dir, "bin"));
  await mkdir(data);
  await Bun.write(path.join(dir, "bin", "python3"), STUB);
  await chmod(path.join(dir, "bin", "python3"), 0o755);

  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey as CryptoKey;
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "k", alg: "RS256" };
  jwks = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ keys: [jwk] }) });

  server = Bun.spawn([process.execPath, "server.ts"], {
    cwd: WEB, stdout: "ignore", stderr: "ignore",
    env: {
      ...process.env, PATH: `${path.join(dir, "bin")}:${process.env.PATH}`, PORT: String(PORT), HOST: "127.0.0.1",
      DATA_DIR: data, PAGES_DOMAIN: "hireme.sk",
      AUTH_ISSUER: "http://test", AUTH_JWKS_URL: `http://127.0.0.1:${jwks.port}/`,
    },
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${BASE}/api`).then((r) => r.ok, () => false)) return;
    await Bun.sleep(50);
  }
  throw new Error("server did not start");
});

afterAll(async () => {
  server?.kill();
  jwks?.stop(true);
  await rm(dir, { recursive: true, force: true });
});

// A fresh user for each test.
beforeEach(async () => {
  await rm(path.join(data, "hold"), { force: true });
  await rm(path.join(data, "fail"), { force: true });
  const id = nextUser++;
  slug = `user-${id}`;
  const token = await new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "k" })
    .setSubject(String(id)).setIssuer("http://test").setExpirationTime("1h").sign(privateKey);
  auth = { Authorization: `Bearer ${token}` };
});

const flag = (name: string) => Bun.write(path.join(data, name), "x");
const upload = (cv: string) => fetch(`${BASE}/api/cv?filename=cv.pdf`, { method: "POST", headers: auth, body: cv });
const put = (body: unknown) => fetch(`${BASE}/api/page`, { method: "PUT", headers: auth, body: JSON.stringify(body) });
const info = async () => (await fetch(`${BASE}/api/page`, { headers: auth })).json() as Promise<any>;
const publish = async () => {
  const { generatedAt } = (await (await fetch(`${BASE}/api/page/preview`, { headers: auth })).json()) as any;
  return publishDraft(generatedAt);
};
const publishDraft = (generatedAt: string) =>
  fetch(`${BASE}/api/page/publish`, { method: "POST", headers: auth, body: JSON.stringify({ generatedAt }) });
const pageCode = async () => (await fetch(`${BASE}/`, { headers: { Host: `${slug}.hireme.sk` } })).status;

async function settled() {
  for (let i = 0; i < 100; i++) {
    const page = await info();
    if (page.status !== "generating") return page;
    await Bun.sleep(50);
  }
  throw new Error("still generating");
}

test("a page goes up when turned on and comes down when turned off", async () => {
  await upload("one");
  expect((await put({ enabled: true, slug })).status).toBe(200);
  expect((await settled()).status).toBe("review");
  expect(await pageCode()).toBe(404);
  expect((await publish()).status).toBe(200);
  expect((await info()).status).toBe("ready");
  expect(await pageCode()).toBe(200);
  expect((await put({ enabled: false })).status).toBe(200);
  expect(await pageCode()).toBe(404);
  expect((await info()).slug).toBe(slug);
});

test("a bad address can't stop a page being turned off", async () => {
  await upload("one");
  await put({ enabled: true, slug });
  await settled();
  await publish();
  expect(await pageCode()).toBe(200);
  expect((await put({ enabled: false, slug: "x" })).status).toBe(200);
  expect(await info()).toMatchObject({ enabled: false, slug });
  expect(await pageCode()).toBe(404);
  // Choosing an address while the page is off is still checked.
  expect((await put({ enabled: false, slug: "x" })).status).toBe(400);
});

test("a CV deleted while its page is being made never goes public", async () => {
  await flag("hold");
  await upload("one");
  await put({ enabled: true, slug });
  expect((await info()).status).toBe("generating");
  await fetch(`${BASE}/api/cv`, { method: "DELETE", headers: auth });
  await rm(path.join(data, "hold"));
  await Bun.sleep(500); // the stand-in writes its content regardless
  expect((await info()).status).toBe("no-cv");
  expect(await pageCode()).toBe(404);
});

test("a failed run says so, and turning the page on again retries it", async () => {
  await flag("fail");
  await upload("one");
  await put({ enabled: true, slug });
  expect((await settled()).status).toBe("failed");
  await rm(path.join(data, "fail"));
  expect((await put({ enabled: true })).status).toBe(200);
  expect((await settled()).status).toBe("review");
});

test("a new CV's draft waits for its own publish, and a stale preview can't publish it", async () => {
  await upload("one");
  await put({ enabled: true, slug });
  const first = await settled();
  await publish();
  await upload("two");
  const second = await settled();
  expect(second).toMatchObject({ status: "review", live: true });
  expect(await pageCode()).toBe(200);
  expect((await publishDraft(first.generatedAt)).status).toBe(409);
  expect((await info()).status).toBe("review");
  expect((await publishDraft(second.generatedAt)).status).toBe(200);
  expect((await info()).status).toBe("ready");
});

test("deleting the CV takes a published page down for good", async () => {
  await upload("one");
  await put({ enabled: true, slug });
  await settled();
  await publish();
  await fetch(`${BASE}/api/cv`, { method: "DELETE", headers: auth });
  expect(await pageCode()).toBe(404);
  await upload("two");
  await settled();
  expect(await pageCode()).toBe(404);
});

test("preview and publish need sign-in", async () => {
  expect((await fetch(`${BASE}/api/page/preview`)).status).toBe(401);
  expect((await fetch(`${BASE}/api/page/publish`, { method: "POST" })).status).toBe(401);
});
