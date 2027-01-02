// Opt-in portfolio pages: each user who turns one on gets a public page at
// <slug>.<PAGES_DOMAIN>, built from their CV. pages_cv.py writes the content
// (data/page-content/<id>.json), which the user can then edit. That is a draft
// only they see; publishing copies it to data/page-published/<id>.json, the one
// the public gets. This module keeps the user's settings (data/pages/<id>.json),
// checks slugs and edits, and renders the HTML.

import { mkdir, readdir, rename, rm, unlink } from "fs/promises";
import path from "path";
import TOKENS from "../public/tokens.css" with { type: "text" };
import { writeFileAtomic } from "./write-file";

export interface PageSettings {
  enabled: boolean;
  slug: string;
  // Shows an "Open to work" badge on the page. Missing means no (pages made before the option).
  openToWork?: boolean;
  updatedAt: string;
}

// What pages_cv.py extracts from a CV. Deliberately no contact details.
export interface PageContent {
  cv: string; // sha256 of the CV the content was made from
  model: string;
  version?: number;
  generatedAt: string;
  // Set once the user saves the page editor: pages_cv.py then leaves the
  // content alone until they ask for it to be remade from the CV.
  edited?: boolean;
  editedAt?: string;
  content: {
    name: string;
    language?: string; // BCP 47, the CV's language
    headline: string;
    summary: string;
    skills: string[];
    experience: { title: string; organization: string; period: string; location: string; bullets: string[] }[];
    education: { school: string; degree: string; period: string }[];
    projects: { title: string; description: string; url: string }[];
    links: { label: string; url: string }[];
  };
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
// Names the site itself uses, so no one can take them as a subdomain.
const RESERVED_SLUGS = new Set([
  "www", "api", "admin", "app", "auth", "mail", "smtp", "ftp", "static",
  "assets", "cdn", "status", "hireme", "altfresh",
]);

/** Why `slug` can't be used, or null if it can. */
export function slugProblem(slug: string): string | null {
  if (!SLUG_PATTERN.test(slug)) {
    return "Use 3-40 letters, digits or hyphens, starting and ending with a letter or digit";
  }
  if (slug.includes("--")) return "Use single hyphens";
  if (RESERVED_SLUGS.has(slug)) return "That name is reserved";
  return null;
}

/** The page slug a Host header names, or null if it isn't a page subdomain. */
export function slugFromHost(host: string | null, domain: string): string | null {
  if (!host) return null;
  const name = host.toLowerCase().replace(/:\d+$/, "");
  const suffix = `.${domain}`;
  if (!name.endsWith(suffix)) return null;
  const slug = name.slice(0, -suffix.length);
  return slug && !slug.includes(".") ? slug : null;
}

/** sha256 hex of the CV bytes, the key that ties content to the CV it came from. */
export function cvHash(pdf: Uint8Array): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(pdf);
  return hasher.digest("hex");
}

function settingsPath(dir: string, userId: number): string {
  return path.join(dir, "pages", `${userId}.json`);
}

function contentPath(dir: string, userId: number): string {
  return path.join(dir, "page-content", `${userId}.json`);
}

function publishedPath(dir: string, userId: number): string {
  return path.join(dir, "page-published", `${userId}.json`);
}

function cvPath(dir: string, userId: number): string {
  return path.join(dir, "cv", `${userId}.pdf`);
}

export async function readSettings(dir: string, userId: number): Promise<PageSettings | null> {
  const file = Bun.file(settingsPath(dir, userId));
  return (await file.exists()) ? file.json() : null;
}

export async function writeSettings(dir: string, userId: number, settings: PageSettings): Promise<void> {
  await writeFileAtomic(settingsPath(dir, userId), JSON.stringify(settings, null, 1));
}

/** The draft: the latest content, made from the CV or edited, published or not. */
export async function readContent(dir: string, userId: number): Promise<PageContent | null> {
  const file = Bun.file(contentPath(dir, userId));
  return (await file.exists()) ? file.json() : null;
}

/** The content the user last published, which is what the public sees. */
export async function readPublished(dir: string, userId: number): Promise<PageContent | null> {
  const file = Bun.file(publishedPath(dir, userId));
  return (await file.exists()) ? file.json() : null;
}

