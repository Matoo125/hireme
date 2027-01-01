#!/usr/bin/env python3
"""
Make a user's public portfolio page content from their CV, with Claude.

For each user who has turned their page on (data/pages/<id>.json, enabled) and
uploaded a CV (data/cv/<id>.pdf), the CV is read into data/page-content/<id>.json:
the name, a headline, a short summary, skills, experience, education, projects
and links the CV itself states. That is a draft: the web app shows it to the user,
and serves it as <slug>.hireme.sk once they publish it.
Content is remade only when the CV changes.

Contact details (email, phone, address, date of birth) are left out on purpose:
the schema has no field for them, the prompt tells the model not to, and
strip_contacts() removes emails and phone numbers that get through anyway.

    python3 pages_cv.py --user 42               # make content for user 42 if needed
    python3 pages_cv.py --user 42 --dry-run     # say what would happen, call nothing

Needs ANTHROPIC_API_KEY (or another credential the SDK finds).
"""

import argparse
import base64
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

MODEL = "claude-haiku-5-5"
# Bumped when the schema or prompt changes, to remake every page's content.
CONTENT_VERSION = 2

SYSTEM = """You write a public portfolio page for a job seeker, from their CV.
Use only what the CV states. Do not invent, infer or embellish: if something is
not in the CV, leave the field empty or the list empty.

Never include contact details: no email addresses, phone numbers, postal
addresses, dates of birth, national IDs, photos, or references to family,
health, religion or other personal matters. Links are only ones the CV itself
gives (a personal website, GitHub, LinkedIn, a project URL); leave out
anything else.

Write the summary and bullets in the CV's own language and in plain, factual
sentences. Keep the headline to one short line, such as the current or most
recent role and the field. Keep each bullet short."""


def page_schema():
    from pydantic import BaseModel, Field

    class Link(BaseModel):
        label: str
        url: str

    class Role(BaseModel):
        title: str
        organization: str = ""
        period: str = Field("", description="As written in the CV, e.g. '2019 - 2024'")
        location: str = ""
        bullets: list[str] = Field(default_factory=list)

    class Education(BaseModel):
        school: str
        degree: str = ""
        period: str = ""

    class Project(BaseModel):
        title: str
        description: str = ""
        url: str = ""

    class Page(BaseModel):
        name: str
        headline: str = ""
        summary: str = ""
        skills: list[str] = Field(default_factory=list)
        experience: list[Role] = Field(default_factory=list)
        education: list[Education] = Field(default_factory=list)
        projects: list[Project] = Field(default_factory=list)
        links: list[Link] = Field(default_factory=list)

    return Page


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def write_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    tmp.replace(path)


