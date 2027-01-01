"""Tests for pages_cv.py, with a stand-in for the Anthropic client. Run: python3 -m unittest"""

import contextlib
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import pages_cv


CONTENT = {
    "name": "Jane Example",
    "headline": "Backend engineer",
    "summary": "Builds data pipelines.",
    "skills": ["Python", "SQL"],
    "experience": [{"title": "Engineer", "organization": "Acme", "period": "2020 - 2024",
                    "location": "Remote", "bullets": ["Shipped the ingest pipeline"]}],
    "education": [{"school": "University", "degree": "BSc", "period": "2016 - 2019"}],
    "projects": [{"title": "Log tool", "description": "Ships logs.", "url": "https://example.com/log"}],
    "links": [{"label": "GitHub", "url": "https://github.com/example"}],
}


class FakeClient:
    """Answers messages.parse() with CONTENT, or a refusal when `refuse` is set."""

    def __init__(self, refuse=False):
        self.calls = []
        self.refuse = refuse
        self.messages = SimpleNamespace(parse=self.parse)

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        if self.refuse:
            return SimpleNamespace(stop_reason="refusal", parsed_output=None)
        return SimpleNamespace(stop_reason="end_turn", parsed_output=kwargs["output_format"](**CONTENT))


class MakeUserPage(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data = Path(self.tmp.name)
        (self.data / "cv").mkdir()
        (self.data / "cv" / "7.pdf").write_bytes(b"%PDF-1.4 my cv")
        self.turn_on(True)

    def tearDown(self):
        self.tmp.cleanup()

    def turn_on(self, enabled):
        (self.data / "pages").mkdir(exist_ok=True)
        (self.data / "pages" / "7.json").write_text(json.dumps({"enabled": enabled, "slug": "jane"}))

    def run_user(self, client, dry_run=False):
        with contextlib.redirect_stdout(io.StringIO()):
            return pages_cv.make_user_page(7, self.data, dry_run=dry_run, client=client)

    def saved(self):
        return json.loads((self.data / "page-content" / "7.json").read_text())

    def test_writes_content_with_cv_hash_and_no_contact_fields(self):
        client = FakeClient()
        self.assertTrue(self.run_user(client))
        saved = self.saved()
        self.assertEqual(saved["content"]["name"], "Jane Example")
        self.assertEqual(saved["content"]["experience"][0]["bullets"], ["Shipped the ingest pipeline"])
        self.assertEqual(saved["model"], "claude-haiku-5-5")
        self.assertEqual(saved["version"], pages_cv.CONTENT_VERSION)
        self.assertEqual(saved["cv"], hashlib.sha256(b"%PDF-1.4 my cv").hexdigest())
        self.assertNotIn("email", saved["content"])
        self.assertNotIn("phone", saved["content"])

    def test_sends_cv_as_document_and_asks_for_the_schema(self):
        client = FakeClient()
        self.run_user(client)
        request = client.calls[0]
        self.assertEqual(request["model"], "claude-haiku-5-5")
        self.assertIn("Never include contact details", request["system"])
        document = request["messages"][0]["content"][0]
        self.assertEqual(document["type"], "document")
        self.assertEqual(document["source"]["media_type"], "application/pdf")

    def test_unchanged_cv_is_not_remade(self):
        self.run_user(FakeClient())
        client = FakeClient()
        self.assertFalse(self.run_user(client))
        self.assertEqual(client.calls, [])

    def test_new_cv_is_remade(self):
        self.run_user(FakeClient())
        (self.data / "cv" / "7.pdf").write_bytes(b"%PDF-1.4 new cv")
        client = FakeClient()
        self.assertTrue(self.run_user(client))
        self.assertEqual(len(client.calls), 1)

    def test_page_turned_off_makes_nothing(self):
        self.turn_on(False)
        client = FakeClient()
        self.assertFalse(self.run_user(client))
        self.assertEqual(client.calls, [])
        self.assertFalse((self.data / "page-content" / "7.json").exists())

    def test_no_cv_makes_nothing(self):
        (self.data / "cv" / "7.pdf").unlink()
        self.assertFalse(self.run_user(FakeClient()))

    def run_while_cv_changes(self, change):
        client = FakeClient()
        def parse(**kwargs):
            change(self.data / "cv" / "7.pdf")
            return client.parse(**kwargs)
        client.messages.parse = parse
        return self.run_user(client)

    def test_cv_deleted_during_the_run_writes_nothing(self):
        self.assertFalse(self.run_while_cv_changes(lambda cv: cv.unlink()))
        self.assertFalse((self.data / "page-content" / "7.json").exists())

    def test_cv_replaced_during_the_run_writes_nothing(self):
        self.assertFalse(self.run_while_cv_changes(lambda cv: cv.write_bytes(b"%PDF-1.4 new cv")))
        self.assertFalse((self.data / "page-content" / "7.json").exists())

    def test_dry_run_calls_nothing_and_writes_nothing(self):
        client = FakeClient()
        self.assertTrue(self.run_user(client, dry_run=True))
        self.assertEqual(client.calls, [])
        self.assertFalse((self.data / "page-content" / "7.json").exists())

    def test_refusal_raises_and_writes_nothing(self):
        with self.assertRaises(ValueError):
            self.run_user(FakeClient(refuse=True))
        self.assertFalse((self.data / "page-content" / "7.json").exists())


class StripContacts(unittest.TestCase):
    def test_removes_emails_and_phones(self):
        for text, clean in [
            ("Write to jane.doe+cv@mail.example.sk today", "Write to today"),
            ("Engineer. Email: jane@example.com", "Engineer."),
            ("Engineer, tel. +421 900 123 456", "Engineer"),
            ("Call 0900/123 456.", "Call."),
            ("+421900123456", ""),
            ("00421 900 123 456", ""),
            ("Prague, 777 123 456", "Prague"),
            ("Reach me (555) 123-4567", "Reach me"),
        ]:
            self.assertEqual(pages_cv.strip_text(text), clean, text)

    def test_keeps_dates_and_amounts(self):
        for text in ["2019 - 2024", "01/2019 - 12/2024", "01.05.2019 - 30.06.2020", "2019-05-01 - 2020-06-01",
                     "Served 1,000,000 users", "Budget of 250 000 000 EUR", "Cut 0.123456789 s", "ISO 27001, C++ 20"]:
            self.assertEqual(pages_cv.strip_text(text), text)

    def test_drops_contact_links_and_emptied_items(self):
        content = {**CONTENT, "skills": ["SQL", "jane@example.com"], "links": [
            {"label": "GitHub", "url": "https://github.com/example"},
            {"label": "Mail", "url": "mailto:jane@example.com"},
            {"label": "WhatsApp", "url": "https://wa.me/421900123456"},
        ]}
        clean = pages_cv.strip_contacts(content)
        self.assertEqual(clean["skills"], ["SQL"])
        self.assertEqual(clean["links"], content["links"][:1])
        self.assertEqual(clean["experience"], CONTENT["experience"])

    def test_make_content_strips(self):
        client = FakeClient()
        client.messages.parse = lambda **kw: SimpleNamespace(
            stop_reason="end_turn", parsed_output=kw["output_format"](name="Jane", summary="Mail jane@example.com"))
        self.assertEqual(pages_cv.make_content(client, b"cv")["summary"], "Mail")


if __name__ == "__main__":
    unittest.main()