/** Names one exact version of the content: any change to it gives another id. */
export function draftId(page: PageContent): string {
  return new Bun.CryptoHasher("sha256").update(JSON.stringify(page)).digest("hex");
}

export async function publishContent(dir: string, userId: number, page: PageContent): Promise<void> {
  await mkdir(path.join(dir, "page-published"), { recursive: true });
  await writeFileAtomic(publishedPath(dir, userId), JSON.stringify(page, null, 1));
  // The CV may have been deleted meanwhile, and the page with it: don't leave
  // a copy behind that a later CV would bring back.
  if (!(await Bun.file(cvPath(dir, userId)).exists())) await removeContent(dir, userId);
}

/**
 * Once, on the first start with drafts: content used to be public as soon as it
 * was made, so what was being served then counts as published. Without this,
 * those pages would go down. Done when data/page-published exists, which is
 * moved into place whole, so a run cut short starts over.
 */
export async function publishExistingPages(dir: string): Promise<void> {
  const done = path.join(dir, "page-published");
  if (await readdir(done).then(() => true, () => false)) return;
  const tmp = `${done}.tmp`;
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  for (const { userId, settings } of await allSettings(dir)) {
    if (!settings.enabled || !(await Bun.file(cvPath(dir, userId)).exists())) continue;
    const page = await readContent(dir, userId).catch(() => null);
    if (page) await Bun.write(path.join(tmp, `${userId}.json`), JSON.stringify(page, null, 1));
  }
  await rename(tmp, done);
}

async function allSettings(dir: string): Promise<{ userId: number; settings: PageSettings }[]> {
  const files = await readdir(path.join(dir, "pages")).catch(() => [] as string[]);
  const out = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    const userId = Number(file.slice(0, -".json".length));
    const settings = await readSettings(dir, userId);
    if (settings) out.push({ userId, settings });
  }
  return out;
}

export async function removeContent(dir: string, userId: number): Promise<void> {
  await unlink(contentPath(dir, userId)).catch(() => {});
  await unlink(publishedPath(dir, userId)).catch(() => {});
}

/** The user who holds this slug (even with their page off), or null if it's free. */
export async function slugOwner(dir: string, slug: string): Promise<number | null> {
  const match = (await allSettings(dir)).find((s) => s.settings.slug === slug);
  return match ? match.userId : null;
}

/** Whether Caddy may get a certificate for `domain` (its on-demand TLS `ask`):
 * only <slug>.<pagesDomain> for a slug some user holds, even with their page
 * off, so strangers can't make it request certificates for made-up names. */
export async function tlsAllowed(dir: string, domain: string | null, pagesDomain: string): Promise<boolean> {
  // www.<pagesDomain> is the site's own redirect (Caddy's www.hireme.sk block). The
  // *.<pagesDomain> wildcard covers it, so Caddy gets its certificate through this ask
  // too; refusing it left https://www.hireme.sk without a certificate from 2026-11-18.
  if (domain?.toLowerCase() === `www.${pagesDomain}`) return true;
  const slug = slugFromHost(domain, pagesDomain);
  if (!slug || slugProblem(slug)) return false;
  return (await slugOwner(dir, slug)) !== null;
}

export async function writeContent(dir: string, userId: number, page: PageContent): Promise<void> {
  await writeFileAtomic(contentPath(dir, userId), JSON.stringify(page, null, 1));
}

/** The enabled, published page with this slug, with its owner's id, or null. A page whose
 * CV was deleted is never served, even if its content outlived the CV. */
export async function findPage(
  dir: string, slug: string
): Promise<{ userId: number; settings: PageSettings; content: PageContent } | null> {
  const match = (await allSettings(dir)).find((s) => s.settings.enabled && s.settings.slug === slug);
  if (!match) return null;
  if (!(await Bun.file(cvPath(dir, match.userId)).exists())) return null;
  const content = await readPublished(dir, match.userId);
  return content ? { ...match, content } : null;
}

// ── Edits ────────────────────────────────────────────────────────────────────

type Content = PageContent["content"];

// Generous for a one-page portfolio, small enough that a page stays a page.
const LIMITS = { short: 200, long: 3000, items: 40, bullets: 30 };

class EditError extends Error {}

