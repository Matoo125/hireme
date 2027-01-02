// ── Auth ─────────────────────────────────────────────────────────────────────

const AUTH_URL = "https://api.altfresh.sk";
const TOKEN_KEY = "hireme.token";
const USER_KEY = "hireme.user";

let cachedJwt = null;
let jwtExpiresAt = 0;

function getSessionToken() {
  return localStorage.getItem(TOKEN_KEY);
}

function getUser() {
  return localStorage.getItem(USER_KEY);
}

function isLoggedIn() {
  return Boolean(getSessionToken());
}

async function getJwt() {
  if (cachedJwt && Date.now() < jwtExpiresAt) return cachedJwt;
  const token = getSessionToken();
  if (!token) throw new Error("Not logged in");
  const res = await fetch(`${AUTH_URL}/auth/token`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error("Session expired");
  const data = await res.json();
  cachedJwt = data.token;
  jwtExpiresAt = Date.now() + 14 * 60 * 1000;
  return cachedJwt;
}

// The auth server sends you back to the bare origin, so the search (filters
// in the URL) is kept here across the round trip.
const RETURN_KEY = "jobBoard.returnTo";
// Set on the load that completes a login: loadPreferences then merges this
// browser's likes and hides into the account's instead of replacing them.
let justLoggedIn = false;

// What this browser holds of the account it was last logged in to, and whose
// that is. Logging in merges it into the account, so on a shared computer one
// person's must never be there when the next one logs in: signing out removes
// it, and so does a login by someone else after a session ran out.
const OWNER_KEY = "hireme.dataOwner";
const ACCOUNT_DATA_KEYS = ["jobBoard.applications", "jobBoard.liked", "jobBoard.hidden"];

function forgetAccountData() {
  for (const key of [...ACCOUNT_DATA_KEYS, OWNER_KEY]) localStorage.removeItem(key);
}

/** Before the saved likes and applications are read, further down. */
function checkDataOwner() {
  const user = getUser();
  if (!isLoggedIn() || !user) return;
  const owner = localStorage.getItem(OWNER_KEY);
  if (owner && owner !== user) forgetAccountData();
  localStorage.setItem(OWNER_KEY, user);
}

function handleAuthCallback() {
  const hash = window.location.hash;
  if (!hash.includes("token=")) return;
  const params = new URLSearchParams(hash.slice(1));
  const token = params.get("token");
  const user = params.get("user");
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
    if (user) localStorage.setItem(USER_KEY, user);
    justLoggedIn = true;
    let search = window.location.search;
    try {
      search = sessionStorage.getItem(RETURN_KEY) ?? search;
      sessionStorage.removeItem(RETURN_KEY);
    } catch {}
    // Clear the fragment without triggering a reload
    history.replaceState(null, "", window.location.pathname + search);
  }
}

function login() {
  location.hash = "login";
}

// ── Login page (#login) ──────────────────────────────────────────────────────
// Hireme's own form, against the shared account server (the same calls as
// @altfresh/auth-client). The session token comes back in `set-auth-token`.

class AuthError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function authCall(path, body) {
  let res;
  try {
    res = await fetch(`${AUTH_URL}/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthError(0, "NETWORK", t("login.err.network"));
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new AuthError(res.status, data?.code, data?.message || `HTTP ${res.status}`);
  return { token: res.headers.get("set-auth-token"), data };
}

const LOGIN_MODES = ["login", "register", "forgot", "reset"];
let loginMode = "login";
// From an emailed reset link (/?reset=1&token=…), kept until the new password is sent.
let resetToken = null;
let loginModePreset = false;

function loginEl(name) {
  return document.getElementById("loginForm").elements[name];
}

function setLoginMessage(kind, text) {
  const error = document.getElementById("loginError");
  const notice = document.getElementById("loginNotice");
  error.hidden = kind !== "error";
  notice.hidden = kind !== "notice";
  if (kind === "error") error.textContent = text;
  if (kind === "notice") notice.textContent = text;
}

function setLoginMode(mode, { keepMessage = false } = {}) {
  loginMode = mode;
  const section = document.getElementById("login");
  section.dataset.mode = mode;
  for (const el of section.querySelectorAll("[data-mode]")) {
    el.hidden = !el.dataset.mode.split(" ").includes(mode);
  }
  // Keyed, so a language switch redraws them for this mode.
  section.querySelector(".login-title").dataset.i18n = `login.title.${mode}`;
  section.querySelector(".login-help").dataset.i18n = `login.help.${mode}`;
  document.getElementById("loginSubmit").dataset.i18n = `login.submit.${mode}`;
  document.getElementById("loginPasswordLabel").dataset.i18n = mode === "reset" ? "login.newPassword" : "login.password";
  for (const el of section.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  loginEl("password").autocomplete = mode === "login" ? "current-password" : "new-password";
  if (!keepMessage) setLoginMessage(null);
}

function focusLoginField() {
  const first = [...document.querySelectorAll("#loginForm .login-field")].find((el) => !el.hidden);
  first?.querySelector("input")?.focus({ preventScroll: true });
}

// Accounts made here get a username from the email (the shared server wants
// one, and it's what altfresh.sk logs in with): letters, digits, . _ - only.
function usernameFromEmail(email, attempt) {
  let base = email.split("@")[0].toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 24);
  if (base.length < 3) base = `user${base}`;
  return attempt ? `${base}${Math.floor(100 + Math.random() * 900)}` : base;
}

function loginErrorText(err) {
  if (err.code === "NETWORK") return err.message;
  if (err.status === 429) return t("login.err.tooMany");
  if (loginMode === "login" && (err.status === 401 || err.status === 400)) return t("login.err.wrong");
  if (/EXISTS/i.test(err.code || "")) return t("login.err.exists");
  if (/PASSWORD_TOO_SHORT/i.test(err.code || "")) return t("login.err.short");
  if (/INVALID_EMAIL/i.test(err.code || "")) return t("login.err.email");
  if (loginMode === "reset" && /TOKEN/i.test(err.code || "")) return t("login.err.resetLink");
  return t("login.err.other", { msg: err.message });
}

// Signed in: keep the token and reload through the same path the old
// redirect used, so liked and hidden jobs are merged into the account.
function finishLogin(token, user) {
  const name = user?.name || user?.displayUsername || user?.username || "";
  try {
    sessionStorage.setItem(RETURN_KEY, location.search);
  } catch {}
  history.replaceState(null, "", `${location.pathname}${location.search}#token=${encodeURIComponent(token)}&user=${encodeURIComponent(name)}`);
  loginReload();
}

// Replaced in tests, which can't reload.
let loginReload = () => location.reload();

async function submitLogin() {
  const value = (name) => loginEl(name).value.trim();
  const password = loginEl("password").value;
  const emailOk = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  if (loginMode === "login") {
    const id = value("identifier");
    if (!id || !password) throw new AuthError(0, "LOCAL", t("login.err.missing"));
    // Usernames may contain "@" (old accounts), so an email that fails is tried as one.
    let result;
    try {
      result = id.includes("@")
        ? await authCall("/sign-in/email", { email: id, password })
        : await authCall("/sign-in/username", { username: id, password });
    } catch (err) {
      if (!id.includes("@") || err.status !== 401) throw err;
      result = await authCall("/sign-in/username", { username: id, password });
    }
    finishLogin(result.token, result.data?.user);
  } else if (loginMode === "register") {
    const name = value("name");
    const email = value("email");
    if (!name || !email || !password) throw new AuthError(0, "LOCAL", t("login.err.missing"));
    if (!emailOk(email)) throw new AuthError(0, "LOCAL", t("login.err.email"));
    if (password.length < 8) throw new AuthError(0, "LOCAL", t("login.err.short"));
    for (let attempt = 0; ; attempt++) {
      try {
        const username = usernameFromEmail(email, attempt);
        const { token, data } = await authCall("/sign-up/email", {
          name, email, password, username, callbackURL: `${location.origin}/`,
        });
        if (!token) throw new AuthError(0, "NO_TOKEN", "no session token");
        finishLogin(token, data?.user ?? { name });
        return;
      } catch (err) {
        if (!/USERNAME/i.test(err.code || "") || attempt >= 3) throw err;
      }
    }
  } else if (loginMode === "forgot") {
    const email = value("email");
    if (!emailOk(email)) throw new AuthError(0, "LOCAL", t("login.err.email"));
    await authCall("/request-password-reset", { email, redirectTo: `${location.origin}/?reset=1` });
    // The same answer whether or not the address has an account.
    setLoginMode("login");
    loginEl("identifier").value = email;
    setLoginMessage("notice", t("login.sent"));
  } else {
    if (!resetToken) throw new AuthError(0, "LOCAL", t("login.err.resetLink"));
    if (password.length < 8) throw new AuthError(0, "LOCAL", t("login.err.short"));
    await authCall("/reset-password", { token: resetToken, newPassword: password });
    resetToken = null;
    loginEl("password").value = "";
    setLoginMode("login");
    setLoginMessage("notice", t("login.resetDone"));
  }
}

document.getElementById("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = document.getElementById("loginSubmit");
  if (button.disabled) return;
  setLoginMessage(null);
  button.disabled = true;
  button.textContent = t("login.working");
  try {
    await submitLogin();
  } catch (err) {
    setLoginMessage("error", err.code === "LOCAL" ? err.message : loginErrorText(err));
  } finally {
    button.disabled = false;
    button.textContent = t(button.dataset.i18n);
  }
});

for (const button of document.querySelectorAll("#login [data-goto]")) {
  button.addEventListener("click", () => {
    // Carry a typed email across, so it needn't be typed twice.
    const typed = loginEl("email").value || (loginEl("identifier").value.includes("@") ? loginEl("identifier").value : "");
    setLoginMode(button.dataset.goto);
    if (typed && !loginEl("email").value) loginEl("email").value = typed;
    focusLoginField();
  });
}

/** Landing from an emailed reset link: /?reset=1&token=… (or &error=… if it was bad). */
function handleResetLink() {
  const params = new URLSearchParams(location.search);
  if (!params.has("reset")) return;
  const token = params.get("token");
  params.delete("reset");
  params.delete("token");
  params.delete("error");
  const search = params.toString();
  history.replaceState(null, "", `${location.pathname}${search ? `?${search}` : ""}#login`);
  loginModePreset = true;
  if (token) {
    resetToken = token;
    setLoginMode("reset");
  } else {
    setLoginMode("forgot");
    setLoginMessage("error", t("login.err.resetLink"));
  }
}

/** The Logout button: save what's unsaved, then leave nothing of the account here.
 *  Changes that can't be saved stay under the account's own name until it logs in again. */
async function signOut() {
  const button = document.getElementById("logoutBtn");
  button.disabled = true;
  try {
    closeLiveFields();
    if (Object.keys(loadUnsynced()).length) {
      await Promise.race([syncApplications(), new Promise((resolve) => setTimeout(resolve, 5000))]);
    }
  } finally {
    button.disabled = false;
  }
  logout();
  applications.clear();
  likedJobs.clear();
  hiddenJobs.clear();
  forgetAccountData();
  jobs = jobs.filter((j) => j.source !== "custom");
  render();
}

/** End the session. Also when it ran out, which keeps this browser's copy of the data. */
function logout() {
  const token = getSessionToken();
  if (token) {
    fetch(`${AUTH_URL}/auth/sign-out`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  isAdmin = false;
  fitScores.clear();
  fitSortOption.hidden = true;
  if (sortEl.value === "fit_desc") sortEl.value = "posted_desc";
  cachedJwt = null;
  jwtExpiresAt = 0;
  clearTimeout(syncRetry);
  document.getElementById("saveStatus").hidden = true;
  updateAuthUI();
}

function updateAuthUI() {
  const loginBtn = document.getElementById("loginBtn");
  const userInfo = document.getElementById("userInfo");
  const userName = document.getElementById("userName");
  const cvSection = document.getElementById("cvSection");
  const pageSection = document.getElementById("pageSection");
  const addJobSection = document.getElementById("addJobSection");
  const feedSection = document.getElementById("feedSection");
  const digestSection = document.getElementById("digestSection");

  document.body.classList.toggle("logged-in", isLoggedIn());
  if (isLoggedIn()) {
    const nudge = document.getElementById("loginNudge");
    if (nudge) nudge.hidden = true;
    loginBtn.hidden = true;
    userInfo.hidden = false;
    userName.textContent = getUser() || "User";
    cvSection.hidden = false;
    document.getElementById("answersSection").hidden = false;
    loadSavedAnswers();
    pageSection.hidden = false;
    feedSection.hidden = false;
    digestSection.hidden = false;
    document.getElementById("addJobToggle").hidden = false;
    loadCvInfo();
    loadPageInfo();
    loadContactInfo();
    loadFeedInfo();
    loadDigestInfo();
  } else {
    loginBtn.hidden = false;
    userInfo.hidden = true;
    cvSection.hidden = true;
    document.getElementById("answersSection").hidden = true;
    clearSavedAnswers();
    pageSection.hidden = true;
    feedSection.hidden = true;
    digestSection.hidden = true;
    addJobSection.hidden = true;
    document.getElementById("addJobToggle").hidden = true;
    setupState.cv = null;
    setupState.digest = setupState.feed = false;
  }
  showRoute();
  renderSetup();
}

// ── CV ───────────────────────────────────────────────────────────────────────

async function loadCvInfo() {
  const cvInfo = document.getElementById("cvInfo");
  const cvFilename = document.getElementById("cvFilename");
  const cvDate = document.getElementById("cvDate");
  const cvStatus = document.getElementById("cvStatus");

  try {
    const jwt = await getJwt();
    const res = await fetch("/api/cv", {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    if (res.status === 404) {
      cvInfo.hidden = true;
      document.getElementById("cvAdvice").hidden = true;
      setupState.cv = false;
      renderSetup();
      return;
    }
    if (!res.ok) throw new Error("Failed to load CV info");
    const meta = await res.json();
    cvFilename.textContent = meta.filename;
    cvDate.textContent = t("cv.uploaded", { date: new Date(meta.uploadedAt).toLocaleDateString(locale()) });
    cvInfo.hidden = false;
    setupState.cv = true;
    renderSetup();
    loadAdvice();
  } catch (err) {
    cvInfo.hidden = true;
    if (err.message === "Session expired") {
      logout();
    }
  }
}

async function uploadCv() {
  const fileInput = document.getElementById("cvFile");
  const cvStatus = document.getElementById("cvStatus");
  const file = fileInput.files[0];
  if (!file) return;

  cvStatus.hidden = false;
  cvStatus.textContent = t("cv.uploading");
  cvStatus.className = "cv-status";

  try {
    const jwt = await getJwt();
    const res = await fetch(`/api/cv?filename=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/pdf",
      },
      body: file,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Upload failed");
    }
    const { scoringNow = true } = await res.json().catch(() => ({}));
    cvStatus.textContent = t(scoringNow ? "cv.done" : "cv.doneScoredLater");
    fileInput.value = "";
    document.getElementById("cvUploadBtn").disabled = true;
    setTimeout(() => { cvStatus.hidden = true; }, scoringNow ? 2500 : 15000);
    await loadCvInfo();
    loadFit();
    loadPageInfo();
  } catch (err) {
    cvStatus.textContent = err.message;
    cvStatus.className = "cv-status cv-status--error";
  }
}

async function downloadCv(e) {
  e.preventDefault();
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/cv/file", {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    if (!res.ok) throw new Error("Download failed");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const disposition = res.headers.get("Content-Disposition");
    const match = disposition?.match(/filename="(.+)"/);
    a.download = match ? match[1] : "cv.pdf";
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    alert(err.message);
  }
}

async function deleteCv() {
  if (!confirm(t("cv.confirmDelete"))) return;
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/cv", {
      method: "DELETE",
      headers: { Authorization: `Bearer ${jwt}` },
    });
    if (!res.ok) throw new Error("Delete failed");
    document.getElementById("cvInfo").hidden = true;
    document.getElementById("cvAdvice").hidden = true;
    setupState.cv = false;
    fitScores.clear();
    fitSortOption.hidden = true;
    if (sortEl.value === "fit_desc") sortEl.value = "posted_desc";
    showFitScoring(false, 0);
    render();
    loadPageInfo();
  } catch (err) {
    alert(err.message);
  }
}

// ── CV advice ────────────────────────────────────────────────────────────────
// Suggestions for the CV, from comparing it with the jobs the user likes,
// tracks or fits best. Made in the background on request; the user edits the PDF.

let advicePolls = 0;

// ── Saved answers ───────────────────────────────────────────────────────────
// Answers to common application questions (GET/PUT /api/answers), edited in
// the sidebar. A changed field saves the whole list. With none saved yet, the
// server's starter questions are shown, unanswered.
let savedAnswers = [];
// Editing waits for a successful load: saving sends the whole list, so a
// list that failed to load would overwrite what's stored.
let savedAnswersLoaded = false;
const answersSectionEl = document.getElementById("answersSection");

function setAnswersStatus(text) {
  const status = answersSectionEl.querySelector(".answers-status");
  status.hidden = !text;
  status.textContent = text;
}

async function loadSavedAnswers() {
  savedAnswersLoaded = false;
  answersSectionEl.querySelector(".answers-add").disabled = true;
  try {
    const res = await fetch("/api/answers", { headers: { Authorization: `Bearer ${await getJwt()}` } });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    savedAnswers = data.answers.length ? data.answers : data.starters.map((question) => ({ question, answer: "" }));
    savedAnswersLoaded = true;
    answersSectionEl.querySelector(".answers-add").disabled = false;
    setAnswersStatus("");
  } catch {
    savedAnswers = [];
    setAnswersStatus(t("answers.loadFailed"));
  }
  renderSavedAnswers();
}

function clearSavedAnswers() {
  savedAnswers = [];
  savedAnswersLoaded = false;
  renderSavedAnswers();
}

// One save at a time: a change made while one is in flight is sent after it,
// with the list as it is then, so an earlier save can't land last.
let answersSaving = null;
let answersSaveAgain = false;

function saveSavedAnswers() {
  if (!savedAnswersLoaded) return;
  if (answersSaving) {
    answersSaveAgain = true;
    return;
  }
  answersSaving = putSavedAnswers().finally(() => {
    answersSaving = null;
    if (answersSaveAgain) {
      answersSaveAgain = false;
      saveSavedAnswers();
    }
  });
}

async function putSavedAnswers() {
  const status = answersSectionEl.querySelector(".answers-status");
  // A question just added and not written yet isn't sent.
  const answers = savedAnswers.filter((a) => a.question.trim());
  try {
    const res = await fetch("/api/answers", {
      method: "PUT",
      headers: { Authorization: `Bearer ${await getJwt()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ answers }),
    });
    const data = await res.json();
    status.hidden = res.ok;
    status.textContent = res.ok ? "" : data.error || t("answers.saveFailed");
  } catch {
    status.hidden = false;
    status.textContent = t("answers.saveFailed");
  }
}

function renderSavedAnswers() {
  const list = document.getElementById("answersList");
  list.replaceChildren(...savedAnswers.map((entry, i) => {
    const row = el("div", "answer-entry");
    const question = el("input", "input answer-question");
    question.value = entry.question;
    question.setAttribute("aria-label", t("answers.question"));
    question.placeholder = t("answers.question");
    const answer = el("textarea", "input answer-text");
    answer.value = entry.answer;
    answer.rows = 2;
    answer.setAttribute("aria-label", t("answers.answerAria", { q: entry.question || t("answers.newQuestion") }));
    answer.placeholder = t("answers.notAnswered");
    const note = el("span", "answer-note", entry.answer ? "" : t("answers.notAnswered"));
    // Either field's change takes both: a question typed but not yet
    // blurred still goes with its answer.
    const changed = () => {
      entry.question = question.value;
      entry.answer = answer.value;
      note.textContent = answer.value.trim() ? "" : t("answers.notAnswered");
      saveSavedAnswers();
    };
    question.addEventListener("change", changed);
    answer.addEventListener("change", changed);
    const remove = el("button", "btn btn--link btn--danger answer-remove", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", t("answers.remove", { q: entry.question || t("answers.thisQuestion") }));
    remove.addEventListener("click", () => {
      savedAnswers.splice(i, 1);
      renderSavedAnswers();
      saveSavedAnswers();
    });
    const head = el("div", "answer-head");
    head.append(question, remove);
    row.append(head, answer, note);
    return row;
  }));
}

answersSectionEl.querySelector(".answers-add").addEventListener("click", () => {
  savedAnswers.push({ question: "", answer: "" });
  renderSavedAnswers();
  document.querySelector("#answersList .answer-entry:last-child .answer-question").focus();
});

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function showAdvice(data) {
  const box = document.getElementById("cvAdvice");
  const btn = document.getElementById("cvAdviceBtn");
  const info = document.getElementById("cvAdviceInfo");
  const body = document.getElementById("cvAdviceBody");

  box.hidden = data.status === "no-cv";
  if (box.hidden) return;
  const generating = data.status === "generating";
  btn.disabled = generating;
  btn.textContent = data.advice ? t("cv.adviceAgain") : t("cv.advice");

  info.className = data.error ? "cv-status cv-status--error" : "cv-status";
  info.textContent = data.error
    ?? (generating ? t("cv.adviceGenerating")
      : data.status === "stale" ? t("cv.adviceStale")
      : data.generatedAt ? t("cv.adviceDate", { date: new Date(data.generatedAt).toLocaleDateString(locale()) }) : "");
  info.hidden = !info.textContent;

  body.replaceChildren();
  body.hidden = !data.advice;
  if (data.advice) {
    const { summary, keep, suggestions } = data.advice;
    body.append(el("p", "cv-advice-summary", summary));
    if (suggestions.length) {
      body.append(el("h4", "", t("cv.adviceChange")));
      const list = el("ol");
      for (const s of suggestions) {
        const item = el("li");
        const head = el("strong", "", s.title);
        item.append(head);
        if (s.where) item.append(" ", el("span", "cv-advice-where", `(${s.where})`));
        item.append(el("p", "", s.change), el("p", "cv-advice-why", s.why));
        const titles = s.job_ids.map((id) => data.jobTitles[id]).filter(Boolean);
        if (titles.length) item.append(el("div", "cv-advice-jobs", t("cv.adviceHelps", { titles: titles.join("; ") })));
        list.append(item);
      }
      body.append(list);
    }
    if (keep.length) {
      body.append(el("h4", "", t("cv.adviceKeep")));
      const list = el("ul");
      for (const k of keep) list.append(el("li", "", k));
      body.append(list);
    }
  }

  if (generating) {
    if (advicePolls++ < 60) setTimeout(loadAdvice, 3000);
  } else {
    advicePolls = 0;
  }
}

async function loadAdvice() {
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/cv/advice", { headers: { Authorization: `Bearer ${jwt}` } });
    if (!res.ok) throw new Error("Failed to load suggestions");
    showAdvice(await res.json());
  } catch (err) {
    if (err.message === "Session expired") logout();
  }
}

async function requestAdvice() {
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/cv/advice", { method: "POST", headers: { Authorization: `Bearer ${jwt}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't start");
    advicePolls = 0;
    showAdvice(data);
  } catch (err) {
    if (err.message === "Session expired") return logout();
    const info = document.getElementById("cvAdviceInfo");
    info.hidden = false;
    info.textContent = err.message;
    info.className = "cv-status cv-status--error";
  }
}

// ── Portfolio page ───────────────────────────────────────────────────────────

const PAGE_STATUS_KEYS = { off: "page.off", "no-cv": "page.noCv", generating: "page.generating", pending: "page.pending" };

let pagePolls = 0;
let pageEdited = false;

function showPage(page) {
  const pageEnabled = document.getElementById("pageEnabled");
  const pageSlug = document.getElementById("pageSlug");
  const pageInfo = document.getElementById("pageInfo");

  pageEnabled.checked = page.enabled;
  document.getElementById("pageOpenToWork").checked = page.openToWork;
  if (!pageSlug.matches(":focus")) pageSlug.value = page.slug;
  pageInfo.className = page.error ? "cv-status cv-status--error" : "cv-status";
  pageInfo.hidden = false;
  const live = () => {
    const link = document.createElement("a");
    link.href = page.url;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = page.url;
    return link;
  };
  if (page.error && page.status !== "generating") {
    pageInfo.textContent = page.error;
  } else if (page.status === "review") {
    pageInfo.textContent = t(page.live ? "page.reviewLive" : "page.review");
  } else if (page.status === "ready") {
    pageInfo.replaceChildren(t("page.live"), live(), page.edited ? t("page.liveEdited") : "");
  } else if (page.status === "outdated") {
    pageInfo.replaceChildren(t("page.live"), live(), t("page.outdated"));
  } else {
    pageInfo.textContent = PAGE_STATUS_KEYS[page.status] ? t(PAGE_STATUS_KEYS[page.status]) : "";
  }

  if (page.status === "review") loadPagePreview();
  else hidePagePreview();

  // Edit and remake once there's content; not while it's being made.
  pageEdited = page.edited;
  const editable = page.hasContent && page.enabled && page.status !== "generating";
  document.getElementById("pageActions").hidden = !editable;
  if (!editable) document.getElementById("pageEditor").hidden = true;

  // The page is made in the background: check back until it's done (5 minutes at most).
  if ((page.status === "generating" || page.status === "pending") && !page.error) {
    if (pagePolls++ < 100) setTimeout(loadPageInfo, 3000);
  } else {
    pagePolls = 0;
  }
}

function showPageError(message) {
  const pageInfo = document.getElementById("pageInfo");
  pageInfo.hidden = false;
  pageInfo.textContent = message;
  pageInfo.className = "cv-status cv-status--error";
}

// Which draft the preview shows. Publishing names it, so a newer one can't go out unseen.
let previewedDraft = null;
let previewLoads = 0;

function hidePagePreview() {
  previewLoads++; // drop one still loading
  previewedDraft = null;
  document.getElementById("pagePreview").hidden = true;
}

async function loadPagePreview() {
  const load = ++previewLoads;
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/page/preview", { headers: { Authorization: `Bearer ${jwt}` } });
    const data = await res.json().catch(() => ({}));
    if (load !== previewLoads) return;
    if (!res.ok) throw new Error(data.error || "Couldn't load the preview");
    if (data.draft !== previewedDraft) document.getElementById("pagePreviewFrame").srcdoc = data.html;
    previewedDraft = data.draft;
    document.getElementById("pagePreview").hidden = false;
  } catch (err) {
    if (load !== previewLoads) return;
    hidePagePreview();
    if (err.message === "Session expired") return logout();
    showPageError(err.message);
  }
}

