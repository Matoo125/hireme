#!/usr/bin/env python3
"""
Scrape remote/global job listings from multiple EA-adjacent job boards
into a single deduplicated CSV:

  - 80,000 Hours   https://jobs.80000hours.org
  - Probably Good  https://jobs.probablygood.org
  - EA Opportunities Board  https://www.effectivealtruism.org/opportunities
  - Animal Advocacy Careers  https://animaladvocacycareers.org/job-board/

Each board is scraped by its own module in scrapers/, normalized to a
common schema, cleaned up where boards spell the same tag or organization
differently (scrapers/normalize.py), then merged and deduplicated
(scrapers/dedupe.py) since the same role is often cross-posted to more
than one board. Each job gets the date it was first seen, from the daily
snapshots in data/history/ (scrapers/history.py). Each new job's original
posting is fetched (scrapers/postings.py) and read by Claude for whether
someone living in Europe can take it (scrapers/europe.py). The result is kept in
data/scraped.json, then hand
corrections from overrides.toml are applied (scrapers/overrides.py), the
tags sorted into typed columns (scrapers/tag_fields.py) and the salary
text read into numbers (scrapers/salary.py).
"""

import argparse
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from scrapers import (
    animal_advocacy_careers,
    ea_opportunities,
    eighty_thousand_hours,
    europe,
    postings,
    probably_good,
)
from scrapers.boards import fetch_board
from scrapers.dedupe import load_ids, merge_duplicates, save_ids
from scrapers.history import record
from scrapers.normalize import normalize_jobs
from scrapers.overrides import OverridesError, finish, load_overrides, save_scraped, write_csv
from scrapers.tag_fields import classify_tags

