"""Tests for fit_scores.py, with a stand-in for the Anthropic client. Run: python3 -m unittest"""

import contextlib
import io
import json
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace

import fit_scores


class FakeClient:
    """Answers messages.parse() with a score per job title; titles in
    `refuse` come back as refusals."""

    def __init__(self, refuse=(), error=None):
        self.calls = []
        self.refuse = set(refuse)
        self.error = error
        self.lock = threading.Lock()
        self.messages = SimpleNamespace(parse=self.parse)

    def parse(self, **kwargs):
        with self.lock:
            self.calls.append(kwargs)
        if self.error:
            raise self.error
        text = kwargs["messages"][0]["content"][1]["text"]
        title = text.split("Title: ")[1].split("\n")[0]
        usage = SimpleNamespace(input_tokens=100, cache_read_input_tokens=900,
                                cache_creation_input_tokens=0, output_tokens=40)
        if title in self.refuse:
            return SimpleNamespace(stop_reason="refusal", parsed_output=None, usage=usage)
        fit = kwargs["output_format"](score=len(title) * 5, reason=f" Fits {title}. ")
        return SimpleNamespace(stop_reason="end_turn", parsed_output=fit, usage=usage)


def jobs(*titles):
    return [{"id": t.lower(), "title": t, "organization_name": "Org", "description": f"About {t}"} for t in titles]