function text(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new EditError(`${field} must be text`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new EditError(`${field} is too long (at most ${max} characters)`);
  return trimmed;
}

function list(value: unknown, field: string, max = LIMITS.items): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new EditError(`${field} must be a list`);
  if (value.length > max) throw new EditError(`${field} has too many entries (at most ${max})`);
  return value;
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new EditError(`${field} must be an object`);
  return value as Record<string, unknown>;
}

// "linkedin.com/in/jane": a bare address, typed without https://.
const BARE_ADDRESS = /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i;

/** A link field: empty, or an http(s) URL. A bare address gets https://. */
function link(value: unknown, field: string, required = false): string {
  let raw = text(value, field, 2000);
  if (!raw && !required) return "";
  if (BARE_ADDRESS.test(raw)) raw = `https://${raw}`;
  if (!webUrl(raw)) throw new EditError(`${field} must be a web address starting with https:// or http://`);
  return raw;
}

/**
 * The page content from an edit, trimmed, with empty entries dropped; or why it
 * can't be saved. The user may write what they like (their own contact details
 * included), but only http(s) links and only the fields a page shows.
 */
export function cleanEdit(body: unknown): { content: Content } | { error: string } {
  try {
    const c = record(body, "content");
    const name = text(c.name, "Name", LIMITS.short);
    if (!name) throw new EditError("Name can't be empty");
    const language = text(c.language, "Language", 35);
    const content: Content = {
      name,
      language: LANG_PATTERN.test(language) ? language : "",
      headline: text(c.headline, "Headline", LIMITS.short),
      summary: text(c.summary, "Summary", LIMITS.long),
      skills: list(c.skills, "Skills", 80).map((s) => text(s, "A skill", 80)).filter(Boolean),
      experience: list(c.experience, "Experience").map((raw, i) => {
        const e = record(raw, `Experience ${i + 1}`);
        const where = `Experience ${i + 1}`;
        return {
          title: text(e.title, `${where}: title`, LIMITS.short),
          organization: text(e.organization, `${where}: organization`, LIMITS.short),
          period: text(e.period, `${where}: period`, 80),
          location: text(e.location, `${where}: location`, LIMITS.short),
          bullets: list(e.bullets, `${where}: bullets`, LIMITS.bullets)
            .map((b) => text(b, `${where}: a bullet`, 1000)).filter(Boolean),
        };
      }).filter((e) => e.title || e.organization || e.bullets.length),
      education: list(c.education, "Education").map((raw, i) => {
        const e = record(raw, `Education ${i + 1}`);
        const where = `Education ${i + 1}`;
        return {
          school: text(e.school, `${where}: school`, LIMITS.short),
          degree: text(e.degree, `${where}: degree`, LIMITS.short),
          period: text(e.period, `${where}: period`, 80),
        };
      }).filter((e) => e.school || e.degree),
      projects: list(c.projects, "Projects").map((raw, i) => {
        const p = record(raw, `Project ${i + 1}`);
        const where = `Project ${i + 1}`;
        return {
          title: text(p.title, `${where}: title`, LIMITS.short),
          description: text(p.description, `${where}: description`, LIMITS.long),
          url: link(p.url, `${where}: link`),
        };
      }).filter((p) => p.title || p.description),
      links: list(c.links, "Links", 20).map((raw, i) => {
        const l = record(raw, `Link ${i + 1}`);
        const label = text(l.label, `Link ${i + 1}: label`, 80);
        const url = text(l.url, `Link ${i + 1}: address`, 2000);
        return { label, url: label || url ? link(url, `Link ${i + 1}: address`, true) : "" };
      }).filter((l) => l.url).map((l) => ({ label: l.label || new URL(l.url).hostname, url: l.url })),
    };
    for (const [i, e] of content.experience.entries()) {
      if (!e.title) throw new EditError(`Experience ${i + 1} needs a title`);
    }
    for (const [i, p] of content.projects.entries()) {
      if (!p.title) throw new EditError(`Project ${i + 1} needs a title`);
    }
    return { content };
  } catch (err) {
    if (err instanceof EditError) return { error: err.message };
    throw err;
  }
}

/** An https or http link, or null: page links must not run script or open files. */
function webUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