CONTACT_LABEL = r"(?:\b(?:e-?mail|phone|telephone|tel|telef[oó]n|mobile?|cell)\b\.?\s*:?\s*)?"
EMAIL = re.compile(CONTACT_LABEL + r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+", re.IGNORECASE)
PHONE = re.compile(
    CONTACT_LABEL + r"(?<![\w.,/-])(?P<number>"
    r"(?:\+|\(?0)\d?(?:[ ./()\-\u00a0\u2011\u2013]{0,3}\d){7,14}"  # +421 900 123 456, 0900/123 456
    r"|\(?[2-9]\d{2}\)?[ .\-\u00a0]{1,2}\d{3}[ .\-\u00a0]\d{3,4}"   # 777 123 456, (555) 123-4567
    r")(?!\w)", re.IGNORECASE)
DATE = re.compile(r"(?:\d{1,2}[./-] ?){0,2}(?:19|20)\d{2}(?:-\d{2}){0,2}(?!\d)")
CONTACT_URL = re.compile(r"^(?:mailto|tel|sms):|//(?:www\.)?(?:wa\.me|(?:api\.)?whatsapp\.com)/|@[\w-]+\.\w", re.IGNORECASE)


def strip_text(text):
    def phone(match):
        number = match["number"]
        # Date ranges (01/2019 - 12/2024) and round amounts (250 000 000)
        # and decimals aren't phones.
        if number.endswith("000") or re.fullmatch(r"0\.\d+", number) or (
            not number.startswith("+") and len(re.findall(r"\d", DATE.sub("", number))) < 7
        ):
            return match[0]
        return ""

    clean = PHONE.sub(phone, EMAIL.sub("", text))
    if clean == text:
        return text
    clean = re.sub(r"\(\s*\)", "", clean)
    clean = re.sub(r"\s+([,.;])", r"\1", re.sub(r"[ \t]{2,}", " ", clean))
    return clean.strip(" ,;|·")


def strip_contacts(value, key=""):
    """`value` without emails and phone numbers in any text, and without links to them.
    List items left with nothing to show are dropped."""
    if isinstance(value, dict):
        return {k: strip_contacts(v, k) for k, v in value.items()}
    if isinstance(value, list):
        items = [strip_contacts(v, key) for v in value]
        if key == "links":
            return [link for link in items if link["label"] and link["url"]]
        return [item for item in items if item != ""]
    if key == "url":
        return "" if CONTACT_URL.search(value) else value
    return strip_text(value)


def make_content(client, cv_pdf):
    """The page's content as a dict matching web/lib/pages.ts PageContent.content."""
    response = client.messages.parse(
        model=MODEL,
        max_tokens=16000,
        system=SYSTEM,
        output_config={"effort": "low"},
        messages=[{"role": "user", "content": [
            {
                "type": "document",
                "source": {"type": "base64", "media_type": "application/pdf",
                           "data": base64.standard_b64encode(cv_pdf).decode("ascii")},
                "title": "CV",
            },
            {"type": "text", "text": "Write the portfolio page content for this CV."},
        ]}],
        output_format=page_schema(),
    )
    if response.stop_reason != "end_turn" or response.parsed_output is None:
        raise ValueError(f"no content ({response.stop_reason})")
    return strip_contacts(response.parsed_output.model_dump())


def make_user_page(user_id, data_dir, dry_run=False, client=None):
    """Write data/page-content/<id>.json if the user's page is on and its content
    is out of date. Returns True if content was written (or would be, on a dry run).
    A CV deleted or replaced while Claude reads it gets no content from this run."""
    settings = read_json(data_dir / "pages" / f"{user_id}.json", {})
    if not settings.get("enabled"):
        print(f"User {user_id}: page not turned on, skipped")
        return False
    cv_path = data_dir / "cv" / f"{user_id}.pdf"
    if not cv_path.exists():
        print(f"User {user_id}: no CV uploaded, skipped")
        return False
    cv_pdf = cv_path.read_bytes()
    cv_hash = hashlib.sha256(cv_pdf).hexdigest()
    content_path = data_dir / "page-content" / f"{user_id}.json"
    saved = read_json(content_path, {})
    if saved.get("cv") == cv_hash and saved.get("model") == MODEL and saved.get("version") == CONTENT_VERSION:
        print(f"User {user_id}: page content already up to date")
        return False
    if dry_run:
        print(f"User {user_id}: page content would be made from the CV")
        return True

    if client is None:
        import anthropic
        client = anthropic.Anthropic()
    content = make_content(client, cv_pdf)
    try:
        current = hashlib.sha256(cv_path.read_bytes()).hexdigest()
    except FileNotFoundError:
        current = None
    if current != cv_hash:
        print(f"User {user_id}: CV deleted or replaced during the run, content dropped")
        return False
    write_json(content_path, {
        "cv": cv_hash,
        "model": MODEL,
        "version": CONTENT_VERSION,
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "content": content,
    })
    print(f"User {user_id}: page content written")
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--user", type=int, required=True, help="user id whose page to make")
    parser.add_argument("--data-dir", type=Path, default=Path(__file__).parent / "data")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    try:
        make_user_page(args.user, args.data_dir, dry_run=args.dry_run)
    except Exception as exc:  # the web app logs this; one user's failure is not a crash
        print(f"User {args.user}: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
