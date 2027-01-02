"""Tests for scrapers.dedupe's pages with several jobs, and ids. Run: python3 -m unittest"""

import json
import tempfile
import unittest
from pathlib import Path

from scrapers.dedupe import load_ids, merge_duplicates, save_ids, stable_id

PAGE = "https://org.com/careers"


def job(source, title, link, org="Org"):
    return {"source": source, "title": title, "link": link, "organization_name": org, "tags": ""}


class SeveralJobsOnAPage(unittest.TestCase):
    def titles(self, *jobs):
        return sorted(j["title"] for j in merge_duplicates(list(jobs)))

    def test_told_apart_by_query_or_fragment(self):
        for a, b in [("?ashby_jid=1&utm_source=x", "?ashby_jid=2&utm_source=x"), ("#cook", "#lawyer")]:
            self.assertEqual(self.titles(job("A", "Cook", PAGE + a), job("A", "Lawyer", PAGE + b)), ["Cook", "Lawyer"])

    def test_boards_still_match_on_the_same_link_with_other_tracking(self):
        merged = merge_duplicates([
            job("A", "Cook", PAGE + "?ashby_jid=1&utm_source=a"), job("A", "Lawyer", PAGE + "?ashby_jid=2"),
            job("B", "Cook, Kitchen", PAGE + "/?ashby_jid=1&ref=b"),
        ])
        self.assertEqual([(j["title"], j["source"]) for j in merged], [("Cook", "A; B"), ("Lawyer", "A")])

    def test_one_job_page_ignores_params(self):
        self.assertEqual(self.titles(job("A", "Cook", PAGE + "?rs=1"), job("B", "A cook", PAGE + "?rs=2")), ["Cook"])

    def test_tracking_alone_doesnt_split(self):
        self.assertEqual(self.titles(job("A", "Cook", PAGE + "?utm_source=1"), job("A", "Cook (again)", PAGE)), ["Cook"])


class Ids(unittest.TestCase):
    def ids(self, jobs, ids):
        return {j["title"]: j["id"] for j in merge_duplicates(jobs, ids)}

    def setUp(self):
        self.cook = job("A", "Cook", PAGE + "?ashby_jid=1")
        self.lawyer = job("A", "Lawyer", PAGE + "?ashby_jid=2")

    def test_shown_job_keeps_its_old_id_when_others_split_off(self):
        # What jobs.csv had before: only Lawyer shown, under the page's id.
        old = stable_id(self.lawyer)
        with tempfile.TemporaryDirectory() as d:
            previous = Path(d) / "scraped.json"
            previous.write_text(json.dumps([{**self.lawyer, "id": old}]))
            ids = load_ids(Path(d) / "ids.json", previous)
            now = self.ids([self.cook, self.lawyer], ids)
            self.assertEqual(now["Lawyer"], old)
            self.assertNotEqual(now["Cook"], old)
            save_ids(Path(d) / "ids.json", ids)
            # The next day, in another order, and with the page down to one job.
            again = load_ids(Path(d) / "ids.json", previous)
            self.assertEqual(self.ids([self.lawyer, self.cook], again), now)
            self.assertEqual(self.ids([self.cook], again), {"Cook": now["Cook"]})

    def test_new_opening_never_inherits_a_gone_jobs_id(self):
        ids = {}
        first = self.ids([self.cook], ids)["Cook"]
        self.assertNotEqual(self.ids([self.lawyer], ids)["Lawyer"], first)
        self.assertEqual(self.ids([self.cook], ids)["Cook"], first)

    def test_keeps_its_id_when_the_first_board_drops_it(self):
        ids = {}
        a, b = job("A", "Cook", "https://a.com/1"), job("B", "Cook", "https://b.com/1")
        first = self.ids([a, b], ids)
        self.assertEqual(self.ids([b], ids), first)

    def test_ids_are_unique(self):
        jobs = [self.cook, self.lawyer, job("A", "Cleaner", PAGE), job("B", "Driver", "", org="X")]
        ids = {}
        first = self.ids(jobs, ids)
        self.assertEqual(len(set(first.values())), 4)
        self.assertEqual(self.ids(jobs[::-1], ids), first)


if __name__ == "__main__":
    unittest.main()
