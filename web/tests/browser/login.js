// Hireme's own login page at #login: no redirect to altfresh. The account
// server is stubbed here; each mode sends the right call, errors read well,
// and a reset link lands in "Set a new password".
const realFetch = window.fetch;
const calls = [];
let reply = () => ({ status: 200, body: {} });
window.fetch = async (url, init) => {
  if (!String(url).startsWith(AUTH_URL)) return realFetch(url, init);
  const path = String(url).slice(`${AUTH_URL}/auth`.length);
  const body = init?.body ? JSON.parse(init.body) : null;
  calls.push({ path, body });
  const { status, body: out, token } = reply(path, body);
  return new Response(JSON.stringify(out), { status, headers: token ? { "set-auth-token": token } : {} });
};
let reloaded = 0;
loginReload = () => { reloaded++; };
const section = document.getElementById("login");
const form = document.getElementById("loginForm");
const field = (name) => form.elements[name];
const visible = (name) => !field(name).closest(".login-field").hidden;
const error = () => document.getElementById("loginError");
const notice = () => document.getElementById("loginNotice");
const submit = async () => { form.requestSubmit(); await wait(50); };
const fill = (values) => { for (const [k, v] of Object.entries(values)) field(k).value = v; };
const goto = (mode) => section.querySelector(`[data-goto="${mode}"]`).click();

try {
  login();
  await wait(50);
  check("opens at #login, not a redirect", location.hash === "#login" && location.origin !== AUTH_URL);
  check("jobs step aside", document.body.classList.contains("login-view") && getComputedStyle(document.getElementById("jobs")).display === "none");
  check("login mode: identifier and password only", visible("identifier") && visible("password") && !visible("email") && !visible("name"));

  // Wrong password
  fill({ identifier: "someone", password: "nope12345" });
  reply = () => ({ status: 401, body: { code: "INVALID_USERNAME_OR_PASSWORD", message: "Invalid" } });
  await submit();
  check("username goes to /sign-in/username", calls.at(-1).path === "/sign-in/username" && calls.at(-1).body.username === "someone");
  check("wrong password message", !error().hidden && /wrong/i.test(error().textContent), error().textContent);
  check("button back to normal", !document.getElementById("loginSubmit").disabled && document.getElementById("loginSubmit").textContent === "Log in");

  // Email login succeeds
  calls.length = 0;
  fill({ identifier: "me@example.org", password: "right-password" });
  reply = () => ({ status: 200, body: { user: { name: "Ema", username: "ema" } }, token: "sess-1" });
  await submit();
  check("email goes to /sign-in/email", calls[0].path === "/sign-in/email" && calls[0].body.email === "me@example.org");
  check("signed in: reload with the token", reloaded === 1 && location.hash.includes("token=sess-1") && location.hash.includes("user=Ema"), location.hash);

  // Back on the page (a real reload would sign in; here we stay logged out).
  history.replaceState(null, "", "/#login");
  showRoute();
  // Register: username from the email, retried when taken
  goto("register");
  check("register shows name, email, password", visible("name") && visible("email") && visible("password") && !visible("identifier"));
  check("register title", section.querySelector(".login-title").textContent === "Create an account");
  check("typed email carried over", field("email").value === "me@example.org");
  fill({ name: "Ema Nová", email: "Ema.Nova+jobs@example.org", password: "short" });
  calls.length = 0;
  await submit();
  check("short password caught before sending", calls.length === 0 && /8 characters/.test(error().textContent), error().textContent);
  field("password").value = "long-enough";
  let tries = 0;
  reply = (path) => {
    if (path !== "/sign-up/email") return { status: 404, body: {} };
    return ++tries === 1
      ? { status: 422, body: { code: "USERNAME_IS_ALREADY_TAKEN", message: "taken" } }
      : { status: 200, body: { user: { name: "Ema Nová" } }, token: "sess-2" };
  };
  await submit();
  check("username from email", calls[0].body.username === "ema.novajobs", calls[0].body.username);
  check("retried with a suffix", /^ema\.novajobs\d{3}$/.test(calls[1]?.body.username), calls[1]?.body.username);
  check("emails come back to hireme", calls[0].body.callbackURL === `${location.origin}/` && calls[0].body.name === "Ema Nová");
  check("registered: reload with the token", reloaded === 2 && location.hash.includes("token=sess-2"));

  history.replaceState(null, "", "/#login");
  showRoute();
  goto("register");
  fill({ name: "X", email: "taken@example.org", password: "long-enough" });
  reply = () => ({ status: 422, body: { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", message: "exists" } });
  await submit();
  check("existing email explained", /already an account/.test(error().textContent), error().textContent);

  // Forgot
  goto("login");
  goto("forgot");
  check("forgot shows email only", visible("email") && !visible("password") && !visible("identifier"));
  calls.length = 0;
  reply = () => ({ status: 200, body: { status: true } });
  fill({ email: "taken@example.org" });
  await submit();
  check("reset link points back here", calls[0].path === "/request-password-reset" && calls[0].body.redirectTo === `${location.origin}/?reset=1`);
  check("back to login with a notice", section.dataset.mode === "login" && !notice().hidden && field("identifier").value === "taken@example.org");

  // Landing from the emailed link
  history.replaceState(null, "", "/?reset=1&token=rst-1");
  handleResetLink();
  showRoute();
  check("reset link opens 'Set a new password'", section.dataset.mode === "reset" && location.hash === "#login" && !location.search.includes("token"),
    `${section.dataset.mode} ${location.href}`);
  check("new password label", document.getElementById("loginPasswordLabel").textContent === "New password");
  calls.length = 0;
  fill({ password: "brand-new-pass" });
  await submit();
  check("reset sends the token", calls[0].path === "/reset-password" && calls[0].body.token === "rst-1" && calls[0].body.newPassword === "brand-new-pass");
  check("then asks to log in", section.dataset.mode === "login" && /Password changed/.test(notice().textContent));

  history.replaceState(null, "", "/?reset=1&error=INVALID_TOKEN");
  handleResetLink();
  showRoute();
  check("bad reset link explained", section.dataset.mode === "forgot" && /invalid or has expired/.test(error().textContent));

  // Slovak, and a language switch redraws the current mode
  goto("login");
  goto("register");
  setLang("sk");
  check("Slovak register title", section.querySelector(".login-title").textContent === "Vytvoriť účet", section.querySelector(".login-title").textContent);
  setLang("en");

  // Network down
  goto("login");
  window.fetch = async () => { throw new TypeError("Failed to fetch"); };
  fill({ identifier: "someone", password: "whatever1" });
  await submit();
  check("network error explained", /Couldn't reach/.test(error().textContent), error().textContent);
} finally {
  window.fetch = realFetch;
  history.replaceState(null, "", "/");
  showRoute();
}