async function publishPage() {
  const button = document.getElementById("pagePublish");
  button.disabled = true;
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/page/publish", {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({ draft: previewedDraft }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Publishing failed");
    showPage(data);
  } catch (err) {
    if (err.message === "Session expired") return logout();
    await loadPageInfo();
    showPageError(err.message);
  } finally {
    button.disabled = false;
  }
}

const CONTACT_STATUSES = ["off", "pending", "on"];

function showContact(contact, error) {
  const info = document.getElementById("contactInfo");
  const email = document.getElementById("contactEmail");
  if (contact) {
    if (!email.matches(":focus")) email.value = contact.email;
    document.getElementById("contactOff").hidden = contact.status === "off";
    if (!contact.available) error = t("contact.unavailable");
  }
  info.className = error ? "cv-status cv-status--error" : "cv-status";
  info.textContent = error || (CONTACT_STATUSES.includes(contact?.status) ? t(`contact.${contact.status}`) : "");
}

async function contactRequest(method, body) {
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/page/contact", {
      method,
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong");
    showContact(data);
  } catch (err) {
    if (err.message === "Session expired") logout();
    else showContact(null, err.message);
  }
}

function loadContactInfo() {
  contactRequest("GET");
}

async function loadPageInfo() {
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/page", {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    if (!res.ok) throw new Error("Failed to load your page");
    showPage(await res.json());
  } catch (err) {
    if (err.message === "Session expired") logout();
  }
}

async function savePage(e) {
  e?.preventDefault();
  const pageEnabled = document.getElementById("pageEnabled");
  const pageSlug = document.getElementById("pageSlug");
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/page", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        enabled: pageEnabled.checked,
        // Turning the page off sends no address, so a bad one in the box can't stop it.
        ...(e?.type === "change" && !pageEnabled.checked ? {} : { slug: pageSlug.value.trim() }),
        openToWork: document.getElementById("pageOpenToWork").checked,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Save failed");
    pagePolls = 0;
    showPage(data);
  } catch (err) {
    // Show what the server has, then say why the change didn't go through.
    await loadPageInfo();
    showPageError(err.message);
  }
}

// ── Page editor ──────────────────────────────────────────────────────────────
// The page's content as fields. Saving makes a draft to publish, and makes the
// content the user's own: a new CV no
// longer changes it until they choose "Remake from CV".

const PAGE_LISTS = [
  { key: "experience", title: "Experience", add: "Add a role", fields: [
    ["title", "Title"], ["organization", "Organization"], ["period", "Period"], ["location", "Location"],
    ["bullets", "Points, one per line", "lines"]] },
  { key: "projects", title: "Projects", add: "Add a project", fields: [
    ["title", "Title"], ["url", "Link (https://…)"], ["description", "Description", "long"]] },
  { key: "education", title: "Education", add: "Add a school", columns: 3, fields: [
    ["school", "School"], ["degree", "Degree"], ["period", "Period"]] },
  { key: "links", title: "Links", add: "Add a link", fields: [
    ["label", "Label"], ["url", "Address (https://…)"]] },
];

let pageLanguage = "";

function editorField(field, label, value, kind) {
  const wrap = el("label", kind ? "page-editor-field page-editor-field--wide" : "page-editor-field");
  wrap.append(el("span", "", label));
  const input = document.createElement(kind ? "textarea" : "input");
  input.className = "input";
  if (!kind) input.type = "text";
  input.value = kind === "lines" ? (value ?? []).join("\n") : (value ?? "");
  if (kind) input.rows = Math.min(10, Math.max(kind === "long" ? 4 : 3, input.value.split("\n").length + 1));
  input.dataset.field = field;
  input.dataset.kind = kind ?? "";
  wrap.append(input);
  return wrap;
}

function editorItem(list, item) {
  const box = el("div", "page-editor-item");
  for (const [field, label, kind] of list.fields) box.append(editorField(field, label, item[field], kind));
  const tools = el("div", "page-editor-tools");
  const up = el("button", "btn btn--link page-editor-up", "Move up");
  up.type = "button";
  up.addEventListener("click", () => box.previousElementSibling && box.parentNode.insertBefore(box, box.previousElementSibling));
  const remove = el("button", "btn btn--link btn--danger", "Remove");
  remove.type = "button";
  remove.addEventListener("click", () => box.remove());
  tools.append(up, remove);
  box.append(tools);
  return box;
}

function fillEditor(content) {
  pageLanguage = content.language ?? "";
  const fields = document.getElementById("pageEditorFields");
  const basics = el("div", "page-editor-basics");
  basics.append(
    editorField("name", "Name", content.name),
    editorField("headline", "Headline", content.headline),
    editorField("summary", "Summary", content.summary, "long"),
    editorField("skills", "Skills, one per line", content.skills, "lines"),
  );
  fields.replaceChildren(basics);
  for (const list of PAGE_LISTS) {
    const items = el("div", "page-editor-list");
    items.dataset.list = list.key;
    items.style.setProperty("--columns", list.columns ?? 2);
    for (const item of content[list.key] ?? []) items.append(editorItem(list, item));
    const add = el("button", "btn btn--link", list.add);
    add.type = "button";
    add.addEventListener("click", () => items.append(editorItem(list, {})));
    fields.append(el("h4", "", list.title), items, add);
  }
}

function readEditor() {
  const value = (input) => (input.dataset.kind === "lines" ? input.value.split("\n") : input.value);
  const fieldsOf = (node) => Object.fromEntries(
    [...node.querySelectorAll("[data-field]")].map((input) => [input.dataset.field, value(input)]));
  const content = { language: pageLanguage, ...fieldsOf(document.querySelector("#pageEditorFields .page-editor-basics")) };
  for (const list of PAGE_LISTS) {
    content[list.key] = [...document.querySelectorAll(`[data-list="${list.key}"] > .page-editor-item`)].map(fieldsOf);
  }
  return content;
}

function showEditorInfo(message, error = false) {
  const info = document.getElementById("pageEditorInfo");
  info.hidden = !message;
  info.textContent = message;
  info.className = error ? "cv-status cv-status--error" : "cv-status";
}

async function openPageEditor() {
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/page/content", { headers: { Authorization: `Bearer ${jwt}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't load your page");
    fillEditor(data.content);
    showEditorInfo("");
    document.getElementById("pageEditor").hidden = false;
  } catch (err) {
    if (err.message === "Session expired") return logout();
    showPageError(err.message);
  }
}

async function savePageContent(e) {
  e.preventDefault();
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/page/content", {
      method: "PUT",
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({ content: readEditor() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Save failed");
    document.getElementById("pageEditor").hidden = true;
    showPage(data);
  } catch (err) {
    if (err.message === "Session expired") return logout();
    showEditorInfo(err.message, true);
  }
}

async function remakePage() {
  if (pageEdited && !confirm(t("page.confirmRemake"))) return;
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/page/remake", { method: "POST", headers: { Authorization: `Bearer ${jwt}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't start");
    document.getElementById("pageEditor").hidden = true;
    pagePolls = 0;
    showPage(data);
  } catch (err) {
    if (err.message === "Session expired") return logout();
    showPageError(err.message);
  }
}

// ── Job feed ─────────────────────────────────────────────────────────────────
// A private RSS link of new jobs that fit the CV; the link itself is the secret.

function showFeed(feed) {
  setupState.feed = feed.enabled;
  renderSetup();
  const feedInfo = document.getElementById("feedInfo");
  document.getElementById("feedEnabled").checked = feed.enabled;
  document.getElementById("feedLinkRow").hidden = !feed.enabled;
  document.getElementById("feedUrl").value = feed.url ?? "";
  feedInfo.className = "cv-status";
  feedInfo.hidden = false;
  if (!feed.enabled) {
    feedInfo.textContent = t("feed.off");
  } else if (!feed.scored) {
    feedInfo.textContent = t("feed.noScores");
  } else {
    feedInfo.textContent = t("feed.on", { min: feed.minFit });
  }
}