// A language tag safe to put in lang="": "sk", "en-GB", "sr-Latn".
const LANG_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const esc = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// The design system (public/tokens.css) inlined, plus reading-page layout:
// pages' CSP allows no stylesheet links.
const STYLE = TOKENS + `
  body { font-size: 17px; line-height: 1.6; }
  main { max-width: var(--reading-width); margin: 0 auto; padding: 3rem var(--space-4) 4rem; }
  h1 { font-size: var(--text-2xl); margin: 0 0 var(--space-1); line-height: 1.2; }
  h2 { font-size: 1.2rem; margin: var(--space-10) 0 var(--space-4); padding-bottom: .4rem; border-bottom: 1px solid var(--border); }
  h3 { font-size: var(--text-base); margin: 0; }
  .headline { color: var(--muted); font-size: 1.1rem; margin: 0 0 var(--space-4); }
  .meta { color: var(--muted); font-size: var(--text-md); }
  .links a { margin-right: var(--space-4); }
  .item { margin-bottom: var(--space-6); }
  ul { padding-left: 1.2rem; margin: .4rem 0 0; }
  .skills { display: flex; flex-wrap: wrap; gap: .4rem; list-style: none; padding: 0; }
  .open-to-work { margin: 0 0 .6rem; }
  form.contact { display: grid; gap: var(--space-3); }
  form.contact .hp { position: absolute; left: -9999px; }
  form.contact .btn { justify-self: start; }
  form.search { display: flex; gap: var(--space-2); margin: var(--space-6) 0 var(--space-2); }
  footer { margin-top: 3rem; color: var(--muted); font-size: var(--text-sm); }
`;

/** The full HTML document for a page. Every value is escaped, every link checked. */
export interface PageOptions {
  openToWork?: boolean;
  // Show the contact form (the owner confirmed where messages go).
  contact?: boolean;
  // After a form post: what happened, and the visitor's text to keep on an error.
  contactResult?: { sent: true } | { error: string; values: Record<string, string> };
}

