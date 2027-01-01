"""Cross-board duplicate detection.

The same role is frequently cross-posted to multiple job boards. We
treat two listings as the same job if either:

  1. their application links point to the same place (after stripping
     query strings/UTM params, scheme, and trailing slashes; but see
     below for pages that hold several jobs), or
  2. they come from different boards and have the same organization
     name and job title (both normalized; names are already cleaned up
     by scrapers.normalize), which catches each board linking to its
     own copy: an ATS page vs the org's careers page, a tracking
     redirect, a locale in the path. Two listings on the *same* board
     with the same title are kept apart: the board lists them as
     separate jobs (e.g. one role in two locations, at two salaries).

Some links are to a page that holds several jobs, told apart only by the
query or the #fragment (/careers?ashby_jid=..., /careers#role-cook). When
one board lists jobs with different titles at such links, the page is
treated that way: there, rule 1 compares the whole link, minus tracking
params. Other pages keep the loose comparison, since boards add all sorts
of params to one and the same link.

Matches chain: if A matches B and B matches C, all three are one job.
Duplicates are merged into a single row: fields are filled in from
whichever source has them (first-seen wins per field), tags are
unioned, and a `sources` column records every board the job was found
on.

Ids are what likes, tracked applications, fit scores and corrections hang
on, so a listing keeps the id it was first given: data/history/ids.json
maps each link to its job's id (see _assign_ids).
"""

import csv
import hashlib
import json
import re
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit

_WS_RE = re.compile(r"\s+")
_PUNCT_RE = re.compile(r"[^\w\s]")


def normalize_url(url):
    if not url:
        return ""
    parts = urlsplit(url.strip())
    path = parts.path.rstrip("/")
    return f"{parts.netloc.lower()}{path}"


# Params that say where a click came from or how to show the page, never which
# job. Keep in step with TRACKING_PARAM in web/server.ts.
TRACKING_RE = re.compile(
    r"^(utm_.*|_ga|_gl|gclid|fbclid|mc_[ce]id|ref|referrer|referral-source|source|src|"
    r"int_campaign|rcm|usp|embed|lang|language)$", re.IGNORECASE)


def full_url(url):
    """normalize_url plus what may tell apart several jobs on one page: the
    query without tracking params, and the fragment."""
    base = normalize_url(url)
    if not base:
        return ""
    parts = urlsplit(url.strip())
    query = sorted((k, v) for k, v in parse_qsl(parts.query) if not TRACKING_RE.match(k))
    return base + (f"?{urlencode(query)}" if query else "") + (f"#{parts.fragment}" if parts.fragment else "")


def normalize_text(text):
    if not text:
        return ""
    text = text.lower()
    text = _PUNCT_RE.sub("", text)
    return _WS_RE.sub(" ", text).strip()


def _dedup_key(job):
    url_key = normalize_url(job.get("link", ""))
    if url_key:
        return ("url", url_key)
    return (
        "org_title",
        normalize_text(job.get("organization_name", "")),
        normalize_text(job.get("title", "")),
    )


def _digest(*key):
    return hashlib.md5("|".join(key).encode("utf-8")).hexdigest()[:12]


def stable_id(job):
    """The id a job gets if no other job has it: a short hash of its link
    without the query (or of org+title), so it's the same in every scrape
    even if ids.json is lost."""
    return _digest(*_dedup_key(job))


def _link_key(job):
    """What ids.json files a listing under."""
    return full_url(job.get("link", "")) or "|".join(_dedup_key(job))


def load_ids(path, *previous):
    """ids.json as {link: id}. Before there is one, made from the first of
    `previous` that exists (scraped.json or jobs.csv of the last scrape), so
    every job listed then keeps its id."""
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        pass
    for file in map(Path, previous):
        if not file.exists():
            continue
        if file.suffix == ".json":
            rows = json.loads(file.read_text(encoding="utf-8"))
        else:
            with open(file, newline="", encoding="utf-8") as f:
                rows = list(csv.DictReader(f))
        return {_link_key(row): row["id"] for row in rows if row.get("id")}
    return {}


def save_ids(path, ids):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(json.dumps(ids, ensure_ascii=False, indent=0, sort_keys=True) + "\n", encoding="utf-8")
    tmp.replace(path)


