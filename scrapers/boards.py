"""Each board's jobs as last fetched, kept in data/boards/<board>.json.

When a board can't be read (its site is down or was redesigned), its jobs from
the last good scrape are used instead, for up to MAX_AGE_DAYS: they're almost
all still open, and dropping them would take every job only that board lists off
the site, along with its fit scores. The failure is still reported.
"""

import json
import re
import sys
from datetime import date
from pathlib import Path

# Long enough to fix a scraper in: the EA Opportunities Board was unreadable
# for a week in December 2026.
MAX_AGE_DAYS = 14


def _path(boards_dir, name):
    return Path(boards_dir) / f"{re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')}.json"


def _kept(path, today):
    """(jobs, day fetched) from the last good scrape, or ([], None) if there's none recent enough."""
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
        age = (date.fromisoformat(today) - date.fromisoformat(saved["fetched"])).days
        if age > MAX_AGE_DAYS:
            return [], None
        # Deadlines passed since then: the board would have dropped these.
        jobs = [j for j in saved["jobs"] if not j.get("close_date") or j["close_date"][:10] >= today]
        return jobs, saved["fetched"]
    except (OSError, ValueError, KeyError, TypeError):
        return [], None


def fetch_board(name, fetch, boards_dir, today):
    """(jobs, problem): the board's jobs, or those of its last good scrape
    with what went wrong. `problem` is None when all is well."""
    path = _path(boards_dir, name)
    try:
        jobs = fetch()
        problem = None if jobs else "returned 0 jobs"
    except Exception as exc:
        problem = f"raised {exc!r}"
    if problem is None:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(f".{path.name}.tmp")
            tmp.write_text(json.dumps({"fetched": today, "jobs": jobs}, ensure_ascii=False), encoding="utf-8")
            tmp.replace(path)
        except (OSError, TypeError) as exc:
            print(f"  {name}: not kept for a day it can't be read: {exc}", file=sys.stderr)
        return jobs, None
    jobs, fetched = _kept(path, today)
    if jobs:
        return jobs, f"{name}: {problem}; using its {len(jobs)} jobs from {fetched}"
    return [], f"{name}: {problem}"
