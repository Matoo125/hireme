// The profile page (#profile) holds the logged-in tools instead of the
// header; a get-started checklist sits above the jobs until it's done or
// hidden; "+ Add a job" opens the add form; a scoring run shows progress.
const shown = (id) => document.getElementById(id).offsetParent !== null;
const setup = document.getElementById("setupChecklist");
const count = () => document.getElementById("setupCount").textContent;
const step = (name) => setup.querySelector(`[data-step="${name}"]`);

layoutEl.value = "cards";
layoutEl.dispatchEvent(new Event("change"));
await wait(200);

location.hash = "#profile";
await wait(100);
check("logged out: #profile shows the jobs, not the profile", !shown("profile") && shown("jobs"));
check("logged out: no checklist, no profile link", setup.hidden && !shown("profileLink"));
location.hash = "";
await wait(100);

await signIn("user");
updateAuthUI();
for (let i = 0; i < 30 && setup.hidden; i++) await wait(100);
check("logged in: checklist above the jobs", shown("setupChecklist") && count() === "0 of 3 done", count());
check("tools no longer above the jobs", !shown("cvSection") && !shown("digestSection") && !shown("answersSection"));
check("add-a-job form closed behind its button", shown("addJobToggle") && !shown("addJobSection"));
document.getElementById("addJobToggle").click();
check("button opens the form", shown("addJobSection") && document.getElementById("addJobToggle").getAttribute("aria-expanded") === "true");

const first = jobsEl.querySelector("article.job").dataset.id;
toggleLiked(first);
await wait(100);
check("liking a job ticks a step", step("shortlist").classList.contains("done") && count() === "1 of 3 done", count());

step("alerts").querySelector("a").click();
await wait(300);
check("checklist link opens the profile", document.body.classList.contains("profile-view") && shown("profile") && !shown("jobs"));
check("profile has the tools", shown("cvSection") && shown("digestSection") && shown("feedSection") && shown("pageSection") && shown("answersSection"));
check("scrolled to the step's group", Math.abs(document.getElementById("profileAlerts").getBoundingClientRect().top) < 40,
  document.getElementById("profileAlerts").getBoundingClientRect().top);
const selected = selectedJobId;
document.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
check("job keys off on the profile", selectedJobId === selected);

showFitScoring(true, 12);
check("scoring progress in the profile", /12 done so far/.test(document.getElementById("cvFitStatus").textContent));
check("and in the checklist", /scoring jobs now/.test(step("cv").textContent));
showFitScoring(false, 0);
check("progress gone when done", document.getElementById("cvFitStatus").hidden);

document.querySelector(".profile-back").click();
await wait(200);
check("back to jobs", !document.body.classList.contains("profile-view") && shown("jobs") && location.hash === "");

document.getElementById("setupHide").click();
render();
check("hidden checklist stays hidden", setup.hidden);
localStorage.removeItem("hireme.setupHidden");

logout();
await wait(100);
check("logging out leaves the profile", !shown("profile") && setup.hidden && !shown("addJobToggle"));