function showFeedError(message) {
  const feedInfo = document.getElementById("feedInfo");
  feedInfo.hidden = false;
  feedInfo.textContent = message;
  feedInfo.className = "cv-status cv-status--error";
}

async function loadFeedInfo() {
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/feed", { headers: { Authorization: `Bearer ${jwt}` } });
    if (!res.ok) throw new Error("Failed to load your feed");
    showFeed(await res.json());
  } catch (err) {
    if (err.message === "Session expired") logout();
  }
}

async function saveFeed(body) {
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/feed", {
      method: "PUT",
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Save failed");
    showFeed(data);
  } catch (err) {
    await loadFeedInfo();
    showFeedError(err.message);
  }
}

async function copyFeedUrl() {
  const input = document.getElementById("feedUrl");
  try {
    await navigator.clipboard.writeText(input.value);
    document.getElementById("feedCopy").textContent = "Copied";
    setTimeout(() => (document.getElementById("feedCopy").textContent = "Copy link"), 1500);
  } catch {
    input.select();
  }
}

// ── Email digest ─────────────────────────────────────────────────────────────
// One email after each daily scrape that found new jobs fitting the CV, to an
// address confirmed from an emailed link.

function showDigest(digest) {
  setupState.digest = digest.status !== "off";
  renderSetup();
  const input = document.getElementById("digestEmail");
  const info = document.getElementById("digestInfo");
  if (!input.matches(":focus")) input.value = digest.email;
  document.getElementById("digestStop").hidden = digest.status === "off";
  document.getElementById("remindersRow").hidden = digest.status === "off" || !digest.available;
  document.getElementById("digestReminders").checked = digest.reminders;
  info.className = "cv-status";
  info.hidden = false;
  if (!digest.available) {
    info.textContent = t("digest.unavailable");
    document.getElementById("digestForm").querySelector("button[type=submit]").disabled = true;
  } else if (digest.status === "pending") {
    info.textContent = t("digest.pending", { email: digest.email });
  } else if (digest.status === "on") {
    info.textContent = digest.scored
      ? t("digest.on", { min: digest.minFit })
      : t("digest.onNoScores");
  } else {
    info.textContent = t("digest.off");
  }
}

function showDigestError(message) {
  const info = document.getElementById("digestInfo");
  info.hidden = false;
  info.textContent = message;
  info.className = "cv-status cv-status--error";
}

async function digestRequest(method, body) {
  const jwt = await getJwt();
  const res = await fetch("/api/digest", {
    method,
    headers: { Authorization: `Bearer ${jwt}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data;
}

async function loadDigestInfo() {
  try {
    showDigest(await digestRequest("GET"));
  } catch (err) {
    if (err.message === "Session expired") logout();
  }
}

async function saveDigest(e) {
  e.preventDefault();
  try {
    showDigest(await digestRequest("PUT", { email: document.getElementById("digestEmail").value.trim() }));
  } catch (err) {
    showDigestError(err.message);
  }
}

async function stopDigest() {
  try {
    showDigest(await digestRequest("DELETE"));
  } catch (err) {
    showDigestError(err.message);
  }
}

// ── Profile page and the get-started checklist ──────────────────────────────
// The profile (CV, alerts, public page, saved answers) is its own page at
// #profile, shown instead of the jobs; "Back to jobs" is a link to #.

let profileScrollTarget = null;

function showRoute() {
  const profile = location.hash === "#profile" && isLoggedIn();
  const loginPage = location.hash === "#login" && !isLoggedIn();
  const was = document.body.classList.contains("profile-view") || document.body.classList.contains("login-view");
  document.body.classList.toggle("profile-view", profile);
  document.body.classList.toggle("login-view", loginPage);
  if (loginPage && !was) {
    // A fresh visit starts at "Log in"; a reset link has already chosen its mode.
    if (!loginModePreset) setLoginMode("login");
    loginModePreset = false;
    window.scrollTo(0, 0);
    focusLoginField();
  } else if (profile && profileScrollTarget) {
    document.getElementById(profileScrollTarget)?.scrollIntoView({ block: "start" });
    profileScrollTarget = null;
  } else if ((profile || loginPage) !== was) {
    window.scrollTo(0, 0);
  }
}
window.addEventListener("hashchange", showRoute);

// Steps: a CV, an email or feed alert, and one liked or tracked job.
const SETUP_HIDDEN_KEY = "hireme.setupHidden";
const setupState = { cv: null, digest: false, feed: false };

function renderSetup() {
  const el = document.getElementById("setupChecklist");
  if (!el) return;
  const done = {
    cv: setupState.cv === true,
    alerts: setupState.digest || setupState.feed,
    shortlist: likedJobs.size > 0 || applications.size > 0,
  };
  const count = Object.values(done).filter(Boolean).length;
  let hidden = false;
  try { hidden = localStorage.getItem(SETUP_HIDDEN_KEY) === "1"; } catch {}
  // Not until the CV check is back, so it doesn't flash for set-up users.
  el.hidden = !isLoggedIn() || hidden || setupState.cv === null || count === 3;
  for (const li of el.querySelectorAll("[data-step]")) li.classList.toggle("done", done[li.dataset.step]);
  const cvNote = el.querySelector('[data-step="cv"] .setup-note');
  cvNote.textContent = t(fitScoring ? "setup.cvScoring" : done.cv ? "setup.cvDone" : "setup.cvNote");
  document.getElementById("setupCount").textContent = t("setup.count", { n: count });
}

document.getElementById("setupChecklist").addEventListener("click", (e) => {
  const link = e.target.closest("a[data-target]");
  if (link) profileScrollTarget = link.dataset.target;
});
document.getElementById("setupHide").addEventListener("click", () => {
  try { localStorage.setItem(SETUP_HIDDEN_KEY, "1"); } catch {}
  renderSetup();
});

document.getElementById("addJobToggle").addEventListener("click", (e) => {
  const section = document.getElementById("addJobSection");
  section.hidden = !section.hidden;
  e.currentTarget.setAttribute("aria-expanded", String(!section.hidden));
  if (!section.hidden) document.getElementById("addJobLink").focus();
});

// Auth event listeners
handleAuthCallback();
checkDataOwner();
setLoginMode("login");
handleResetLink();
document.getElementById("loginBtn").addEventListener("click", login);
document.getElementById("logoutBtn").addEventListener("click", signOut);
document.getElementById("cvUploadBtn").addEventListener("click", uploadCv);
document.getElementById("cvDownload").addEventListener("click", downloadCv);
document.getElementById("cvDelete").addEventListener("click", deleteCv);
document.getElementById("cvAdviceBtn").addEventListener("click", requestAdvice);
document.getElementById("cvFile").addEventListener("change", (e) => {
  document.getElementById("cvUploadBtn").disabled = !e.target.files.length;
});
document.getElementById("pageEnabled").addEventListener("change", savePage);
document.getElementById("pageOpenToWork").addEventListener("change", savePage);
document.getElementById("contactForm").addEventListener("submit", (e) => {
  e.preventDefault();
  contactRequest("PUT", { email: document.getElementById("contactEmail").value.trim() });
});
document.getElementById("contactOff").addEventListener("click", () => {
  document.getElementById("contactEmail").value = "";
  contactRequest("DELETE");
});
document.getElementById("pageForm").addEventListener("submit", savePage);
document.getElementById("pagePublish").addEventListener("click", publishPage);
document.getElementById("pageEditBtn").addEventListener("click", openPageEditor);
document.getElementById("pageRemakeBtn").addEventListener("click", remakePage);
document.getElementById("pageEditor").addEventListener("submit", savePageContent);
document.getElementById("pageEditCancel").addEventListener("click", () => {
  document.getElementById("pageEditor").hidden = true;
});
document.getElementById("feedEnabled").addEventListener("change", (e) => saveFeed({ enabled: e.target.checked }));
document.getElementById("digestForm").addEventListener("submit", saveDigest);
document.getElementById("digestReminders").addEventListener("change", async (e) => {
  try {
    showDigest(await digestRequest("PUT", { reminders: e.target.checked }));
  } catch (err) {
    if (err.message === "Session expired") logout();
    else showDigestError(err.message);
  }
});
document.getElementById("digestStop").addEventListener("click", stopDigest);
document.getElementById("feedCopy").addEventListener("click", copyFeedUrl);
document.getElementById("feedRotate").addEventListener("click", () => {
  if (confirm(t("feed.confirmRotate"))) saveFeed({ enabled: true, rotate: true });
});

// ── Job board ────────────────────────────────────────────────────────────────

const jobsEl = document.getElementById("jobs");
const searchEl = document.getElementById("search");
// Ready to type on a desktop; on a touch screen focusing it would pop up the
// keyboard over the page before anyone asked to search.
if (matchMedia("(hover: hover) and (pointer: fine)").matches) searchEl.focus();
const sortEl = document.getElementById("sort");
const viewEl = document.getElementById("view");
const countEl = document.getElementById("count");
const emptyEl = document.getElementById("empty");
const activeTagsEl = document.getElementById("activeTags");
const sourceFiltersEl = document.getElementById("sourceFilters");
const detailToggleEls = document.querySelectorAll(".detail-toggle");
const layoutEl = document.getElementById("layout");
const sheetEl = document.getElementById("sheet");
const detailTogglesEl = document.getElementById("detailToggles");
const downloadCsvEl = document.getElementById("downloadCsv");
const clearGridFiltersEl = document.getElementById("clearGridFilters");

let jobs = [];
let customJobsLoaded = false;
// The job selected with the keyboard (see Keyboard triage).
let selectedJobId = null;
const activeTags = new Set();

// Admins (ADMIN_USER_IDS on the server) can correct scraped values in the
// grid. Corrections go to overrides.toml (scrapers/overrides.py), so the next
// scrape keeps them.
let isAdmin = false;

async function loadAdmin() {
  if (!isLoggedIn()) return;
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/admin", { headers: { Authorization: `Bearer ${jwt}` } });
    const admin = res.ok && (await res.json()).admin === true;
    if (admin !== isAdmin) {
      isAdmin = admin;
      render();
    }
  } catch {}
}

/** Save {field: value, or null to undo} for a job; returns its new row. */
async function saveCorrection(jobId, patch) {
  const jwt = await getJwt();
  const res = await fetch(`/api/overrides/${encodeURIComponent(jobId)}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
const activeSources = new Set();

// Liked/hidden state persists in localStorage and, when logged in,
// syncs to the server so it follows the user across devices.
const LIKED_KEY = "jobBoard.liked";
const HIDDEN_KEY = "jobBoard.hidden";

function loadIdSet(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) || "[]"));
  } catch {
    return new Set();
  }
}

function saveIdSet(key, set) {
  localStorage.setItem(key, JSON.stringify([...set]));
}

const likedJobs = loadIdSet(LIKED_KEY);
const hiddenJobs = loadIdSet(HIDDEN_KEY);

// ── New since your last visit ───────────────────────────────────────────────
//
// A job is new when the scrape first found it (first_seen) after the last
// day you visited before today. Days rather than times, because first_seen
// is a date: the badges stay put all day and move on the next. Kept like
// liked/hidden: in localStorage, and synced with the preferences when
// logged in, so a visit on your phone counts on your laptop too.

const VISITS_KEY = "jobBoard.visits";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** UTC, like the scrape's first_seen dates. */
function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

/** {last, previous} with today's visit counted: previous is the last day before today. */
function rollVisits(visits, today = todayUTC()) {
  const last = DATE_RE.test(visits?.last) ? visits.last : null;
  const previous = DATE_RE.test(visits?.previous) ? visits.previous : null;
  if (!last) return { last: today, previous: null };
  if (last < today) return { last: today, previous: last };
  return { last, previous };
}

/** Two devices' visits as one: the latest earlier-day visit on either. */
function mergeVisits(a, b) {
  const x = rollVisits(a);
  const y = rollVisits(b);
  const previous = [x.previous, y.previous].filter(Boolean).sort().pop() || null;
  return { last: x.last > y.last ? x.last : y.last, previous };
}

function loadVisits() {
  try {
    return rollVisits(JSON.parse(localStorage.getItem(VISITS_KEY) || "null"));
  } catch {
    return rollVisits(null);
  }
}

function saveVisits() {
  localStorage.setItem(VISITS_KEY, JSON.stringify(visits));
}

let visits = loadVisits();
saveVisits();

function isNew(job) {
  return Boolean(visits.previous && job.first_seen && job.first_seen > visits.previous);
}

// ── Open to Europe ───────────────────────────────────────────────────────────
//
// Jobs someone living in Europe can't take (europe "no", read from the full
// posting by scrapers/europe.py) are left out unless asked for, remembered
// per browser. The liked, hidden and tracked views show them anyway: you put
// them there.

const EUROPE_KEY = "jobBoard.includeNotEurope";
const europeToggleEl = document.getElementById("europeToggle");
let includeNotEurope = localStorage.getItem(EUROPE_KEY) === "1";

function europeFilterApplies() {
  return !["liked", "hidden", "tracked"].includes(viewEl.value);
}

function matchesEurope(job) {
  return includeNotEurope || job.europe !== "no" || !europeFilterApplies();
}

// Jobs whose posting is gone (`closed`, scrapers/postings.py) are left out the
// same way, where the Europe filter applies, unless asked for.
const CLOSED_KEY = "jobBoard.includeClosed";
const closedToggleEl = document.getElementById("closedToggle");
let includeClosed = false;
try {
  includeClosed = localStorage.getItem(CLOSED_KEY) === "1";
} catch {}

function matchesClosed(job) {
  return includeClosed || !job.closed || !europeFilterApplies();
}

// ── Application tracker state ───────────────────────────────────────────────

const APPS_KEY = "jobBoard.applications";
const VALID_STATUSES = ["interested", "applied", "interviewing", "offered", "rejected", "withdrawn"];
// STATUS_LABELS[status]: the status's name in the current language.
const STATUS_LABELS = new Proxy({}, {
  get: (_, status) => (VALID_STATUSES.includes(status) ? t(`status.${status}`) : undefined),
});

function loadAppsFromStorage() {
  try {
    const raw = JSON.parse(localStorage.getItem(APPS_KEY) || "{}");
    return new Map(Object.entries(raw));
  } catch {
    return new Map();
  }
}

function saveAppsToStorage() {
  localStorage.setItem(APPS_KEY, JSON.stringify(Object.fromEntries(applications)));
}

const applications = loadAppsFromStorage();

// ── Fit scores ───────────────────────────────────────────────────────────────

// jobId → {score, reason}, from fit_scores.py via GET /api/fit. Only for
// accounts it scores; others never see the sort option or the badges.
const fitScores = new Map();
const fitSortOption = document.querySelector('#sort option[value="fit_desc"]');

// Below this, a job folds into "Probably not for you" when sorting by fit:
// the "poor match" band of fit_scores.py's scale.
const LOW_FIT = 40;
// Set once you pick a sort yourself; until then best fit is the default
// for an account with scores.
let sortChosen = false;
// The folded jobs are shown (and built) only once asked for.
let showLowFit = false;

function fitBand(score) {
  return score >= 70 ? "high" : score >= LOW_FIT ? "mid" : "low";
}

/** Folded when sorting by fit, unless you've liked or tracked it. */
function isLowFit(job) {
  const fit = fitScores.get(job.id);
  return Boolean(fit && fit.score < LOW_FIT && !likedJobs.has(job.id) && !applications.has(job.id));
}

async function loadFit() {
  if (!isLoggedIn()) return;
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/fit", { headers: { Authorization: `Bearer ${jwt}` } });
    if (!res.ok) return;
    const { scores, scoring, unreadable } = await res.json();
    showFitScoring(Boolean(scoring), Object.keys(scores || {}).length, Boolean(unreadable));
    fitScores.clear();
    for (const [id, entry] of Object.entries(scores || {})) fitScores.set(id, entry);
    fitSortOption.hidden = fitScores.size === 0;
    if (fitScores.size && !sortChosen) sortEl.value = "fit_desc";
    render();
  } catch {}
}

// While a run started by a CV upload is scoring, say so (in the profile and
// the checklist) and fetch the scores again every 15 seconds: they're saved
// as they come, so the list fills in before it finishes.
let fitScoring = false;
let fitPollTimer = 0;

function showFitScoring(scoring, count, unreadable = false) {
  fitScoring = scoring;
  const status = document.getElementById("cvFitStatus");
  status.hidden = !scoring && !unreadable;
  status.textContent = scoring
    ? t("fit.scoring", { progress: count ? t("fit.progress", { n: count }) : t("fit.starting") })
    : unreadable ? t("fit.unreadable") : "";
  clearTimeout(fitPollTimer);
  if (scoring) fitPollTimer = setTimeout(loadFit, 15000);
  renderSetup();
}

// ── Rich-text notes and letters ──────────────────────────────────────────────
//
// An application's notes and motivation letter are Markdown, edited in the
// editor shared with bookmarks (@research/editor), which the server bundles
// and serves at /editor.js. It's fetched the first time a tracked card shows;
// until it arrives — or if it can't — the plain textarea works on its own and
// saves the same text.

const NOTES_TOOLBAR = "compact";
const LETTER_TOOLBAR = [
  "Bold", "Italic", "Strikethrough", "Link", "Heading", "Subheading",
  "Bulleted list", "Numbered list", "Quote", "Undo", "Redo",
];

