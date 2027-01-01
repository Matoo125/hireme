// Tracked applications: kept in view when the job is delisted, and never lost
// when a save fails.
await signIn("user");
const api = async (path, options = {}) => fetch(path, { ...options, headers: { Authorization: `Bearer ${TOKENS.user}` } });
const server = async () => { const r = await api("/api/applications"); return r.ok ? r.json() : {}; };
const choose = async (el, value) => { el.value = value; el.dispatchEvent(new Event("change")); await wait(100); };
const cards = () => [...document.querySelectorAll("#jobs article.job")];
await choose(layoutEl, "cards");

// First login with jobs already tracked in this browser: all of them go up.
const picked = jobs.slice(0, 8).map((j) => j.id);
for (const id of picked) applications.set(id, { status: "applied", notes: `note ${id}`, motivationLetter: "" });
await loadApplications();
let saved = await server();
check("every local application reaches the server", picked.every((id) => saved[id]?.notes === `note ${id}`), Object.keys(saved).length);
check("nothing left to send", Object.keys(loadUnsynced()).length === 0);

// The board takes one down.
const gone = jobs.find((j) => j.id === picked[0]);
jobs = jobs.filter((j) => j.id !== gone.id);
await loadApplications();
await choose(viewEl, "tracked");
const card = () => cards().find((c) => c.querySelector(".job-delisted"));
check("delisted job still shown", cards().length === 8 && card()?.querySelector(".job-title").textContent.includes(gone.title), cards().length);
check("with its link, organization and notes", card()?.querySelector(".job-title a")?.getAttribute("href") === gone.link
  && card().querySelector(".job-org").textContent === gone.organization_name
  && card().querySelector(".app-textarea").value === `note ${gone.id}`);
check("counted", viewEl.selectedOptions[0].textContent === "Tracked (8)", viewEl.selectedOptions[0].textContent);
await choose(card().querySelector(".app-status-select"), "interviewing");
await syncApplications();
saved = await server();
check("its status can still change, and it keeps its title", saved[gone.id].status === "interviewing" && saved[gone.id].job.title === gone.title);
await choose(layoutEl, "table");
await wait(500);
check("shown in the table too", rowOf(gone.id) >= 0);
await choose(layoutEl, "cards");
await choose(viewEl, "all");
check("not among all jobs", !card());

// A save that fails is reported, survives a reload of the server's copy, and is retried.
const realFetch = window.fetch;
window.fetch = (url, options) => options?.method === "PUT" && String(url).startsWith("/api/applications/")
  ? Promise.resolve(new Response("", { status: 500 })) : realFetch(url, options);
updateApplication(picked[1], "notes", "typed while it was down");
await syncApplications();
const status = document.getElementById("saveStatus");
check("failed save is shown", !status.hidden && status.textContent.includes("1 application change "), status.textContent);
await loadApplications();
check("and not overwritten by the server's copy", applications.get(picked[1]).notes === "typed while it was down");
window.fetch = realFetch;
await syncApplications();
saved = await server();
check("retry saves it", saved[picked[1]].notes === "typed while it was down" && status.hidden);

deleteApplication(picked[2]);
await syncApplications();
check("untracking reaches the server", !(picked[2] in (await server())));
