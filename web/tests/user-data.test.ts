// Applications and jobs added by link: bun test (in web/). Runs the real
// server and saves several things at once.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import type { Subprocess } from "bun";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const WEB = path.join(import.meta.dir, "..");
const PORT = 40000 + Math.floor(Math.random() * 10000);
const BASE = `http://127.0.0.1:${PORT}`;

let dir: string;
let jwks: ReturnType<typeof Bun.serve>;
let server: Subprocess;
let privateKey: CryptoKey;
let user = 0;
let headers: Record<string, string>;

const listJobs = (...ids: string[]) => Bun.write(path.join(dir, "jobs.csv"),
  ["id,title,organization_name,link", ...ids.map((id) => `${id},Title ${id},Org,https://example.com/${id}`)].join("\n") + "\n");

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "hireme-user-data-"));
  await listJobs("listed");
  await Bun.write(path.join(dir, "history", "2026-09-01.json"),
    JSON.stringify([{ id: "old", title: "Old job", organization_name: "Old org" }]));
  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey as CryptoKey;
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "k", alg: "RS256" };
  jwks = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ keys: [jwk] }) });
  server = Bun.spawn([process.execPath, "server.ts"], {
    cwd: WEB, stdout: "ignore", stderr: "ignore",
    env: {
      ...process.env, PORT: String(PORT), HOST: "127.0.0.1", DATA_DIR: dir, JOBS_CSV: path.join(dir, "jobs.csv"),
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
  await rm(dir, { recursive: true, force: true });
});

// A fresh user for each test.
beforeEach(async () => {
  const token = await new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "k" })
    .setSubject(String(++user)).setIssuer("http://test").setExpirationTime("1h").sign(privateKey);
  headers = { Authorization: `Bearer ${token}` };
});

const call = (method: string, url: string, body?: unknown) =>
  fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
const apps = async () => (await call("GET", "/api/applications")).json() as Promise<any>;
const twenty = Array.from({ length: 20 }, (_, i) => i);

test("applications saved at once are all kept", async () => {
  const codes = await Promise.all(twenty.map(async (i) =>
    (await call("PUT", `/api/applications/job${i}`, { status: "applied", notes: `n${i}` })).status));
  expect(codes).toEqual(twenty.map(() => 200));
  const saved = await apps();
  for (const i of twenty) expect(saved[`job${i}`].notes).toBe(`n${i}`);
  await Promise.all(twenty.slice(5).map((i) => call("DELETE", `/api/applications/job${i}`)));
  expect(Object.keys(await apps()).length).toBe(5);
  expect((await readdir(path.join(dir, "applications"))).filter((f) => f.endsWith(".tmp"))).toEqual([]);
});

test("jobs added by link at once are all kept", async () => {
  await Promise.all(twenty.map((i) => call("POST", "/api/custom-jobs", { link: `https://example.com/j${i}`, title: `T${i}` })));
  expect(((await (await call("GET", "/api/custom-jobs")).json()) as any[]).length).toBe(20);
});

test("an application keeps what job it's for after it's delisted", async () => {
  await call("PUT", "/api/applications/listed", { status: "applied", job: { title: "Not this" } });
  const job = { title: "Title listed", organization_name: "Org", link: "https://example.com/listed" };
  expect((await apps()).listed.job).toEqual(job);
  await listJobs("another");
  await call("PUT", "/api/applications/listed", { status: "interviewing" });
  expect((await apps()).listed).toMatchObject({ status: "interviewing", job });
});

test("older applications get their job from the listing or the scrape's history", async () => {
  await listJobs("listed");
  await Bun.write(path.join(dir, "applications", `${user}.json`), JSON.stringify({
    listed: { status: "applied" }, old: { status: "applied" }, unknown: { status: "applied" },
  }));
  const saved = await apps();
  expect(saved.listed.job.title).toBe("Title listed");
  expect(saved.old.job).toEqual({ title: "Old job", organization_name: "Old org", link: "" });
  expect(saved.unknown.job).toBeUndefined();
});

test("a job sent by the browser is used only if the server doesn't know it, without unsafe links", async () => {
  await call("PUT", "/api/applications/elsewhere", { job: { title: "Mine", link: "javascript:alert(1)" } });
  expect((await apps()).elsewhere.job).toEqual({ title: "Mine", organization_name: "", link: "" });
});

test("links that differ in what names the job are different jobs; tracking isn't", async () => {
  const add = async (link: string) => ((await (await call("POST", "/api/custom-jobs", { link, title: link })).json()) as any).id;
  const one = await add("https://org.com/careers?ashby_jid=1&utm_source=x");
  expect(await add("https://org.com/careers/?utm_medium=y&ashby_jid=1")).toBe(one);
  expect(await add("https://org.com/careers?ashby_jid=2")).not.toBe(one);
  expect(await add("https://org.com/careers#cook")).not.toBe(await add("https://org.com/careers#lawyer"));
});

test("a job added before the query counted isn't added twice", async () => {
  const link = "https://org.com/careers?gh_jid=7";
  await Bun.write(path.join(dir, "custom-jobs", `${user}.json`), JSON.stringify([{ id: "custom-old", link, title: "T" }]));
  expect(((await (await call("POST", "/api/custom-jobs", { link, title: "T" })).json()) as any).id).toBe("custom-old");
});

test("a page can be turned off with a bad address in the box, and that shows right away", async () => {
  const settings = { enabled: true, slug: `page-${user}`, updatedAt: "" };
  await Bun.write(path.join(dir, "pages", `${user}.json`), JSON.stringify(settings));
  const res = await call("PUT", "/api/page", { enabled: false, slug: "x" });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ enabled: false, slug: settings.slug });
  expect((await call("PUT", "/api/page", { enabled: false, slug: "x" })).status).toBe(400);
  const page = await fetch(BASE, { headers: { Host: `${settings.slug}.hireme.sk` } });
  expect(page.status).toBe(404);
  expect(page.headers.get("cache-control")).toBe("no-cache");
});