export function renderPage(page: PageContent, slug: string, opts: PageOptions = {}): string {
  const c = page.content;
  const openToWork = opts.openToWork ?? false;
  const links = c.links.flatMap((l) => {
    const url = webUrl(l.url);
    return url ? [`<a href="${esc(url)}" rel="me noopener nofollow">${esc(l.label)}</a>`] : [];
  });
  const section = (title: string, body: string) => (body ? `<h2>${esc(title)}</h2>\n${body}` : "");

  const experience = c.experience.map((e) => `
    <div class="item">
      <h3>${esc(e.title)}</h3>
      <div class="meta">${esc([e.organization, e.location, e.period].filter(Boolean).join(" · "))}</div>
      ${e.bullets.length ? `<ul>${e.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
    </div>`).join("");

  const education = c.education.map((e) => `
    <div class="item">
      <h3>${esc(e.degree || e.school)}</h3>
      <div class="meta">${esc([e.school && e.degree ? e.school : "", e.period].filter(Boolean).join(" · "))}</div>
    </div>`).join("");

  const projects = c.projects.map((p) => {
    const url = webUrl(p.url);
    return `
    <div class="item">
      <h3>${url ? `<a href="${esc(url)}" rel="noopener nofollow">${esc(p.title)}</a>` : esc(p.title)}</h3>
      <p>${esc(p.description)}</p>
    </div>`;
  }).join("");

  const skills = c.skills.length
    ? `<ul class="skills">${c.skills.map((s) => `<li class="chip">${esc(s)}</li>`).join("")}</ul>`
    : "";

  return `<!doctype html>
<html lang="${LANG_PATTERN.test(c.language ?? "") ? c.language : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(c.name)}</title>
<meta name="description" content="${esc(c.headline)}">
<style>${STYLE}</style>
</head>
<body>
<main>
  <h1>${esc(c.name)}</h1>
  ${openToWork ? `<p class="open-to-work"><span class="badge badge--solid badge--success">Open to work</span></p>` : ""}
  ${c.headline ? `<p class="headline">${esc(c.headline)}</p>` : ""}
  ${links.length ? `<p class="links">${links.join("")}</p>` : ""}
  ${c.summary ? `<p>${esc(c.summary)}</p>` : ""}
  ${section("Experience", experience)}
  ${section("Projects", projects)}
  ${section("Education", education)}
  ${section("Skills", skills)}
  ${opts.contact ? contactForm(c.name, opts.contactResult) : ""}
  <footer>Published at ${esc(slug)} on hireme.sk · ${page.edited ? "" : "generated from a CV, "}last updated ${esc((page.editedAt ?? page.generatedAt).slice(0, 10))}</footer>
</main>
</body>
</html>
`;
}

function contactForm(name: string, result: PageOptions["contactResult"]): string {
  if (result && "sent" in result) {
    return `<h2 id="contact">Contact</h2>\n<p class="notice notice--success">Sent. ${esc(name)} will reply by email if they're interested.</p>`;
  }
  const v = result?.values ?? {};
  return `<h2 id="contact">Contact ${esc(name)}</h2>
  ${result ? `<p class="notice notice--error">${esc(result.error)}</p>` : ""}
  <form class="contact" method="post" action="/contact#contact">
    <label class="field">Your name <input class="input" name="name" maxlength="100" required value="${esc(v.name ?? "")}"></label>
    <label class="field">Your email <input class="input" name="email" type="email" maxlength="254" required value="${esc(v.email ?? "")}"></label>
    <label class="field">Message <textarea class="input" name="message" rows="6" minlength="10" maxlength="3000" required>${esc(v.message ?? "")}</textarea></label>
    <label class="hp" aria-hidden="true">Website <input name="website" tabindex="-1" autocomplete="off"></label>
    <button type="submit" class="btn btn--primary">Send</button>
    <p class="meta">Your message is emailed to them with your address to reply to. Their address isn't shown to you.</p>
  </form>`;
}

// ── People open to work ──────────────────────────────────────────────────────

export interface Person {
  slug: string;
  name: string;
  headline: string;
  skills: string[];
}

/** Published pages whose owners are open to work, CV still there, by name. */
export async function openToWorkPeople(dir: string): Promise<Person[]> {
  const out: Person[] = [];
  for (const { userId, settings } of await allSettings(dir)) {
    if (!settings.enabled || !settings.openToWork) continue;
    if (!(await Bun.file(cvPath(dir, userId)).exists())) continue;
    const page = await readPublished(dir, userId).catch(() => null);
    if (!page) continue;
    const c = page.content;
    out.push({ slug: settings.slug, name: c.name, headline: c.headline, skills: c.skills });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** People matching every word of `query` in their name, headline or skills. */
export function searchPeople(people: Person[], query: string): Person[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return people;
  return people.filter((p) => {
    const text = [p.name, p.headline, ...p.skills].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The /people listing: who's open to work, with a search box. */
export function renderPeople(people: Person[], query: string, total: number, domain: string, site: string): string {
  const cards = people.map((p) => `
    <div class="item card">
      <h3><a href="https://${esc(p.slug)}.${esc(domain)}/">${esc(p.name)}</a></h3>
      ${p.headline ? `<div class="meta">${esc(p.headline)}</div>` : ""}
      ${p.skills.length ? `<ul class="skills">${p.skills.slice(0, 12).map((s) => `<li class="chip">${esc(s)}</li>`).join("")}</ul>` : ""}
    </div>`).join("");
  const count = query
    ? `${people.length} of ${total} match “${esc(query)}”.`
    : total === 1 ? "1 person is open to work." : `${total} people are open to work.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Open to work · Hireme</title>
<meta name="description" content="People on Hireme who are looking for work, with their portfolio pages.">
<style>${STYLE}</style>
</head>
<body>
<main>
  <h1>Open to work</h1>
  <p class="headline">People on <a href="${esc(site)}">Hireme</a> looking for a job. Open a page to read more and get in touch.</p>
  <form class="search" method="get" action="/people">
    <input class="input" name="q" type="search" placeholder="Skill, role or name" maxlength="100" value="${esc(query)}" aria-label="Search">
    <button type="submit" class="btn btn--primary">Search</button>
  </form>
  <p class="meta">${count}</p>
  ${cards || (total ? "<p>No one matches. Try fewer words.</p>" : "<p>No one yet.</p>")}
</main>
</body>
</html>
`;
}

/** The page for a slug that isn't published (or is switched off). */
export function renderNotFound(): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found</title>
<style>${STYLE}</style></head>
<body><main><h1>Not found</h1><p class="headline">No page is published at this address.</p></main></body>
</html>
`;
}
