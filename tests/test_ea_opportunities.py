"""Tests for scrapers.ea_opportunities. Run: python3 -m unittest"""

import unittest
from unittest import mock

from scrapers import ea_opportunities


def opp(title, remote, types=("Full-time",)):
    # Shape the board's /api/opportunities served in Dec 2026.
    return {"title": title, "remote": remote, "location": "", "opportunityTypes": list(types),
            "organizations": [{"name": "Org", "link": "https://org.example"}]}


class FetchJobs(unittest.TestCase):
    def fetch(self, opportunities):
        with mock.patch.object(ea_opportunities, "_fetch_opportunities", return_value=opportunities):
            return [j["title"] for j in ea_opportunities.fetch_jobs()]

    def test_keeps_remote_jobs_of_any_region(self):
        titles = self.fetch([opp("worldwide", ["Worldwide"]), opp("us", ["USA"]),
                             opp("in person", None), opp("empty", [])])
        self.assertEqual(titles, ["worldwide", "us"])

    def test_drops_non_job_opportunities(self):
        titles = self.fetch([opp("job", ["Worldwide"], ["Part-time"]),
                             opp("course", ["Worldwide"], ["Course"])])
        self.assertEqual(titles, ["job"])

    def test_missing_remote_field_fails_loudly(self):
        old_format = {"title": "x", "locationFilter": ["Remote"], "opportunityTypes": ["Full-time"]}
        with self.assertRaises(RuntimeError):
            self.fetch([old_format])


if __name__ == "__main__":
    unittest.main()