let editorModule = null;
function loadEditor() {
  editorModule ??= import("/editor.js").catch((err) => {
    console.warn("Rich-text editor unavailable, using plain text:", err);
    return null;
  });
  return editorModule;
}

/** Fields with an edit in flight; render() saves and closes them before rebuilding the cards. */
const liveFields = new Set();

function closeLiveFields() {
  for (const field of [...liveFields]) field.close();
}

/**
 * Autosave a notes or letter textarea into the application, and upgrade it to
 * the editor once that has loaded. Saves 500ms after the last edit, reading
 * the text then rather than on every keystroke.
 */
function attachTextField(textarea, jobId, key, toolbar) {
  let editor = null;
  let dirty = false;
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    if (!dirty) return;
    dirty = false;
    updateApplication(jobId, key, editor ? editor.getData() : textarea.value);
  };
  const changed = () => {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  const field = {
    close() {
      save();
      editor?.destroy();
      liveFields.delete(field);
    },
  };
  liveFields.add(field);
  textarea.addEventListener("input", changed);

  loadEditor().then(async (module) => {
    if (!module || !liveFields.has(field)) return;
    const created = await module.createNoteEditor(textarea, changed, { toolbar });
    // The card was rebuilt while the editor loaded.
    if (!liveFields.has(field)) return void created.destroy();
    editor = created;
  }).catch((err) => console.warn("Rich-text editor unavailable, using plain text:", err));
}

// ── Application drafts ───────────────────────────────────────────────────────
//
// application_draft.py writes a cover letter, answers to the posting's
// questions and what the CV doesn't show, from the CV and the full posting.
// The draft is shown beside the letter; "Use this letter" copies it in.

const DRAFT_STATUS_TEXT = {
  "no-cv": "Upload a CV to draft applications from it.",
  generating: "Drafting from your CV and the posting… (about a minute)",
  busy: "Another draft is being written; try again in a minute.",
  stale: "Drafted from an earlier CV. Draft again to use the new one.",
};