def _assign_ids(groups, ids):
    """An id for each group of duplicate listings (each a list of jobs),
    recording every listing's link in `ids`.

    A group takes the id one of its links already has. Only then do new jobs
    get one, never one that was another job's: on a page that holds several
    jobs, a new opening mustn't inherit the likes, notes and fit score of an
    old one."""
    assigned = [None] * len(groups)
    taken = set()
    for n, jobs in enumerate(groups):
        for job in jobs:
            known = ids.get(_link_key(job))
            if known and known not in taken:
                assigned[n] = known
                taken.add(known)
                break
    used = taken | set(ids.values())
    for n, jobs in enumerate(groups):
        if assigned[n] is None:
            first = jobs[0]
            full = _digest("full-url", _link_key(first))
            candidates = [stable_id(first), full, _digest(full, normalize_text(first.get("title", "")))]
            fresh = next((c for c in candidates if c not in used), None)
            count = 0
            while fresh is None:
                count += 1
                again = _digest(full, str(count))
                fresh = again if again not in used else None
            assigned[n] = fresh
            used.add(fresh)
    for job_id, jobs in zip(assigned, groups):
        for job in jobs:
            ids.setdefault(_link_key(job), job_id)
    return assigned


def _pages_with_several_jobs(jobs):
    """normalize_url of pages where one board lists differently titled jobs
    at links that differ beyond tracking params."""
    listed = {}
    for job in jobs:
        page = normalize_url(job.get("link", ""))
        if page:
            title = normalize_text(job.get("title", ""))
            listed.setdefault((page, job["source"]), {}).setdefault(full_url(job["link"]), set()).add(title)
    return {page for (page, _), links in listed.items()
            if len(links) > 1 and len(set.union(*links.values())) > 1}


def _merge_tag_strings(tag_strings):
    tags = []
    for s in tag_strings:
        for tag in (s or "").split(";"):
            tag = tag.strip()
            if tag and tag not in tags:
                tags.append(tag)
    return "; ".join(tags)


def _duplicate_groups(jobs):
    """Indices of jobs grouped into duplicates, each group in scrape order,
    groups ordered by their first job."""
    parent = list(range(len(jobs)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i, j):
        a, b = find(i), find(j)
        if a != b:
            # The earlier job stays the root, so a group's first job is its root.
            parent[max(a, b)] = min(a, b)

    several = _pages_with_several_jobs(jobs)
    by_url = {}
    by_org_title = {}
    for i, job in enumerate(jobs):
        url = normalize_url(job.get("link", ""))
        if url in several:
            url = full_url(job["link"])
        if url:
            union(i, by_url.setdefault(url, i))
        org = normalize_text(job.get("organization_name", ""))
        title = normalize_text(job.get("title", ""))
        if org and title:
            by_org_title.setdefault((org, title), []).append(i)

    for indices in by_org_title.values():
        for i in indices:
            for j in indices:
                if j >= i:
                    break
                if jobs[i]["source"] != jobs[j]["source"]:
                    union(i, j)
                    break

    groups = {}
    for i in range(len(jobs)):
        groups.setdefault(find(i), []).append(i)
    return [groups[root] for root in sorted(groups)]


def merge_duplicates(jobs, ids=None):
    """One row per job. `ids` ({link: id}, from load_ids) gives known listings
    their ids and is updated with the new ones."""
    merged = []
    groups = [[jobs[i] for i in indices] for indices in _duplicate_groups(jobs)]
    for duplicates, job_id in zip(groups, _assign_ids(groups, {} if ids is None else ids)):
        primary = dict(duplicates[0])
        for field in (
            "title",
            "link",
            "publication_date",
            "close_date",
            "organization_name",
            "organization_url",
            "organization_description",
            "description",
            "salary_range",
        ):
            if not primary.get(field):
                for dup in duplicates[1:]:
                    if dup.get(field):
                        primary[field] = dup[field]
                        break
        primary["tags"] = _merge_tag_strings(d.get("tags", "") for d in duplicates)
        sources = []
        for dup in duplicates:
            if dup["source"] not in sources:
                sources.append(dup["source"])
        primary["source"] = "; ".join(sources)
        primary["id"] = job_id
        merged.append(primary)
    return merged
