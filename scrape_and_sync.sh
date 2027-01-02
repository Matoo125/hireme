#!/bin/bash
# Run the daily scrape, then commit and push the refreshed jobs.csv, so the
# repo snapshot (and the deployed copy, via auto-deploy) always matches the
# live data instead of drifting until someone commits manually.
#
# The commit happens even if a board failed, since scrape_jobs.py still
# writes jobs.csv from whichever boards succeeded and exits non-zero only to
# flag the degraded run (see scrape_jobs.py); that status is passed on to
# systemd at the end, for `systemctl --failed`.
#
# With HEALTHCHECK_URL set (in the environment or as a line in the repo's
# .env), each run also reports to Healthchecks.io: a /start ping, then the
# exit status with the run's log, so a failed, hung or missing run alerts
# by email/push instead of waiting for someone to check systemctl.
#
# With FIT_USER_IDS set the same way ("all", or a list of ids; and
# ANTHROPIC_API_KEY), new jobs are then scored against those users' CVs
# (fit_scores.py; FIT_MAX_USERS caps "all"), after the jobs lock
# is released so grid edits aren't held up by it.
#
# With RESEND_API_KEY set the same way, confirmed email digests then go out
# (web/digest.ts, run with Bun: BUN, or bun on PATH, or ~/.bun/bin/bun).
set -uo pipefail
cd "$(dirname "$0")"

# NAME's value from a NAME=value line in .env, else in the shared key file
# (KEYS_FILE, default ~/keys.env); quotes around it dropped.
from_env_file() {
    local f v
    for f in .env "${KEYS_FILE:-$HOME/keys.env}"; do
        v=$(sed -n "s/^$1=//p" "$f" 2>/dev/null | tail -n 1)
        [ -n "$v" ] && break
    done
    printf '%s\n' "$v" | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

HEALTHCHECK_URL=${HEALTHCHECK_URL:-$(from_env_file HEALTHCHECK_URL)}
FIT_USER_IDS=${FIT_USER_IDS:-$(from_env_file FIT_USER_IDS)}
export FIT_USER_IDS
FIT_MAX_USERS=${FIT_MAX_USERS:-$(from_env_file FIT_MAX_USERS)}
[ -n "$FIT_MAX_USERS" ] && export FIT_MAX_USERS
# Exported only when set: an empty ANTHROPIC_API_KEY would hide any other
# credential the SDK could find.
ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY:-$(from_env_file ANTHROPIC_API_KEY)}
if [ -n "$ANTHROPIC_API_KEY" ]; then export ANTHROPIC_API_KEY; else unset ANTHROPIC_API_KEY; fi
RESEND_API_KEY=${RESEND_API_KEY:-$(from_env_file RESEND_API_KEY)}
DIGEST_FROM=${DIGEST_FROM:-$(from_env_file DIGEST_FROM)}
[ -n "$DIGEST_FROM" ] && export DIGEST_FROM
# The project's virtualenv (`uv sync`), with the locked dependencies, if there is one.
if [ -x .venv/bin/python ]; then PYTHON=${PYTHON:-.venv/bin/python}; else PYTHON=${PYTHON:-python3}; fi
BUN=${BUN:-$(command -v bun || echo "$HOME/.bun/bin/bun")}

# Ping Healthchecks.io at $1 (a suffix of the check's URL); extra arguments go
# to curl. Never fails the run: a ping that can't get through is only logged.
ping_healthcheck() {
    [ -n "$HEALTHCHECK_URL" ] || return 0
    local suffix=$1
    shift
    curl -fsS -m 10 --retry 3 -o /dev/null "$@" "$HEALTHCHECK_URL$suffix" \
        || echo "!!! healthcheck ping to $suffix failed" >&2
}

scrape_and_sync() {
    # Held for the whole run: edits from the web app's grid (scrapers/overrides.py
    # set) take the same lock, so neither writes jobs.csv or commits mid-way
    # through the other.
    mkdir -p data
    exec 9>data/.jobs.lock
    flock 9

    # Unbuffered, so stdout and stderr stay in order through the pipe to tee.
    PYTHONUNBUFFERED=1 "$PYTHON" scrape_jobs.py -o jobs.csv
    local scrape_status=$?

    REPO_ROOT=$(git rev-parse --show-toplevel)
    cd "$REPO_ROOT"
    export GIT_TERMINAL_PROMPT=0
    if git diff --quiet -- jobs.csv; then
        echo "jobs.csv unchanged - nothing to commit"
    else
        git add jobs.csv
        git commit -m "sync jobs" >/dev/null
        if ! git pull --rebase --autostash --quiet origin main; then
            echo "!!! git pull --rebase FAILED (jobs.csv may conflict) - aborting rebase" >&2
            git rebase --abort 2>/dev/null
            return 1
        fi
        git push --quiet origin main || { echo "!!! git push of jobs.csv FAILED" >&2; return 1; }
        echo "committed and pushed jobs.csv"
    fi

    if [ -n "$FIT_USER_IDS" ]; then
        exec 9>&-  # release the jobs lock: scoring only reads jobs.csv
        if ! PYTHONUNBUFFERED=1 "$PYTHON" fit_scores.py; then
            echo "!!! fit scoring had failures (unscored jobs are retried next run)" >&2
            [ "$scrape_status" -eq 0 ] && scrape_status=1
        fi
    fi

    if [ -n "$RESEND_API_KEY" ]; then
        exec 9>&-
        if ! RESEND_API_KEY=$RESEND_API_KEY "$BUN" run web/digest.ts; then
            echo "!!! email digests had failures (unsent jobs go in the next one)" >&2
            [ "$scrape_status" -eq 0 ] && scrape_status=1
        fi
    fi

    return "$scrape_status"
}

ping_healthcheck /start
log=$(mktemp)
trap 'rm -f "$log"' EXIT
scrape_and_sync 2>&1 | tee "$log"
status=${PIPESTATUS[0]}
# Healthchecks.io keeps the first 100 kB of a ping's body; the end of the log
# (the problems summary) is what matters.
tail -c 100000 "$log" | ping_healthcheck "/$status" --data-binary @-
exit "$status"