function draftPanel(jobId) {
  const box = el("div", "draft-panel");
  const head = el("div", "draft-head");
  const button = el("button", "btn btn--small", "Draft application");
  button.type = "button";
  const info = el("p", "cv-status");
  head.append(button, info);
  const body = el("div", "draft-body");
  box.append(head, body);
  let polls = 0;

  const show = (data) => {
    const busy = data.status === "generating";
    button.disabled = busy || data.status === "no-cv";
    button.textContent = data.draft ? "Draft again" : "Draft application";
    info.className = data.error ? "cv-status cv-status--error" : "cv-status";
    info.textContent = data.error
      || (data.status === "stale" && data.staleAnswers
        ? "Your saved answers changed since this draft. Draft again to use them."
        : DRAFT_STATUS_TEXT[data.status]) || "";
    body.replaceChildren();
    if (data.draft && !busy) body.append(...draftContent(jobId, data));
    if (busy && polls++ < 40) setTimeout(() => request("GET"), 3000);
  };

  const request = async (method) => {
    try {
      const jwt = await getJwt();
      const res = await fetch(`/api/applications/${encodeURIComponent(jobId)}/draft`, {
        method,
        headers: { Authorization: `Bearer ${jwt}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Drafting failed");
      if (box.isConnected || method === "GET") show(data);
    } catch (err) {
      if (err.message === "Session expired") return logout();
      info.className = "cv-status cv-status--error";
      info.textContent = err.message;
    }
  };

  button.addEventListener("click", () => {
    polls = 0;
    request("POST");
  });
  request("GET");
  return box;
}

// A button copying getText() to the clipboard. Where the clipboard can't be
// used (no secure context, permission denied), it selects `select` instead
// and says to press Ctrl+C.
function copyButton(getText, label = "Copy", select = null) {
  const btn = el("button", "btn btn--link btn--small copy-btn", label);
  btn.type = "button";
  let timer = 0;
  const say = (text, ms) => {
    btn.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => (btn.textContent = label), ms);
  };
  btn.addEventListener("click", async () => {
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(getText());
      say("Copied", 2000);
    } catch {
      if (select) {
        const range = document.createRange();
        range.selectNodeContents(select);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
      say("Press Ctrl+C to copy", 3000);
    }
  });
  return btn;
}

// The checklist, ticks saved on the application (`checked`, matched by text:
// ticks for items a new draft no longer lists are dropped on the next tick).
function kitChecklist(jobId, items) {
  const list = el("ul", "kit-checklist");
  for (const item of items) {
    const label = el("label", "kit-check");
    const box = el("input");
    box.type = "checkbox";
    box.checked = (applications.get(jobId)?.checked || []).includes(item);
    box.addEventListener("change", () => {
      const ticked = new Set((applications.get(jobId)?.checked || []).filter((c) => items.includes(c)));
      if (box.checked) ticked.add(item);
      else ticked.delete(item);
      updateApplication(jobId, "checked", items.filter((c) => ticked.has(c)));
    });
    label.append(box, ` ${item}`);
    const li = el("li");
    li.append(label);
    list.append(li);
  }
  return list;
}

function draftContent(jobId, data) {
  const { draft } = data;
  const out = [];
  if (draft.deadline) out.push(el("p", "kit-deadline", `Deadline: ${draft.deadline}`));
  if (draft.checklist?.length) out.push(el("h4", "", "What to send"), kitChecklist(jobId, draft.checklist));

  const letterHead = el("div", "draft-section-head");
  letterHead.append(el("h4", "", "Drafted letter"));
  const use = el("button", "btn btn--primary btn--small", "Use this letter");
  use.type = "button";
  use.addEventListener("click", () => {
    const current = applications.get(jobId)?.motivationLetter?.trim();
    if (current && !confirm("Replace your motivation letter with this draft?")) return;
    closeLiveFields();
    updateApplication(jobId, "motivationLetter", draft.letter);
    render();
  });
  const letter = el("div", "draft-letter", draft.letter);
  letterHead.append(use, copyButton(() => draft.letter, "Copy", letter));
  out.push(letterHead, letter);

  if (draft.answers?.length) {
    out.push(el("h4", "", "Questions the posting asks"));
    for (const a of draft.answers) {
      const item = el("div", "draft-answer");
      const text = el("p", "draft-text", a.answer);
      item.append(el("p", "draft-question", a.question), text, copyButton(() => a.answer, "Copy", text));
      out.push(item);
    }
  }
  const answered = savedAnswers.filter((a) => a.answer.trim());
  if (answered.length) {
    const saved = el("div", "kit-saved");
    saved.append(el("h4", "", "Your saved answers"));
    for (const a of answered) {
      const item = el("div", "kit-item");
      const text = el("p", "draft-text", a.answer);
      item.append(el("p", "draft-question", a.question), text, copyButton(() => a.answer, "Copy", text));
      saved.append(item);
    }
    out.push(saved);
  }
  if (draft.gaps?.length) {
    out.push(el("h4", "", "What your CV doesn't show"));
    const list = el("ul", "draft-gaps");
    for (const g of draft.gaps) list.append(el("li", "", g));
    out.push(list);
  }
  out.push(el("p", "app-meta",
    `Drafted ${new Date(data.generatedAt).toLocaleString()} from your CV and ${data.fromPosting ? "the full posting" : "the listing"}. ` +
    "Check every claim, and fill in anything in [brackets]."));
  return out;
}

// Changes the server hasn't confirmed yet, kept per account in localStorage so
// a failed save is retried, even after a reload, instead of being lost:
// job id → the application, or null for one that was untracked.
const unsyncedKey = () => `jobBoard.unsyncedApps.${getUser() || ""}`;
const RETRY_MS = 30_000;
let syncing = null;
let syncRetry = null;

function loadUnsynced() {
  try {
    return JSON.parse(localStorage.getItem(unsyncedKey()) || "{}");
  } catch {
    return {};
  }
}

function markUnsynced(entries) {
  localStorage.setItem(unsyncedKey(), JSON.stringify({ ...loadUnsynced(), ...entries }));
}

/** Send every unsynced change, one at a time, so an older save can't land after a newer one. */
function syncApplications() {
  syncing ??= sendUnsynced().finally(() => { syncing = null; });
  return syncing;
}

async function sendUnsynced() {
  clearTimeout(syncRetry);
  const key = unsyncedKey();
  const failed = new Set();
  while (isLoggedIn() && unsyncedKey() === key) {
    const next = Object.entries(loadUnsynced()).find(([id]) => !failed.has(id));
    if (!next) break;
    const [id, entry] = next;
    const body = JSON.stringify(entry);
    try {
      const jwt = await getJwt();
      if (unsyncedKey() !== key) return; // someone else logged in meanwhile
      const res = await fetch(`/api/applications/${encodeURIComponent(id)}`, {
        method: entry ? "PUT" : "DELETE",
        headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
        ...(entry ? { body } : {}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (unsyncedKey() !== key) return;
      // Unless it changed again while it was being sent.
      const now = loadUnsynced();
      if (JSON.stringify(now[id]) === body) {
        delete now[id];
        localStorage.setItem(key, JSON.stringify(now));
      }
    } catch (err) {
      console.warn(`Could not save application ${id}:`, err);
      failed.add(id);
    }
  }
  const unsaved = failed.size > 0 && isLoggedIn();
  const status = document.getElementById("saveStatus");
  status.hidden = !unsaved;
  if (unsaved) {
    status.textContent = tn("apps.unsaved", failed.size);
    syncRetry = setTimeout(syncApplications, RETRY_MS);
  }
}

window.addEventListener("online", () => syncApplications());

/** What to keep about a job with its application, for when it's no longer listed. */
function jobSnapshot(jobId) {
  const job = jobs.find((j) => j.id === jobId);
  return job && { title: job.title || "", organization_name: job.organization_name || "", link: job.link || "" };
}

function saveApplication(jobId, data) {
  const job = jobSnapshot(jobId) ?? data.job;
  const entry = job ? { ...data, job } : data;
  applications.set(jobId, entry);
  saveAppsToStorage();
  if (!isLoggedIn()) return;
  markUnsynced({ [jobId]: entry });
  return syncApplications();
}

function deleteApplication(jobId) {
  applications.delete(jobId);
  saveAppsToStorage();
  if (!isLoggedIn()) return;
  markUnsynced({ [jobId]: null });
  return syncApplications();
}

async function loadApplications() {
  if (!isLoggedIn()) return;
  try {
    await syncApplications();
    const jwt = await getJwt();
    const res = await fetch("/api/applications", {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    if (res.ok) {
      const data = await res.json();
      applications.clear();
      for (const [id, entry] of Object.entries(data)) applications.set(id, entry);
      // What couldn't be sent is newer than the server's copy.
      for (const [id, entry] of Object.entries(loadUnsynced())) {
        if (entry) applications.set(id, entry);
        else applications.delete(id);
      }
      saveAppsToStorage();
      render();
    } else if (res.status === 404 && applications.size) {
      // Push local state up to the server
      markUnsynced(Object.fromEntries(applications));
      await syncApplications();
    }
  } catch {}
}

/** Tracked applications whose job is gone from the boards, as jobs to show in the Tracked view. */
function delistedJobs() {
  if (!jobs.length) return [];
  const listed = new Set(jobs.map((j) => j.id));
  return [...applications]
    // Jobs added by link load after the rest: until then they aren't missing.
    .filter(([id]) => !listed.has(id) && (customJobsLoaded || !id.startsWith("custom-")))
    .map(([id, app]) => ({
      id,
      title: app.job?.title || t("card.delistedTitle"),
      organization_name: app.job?.organization_name || "",
      link: app.job?.link || "",
      source: t("card.delisted"),
      delisted: true,
    }));
}

function toggleTracked(jobId) {
  if (applications.has(jobId)) {
    deleteApplication(jobId);
  } else {
    const now = new Date().toISOString();
    saveApplication(jobId, {
      status: "interested",
      notes: "",
      motivationLetter: "",
      createdAt: now,
      updatedAt: now,
    });
  }
  render();
}

function updateApplication(jobId, field, value) {
  const entry = applications.get(jobId);
  if (!entry) return;
  entry[field] = value;
  entry.updatedAt = new Date().toISOString();
  saveApplication(jobId, entry);
}

// ── Custom (user-added) jobs ─────────────────────────────────────────────────
//
// Logged-in users can add a job by pasting its link. The server fetches the
// page to fill in a title (falling back to the hostname), stores it per-user
// (so it survives the next scrape overwriting jobs.csv), and we merge it into
// `jobs` client-side so it sorts/filters/likes/tracks like any other listing.

async function loadCustomJobs() {
  if (!isLoggedIn()) return;
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/custom-jobs", {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    if (!res.ok) return;
    const customJobs = await res.json();
    customJobsLoaded = true;
    jobs = [...jobs.filter((j) => j.source !== "custom"), ...customJobs];
    render();
  } catch {}
}

async function addCustomJob(link, title) {
  const jwt = await getJwt();
  const res = await fetch("/api/custom-jobs", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${jwt}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ link, title }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not add that link");
  if (!jobs.some((j) => j.id === data.id)) jobs = [...jobs, data];
  render();
}

async function removeCustomJob(jobId) {
  jobs = jobs.filter((j) => j.id !== jobId);
  render();
  try {
    const jwt = await getJwt();
    await fetch(`/api/custom-jobs/${encodeURIComponent(jobId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${jwt}` },
    });
  } catch {}
}

const addJobForm = document.getElementById("addJobForm");
const addJobLinkEl = document.getElementById("addJobLink");
const addJobTitleEl = document.getElementById("addJobTitle");
const addJobStatusEl = document.getElementById("addJobStatus");

addJobForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const link = addJobLinkEl.value.trim();
  if (!link) return;
  const submitBtn = addJobForm.querySelector("button");
  submitBtn.disabled = true;
  addJobStatusEl.hidden = true;
  try {
    await addCustomJob(link, addJobTitleEl.value.trim());
    addJobForm.reset();
  } catch (err) {
    addJobStatusEl.textContent = err.message || "Could not add that link";
    addJobStatusEl.className = "cv-status cv-status--error";
    addJobStatusEl.hidden = false;
  } finally {
    submitBtn.disabled = false;
  }
});

// Granular, global control over which detail sections cards show:
// job board tags (source badges), description, and topic tags. (Salary is
// always in the facts row.)
// Every card respects the same settings - there's no per-card override.
const DETAIL_SETTINGS_KEY = "jobBoard.detailSettings";
const DETAIL_KEYS = ["sources", "description", "tags"];

function loadDetailSettings() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(DETAIL_SETTINGS_KEY) || "{}");
  } catch {
    saved = {};
  }
  const settings = {};
  for (const key of DETAIL_KEYS) settings[key] = Boolean(saved[key]);
  return settings;
}

const detailSettings = loadDetailSettings();

function saveDetailSettings() {
  localStorage.setItem(DETAIL_SETTINGS_KEY, JSON.stringify(detailSettings));
}

function renderDetailToggles() {
  for (const btn of detailToggleEls) {
    btn.classList.toggle("active", detailSettings[btn.dataset.detail]);
    btn.setAttribute("aria-pressed", String(!!detailSettings[btn.dataset.detail]));
  }
}

for (const btn of detailToggleEls) {
  btn.addEventListener("click", () => {
    const key = btn.dataset.detail;
    detailSettings[key] = !detailSettings[key];
    saveDetailSettings();
    renderDetailToggles();
    render();
  });
}
renderDetailToggles();

async function savePreferences() {
  if (!isLoggedIn()) return;
  try {
    const jwt = await getJwt();
    fetch("/api/preferences", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        liked: [...likedJobs],
        hidden: [...hiddenJobs],
        visits,
      }),
    });
  } catch {}
}

async function loadPreferences() {
  if (!isLoggedIn()) return;
  try {
    const jwt = await getJwt();
    const res = await fetch("/api/preferences", {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    if (res.ok) {
      const data = await res.json();
      // Right after logging in, keep what was triaged logged out too.
      const merge = justLoggedIn;
      justLoggedIn = false;
      const localLiked = merge ? [...likedJobs] : [];
      const localHidden = merge ? [...hiddenJobs] : [];
      likedJobs.clear();
      hiddenJobs.clear();
      for (const id of [...(data.liked || []), ...localLiked]) likedJobs.add(id);
      for (const id of [...(data.hidden || []), ...localHidden]) hiddenJobs.add(id);
      const added = likedJobs.size !== (data.liked || []).length || hiddenJobs.size !== (data.hidden || []).length;
      saveIdSet(LIKED_KEY, likedJobs);
      saveIdSet(HIDDEN_KEY, hiddenJobs);
      const merged = mergeVisits(visits, data.visits);
      visits = merged;
      saveVisits();
      if (added || JSON.stringify(merged) !== JSON.stringify(data.visits)) savePreferences();
      render();
    } else if (res.status === 404) {
      savePreferences();
    }
  } catch {}
}

function toggleLiked(id) {
  if (likedJobs.has(id)) likedJobs.delete(id);
  else likedJobs.add(id);
  saveIdSet(LIKED_KEY, likedJobs);
  savePreferences();
  render();
  maybeShowLoginNudge();
}

// ── Login nudge ─────────────────────────────────────────────────────────────
// Logged out, triage lives only in this browser: say so once, after the first
// like or hide, with a way to log in. Dismissing it is remembered.
const NUDGE_KEY = "jobBoard.loginNudgeDismissed";

function loginNudgeEl() {
  let el = document.getElementById("loginNudge");
  if (!el) {
    el = document.createElement("div");
    el.id = "loginNudge";
    el.className = "notice login-nudge";
    el.setAttribute("role", "status");
    el.hidden = true;
    const text = document.createElement("span");
    text.textContent = t("nudge.text");
    const loginBtn = document.createElement("button");
    loginBtn.type = "button";
    loginBtn.className = "btn btn--primary btn--small";
    loginBtn.textContent = t("nav.login");
    loginBtn.addEventListener("click", login);
    const close = document.createElement("button");
    close.type = "button";
    close.className = "btn btn--quiet btn--small";
    close.textContent = "×";
    close.setAttribute("aria-label", t("nudge.dismiss"));
    close.addEventListener("click", () => {
      try {
        localStorage.setItem(NUDGE_KEY, "1");
      } catch {}
      el.hidden = true;
    });
    el.append(text, loginBtn, close);
    countEl.closest(".count-row").before(el);
  }
  return el;
}

function maybeShowLoginNudge() {
  let dismissed = false;
  try {
    dismissed = localStorage.getItem(NUDGE_KEY) === "1";
  } catch {}
  loginNudgeEl().hidden = isLoggedIn() || dismissed || (!likedJobs.size && !hiddenJobs.size);
}

function toggleHidden(id) {
  const hiding = !hiddenJobs.has(id);
  if (hiding) hiddenJobs.add(id);
  else hiddenJobs.delete(id);
  saveIdSet(HIDDEN_KEY, hiddenJobs);
  savePreferences();
  render();
  maybeShowLoginNudge();
  if (hiding) showUndoHide(id);
  else hideUndoToast();
}

// ── Keyboard triage (cards layout) ──────────────────────────────────────────
// j/k move, l likes, h hides, t tracks, o opens the posting, u undoes a hide.
// The selection is kept by id (selectedJobId), so it survives the cards being rebuilt.

function selectCard(card) {
  for (const el of jobsEl.querySelectorAll("article.job.is-selected")) el.classList.remove("is-selected");
  if (!card) {
    selectedJobId = null;
    return;
  }
  selectedJobId = card.dataset.id;
  card.classList.add("is-selected");
  card.focus({ preventScroll: true });
  card.scrollIntoView({ block: "nearest" });
}

function isTypingTarget(el) {
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  if (isTypingTarget(e.target) || layoutEl.value === "table") return;
  if (document.body.classList.contains("profile-view") || document.body.classList.contains("login-view")) return;
  const cards = [...jobsEl.querySelectorAll("article.job")];
  const index = cards.findIndex((c) => c.dataset.id === selectedJobId);
  const id = index >= 0 ? selectedJobId : null;
  switch (e.key) {
    case "j":
      selectCard(cards[Math.min(index + 1, cards.length - 1)]);
      break;
    case "k":
      selectCard(cards[Math.max(index - 1, 0)]);
      break;
    case "l":
      if (!id) return;
      toggleLiked(id);
      selectCard(jobsEl.querySelector(`article.job[data-id="${CSS.escape(id)}"]`));
      break;
    case "h": {
      if (!id) return;
      toggleHidden(id);
      // A hidden job usually leaves the list: select whatever took its place.
      const after = [...jobsEl.querySelectorAll("article.job")];
      selectCard(after.find((c) => c.dataset.id === id) || after[Math.min(index, after.length - 1)]);
      break;
    }
    case "t":
      if (!id || !isLoggedIn()) return;
      toggleTracked(id);
      selectCard(jobsEl.querySelector(`article.job[data-id="${CSS.escape(id)}"]`));
      break;
    case "o": {
      const link = jobs.find((j) => j.id === id)?.link;
      if (!link) return;
      window.open(link, "_blank", "noopener");
      break;
    }
    case "u": {
      const undo = document.querySelector("#undoToast:not([hidden]) button");
      if (!undo) return;
      undo.click();
      if (selectedJobId) selectCard(jobsEl.querySelector(`article.job[data-id="${CSS.escape(selectedJobId)}"]`));
      break;
    }
    default:
      return;
  }
  e.preventDefault();
});

// ── Undo after hiding ───────────────────────────────────────────────────────
// One notice at a time: a new hide replaces it, and it goes away on its own.
const UNDO_MS = 6000;
let undoTimer = 0;

function undoToastEl() {
  let el = document.getElementById("undoToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "undoToast";
    el.className = "toast";
    el.setAttribute("role", "status");
    el.hidden = true;
    document.body.appendChild(el);
  }
  return el;
}

function showUndoHide(id) {
  const job = jobs.find((j) => j.id === id);
  const el = undoToastEl();
  const text = document.createElement("span");
  text.textContent = t("undo.hidden", { title: job?.title || t("undo.job") });
  const undo = document.createElement("button");
  undo.type = "button";
  undo.textContent = t("undo.undo");
  undo.addEventListener("click", () => {
    if (hiddenJobs.has(id)) toggleHidden(id);
    else hideUndoToast();
  });
  el.replaceChildren(text, undo);
  el.hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndoToast, UNDO_MS);
}

function hideUndoToast() {
  clearTimeout(undoTimer);
  undoToastEl().hidden = true;
}

function splitTags(job) {
  return (job.tags || "")
    .split(";")
    .map((t) => t.trim())
    .filter(Boolean);
}

function splitSources(job) {
  return (job.source || "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

const MAX_VISIBLE_TAGS = 4;

function parseDate(dateStr) {
  if (!dateStr) return null;
  const date = new Date(`${dateStr}T00:00:00Z`);
  return isNaN(date) ? null : date;
}

function formatAbsoluteDate(date) {
  const now = new Date();
  const opts = { month: "short", day: "numeric" };
  if (date.getUTCFullYear() !== now.getUTCFullYear()) opts.year = "numeric";
  return date.toLocaleDateString(locale(), { ...opts, timeZone: "UTC" });
}

function daysBetween(a, b) {
  return Math.round((b - a) / 86400000);
}

function formatPosted(dateStr) {
  const date = parseDate(dateStr);
  if (!date) return "";
  const diff = daysBetween(date, new Date());
  if (diff <= 0) return t("posted.today");
  if (diff === 1) return t("posted.yesterday");
  if (diff < 14) return tn("posted.days", diff);
  if (diff < 60) return tn("posted.weeks", Math.round(diff / 7));
  return t("posted.date", { date: formatAbsoluteDate(date) });
}

function formatCloses(dateStr) {
  const date = parseDate(dateStr);
  if (!date) return "";
  const diff = daysBetween(new Date(), date);
  if (diff < 0) return t("closes.past", { date: formatAbsoluteDate(date) });
  if (diff === 0) return t("closes.today");
  if (diff === 1) return t("closes.tomorrow");
  if (diff <= 21) return tn("closes.days", diff);
  return t("closes.date", { date: formatAbsoluteDate(date) });
}

function matchesSearch(job, term) {
  if (!term) return true;
  const haystack = [
    job.title,
    job.organization_name,
    job.description,
    job.tags,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(term);
}

function matchesActiveTags(job) {
  if (activeTags.size === 0) return true;
  const tags = splitTags(job);
  return [...activeTags].every((t) => tags.includes(t));
}

function matchesActiveSources(job) {
  if (activeSources.size === 0) return true;
  const sources = splitSources(job);
  return sources.some((s) => activeSources.has(s));
}

function matchesView(job, mode) {
  switch (mode) {
    case "liked":
      return likedJobs.has(job.id) && !hiddenJobs.has(job.id);
    case "hidden":
      return hiddenJobs.has(job.id);
    case "tracked":
      return applications.has(job.id);
    case "new":
      return isNew(job) && !hiddenJobs.has(job.id);
    case "all":
    default:
      return !hiddenJobs.has(job.id);
  }
}

function sortJobs(list, mode) {
  const sorted = [...list];
  switch (mode) {
    case "posted_asc":
      sorted.sort((a, b) => (a.publication_date || "").localeCompare(b.publication_date || ""));
      break;
    case "closing_soon": {
      // Deadlines already past count as none: they go last, not first.
      const today = new Date().toISOString().slice(0, 10);
      const open = (job) => (job.close_date && job.close_date >= today ? job.close_date : "");
      sorted.sort((a, b) => {
        const ca = open(a), cb = open(b);
        if (!ca && !cb) return 0;
        if (!ca) return 1;
        if (!cb) return -1;
        return ca.localeCompare(cb);
      });
      break;
    }
    case "org":
      sorted.sort((a, b) => (a.organization_name || "").localeCompare(b.organization_name || ""));
      break;
    case "fit_desc":
      // Unscored jobs (added by link, or not scored yet) last, newest first.
      sorted.sort((a, b) =>
        (fitScores.get(b.id)?.score ?? -1) - (fitScores.get(a.id)?.score ?? -1) ||
        (b.publication_date || "").localeCompare(a.publication_date || ""));
      break;
    case "posted_desc":
    default:
      sorted.sort((a, b) => (b.publication_date || "").localeCompare(a.publication_date || ""));
  }
  return sorted;
}

function tagChip(tag) {
  const chip = document.createElement("button");
  chip.className = "chip" + (activeTags.has(tag) ? " active" : "");
  chip.textContent = tag;
  chip.addEventListener("click", () => toggleTag(tag));
  return chip;
}

function buildSourceRow(job) {
  const sources = splitSources(job);
  if (!sources.length) return null;
  const row = document.createElement("div");
  row.className = "job-tags";
  for (const source of sources) {
    const badge = document.createElement("span");
    badge.className = "chip source-chip";
    badge.textContent = source;
    row.appendChild(badge);
  }
  return row;
}

// "$150K–$350K/yr" from the parsed salary columns; "" when there's nothing
// to compare ("Competitive", or no salary given).
const SALARY_PERIODS = ["year", "month", "week", "day", "hour"];

function formatSalaryShort(job) {
  if (job.salary_period === "unpaid") return t("salary.unpaid");
  const min = Number(job.salary_min) || 0;
  const max = Number(job.salary_max) || 0;
  if (!min && !max) return "";
  let money;
  try {
    const fmt = new Intl.NumberFormat("en", {
      style: "currency",
      currency: job.salary_currency || "USD",
      notation: "compact",
      maximumFractionDigits: 0,
    });
    money = (n) => fmt.format(n);
  } catch {
    money = (n) => `${n.toLocaleString("en")} ${job.salary_currency || ""}`.trim();
  }
  const amount = min && max && min !== max ? `${money(min)}–${money(max)}`
    : min ? money(min)
    : t("salary.upTo", { amount: money(max) });
  return amount + (SALARY_PERIODS.includes(job.salary_period) ? t(`salary.${job.salary_period}`) : "");
}

// "Entry–Senior" from the board's levels ("Mid (5–9y); Senior (10y+)"), in
// order; "" for "Multiple levels" or nothing.
const LEVELS = ["Entry", "Junior", "Mid", "Senior"];

function formatLevels(job) {
  const text = job.experience || "";
  const found = LEVELS.filter((level) => text.includes(level)).map((level) => t(`level.${level}`));
  if (!found.length) return "";
  const range = found.length === 1 ? found[0] : `${found[0]}–${found.at(-1)}`;
  return t("level.range", { range });
}

// The one-line summary under the organization: what kind of job, in which
// cause, at what level and pay, whether it's open to Europe, and the deadline.
function buildFactsRow(job) {
  const row = document.createElement("p");
  row.className = "job-facts";
  const add = (text, className, title) => {
    if (!text) return;
    const span = document.createElement("span");
    span.textContent = text;
    if (className) span.className = className;
    if (title) span.title = title;
    row.appendChild(span);
  };
  add((job.job_type || "").split(";").map((type) => boardTerm(type.trim())).filter(Boolean).join(" / "), "fact-types");
  add(boardTerm((job.cause_area || "").split(";")[0].trim()));
  const levels = formatLevels(job);
  add(levels, (job.experience || "").includes("Entry") ? "fact-good" : "", job.experience);
  add(formatSalaryShort(job), "", job.salary_range);
  if (job.europe === "yes") add(t("europe.open"), "fact-good", job.europe_reason || t("europe.openTitle"));
  if (job.close_date && !job.closed) {
    const date = parseDate(job.close_date);
    const days = date ? daysBetween(new Date(), date) : Infinity;
    add(formatCloses(job.close_date), days >= 0 && days <= 7 ? "fact-urgent" : "", t("closes.title", { date: job.close_date }));
  }
  return row.childElementCount ? row : null;
}

function buildDescriptionBlock(job) {
  if (!job.description) return null;
  const wrap = document.createElement("div");
  wrap.className = "job-desc-wrap";

  const desc = document.createElement("p");
  desc.className = "job-desc";
  desc.textContent = job.description;
  wrap.appendChild(desc);

  const toggle = document.createElement("button");
  toggle.className = "job-desc-toggle";
  toggle.textContent = t("card.showMore");
  // Hidden until the deferred overflow check (see updateDescriptionToggles)
  // confirms the text actually needs clamping.
  toggle.hidden = true;
  toggle.addEventListener("click", () => {
    const expanded = wrap.classList.toggle("expanded");
    toggle.textContent = expanded ? t("card.showLess") : t("card.showMore");
  });
  wrap.appendChild(toggle);

  return wrap;
}

function buildTagsRow(job, { collapse }) {
  const tags = splitTags(job);
  if (!tags.length) return null;
  const tagRow = document.createElement("div");
  tagRow.className = "job-tags";
  const hasOverflow = collapse && tags.length > MAX_VISIBLE_TAGS;
  const visibleTags = hasOverflow ? tags.slice(0, MAX_VISIBLE_TAGS) : tags;
  const hiddenTags = hasOverflow ? tags.slice(MAX_VISIBLE_TAGS) : [];

  for (const tag of visibleTags) {
    tagRow.appendChild(tagChip(tag));
  }

  if (hasOverflow) {
    for (const tag of hiddenTags) {
      const chip = tagChip(tag);
      chip.hidden = true;
      chip.dataset.overflow = "true";
      tagRow.appendChild(chip);
    }
    const more = document.createElement("button");
    more.className = "chip more-toggle";
    more.textContent = t("card.moreTags", { n: hiddenTags.length });
    more.addEventListener("click", () => {
      const expanded = tagRow.classList.toggle("expanded");
      for (const chip of tagRow.querySelectorAll('[data-overflow="true"]')) {
        chip.hidden = !expanded;
      }
      more.textContent = expanded ? t("card.showLess") : t("card.moreTags", { n: hiddenTags.length });
    });
    tagRow.appendChild(more);
  }

  return tagRow;
}

function toggleTag(tag) {
  if (activeTags.has(tag)) activeTags.delete(tag);
  else activeTags.add(tag);
  render();
}

function toggleSource(source) {
  if (activeSources.has(source)) activeSources.delete(source);
  else activeSources.add(source);
  render();
}

function renderActiveTags() {
  activeTagsEl.innerHTML = "";
  for (const tag of activeTags) {
    const btn = document.createElement("button");
    btn.className = "chip removable active";
    btn.textContent = tag;
    btn.addEventListener("click", () => toggleTag(tag));
    activeTagsEl.appendChild(btn);
  }
}

function renderSourceFilters() {
  const counts = new Map();
  for (const job of jobs) {
    for (const source of splitSources(job)) {
      counts.set(source, (counts.get(source) || 0) + 1);
    }
  }
  sourceFiltersEl.innerHTML = "";
  const label = document.createElement("span");
  label.className = "detail-toggles-label";
  label.textContent = t("boards.label");
  const group = document.createElement("span");
  group.className = "chip-group";
  sourceFiltersEl.append(label, group);
  for (const [source, count] of [...counts.entries()].sort()) {
    const btn = document.createElement("button");
    btn.className = "chip source-chip" + (activeSources.has(source) ? " active" : "");
    btn.textContent = `${source} (${count})`;
    btn.addEventListener("click", () => toggleSource(source));
    group.appendChild(btn);
  }
}

function jobCard(job) {
  const el = document.createElement("article");
  const isLiked = likedJobs.has(job.id);
  const isHidden = hiddenJobs.has(job.id);
  const isTracked = applications.has(job.id);
  el.className = "job" + (isLiked ? " is-liked" : "") + (isHidden ? " is-hidden" : "") + (isTracked ? " is-tracked" : "")
    + (job.id === selectedJobId ? " is-selected" : "");
  el.dataset.id = job.id;
  el.tabIndex = -1;

  const top = document.createElement("div");
  top.className = "job-top";

  const titleWrap = document.createElement("div");
  const title = document.createElement("h2");
  title.className = "job-title";
  const titleLink = document.createElement(job.delisted && !job.link ? "span" : "a");
  if (titleLink.tagName === "A") {
    titleLink.href = job.link || "#";
    titleLink.target = "_blank";
    titleLink.rel = "noopener noreferrer";
  }
  titleLink.textContent = job.title || t("card.untitled");
  title.appendChild(titleLink);
  if (isNew(job)) {
    const badge = document.createElement("span");
    badge.className = "new-badge";
    badge.textContent = t("card.new");
    badge.title = t("card.newTitle", { first: job.first_seen, previous: visits.previous });
    title.append(" ", badge);
  }
  titleWrap.appendChild(title);

  const org = document.createElement("p");
  org.className = "job-org";
  if (job.organization_url) {
    const orgLink = document.createElement("a");
    orgLink.href = job.organization_url;
    orgLink.target = "_blank";
    orgLink.rel = "noopener noreferrer";
    orgLink.textContent = job.organization_name || t("card.unknownOrg");
    org.appendChild(orgLink);
  } else {
    org.textContent = job.organization_name || t("card.unknownOrg");
  }
  titleWrap.appendChild(org);
  const facts = buildFactsRow(job);
  if (facts) titleWrap.appendChild(facts);

  if (job.delisted) {
    const delistedEl = document.createElement("p");
    delistedEl.className = "job-delisted";
    delistedEl.textContent = t("card.delisted");
    titleWrap.appendChild(delistedEl);
  }

  const fit = fitScores.get(job.id);
  if (fit) {
    const fitEl = document.createElement("p");
    fitEl.className = "job-fit";
    const badge = document.createElement("span");
    badge.className = `fit-score fit-${fitBand(fit.score)}`;
    badge.textContent = fit.score;
    badge.title = t("card.fitTitle");
    fitEl.append(badge, ` ${fit.reason}`);
    titleWrap.appendChild(fitEl);
  }
  if (job.europe === "no") {
    const europeEl = document.createElement("p");
    europeEl.className = "job-europe";
    europeEl.textContent = t("europe.not") + (job.europe_reason ? `: ${job.europe_reason}` : "");
    titleWrap.appendChild(europeEl);
  }
  if (job.closed) {
    const closedEl = document.createElement("p");
    closedEl.className = "job-closed";
    closedEl.textContent = t("card.closed", { date: job.closed });
    titleWrap.appendChild(closedEl);
  }

  const meta = document.createElement("div");
  meta.className = "job-meta";
  const parts = [];
  if (job.publication_date) parts.push(formatPosted(job.publication_date));
  meta.textContent = parts.join(" · ");
  const titleParts = [];
  if (job.publication_date) titleParts.push(t("posted.title", { date: job.publication_date }));
  if (job.close_date) titleParts.push(t("closes.title", { date: job.close_date }));
  if (titleParts.length) meta.title = titleParts.join("\n");

  const actions = document.createElement("div");
  actions.className = "job-actions";

  const likeBtn = document.createElement("button");
  likeBtn.className = "action-btn like-btn" + (isLiked ? " active" : "");
  likeBtn.textContent = isLiked ? t("card.liked") : t("card.like");
  likeBtn.title = isLiked ? t("card.unlikeTitle") : t("card.likeTitle");
  likeBtn.addEventListener("click", () => toggleLiked(job.id));
  actions.appendChild(likeBtn);

  const hideBtn = document.createElement("button");
  hideBtn.className = "action-btn hide-btn" + (isHidden ? " active" : "");
  hideBtn.textContent = isHidden ? t("card.restore") : t("card.hide");
  hideBtn.title = isHidden ? t("card.restoreTitle") : t("card.hideTitle");
  hideBtn.addEventListener("click", () => toggleHidden(job.id));
  actions.appendChild(hideBtn);

  if (isLoggedIn()) {
    const trackBtn = document.createElement("button");
    trackBtn.className = "action-btn track-btn" + (isTracked ? " active" : "");
    trackBtn.textContent = isTracked ? t("card.tracked") : t("card.track");
    trackBtn.title = isTracked ? t("card.untrackTitle") : t("card.trackTitle");
    trackBtn.addEventListener("click", () => toggleTracked(job.id));
    actions.appendChild(trackBtn);
    // Outside the Tracked view (whose panel has its own), the status can be
    // changed right where the job is found.
    if (isTracked && viewEl.value !== "tracked") {
      const status = applications.get(job.id).status;
      const select = document.createElement("select");
      select.className = `card-status-select app-badge--${status}`;
      select.setAttribute("aria-label", t("card.statusLabel"));
      for (const s of VALID_STATUSES) {
        const opt = document.createElement("option");
        opt.value = s;
        opt.textContent = STATUS_LABELS[s];
        select.appendChild(opt);
      }
      select.value = status;
      select.addEventListener("change", () => {
        updateApplication(job.id, "status", select.value);
        select.className = `card-status-select app-badge--${select.value}`;
      });
      actions.appendChild(select);
    }
  }

  if (job.source === "custom") {
    const removeBtn = document.createElement("button");
    removeBtn.className = "action-btn remove-btn";
    removeBtn.textContent = t("card.remove");
    removeBtn.title = t("card.removeTitle");
    removeBtn.addEventListener("click", () => removeCustomJob(job.id));
    actions.appendChild(removeBtn);
  }

  const rightCol = document.createElement("div");
  rightCol.className = "job-top-right";
  rightCol.appendChild(meta);
  rightCol.appendChild(actions);

  top.appendChild(titleWrap);
  top.appendChild(rightCol);
  el.appendChild(top);

  const sections = {
    sources: buildSourceRow(job),
    description: buildDescriptionBlock(job),
    tags: buildTagsRow(job, { collapse: true }),
  };

  let cardExpanded = false;
  let hasHiddenContent = false;
  for (const key of DETAIL_KEYS) {
    const section = sections[key];
    if (!section) continue;
    section.hidden = !detailSettings[key];
    if (!detailSettings[key]) hasHiddenContent = true;
    el.appendChild(section);
  }

  if (hasHiddenContent) {
    el.classList.add("expandable");
    el.addEventListener("click", (e) => {
      if (e.target.closest("a, button, select, textarea, .app-panel")) return;
      cardExpanded = !cardExpanded;
      el.classList.toggle("card-expanded", cardExpanded);
      for (const key of DETAIL_KEYS) {
        const section = sections[key];
        if (!section || detailSettings[key]) continue;
        section.hidden = !cardExpanded;
        if (key === "description" && cardExpanded) {
          // Revealed via the card-level override, not the global
          // "Description" setting - show it in full, no clamp/toggle.
          section.classList.add("expanded");
          const toggle = section.querySelector(".job-desc-toggle");
          if (toggle) toggle.hidden = true;
        }
      }
    });
  }

  if (isTracked && viewEl.value === "tracked") {
    const appData = applications.get(job.id);
    const panel = document.createElement("div");
    panel.className = "app-panel";

    // Status row: badge + select
    const statusRow = document.createElement("div");
    statusRow.className = "app-status-row";

    const badge = document.createElement("span");
    badge.className = `app-badge app-badge--${appData.status}`;
    badge.textContent = STATUS_LABELS[appData.status] || appData.status;
    statusRow.appendChild(badge);

    const statusSelect = document.createElement("select");
    statusSelect.className = "input app-status-select";
    for (const s of VALID_STATUSES) {
      const opt = document.createElement("option");
      opt.value = s;
      opt.textContent = STATUS_LABELS[s];
      if (s === appData.status) opt.selected = true;
      statusSelect.appendChild(opt);
    }
    statusSelect.addEventListener("change", () => {
      updateApplication(job.id, "status", statusSelect.value);
      badge.className = `app-badge app-badge--${statusSelect.value}`;
      badge.textContent = STATUS_LABELS[statusSelect.value];
    });
    statusRow.appendChild(statusSelect);
    panel.appendChild(statusRow);

    // Notes
    const notesLabel = document.createElement("label");
    notesLabel.className = "app-label";
    notesLabel.textContent = "Notes";
    panel.appendChild(notesLabel);

    const notesArea = document.createElement("textarea");
    notesArea.className = "input app-textarea";
    notesArea.rows = 3;
    notesArea.value = appData.notes || "";
    notesArea.placeholder = "Add notes about this application…";
    notesArea.setAttribute("aria-label", "Notes");
    panel.appendChild(notesArea);
    attachTextField(notesArea, job.id, "notes", NOTES_TOOLBAR);

    // Motivation letter
    const letterLabel = document.createElement("label");
    letterLabel.className = "app-label";
    letterLabel.textContent = "Motivation letter";
    panel.appendChild(letterLabel);

    const letterArea = document.createElement("textarea");
    letterArea.className = "input app-textarea app-textarea--letter";
    letterArea.rows = 8;
    letterArea.value = appData.motivationLetter || "";
    letterArea.placeholder = "Draft your motivation letter…";
    letterArea.setAttribute("aria-label", "Motivation letter");
    panel.appendChild(letterArea);
    attachTextField(letterArea, job.id, "motivationLetter", LETTER_TOOLBAR);

    if (isLoggedIn()) panel.appendChild(draftPanel(job.id));

    // Tracked-since timestamp
    if (appData.createdAt) {
      const meta = document.createElement("p");
      meta.className = "app-meta";
      meta.textContent = `Tracked since ${new Date(appData.createdAt).toLocaleDateString()}`;
      panel.appendChild(meta);
    }

    el.appendChild(panel);
  }

  return el;
}

function renderViewOptions() {
  const likedCount = jobs.filter((j) => likedJobs.has(j.id) && !hiddenJobs.has(j.id)).length;
  const hiddenCount = jobs.filter((j) => hiddenJobs.has(j.id)).length;
  const trackedCount = jobs.filter((j) => applications.has(j.id)).length + delistedJobs().length;
  const newCount = jobs.filter((j) => isNew(j) && !hiddenJobs.has(j.id)).length;
  const option = (value) => viewEl.querySelector(`option[value="${value}"]`);
  option("liked").textContent = t("view.likedCount", { n: likedCount });
  option("hidden").textContent = t("view.hiddenCount", { n: hiddenCount });
  option("tracked").textContent = t("view.trackedCount", { n: trackedCount });
  // Offered from the second day you visit: before that nothing can be new.
  option("new").textContent = t("view.newCount", { n: newCount });
  option("new").hidden = !visits.previous;
}

function updateDescriptionToggles() {
  // Batched on purpose: reading scrollHeight forces layout, so doing
  // it once after every card is in the DOM (rather than per-card as
  // each is built) avoids a reflow per job.
  const wraps = jobsEl.querySelectorAll(".job-desc-wrap:not([hidden]):not(.expanded)");
  for (const wrap of wraps) {
    const desc = wrap.querySelector(".job-desc");
    const toggle = wrap.querySelector(".job-desc-toggle");
    if (!desc || !toggle) continue;
    toggle.hidden = desc.scrollHeight <= desc.clientHeight + 1;
  }
}

// ── Table layout ─────────────────────────────────────────────────────────────
//
// The same filtered list as the cards, as a spreadsheet: one row per job, a
// column per field, sortable by clicking a header, and downloadable as CSV.
// (It replaced the public Airtable view, which the free plan's API quota
// couldn't keep in sync.) The layout choice is remembered per browser, and
// ?layout=table links straight to it.

const LAYOUT_KEY = "jobBoard.layout";
layoutEl.value =
  new URLSearchParams(location.search).get("layout") === "table" ||
  localStorage.getItem(LAYOUT_KEY) === "table"
    ? "table"
    : "cards";

/** Set by clicking a column header; the sort dropdown clears it. */
let tableSort = null; // { key, dir: 1 | -1 }

function textLink(href, text) {
  if (!href) return document.createTextNode(text);
  const a = document.createElement("a");
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = text;
  return a;
}

function sheetButton(label, title, active, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sheet-btn" + (active ? " active" : "");
  btn.textContent = label;
  btn.title = title;
  btn.addEventListener("click", onClick);
  return btn;
}

/**
 * The table's columns. `value` is the plain text a column sorts and exports
 * by; `cell` (optional) builds what's shown instead of that text.
 */
// The columns the scrape derives from tags and salary text (see
// scrapers/tag_fields.py and scrapers/salary.py): ";"-separated values.
const TYPED_COLUMNS = [
  ["job_type", "Type", 100],
  ["experience", "Experience", 120],
  ["location", "Location", 140],
  ["cause_area", "Cause area", 170],
  ["skills", "Skills", 170],
  ["education", "Education", 150],
];
const EUROPE_VERDICTS = ["yes", "no", "unclear"];
const PERIOD_LABELS = {
  year: "per year", month: "per month", week: "per week", day: "per day",
  hour: "per hour", total: "one-off", unpaid: "unpaid",
};

function splitList(value) {
  return (value || "").split(";").map((v) => v.trim()).filter(Boolean);
}

// Grid column → the jobs.csv column a correction to it sets.
const CORRECTABLE = {
  title: "title",
  organization: "organization_name",
  posted: "publication_date",
  closes: "close_date",
  europe: "europe",
  ...Object.fromEntries(TYPED_COLUMNS.map(([name]) => [name, name])),
  salary: "salary_range",
  salary_min: "salary_min",
  salary_max: "salary_max",
  salary_currency: "salary_currency",
  salary_period: "salary_period",
  other_tags: "other_tags",
  description: "description",
};

const periodLabel = (job) => PERIOD_LABELS[job.salary_period] || job.salary_period || "";
const formatPay = (value) => (value === "" || value == null ? "" : Number(value).toLocaleString("en-US"));

function sheetColumns() {
  const columns = [
    {
      key: "liked", label: "★", className: "col-actions", export: false,
      value: (j) => (likedJobs.has(j.id) ? "1" : ""),
      cell: (j) => {
        const wrap = document.createElement("span");
        wrap.append(
          sheetButton(likedJobs.has(j.id) ? "★" : "☆", likedJobs.has(j.id) ? "Remove from liked" : "Mark as liked",
            likedJobs.has(j.id), () => toggleLiked(j.id)),
          sheetButton(hiddenJobs.has(j.id) ? "↺" : "✕", hiddenJobs.has(j.id) ? "Restore to list" : "Hide as not relevant",
            false, () => toggleHidden(j.id)),
        );
        return wrap;
      },
    },
    { key: "title", label: "Title", className: "col-title", value: (j) => j.title || "", cell: (j) => textLink(j.link, j.title || "Untitled role") },
    { key: "organization_name", label: "Organization", value: (j) => j.organization_name || "", cell: (j) => textLink(j.organization_url, j.organization_name || "") },
    { key: "source", label: "Board", value: (j) => splitSources(j).join(", ") },
    { key: "publication_date", label: "Posted", className: "col-date", value: (j) => j.publication_date || "" },
    { key: "close_date", label: "Closes", className: "col-date", value: (j) => j.close_date || "" },
    { key: "europe", label: "Europe", value: (j) => j.europe || "" },
    ...TYPED_COLUMNS.map(([key, label]) => ({ key, label, className: "col-tags", value: (j) => splitList(j[key]).join(", ") })),
    { key: "salary_range", label: "Salary", value: (j) => j.salary_range || "" },
    { key: "salary_min", label: "Min", className: "col-date", value: (j) => j.salary_min || "" },
    { key: "salary_max", label: "Max", className: "col-date", value: (j) => j.salary_max || "" },
    { key: "salary_currency", label: "Currency", value: (j) => j.salary_currency || "" },
    { key: "salary_period", label: "Period", value: periodLabel },
    { key: "other_tags", label: "Other tags", className: "col-tags", value: (j) => splitList(j.other_tags).join(", ") },
    { key: "description", label: "Description", className: "col-long", value: (j) => j.description || "" },
  ];
  if (isLoggedIn() || applications.size) {
    columns.splice(2, 0, {
      key: "status", label: "Status",
      value: (j) => STATUS_LABELS[applications.get(j.id)?.status] || "",
    });
  }
  if (fitScores.size) {
    columns.splice(2, 0, {
      key: "fit", label: "Fit", className: "col-date",
      value: (j) => String(fitScores.get(j.id)?.score ?? ""),
    });
  }
  return columns;
}

function sortRows(list, columns) {
  if (!tableSort) return list;
  const column = columns.find((c) => c.key === tableSort.key);
  if (!column) return list;
  // Empty cells sort last either way, as in a spreadsheet.
  return [...list].sort((a, b) => {
    const x = column.value(a);
    const y = column.value(b);
    if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
    return x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" }) * tableSort.dir;
  });
}

function renderTable(list) {
  const columns = sheetColumns();
  const rows = sortRows(list, columns);

  const table = document.createElement("table");
  const head = table.createTHead().insertRow();
  for (const column of columns) {
    const th = document.createElement("th");
    th.className = column.className || "";
    th.scope = "col";
    const sorted = tableSort?.key === column.key;
    th.setAttribute("aria-sort", sorted ? (tableSort.dir === 1 ? "ascending" : "descending") : "none");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = column.label + (sorted ? (tableSort.dir === 1 ? " ▲" : " ▼") : "");
    btn.title = `Sort by ${column.key === "liked" ? "liked" : column.label.toLowerCase()}`;
    btn.addEventListener("click", () => {
      tableSort = sorted ? { key: column.key, dir: -tableSort.dir } : { key: column.key, dir: 1 };
      render();
    });
    th.appendChild(btn);
    head.appendChild(th);
  }

  const body = table.createTBody();
  for (const job of rows) {
    const tr = body.insertRow();
    tr.className = (likedJobs.has(job.id) ? "is-liked" : "") + (hiddenJobs.has(job.id) ? " is-hidden" : "");
    for (const column of columns) {
      const td = tr.insertCell();
      td.className = column.className || "";
      if (column.cell) td.appendChild(column.cell(job));
      else td.textContent = column.value(job);
    }
    // Clicking a row (not a link or button in it) shows its long cells in full.
    tr.addEventListener("click", (e) => {
      if (e.target.closest("a, button")) return;
      tr.classList.toggle("expanded");
    });
  }

  sheetEl.classList.remove("sheet--grid");
  sheetEl.replaceChildren(table);
  return rows;
}

// ── Spreadsheet grid (Jspreadsheet) ─────────────────────────────────────────
//
// The table layout upgrades to an editable grid once /sheet.js (Jspreadsheet
// CE, served by server.ts) has loaded: Excel-style selection, copy/paste,
// fill and keyboard editing, column sorting and filters. Only the columns
// that are ours are editable: liked, not relevant and, when logged in, the
// application's status and notes. Everything the scraper fills in is
// read-only, since the next scrape would overwrite it. Edits go through the
// same state and saves as the cards. Until the library arrives, or if it
// can't, renderTable's read-only table is what shows.

let sheetLib = null;
function loadSheetLib() {
  sheetLib ??= new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/sheet.css";
    document.head.appendChild(link);
    const script = document.createElement("script");
    script.src = "/sheet.js";
    script.onload = () => (window.jspreadsheet ? resolve(window.jspreadsheet) : reject(new Error("jspreadsheet missing")));
    script.onerror = () => reject(new Error("could not load /sheet.js"));
    document.head.appendChild(script);
  }).catch((err) => {
    console.warn("Spreadsheet unavailable, showing the read-only table:", err);
    return null;
  });
  return sheetLib;
}

/** The grid's worksheet while one is shown, else null. */
let grid = null;
let gridEl = null;
let sheetRenders = 0;

function destroyGrid() {
  if (gridEl && window.jspreadsheet) window.jspreadsheet.destroy(gridEl);
  grid = null;
  gridEl = null;
}

function renderSheet(list) {
  const render = ++sheetRenders;
  if (window.jspreadsheet) return buildGrid(window.jspreadsheet, list);
  destroyGrid();
  shownRows = renderTable(list);
  loadSheetLib().then((lib) => {
    // A newer render (or a switch to cards) superseded this one meanwhile.
    if (lib && render === sheetRenders && layoutEl.value === "table") buildGrid(lib, list);
  });
}

const BOOL = (value) => value === true || value === "true" || value === 1 || value === "1";

// ── Grid column filters ──────────────────────────────────────────────────────
//
// The grid's filter row, but filtering done here rather than by Jspreadsheet,
// whose CE filter keeps one column at a time and offers whole cell values:
// "80,000 Hours, Probably Good" rather than each board. Here a column filter
// is a set of single values (one board, one tag), a job passes when any of
// its values is picked (OR), and filters on different columns combine (AND).
// They're applied in render() with the page's other filters, so the count,
// the CSV export and the grid itself all agree. Table layout only.

/** Column name → picked values. "" stands for a blank cell. */
const gridFilters = new Map();
const FILTERABLE = new Set([
  "liked", "hidden", "title", "status", "organization", "board", "posted", "closes", "europe",
  ...TYPED_COLUMNS.map(([name]) => name), "salary", "salary_currency", "salary_period", "other_tags",
]);
const yesNo = (on) => (on ? "Yes" : "No");
const orBlank = (values) => (values.length ? values : [""]);

/** A job's values in a filterable column. */
function filterValues(job, name) {
  switch (name) {
    case "liked": return [yesNo(likedJobs.has(job.id))];
    case "hidden": return [yesNo(hiddenJobs.has(job.id))];
    case "title": return [job.title || ""];
    case "status": return [STATUS_LABELS[applications.get(job.id)?.status] || ""];
    case "organization": return [job.organization_name || ""];
    case "board": return orBlank(splitSources(job));
    case "posted": return [job.publication_date || ""];
    case "closes": return [job.close_date || ""];
    case "europe": return [job.europe || ""];
    case "salary": return [job.salary_range || ""];
    case "salary_currency": return [job.salary_currency || ""];
    case "salary_period": return [periodLabel(job)];
    case "other_tags": return orBlank(splitList(job.other_tags));
    default:
      return TYPED_COLUMNS.some(([typed]) => typed === name) ? orBlank(splitList(job[name])) : [];
  }
}

function matchesGridFilters(job, except) {
  for (const [name, picked] of gridFilters) {
    if (name !== except && !filterValues(job, name).some((v) => picked.has(v))) return false;
  }
  return true;
}

/** The jobs the page's other filters keep: what a column's options are counted from. */
let gridBase = [];

/** Open a column's filter: its values among the jobs the other filters keep, with counts. */
function openGridFilter(td, name) {
  const counts = new Map();
  for (const job of gridBase) {
    if (!matchesGridFilters(job, name)) continue;
    for (const v of new Set(filterValues(job, name))) counts.set(v, (counts.get(v) || 0) + 1);
  }
  // A picked value nothing has any more stays listed, so it can be unpicked.
  for (const v of gridFilters.get(name) || []) if (!counts.has(v)) counts.set(v, 0);
  const data = [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value, n]) => ({ id: value, name: `${value || "(Blank)"} (${n})` }));

  const holder = document.createElement("div");
  td.replaceChildren(holder);
  td.classList.add("filter-open");
  window.jSuites.dropdown(holder, {
    data,
    multiple: true,
    autocomplete: true,
    opened: true,
    width: "100%",
    position: true,
    value: [...(gridFilters.get(name) || [])],
    onclose(el) {
      const picked = (el.dropdown.getValue(true) || []).map(String);
      if (picked.length) gridFilters.set(name, new Set(picked));
      else gridFilters.delete(name);
      render();
    },
  });
}

/** Label the grid's filter row with what's picked, and take its clicks over from Jspreadsheet. */
function wireGridFilters(columns) {
  const row = grid?.filter;
  if (!row) return;
  for (const td of row.querySelectorAll("td.jss_column_filter")) {
    const name = columns[Number(td.dataset.x)]?.name;
    const picked = gridFilters.get(name);
    if (picked) {
      td.textContent = [...picked].map((v) => v || "(Blank)").join(", ");
      td.title = td.textContent;
      td.classList.add("filter-active");
    }
    if (!FILTERABLE.has(name)) td.classList.add("filter-none");
  }
  // Capture phase, so Jspreadsheet's own (document-level) filter never opens.
  row.addEventListener("mousedown", (e) => {
    if (e.target.closest(".jdropdown")) return; // a click inside an open filter
    const td = e.target.closest("td.jss_column_filter");
    if (!td) return;
    e.stopPropagation();
    e.preventDefault();
    const name = columns[Number(td.dataset.x)]?.name;
    if (FILTERABLE.has(name)) openGridFilter(td, name);
  }, true);
}

let prefsTimer = null;
/** A paste can flip hundreds of checkboxes: send the preferences once. */
function savePreferencesSoon() {
  clearTimeout(prefsTimer);
  prefsTimer = setTimeout(savePreferences, 400);
}

function buildGrid(lib, list) {
  destroyGrid();
  sheetEl.classList.add("sheet--grid");
  const byId = new Map(list.map((job) => [job.id, job]));
  const loggedIn = isLoggedIn();
  const admin = isAdmin;
  const linkCell = (field, textField) => (cell, value, x, y, instance) => {
    const job = byId.get(instance.getValueFromCoords(0, y));
    const href = job?.[field];
    if (!href) return;
    cell.textContent = "";
    cell.appendChild(textLink(href, String(value ?? "")));
  };
  // Long cells stay one line high; hovering shows the whole text.
  const fullTextTitle = (cell, value) => {
    cell.title = String(value ?? "");
  };
  const payCell = (cell, value) => {
    cell.textContent = formatPay(value);
  };
  const europeCell = (cell, value, x, y, instance) => {
    const job = byId.get(instance.getValueFromCoords(0, y));
    if (job?.europe_reason) cell.title = job.europe_reason;
  };
  // The score in its band's colours, the reason on hover.
  const fitCell = (cell, value, x, y, instance) => {
    cell.classList.remove("fit-high", "fit-mid", "fit-low");
    cell.removeAttribute("title");
    if (value === "" || value == null) return;
    cell.classList.add("fit-cell", `fit-${fitBand(Number(value))}`);
    const fit = fitScores.get(instance.getValueFromCoords(0, y));
    if (fit) cell.title = fit.reason;
  };
  // A hand-corrected cell gets a corner mark (for admins, right-click undoes it).
  const markCorrected = (render) => (cell, value, x, y, instance) => {
    cell.removeAttribute("title");
    render?.(cell, value, x, y, instance);
    const job = byId.get(instance.getValueFromCoords(0, y));
    const corrected = Boolean(job && splitList(job.corrected).includes(CORRECTABLE[columns[x].name]));
    cell.classList.toggle("cell--corrected", corrected);
    if (corrected) {
      const note = admin ? "Corrected by hand (right-click to undo)" : "Corrected by hand";
      cell.title = cell.title ? `${cell.title}\n\n${note}` : note;
    }
  };
  // Every value a column has, for the admins' dropdowns.
  const valuesOf = (name) => [...new Set(jobs.flatMap((job) => splitList(job[name])))]
    .sort((a, b) => a.localeCompare(b));

  const columns = [
    { name: "id", type: "hidden" },
    { name: "liked", title: "★", type: "checkbox", width: 36 },
    { name: "hidden", title: "✕", type: "checkbox", width: 36 },
    { name: "title", title: "Title", readOnly: true, width: 280, render: linkCell("link") },
    ...(fitScores.size ? [{ name: "fit", title: "Fit", readOnly: true, width: 56, align: "right", render: fitCell }] : []),
    ...(loggedIn ? [
      {
        name: "status", title: "Status", type: "dropdown", width: 120,
        source: [{ id: "", name: "" }, ...VALID_STATUSES.map((s) => ({ id: s, name: STATUS_LABELS[s] }))],
      },
      { name: "notes", title: "Notes", width: 220 },
    ] : []),
    { name: "organization", title: "Organization", readOnly: true, width: 180, render: linkCell("organization_url") },
    { name: "board", title: "Board", readOnly: true, width: 150 },
    { name: "posted", title: "Posted", readOnly: true, width: 92 },
    { name: "closes", title: "Closes", readOnly: true, width: 92 },
    // yes / no / unclear, the reason on hover; admins correct it from a dropdown.
    {
      name: "europe", title: "Europe", width: 84, render: europeCell,
      ...(admin ? { type: "dropdown", source: ["", ...EUROPE_VERDICTS] } : { readOnly: true }),
    },
    ...TYPED_COLUMNS.map(([name, title, width]) => (admin
      ? { name, title, width, type: "dropdown", multiple: true, autocomplete: true, source: valuesOf(name) }
      : { name, title, readOnly: true, width, render: fullTextTitle })),
    { name: "salary", title: "Salary", readOnly: true, width: 150, render: fullTextTitle },
    // Shown with thousands separators; sorting() below reads them as numbers.
    // (Not type "numeric": Jspreadsheet sorts those as Number(value), which
    // turns a blank into 0.)
    { name: "salary_min", title: "Min", readOnly: true, width: 90, align: "right", render: payCell },
    { name: "salary_max", title: "Max", readOnly: true, width: 90, align: "right", render: payCell },
    { name: "salary_currency", title: "Currency", readOnly: true, width: 76 },
    {
      name: "salary_period", title: "Period", readOnly: true, width: 86, type: "dropdown",
      source: [{ id: "", name: "" }, ...Object.entries(PERIOD_LABELS).map(([id, name]) => ({ id, name }))],
    },
    { name: "other_tags", title: "Other tags", readOnly: true, width: 170, render: fullTextTitle },
    { name: "description", title: "Description", readOnly: true, width: 360, render: fullTextTitle },
  ];
  for (const column of columns) {
    column.align ??= column.type === "checkbox" ? "center" : "left";
    if (CORRECTABLE[column.name]) {
      column.readOnly = !admin;
      column.render = markCorrected(column.render);
    }
  }
  const col = Object.fromEntries(columns.map((c, i) => [c.name, i]));

  const rowOf = (job) => {
    const app = applications.get(job.id);
    const row = {
      id: job.id,
      liked: likedJobs.has(job.id),
      hidden: hiddenJobs.has(job.id),
      title: job.title || "Untitled role",
      fit: fitScores.get(job.id)?.score ?? "",
      status: app?.status || "",
      notes: app?.notes || "",
      organization: job.organization_name || "",
      board: splitSources(job).join(", "),
      posted: job.publication_date || "",
      closes: job.close_date || "",
      europe: job.europe || "",
      salary: job.salary_range || "",
      salary_min: job.salary_min === "" || job.salary_min == null ? "" : Number(job.salary_min),
      salary_max: job.salary_max === "" || job.salary_max == null ? "" : Number(job.salary_max),
      salary_currency: job.salary_currency || "",
      salary_period: job.salary_period || "",
      // Admins edit these as text, where ", " would be ambiguous ("Washington, DC").
      other_tags: splitList(job.other_tags).join(admin ? "; " : ", "),
      description: job.description || "",
    };
    // A multiple dropdown's value is its picks joined by ";".
    for (const [name] of TYPED_COLUMNS) row[name] = splitList(job[name]).join(admin ? ";" : ", ");
    return columns.map((c) => row[c.name]);
  };
  const data = list.map(rowOf);

  // Set while the grid itself writes a cell, so onchange doesn't treat it as an edit.
  let writing = false;

  // Show a job's row as it now is: after a correction the server re-derives
  // the salary numbers and typed columns too.
  const refreshRow = (instance, id) => {
    const job = byId.get(id);
    const rows = instance.options.data.length;
    let y = 0;
    while (y < rows && instance.getValueFromCoords(0, y) !== id) y++;
    if (!job || y === rows) return;
    const values = rowOf(job);
    writing = true;
    try {
      columns.forEach((c, x) => {
        if (CORRECTABLE[c.name]) instance.setValueFromCoords(x, y, values[x], true);
      });
    } finally {
      writing = false;
    }
  };
  const correct = async (instance, id, patch) => {
    try {
      Object.assign(byId.get(id), await saveCorrection(id, patch));
    } catch (err) {
      alert(`The correction wasn't saved: ${err.message}`);
    }
    refreshRow(instance, id);
  };
  // Jobs added by link aren't scraped, so there's nothing to correct: they're
  // edited by removing and adding them again.
  const isCustom = (id) => byId.get(id)?.source === "custom";

  gridEl = document.createElement("div");
  sheetEl.replaceChildren(gridEl);
  const wide = window.innerWidth > 600;
  [grid] = lib(gridEl, {
    worksheets: [{
      data,
      columns,
      tableOverflow: true,
      tableWidth: `${sheetEl.clientWidth}px`,
      tableHeight: `${Math.max(320, window.innerHeight - 40)}px`,
      // id, ★, ✕ and Title stay in view while scrolling sideways.
      freezeColumns: wide ? 4 : 0,
      columnSorting: true,
      filters: true,
      allowInsertRow: false,
      allowManualInsertRow: false,
      allowInsertColumn: false,
      allowManualInsertColumn: false,
      allowDeleteRow: false,
      allowDeleteColumn: false,
      allowRenameColumn: false,
      columnDrag: false,
      rowDrag: false,
      allowComments: false,
    }],
    // Never evaluate a cell as a formula: a title could start with "=".
    parseFormulas: false,
    // Blank cells last whichever way a column is sorted, numbers (including
    // "120,000" as displayed) by value, other text in natural order.
    sorting(order) {
      const asNumber = (v) => {
        if (typeof v === "number") return v;
        const plain = String(v).replace(/,/g, "");
        return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : null;
      };
      return ([, a], [, b]) => {
        const blankA = a === "" || a == null;
        const blankB = b === "" || b == null;
        if (blankA || blankB) return blankA - blankB;
        const x = asNumber(a);
        const y = asNumber(b);
        const cmp = x !== null && y !== null
          ? x - y
          : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
        return order ? -cmp : cmp;
      };
    },
    about: false,
    allowExport: false,
    onbeforechange(instance, cell, x, y, value) {
      if (writing) return undefined;
      if (CORRECTABLE[columns[x].name] && isCustom(instance.getValueFromCoords(0, y))) {
        return instance.getValueFromCoords(x, y);
      }
      if (Number(x) !== col.status || value) return undefined;
      // Clearing the status untracks the job, which would throw away its
      // notes and letter; that's done from the card, where they're visible.
      const app = applications.get(instance.getValueFromCoords(0, y));
      if (app && (app.notes || app.motivationLetter)) {
        setTimeout(() => alert("This application has notes or a letter. Untrack it from its card in the Tracked view."));
        return instance.getValueFromCoords(x, y);
      }
      return undefined;
    },
    onchange(instance, cell, x, y, value) {
      if (writing) return;
      const id = instance.getValueFromCoords(0, y);
      switch (Number(x)) {
        case col.liked:
        case col.hidden: {
          const set = Number(x) === col.liked ? likedJobs : hiddenJobs;
          if (BOOL(value)) set.add(id);
          else set.delete(id);
          saveIdSet(Number(x) === col.liked ? LIKED_KEY : HIDDEN_KEY, set);
          savePreferencesSoon();
          break;
        }
        case col.status: {
          const app = applications.get(id);
          if (!value) {
            if (app) deleteApplication(id);
          } else if (app) {
            updateApplication(id, "status", value);
          } else {
            const now = new Date().toISOString();
            saveApplication(id, { status: value, notes: "", motivationLetter: "", createdAt: now, updatedAt: now });
          }
          break;
        }
        case col.notes: {
          const text = String(value ?? "");
          if (applications.has(id)) {
            updateApplication(id, "notes", text);
          } else if (text) {
            // Notes on an untracked job start tracking it, as on a card.
            const now = new Date().toISOString();
            saveApplication(id, { status: "interested", notes: text, motivationLetter: "", createdAt: now, updatedAt: now });
            writing = true;
            instance.setValueFromCoords(col.status, y, "interested");
            writing = false;
          }
          break;
        }
        default: {
          const field = CORRECTABLE[columns[x].name];
          if (field && admin && !isCustom(id)) correct(instance, id, { [field]: String(value ?? "") });
          return;
        }
      }
      renderViewOptions();
    },
    contextMenu(instance, x, y, e, items) {
      const field = x == null ? undefined : CORRECTABLE[columns[x]?.name];
      const id = y == null ? null : instance.getValueFromCoords(0, y);
      const job = byId.get(id);
      if (admin && field && job && splitList(job.corrected).includes(field)) {
        items.unshift(
          { title: "Undo hand correction", onclick: () => correct(instance, id, { [field]: null }) },
          { type: "line" },
        );
      }
      return items;
    },
  });
  wireGridFilters(columns);
}

/** The rows on screen, in the order shown, as a CSV file. */
let shownRows = [];

function csvField(value) {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function downloadCsv() {
  const columns = sheetColumns().filter((c) => c.export !== false);
  const header = ["Liked", "Not relevant", ...columns.map((c) => c.label), "Link", "Organization URL"];
  const lines = [header.map(csvField).join(",")];
  // The grid may have been re-sorted in place: export in its order. (Its
  // column filters are already applied: shownRows is what passed them.)
  const byId = new Map(shownRows.map((job) => [job.id, job]));
  const rows = grid ? grid.getData().map((row) => byId.get(row[0])).filter(Boolean) : shownRows;
  for (const job of rows) {
    lines.push([
      likedJobs.has(job.id) ? "yes" : "",
      hiddenJobs.has(job.id) ? "yes" : "",
      ...columns.map((c) => c.value(job)),
      job.link || "",
      job.organization_url || "",
    ].map(csvField).join(","));
  }
  // A BOM so Excel reads the file as UTF-8.
  const blob = new Blob(["﻿" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `hireme-jobs-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ── Filters in the URL ──────────────────────────────────────────────────────
// ?q=&tag=&source=&view=&sort= so a search can be bookmarked or shared. Only
// what differs from the defaults is written, and the sort only once chosen
// (an automatic "best fit" sort would mean nothing to someone else).
const DEFAULT_VIEW = "all";
const DEFAULT_SORT = "posted_desc";

function hasOption(select, value) {
  return [...select.options].some((o) => o.value === value);
}

function readFiltersFromUrl() {
  const params = new URLSearchParams(location.search);
  if (params.has("q")) searchEl.value = params.get("q");
  for (const tag of params.getAll("tag")) activeTags.add(tag);
  for (const source of params.getAll("source")) activeSources.add(source);
  const view = params.get("view");
  if (view && hasOption(viewEl, view)) viewEl.value = view;
  const sort = params.get("sort");
  if (sort && hasOption(sortEl, sort)) {
    sortEl.value = sort;
    sortChosen = true;
  }
}

function writeFiltersToUrl() {
  const url = new URL(location.href);
  for (const key of ["q", "tag", "source", "view", "sort"]) url.searchParams.delete(key);
  const q = searchEl.value.trim();
  if (q) url.searchParams.set("q", q);
  for (const tag of activeTags) url.searchParams.append("tag", tag);
  for (const source of activeSources) url.searchParams.append("source", source);
  if (viewEl.value !== DEFAULT_VIEW) url.searchParams.set("view", viewEl.value);
  if (sortChosen && sortEl.value !== DEFAULT_SORT) url.searchParams.set("sort", sortEl.value);
  if (url.href !== location.href) history.replaceState(history.state, "", url);
}

// ── Empty state ─────────────────────────────────────────────────────────────
// Says why nothing is shown and offers a way out: an empty view explains how
// jobs get there; otherwise each filter gets a button removing just it, with
// how many jobs that would bring back.
const EMPTY_VIEW_TEXT = {
  liked: "empty.liked",
  hidden: "empty.hidden",
  tracked: "empty.tracked",
  new: "empty.new",
};

function emptyButton(label, onclick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn--small";
  btn.textContent = label;
  btn.addEventListener("click", onclick);
  return btn;
}

function countShown({ term = searchEl.value.trim().toLowerCase(), tags = activeTags, sources = activeSources, europe = false, closed = false } = {}) {
  return jobs.filter((j) => {
    if (!matchesSearch(j, term) || !matchesView(j, viewEl.value)) return false;
    if ([...tags].some((t) => !splitTags(j).includes(t))) return false;
    if (sources.size && !splitSources(j).some((s) => sources.has(s))) return false;
    return (europe || matchesEurope(j)) && (closed || matchesClosed(j));
  }).length;
}

function renderEmptyState(term) {
  const view = viewEl.value;
  const message = document.createElement("p");
  const actions = document.createElement("div");
  actions.className = "empty-actions";
  const viewIsEmpty = view !== "all" && !jobs.some((j) => matchesView(j, view));
  if (viewIsEmpty) {
    message.textContent = t(EMPTY_VIEW_TEXT[view] || "empty.default");
    actions.append(emptyButton(t("empty.showAll"), () => {
      viewEl.value = "all";
      render();
    }));
  } else {
    message.textContent = t("empty.noMatch");
    const jobsLabel = (n) => tn("count.jobs", n);
    if (term) {
      actions.append(emptyButton(t("empty.search", { q: searchEl.value.trim(), jobs: jobsLabel(countShown({ term: "" })) }), () => {
        searchEl.value = "";
        render();
      }));
    }
    for (const tag of activeTags) {
      const rest = new Set([...activeTags].filter((t) => t !== tag));
      actions.append(emptyButton(t("empty.tag", { tag, jobs: jobsLabel(countShown({ tags: rest })) }), () => toggleTag(tag)));
    }
    for (const source of activeSources) {
      const rest = new Set([...activeSources].filter((s) => s !== source));
      actions.append(emptyButton(t("empty.board", { source, jobs: jobsLabel(countShown({ sources: rest })) }), () => toggleSource(source)));
    }
    const notEurope = countShown({ europe: true });
    if (!includeNotEurope && europeFilterApplies() && notEurope) {
      actions.append(emptyButton(t("empty.notEurope", { jobs: jobsLabel(notEurope) }), () => europeToggleEl.click()));
    }
    const closed = countShown({ closed: true });
    if (!includeClosed && europeFilterApplies() && closed) {
      actions.append(emptyButton(t("empty.closed", { jobs: jobsLabel(closed) }), () => closedToggleEl.click()));
    }
    if (term || activeTags.size || activeSources.size) {
      actions.append(emptyButton(t("empty.clear"), () => {
        searchEl.value = "";
        activeTags.clear();
        activeSources.clear();
        render();
      }));
    }
  }
  emptyEl.replaceChildren(message, actions);
}

// ── Tracked jobs as a board ─────────────────────────────────────────────────
// In the Tracked view (cards layout), a column per status with compact cards,
// moved by dragging or with each card's status select. Notes and letters stay
// in the list ("Details" switches to it).
const TRACKED_LAYOUT_KEY = "jobBoard.trackedLayout";
const trackedLayoutEl = document.getElementById("trackedLayout");
let trackedLayout = "list";
try {
  trackedLayout = localStorage.getItem(TRACKED_LAYOUT_KEY) === "board" ? "board" : "list";
} catch {}

function setTrackedLayout(value) {
  trackedLayout = value;
  try {
    localStorage.setItem(TRACKED_LAYOUT_KEY, value);
  } catch {}
  render();
}

function showTrackedBoard() {
  return viewEl.value === "tracked" && layoutEl.value !== "table" && trackedLayout === "board";
}

function renderTrackedLayoutSwitch(table) {
  trackedLayoutEl.hidden = viewEl.value !== "tracked" || table;
  for (const btn of trackedLayoutEl.querySelectorAll("button")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.layout === trackedLayout));
  }
}

function moveApplication(jobId, status) {
  if (!VALID_STATUSES.includes(status) || applications.get(jobId)?.status === status) return;
  updateApplication(jobId, "status", status);
  render();
}

function boardCard(job) {
  const status = applications.get(job.id).status;
  const card = document.createElement("article");
  card.className = "board-card";
  card.dataset.id = job.id;
  card.draggable = true;
  card.addEventListener("dragstart", (e) => {
    e.dataTransfer.setData("text/plain", job.id);
    e.dataTransfer.effectAllowed = "move";
    card.classList.add("dragging");
  });
  card.addEventListener("dragend", () => card.classList.remove("dragging"));

  const title = document.createElement(job.delisted && !job.link ? "span" : "a");
  title.className = "board-title";
  if (title.tagName === "A") {
    title.href = job.link || "#";
    title.target = "_blank";
    title.rel = "noopener noreferrer";
  }
  title.textContent = job.title || "Untitled role";
  const org = document.createElement("div");
  org.className = "board-meta";
  org.textContent = [job.organization_name, job.delisted ? t("card.delisted") : job.closed ? "Posting closed" : job.close_date ? formatCloses(job.close_date) : ""]
    .filter(Boolean).join(" · ");

  const select = document.createElement("select");
  select.className = `card-status-select app-badge--${status}`;
  select.setAttribute("aria-label", `Status of ${job.title || "this job"}`);
  for (const s of VALID_STATUSES) select.add(new Option(STATUS_LABELS[s], s));
  select.value = status;
  select.addEventListener("change", () => moveApplication(job.id, select.value));

  const details = document.createElement("button");
  details.type = "button";
  details.className = "btn btn--link btn--small board-details";
  details.textContent = "Details";
  details.addEventListener("click", () => {
    setTrackedLayout("list");
    jobsEl.querySelector(`article.job[data-id="${CSS.escape(job.id)}"]`)?.scrollIntoView({ block: "center" });
  });

  const row = document.createElement("div");
  row.className = "board-actions";
  row.append(select, details);
  card.append(title, org, row);
  return card;
}

function trackedBoard(list) {
  const board = document.createElement("div");
  board.className = "tracked-board";
  for (const status of VALID_STATUSES) {
    const jobsHere = list.filter((j) => applications.get(j.id)?.status === status);
    const column = document.createElement("section");
    column.className = "board-column";
    column.dataset.status = status;
    column.setAttribute("aria-label", STATUS_LABELS[status]);
    const head = document.createElement("h3");
    head.className = "board-head";
    const count = document.createElement("span");
    count.className = "board-count";
    count.textContent = String(jobsHere.length);
    head.append(`${STATUS_LABELS[status]} `, count);
    column.append(head, ...jobsHere.map(boardCard));
    column.addEventListener("dragover", (e) => {
      e.preventDefault();
      column.classList.add("drop-target");
    });
    column.addEventListener("dragleave", () => column.classList.remove("drop-target"));
    column.addEventListener("drop", (e) => {
      e.preventDefault();
      column.classList.remove("drop-target");
      moveApplication(e.dataTransfer.getData("text/plain"), status);
    });
    board.appendChild(column);
  }
  return board;
}

for (const btn of trackedLayoutEl.querySelectorAll("button")) {
  btn.addEventListener("click", () => setTrackedLayout(btn.dataset.layout));
}

function render() {
  writeFiltersToUrl();
  renderSetup();
  const term = searchEl.value.trim().toLowerCase();
  const table = layoutEl.value === "table";
  const all = viewEl.value === "tracked" ? [...jobs, ...delistedJobs()] : jobs;
  const unfiltered = all.filter(
    (j) =>
      matchesSearch(j, term) &&
      matchesActiveTags(j) &&
      matchesActiveSources(j) &&
      matchesView(j, viewEl.value)
  );
  const base = unfiltered.filter((j) => matchesEurope(j) && matchesClosed(j));
  const notEurope = unfiltered.filter((j) => j.europe === "no").length;
  const closedCount = unfiltered.filter((j) => j.closed && matchesEurope(j)).length;
  closedToggleEl.hidden = !closedCount || !europeFilterApplies();
  closedToggleEl.setAttribute("aria-pressed", String(includeClosed));
  closedToggleEl.textContent = t(includeClosed ? "closed.hide" : "closed.show", { n: closedCount });
  europeToggleEl.hidden = !notEurope || !europeFilterApplies();
  europeToggleEl.setAttribute("aria-pressed", String(includeNotEurope));
  europeToggleEl.textContent = t(includeNotEurope ? "europe.hide" : "europe.show", { n: notEurope });
  gridBase = table ? base : [];
  const filtered = table && gridFilters.size ? base.filter((j) => matchesGridFilters(j)) : base;
  const sorted = sortJobs(filtered, sortEl.value);

  renderSourceFilters();
  renderActiveTags();
  renderViewOptions();
  countEl.textContent = tn("count.jobs", sorted.length);
  // The cards are rebuilt from scratch: save what's being typed first.
  closeLiveFields();
  jobsEl.innerHTML = "";
  emptyEl.hidden = sorted.length > 0;
  if (!sorted.length) renderEmptyState(term);

  document.body.classList.toggle("layout-table", table);
  jobsEl.hidden = table;
  sheetEl.hidden = !table || !sorted.length;
  detailTogglesEl.hidden = table;
  renderTrackedLayoutSwitch(table);
  document.getElementById("keyboardHint").hidden = table || !sorted.length;
  downloadCsvEl.hidden = !table || !sorted.length;
  // Shown even when the filters leave no rows (and so no grid to undo them in).
  clearGridFiltersEl.hidden = !table || !gridFilters.size;
  clearGridFiltersEl.textContent = `Clear column filters (${gridFilters.size})`;
  if (table) {
    shownRows = sorted;
    if (sorted.length) renderSheet(sorted);
    else destroyGrid();
    return;
  }
  destroyGrid();
  sheetEl.replaceChildren();
  // Sorted by fit, poor matches fold away below the rest ("For you").
  if (showTrackedBoard()) {
    jobsEl.appendChild(trackedBoard(sorted));
    return;
  }
  const fold = sortEl.value === "fit_desc";
  const low = fold ? sorted.filter(isLowFit) : [];
  for (const job of fold ? sorted.filter((j) => !isLowFit(j)) : sorted) {
    jobsEl.appendChild(jobCard(job));
  }
  if (low.length) {
    const shown = sorted.length - low.length;
    countEl.textContent = t("count.withLow", { jobs: tn("count.jobs", shown), low: low.length });
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "low-fit-toggle";
    toggle.setAttribute("aria-expanded", String(showLowFit));
    toggle.textContent = `${showLowFit ? "▾" : "▸"} ${t("lowFit.toggle", { n: low.length, min: LOW_FIT })}`;
    toggle.addEventListener("click", () => {
      showLowFit = !showLowFit;
      render();
    });
    jobsEl.appendChild(toggle);
    if (showLowFit) for (const job of low) jobsEl.appendChild(jobCard(job));
  }
  requestAnimationFrame(updateDescriptionToggles);
}

// Switching language redraws what this file wrote: the list and its
// controls, the checklist, and (logged in) the profile's statuses.
onLanguageChange = () => {
  renderSourceFilters();
  renderViewOptions();
  render();
  if (isLoggedIn()) updateAuthUI();
};

async function init() {
  updateAuthUI();
  countEl.textContent = t("count.loading");
  const res = await fetch("/api/jobs");
  jobs = await res.json();
  readFiltersFromUrl();
  render();
  maybeShowLoginNudge();
  loadPreferences();
  loadApplications();
  loadFit();
  loadCustomJobs();
  loadAdmin();
}

searchEl.addEventListener("input", render);
// Search is focused on load; Esc leaves it so the triage keys (j/k/l/h…) work.
searchEl.addEventListener("keydown", (e) => {
  if (e.key === "Escape") searchEl.blur();
});
sortEl.addEventListener("change", () => {
  tableSort = null;
  sortChosen = true;
  render();
});
viewEl.addEventListener("change", render);
closedToggleEl.addEventListener("click", () => {
  includeClosed = !includeClosed;
  try {
    localStorage.setItem(CLOSED_KEY, includeClosed ? "1" : "0");
  } catch {}
  render();
});
europeToggleEl.addEventListener("click", () => {
  includeNotEurope = !includeNotEurope;
  try {
    localStorage.setItem(EUROPE_KEY, includeNotEurope ? "1" : "0");
  } catch {}
  render();
});
layoutEl.addEventListener("change", () => {
  localStorage.setItem(LAYOUT_KEY, layoutEl.value);
  // Keep a ?layout=table link pointing at the layout actually shown.
  const url = new URL(location.href);
  if (layoutEl.value === "table") url.searchParams.set("layout", "table");
  else url.searchParams.delete("layout");
  history.replaceState(null, "", url);
  render();
});
downloadCsvEl.addEventListener("click", downloadCsv);
clearGridFiltersEl.addEventListener("click", () => {
  gridFilters.clear();
  render();
});

init();