SCRAPERS = [
    ("80,000 Hours", eighty_thousand_hours.fetch_jobs),
    ("Probably Good", probably_good.fetch_jobs),
    ("EA Opportunities Board", ea_opportunities.fetch_jobs),
    ("Animal Advocacy Careers", animal_advocacy_careers.fetch_jobs),
]
# Not run: scrapers/profesia.py works, but Profesia's firewall challenges the
# server after its first scrape (Oct 2026). Re-add ("Profesia",
# profesia.fetch_jobs) here once Profesia allows it.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "-o",
        "--output",
        default="jobs.csv",
        help="Output CSV path (default: %(default)s)",
    )
    parser.add_argument(
        "--overrides",
        default="overrides.toml",
        help="Hand corrections, by job id (default: %(default)s)",
    )
    parser.add_argument(
        "--scraped",
        default="data/scraped.json",
        help="Where to keep the jobs as scraped, for edits from the web app (default: %(default)s)",
    )
    args = parser.parse_args()

    data_dir = Path(args.scraped).parent
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    all_jobs = []
    problems = []
    for name, fetch in SCRAPERS:
        print(f"Fetching from {name}...")
        jobs, problem = fetch_board(name, fetch, data_dir / "boards", today)
        if problem:
            print(f"  failed: {problem}", file=sys.stderr)
            problems.append(problem)
        else:
            print(f"  got {len(jobs)} jobs")
        all_jobs.extend(jobs)

    all_jobs, cleaned = normalize_jobs(all_jobs)
    print(
        f"Cleaned up: {cleaned['tag_spellings_merged']} tag spellings merged "
        f"({cleaned['tags']} tags left), {cleaned['org_names_changed']} organization names"
    )
    print(f"Total before dedup: {len(all_jobs)}")
    ids_path = data_dir / "history" / "ids.json"
    ids = load_ids(ids_path, args.scraped, args.output)
    merged = merge_duplicates(all_jobs, ids)
    save_ids(ids_path, ids)
    print(f"Total after dedup: {len(merged)}")

    history = data_dir / "history"
    try:
        new = record(merged, today, history, args.output)
        print(f"New since earlier scrapes: {new} jobs (snapshot in {history}/{today}.json)")
    except Exception as exc:
        # Not worth losing the scrape over: jobs.csv is still written, with
        # first_seen left empty.
        print(f"  history not recorded: {exc}", file=sys.stderr)
        problems.append(f"history: {exc!r}")

    try:
        fetched, read = postings.fetch_missing(merged, data_dir / "postings", today)
        print(f"Postings fetched: {fetched}, read: {read} (the rest are retried in {postings.RETRY_DAYS} days)")
        read, failed, skipped = europe.annotate(merged, data_dir, today)
        open_to = {v: sum(1 for j in merged if j["europe"] == v) for v in europe.VERDICTS}
        print(f"Open to Europe: {open_to}; read now: {read}, failed: {failed}"
              + (f", not read (no ANTHROPIC_API_KEY): {skipped}" if skipped else ""))
        if failed:
            problems.append(f"europe: {failed} postings not read (retried next run)")
    except Exception as exc:
        # Like history: jobs.csv is still written, with europe left empty
        # for jobs not read before.
        print(f"  postings or europe not read: {exc}", file=sys.stderr)
        problems.append(f"postings/europe: {exc!r}")
    try:
        checked = postings.recheck(merged, data_dir / "postings", today)
        for job in merged:
            job["closed"] = postings.closed_since(data_dir / "postings", job["id"])
        print(f"Postings rechecked: {checked}; closed: {sum(1 for j in merged if j['closed'])}")
    except Exception as exc:
        # jobs.csv is still written, with closed left empty.
        print(f"  postings not rechecked: {exc}", file=sys.stderr)
        problems.append(f"recheck: {exc!r}")
    save_scraped(args.scraped, merged)

    try:
        overrides = load_overrides(args.overrides)
    except OverridesError as exc:
        print(f"  {args.overrides} not applied: {exc}", file=sys.stderr)
        problems.append(f"{args.overrides}: {exc}")
        overrides = {}

    merged, redundant = finish(merged, overrides)
    unknown_tags = Counter()
    unread_salaries = []
    for job in merged:
        unknown_tags.update(classify_tags(job.get("tags"))[1])
        if job.get("salary_range", "").strip() and not (job["salary_min"] or job["salary_max"]):
            unread_salaries.append(job["salary_range"].strip())
    # Not failures: a new tag stays in `tags`, an unread salary in salary_range.
    # Named here so scrapers/tag_fields.py can be extended when a board adds tags.
    if unknown_tags:
        listed = ", ".join(f"{t} ({n})" for t, n in unknown_tags.most_common())
        print(f"Tags not in scrapers/tag_fields.py: {listed}")
    ids = {j["id"] for j in merged}
    applied = [i for i in overrides if i in ids]
    print(f"Overrides applied to {len(applied)} jobs")
    # Also not failures: listed so stale entries can be deleted from the file.
    stale = [i for i in overrides if i not in applied]
    if stale:
        print(f"Overrides for jobs not in this scrape: {', '.join(stale)}")
    if redundant:
        print(f"Overrides the scrape now matches: {', '.join(redundant)}")
    print(f"Salaries read: {sum(1 for j in merged if j['salary_min'] or j['salary_max'])}, "
          f"not read: {len(unread_salaries)} {sorted(set(unread_salaries))}")

    write_csv(args.output, merged)

    print(f"Wrote {len(merged)} jobs to {args.output}")

    # A board that raised or came back empty is a signal something broke (e.g. a
    # site redesign tripping up a scraper), not necessarily "no jobs today" - job
    # boards essentially never legitimately hit zero. Exiting non-zero here is what
    # makes that visible: this script runs unattended via hireme-scrape.timer, and a
    # failed exit status is what shows up in `systemctl --failed` / `systemctl status
    # hireme-scrape.service`, instead of the run silently reporting success either way.
    if problems:
        print(f"\n{len(problems)} problem(s) this run:", file=sys.stderr)
        for p in problems:
            print(f"  - {p}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
