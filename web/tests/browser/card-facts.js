// The facts line under a card's organization, and "Closing soon" putting
// passed deadlines last. Built from made-up jobs, so the fixture's dates
// don't matter.
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const facts = (job) => [...(buildFactsRow(job)?.children ?? [])].map((s) => s.textContent);

const full = {
  job_type: "Full-time; Part-time",
  cause_area: "AI safety & policy; Biosecurity",
  experience: "Mid (5–9y); Senior (10y+); Junior (1–4y)",
  salary_min: "150000", salary_max: "350000", salary_currency: "USD", salary_period: "year",
  salary_range: "$150,000 - $350,000",
  europe: "yes",
  close_date: day(3),
};
const shown = facts(full);
check("type, first cause, levels in order", shown.slice(0, 3).join(" | ") === "Full-time / Part-time | AI safety & policy | Junior–Senior level", shown.join(" | "));
check("salary compact", shown[3] === "$150K–$350K/yr", shown[3]);
check("open to Europe", shown.includes("Open to Europe"));
const row = buildFactsRow(full);
check("deadline within a week is urgent", /^Closes in [23] days$/.test(row.lastChild.textContent) && row.lastChild.classList.contains("fact-urgent"), row.lastChild.outerHTML);

const entry = buildFactsRow({ experience: "Entry-level", salary_period: "unpaid", close_date: day(30), europe: "unclear" });
check("entry level marked good", entry.firstChild.textContent === "Entry level" && entry.firstChild.classList.contains("fact-good"));
check("unpaid", [...entry.children].some((s) => s.textContent === "Unpaid"));
check("unclear Europe not shown", ![...entry.children].some((s) => /Europe/.test(s.textContent)));
check("far deadline not urgent", !entry.lastChild.classList.contains("fact-urgent"), entry.lastChild.textContent);

check("hourly, single amount, other currency", formatSalaryShort({ salary_min: "55", salary_max: "55", salary_currency: "GBP", salary_period: "hour" }) === "£55/hr",
  formatSalaryShort({ salary_min: "55", salary_max: "55", salary_currency: "GBP", salary_period: "hour" }));
check("max only", formatSalaryShort({ salary_max: "90000", salary_currency: "EUR", salary_period: "year" }) === "up to €90K/yr");
check("no numbers, no salary", formatSalaryShort({ salary_range: "Competitive" }) === "");
check("nothing known, no row", buildFactsRow({}) === null);

const sorted = sortJobs([
  { id: "none" },
  { id: "past", close_date: day(-2) },
  { id: "later", close_date: day(10) },
  { id: "soon", close_date: day(1) },
], "closing_soon").map((j) => j.id);
check("closing soon: open deadlines first, passed with none", sorted.slice(0, 2).join(",") === "soon,later" && sorted.slice(2).sort().join(",") === "none,past", sorted.join(","));