class ScoreUser(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data = Path(self.tmp.name)
        (self.data / "cv").mkdir()
        (self.data / "cv" / "7.pdf").write_bytes(b"%PDF-1.4 my cv")

    def tearDown(self):
        self.tmp.cleanup()

    def run_user(self, job_list, client, user="7"):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return fit_scores.score_user(user, job_list, self.data, workers=2, client=client)

    def saved(self):
        return json.loads((self.data / "fit" / "7.json").read_text())

    def test_scores_every_job_with_cv_cached_first(self):
        client = FakeClient()
        self.assertEqual(self.run_user(jobs("Analyst", "Lead"), client), (2, 0))
        scores = self.saved()["scores"]
        self.assertEqual(scores["analyst"]["score"], 35)
        self.assertEqual(scores["analyst"]["reason"], "Fits Analyst.")
        self.assertIn("scored_at", scores["lead"])
        request = client.calls[0]
        self.assertEqual(request["model"], "claude-haiku-5-5")
        self.assertEqual(request["output_config"], {"effort": "low"})
        cv = request["messages"][0]["content"][0]
        self.assertEqual((cv["type"], cv["cache_control"]), ("document", {"type": "ephemeral"}))
        self.assertIn("Description: About Analyst", request["messages"][0]["content"][1]["text"])

    def test_only_new_jobs_are_scored_and_closed_ones_dropped(self):
        self.run_user(jobs("Analyst", "Lead"), FakeClient())
        client = FakeClient()
        self.assertEqual(self.run_user(jobs("Lead", "Engineer"), client), (1, 0))
        self.assertEqual(len(client.calls), 1)
        self.assertEqual(sorted(self.saved()["scores"]), ["engineer", "lead"])

    def test_new_cv_rescores_everything(self):
        self.run_user(jobs("Analyst"), FakeClient())
        (self.data / "cv" / "7.pdf").write_bytes(b"%PDF-1.4 updated cv")
        client = FakeClient()
        self.run_user(jobs("Analyst"), client)
        self.assertEqual(len(client.calls), 1)

    def test_refusal_counts_as_failure_and_is_retried_next_time(self):
        self.assertEqual(self.run_user(jobs("Analyst", "Lead"), FakeClient(refuse={"Lead"})), (1, 1))
        self.assertEqual(sorted(self.saved()["scores"]), ["analyst"])
        client = FakeClient()
        self.run_user(jobs("Analyst", "Lead"), client)
        self.assertEqual(len(client.calls), 1)

    def test_user_without_cv_is_skipped(self):
        client = FakeClient()
        self.assertEqual(self.run_user(jobs("Analyst"), client, user="8"), (0, 0))
        self.assertEqual(client.calls, [])

    def test_full_posting_replaces_the_summary(self):
        (self.data / "postings").mkdir()
        posting = "Full text of the posting. " * 30
        (self.data / "postings" / "analyst.json").write_text(json.dumps({"link": "x", "text": posting}))
        client = FakeClient()
        self.run_user(jobs("Analyst", "Lead"), client)
        texts = {c["messages"][0]["content"][1]["text"].split("Title: ")[1].split("\n")[0]:
                 c["messages"][0]["content"][1]["text"] for c in client.calls}
        self.assertIn(f"Full posting:\n{posting.strip()}", texts["Analyst"])
        self.assertNotIn("Description:", texts["Analyst"])
        self.assertIn("Description: About Lead", texts["Lead"])

    def test_older_scores_rescored_once(self):
        fit_scores.write_json(self.data / "fit" / "7.json", {
            "cv": __import__("hashlib").sha256(b"%PDF-1.4 my cv").hexdigest(), "model": fit_scores.MODEL,
            "scores": {"analyst": {"score": 50, "reason": "old"}}})
        client = FakeClient()
        self.run_user(jobs("Analyst"), client)
        self.assertEqual(len(client.calls), 1)
        self.assertEqual(self.saved()["input"], fit_scores.INPUT_VERSION)

    def test_dry_run_calls_nothing_and_writes_nothing(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            fit_scores.score_user("7", jobs("Analyst"), self.data, dry_run=True, client=FakeClient())
        self.assertIn("1 to score", out.getvalue())
        self.assertFalse((self.data / "fit").exists())


    def test_bad_key_or_no_connection_stops_after_the_first_request(self):
        import anthropic
        error = anthropic.APIConnectionError(request=None)
        client = FakeClient(error=error)
        self.assertEqual(self.run_user(jobs("Analyst", "Lead", "Engineer"), client), (0, 3))
        self.assertEqual(len(client.calls), 1)
        self.assertFalse((self.data / "fit" / "7.json").exists())

    def test_cv_deleted_or_replaced_during_the_run_saves_nothing_and_stops(self):
        cv = self.data / "cv" / "7.pdf"
        def replace():
            new = self.data / "cv" / "new"
            new.write_bytes(b"%PDF-1.4 other")
            new.replace(cv)
        for change in (replace, cv.unlink):
            client = FakeClient()
            def parse(client=client, **kwargs):
                change()
                client.messages.parse = client.parse
                return client.parse(**kwargs)
            client.messages.parse = parse
            self.assertEqual(self.run_user(jobs("A", "B", "C"), client)[1], 0)
            self.assertEqual(len(client.calls), 1)
            self.assertFalse((self.data / "fit" / "7.json").exists())

    def bad_request(self, message):
        import anthropic
        import httpx2
        response = httpx2.Response(400, request=httpx2.Request("POST", "http://x"))
        return anthropic.BadRequestError(message, response=response, body=None)

    def test_unreadable_cv_is_tried_once_until_replaced(self):
        client = FakeClient(error=self.bad_request("The PDF specified was not valid."))
        self.assertEqual(self.run_user(jobs("A", "B", "C"), client), (0, 0))
        self.assertEqual(len(client.calls), 1)
        self.assertTrue(self.saved()["unreadable"])
        again = FakeClient()
        self.assertEqual(self.run_user(jobs("A", "B"), again), (0, 0))
        self.assertEqual(again.calls, [])
        (self.data / "cv" / "7.pdf").write_bytes(b"%PDF-1.4 fixed")
        self.assertEqual(self.run_user(jobs("A", "B"), again), (2, 0))
        self.assertNotIn("unreadable", self.saved())

    def test_other_bad_requests_are_still_failures(self):
        client = FakeClient(error=self.bad_request("Your credit balance is too low"))
        self.assertEqual(self.run_user(jobs("A", "B"), client), (0, 2))

    def test_a_user_being_scored_elsewhere_is_skipped(self):
        import fcntl
        (self.data / "fit").mkdir()
        with open(self.data / "fit" / "7.lock", "w") as held:
            fcntl.flock(held, fcntl.LOCK_EX)
            client = FakeClient()
            self.assertEqual(self.run_user(jobs("Analyst"), client), (0, 0))
            self.assertEqual(client.calls, [])
        self.assertEqual(self.run_user(jobs("Analyst"), FakeClient()), (1, 0))


class ResolveUsers(unittest.TestCase):
    def test_list_or_everyone_with_a_cv_oldest_first_capped(self):
        import os
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            (data / "cv").mkdir()
            for i, user in enumerate(["9", "2", "14"]):
                pdf = data / "cv" / f"{user}.pdf"
                pdf.write_bytes(b"%PDF")
                os.utime(pdf, (1000 + i, 1000 + i))
            (data / "cv" / "2.json").write_text("{}")
            self.assertEqual(fit_scores.resolve_users(" 2, 7 ", data), ["2", "7"])
            self.assertEqual(fit_scores.resolve_users("all", data), ["9", "2", "14"])
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(fit_scores.resolve_users("ALL", data, max_users=2), ["9", "2"])
            self.assertIn("Not scored: 14", out.getvalue())


class Evaluate(unittest.TestCase):
    def test_liked_vs_hidden(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp)
            fit_scores.write_json(data / "fit" / "7.json", {"scores": {
                "a": {"score": 85}, "b": {"score": 70}, "c": {"score": 20}, "d": {"score": 55},
            }})
            fit_scores.write_json(data / "preferences" / "7.json", {"liked": ["a", "b"], "hidden": ["c", "d"]})
            with contextlib.redirect_stdout(io.StringIO()) as out:
                fit_scores.evaluate("7", data)
            self.assertIn("liked: 2 scored, median 77.5", out.getvalue())
            self.assertIn("hidden jobs scored below 40: 50%", out.getvalue())


if __name__ == "__main__":
    unittest.main()
