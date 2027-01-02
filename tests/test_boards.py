"""Tests for scrapers.boards. Run: python3 -m unittest"""

import tempfile
import unittest

from scrapers.boards import MAX_AGE_DAYS, fetch_board

JOBS = [{"title": "Cook", "close_date": ""}, {"title": "Driver", "close_date": "2026-10-20"}]


def broken():
    raise RuntimeError("page format changed?")


class FetchBoard(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name

    def fetch(self, fetch, today, name="EA Opportunities Board"):
        return fetch_board(name, fetch, self.dir, today)

    def test_good_scrape(self):
        self.assertEqual(self.fetch(lambda: JOBS, "2026-10-16"), (JOBS, None))

    def test_failed_board_keeps_its_last_jobs_and_is_reported(self):
        self.fetch(lambda: JOBS, "2026-10-16")
        for fetch, said in [(broken, "page format changed?"), (lambda: [], "returned 0 jobs")]:
            jobs, problem = self.fetch(fetch, "2026-10-17")
            self.assertEqual(jobs, JOBS)
            self.assertIn(said, problem)
            self.assertIn("2 jobs from 2026-10-16", problem)

    def test_jobs_past_their_deadline_are_dropped(self):
        self.fetch(lambda: JOBS, "2026-10-16")
        self.assertEqual(self.fetch(broken, "2026-10-21")[0], JOBS[:1])

    def test_kept_jobs_run_out(self):
        self.fetch(lambda: JOBS[:1], "2026-10-01")
        self.assertEqual(len(self.fetch(broken, f"2026-10-{1 + MAX_AGE_DAYS}")[0]), 1)
        self.assertEqual(self.fetch(broken, f"2026-10-{2 + MAX_AGE_DAYS}")[0], [])

    def test_nothing_kept(self):
        jobs, problem = self.fetch(broken, "2026-10-16", name="New board")
        self.assertEqual(jobs, [])
        self.assertTrue(problem.startswith("New board: raised"))


if __name__ == "__main__":
    unittest.main()
