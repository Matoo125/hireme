// Header and intro in English or Slovak: ?lang= wins and is remembered, the
// switch flips it in place (keeping filters in the URL), and logged in only
// the headline and lead of the intro stay.
const title = () => document.getElementById("introTitle").textContent;
const sw = document.getElementById("langSwitch");

check("English by default here", lang === "en" && /We are here to help/.test(title()) && document.documentElement.lang === "en");
check("switch offers Slovak", sw.textContent === "Slovensky" && /lang=sk/.test(sw.getAttribute("href")));

history.replaceState(null, "", "/?q=policy&layout=table");
sw.click();
check("switch turns the page Slovak", lang === "sk" && /Sme tu/.test(title()) && document.documentElement.lang === "sk");
check("header too", document.getElementById("loginBtn").textContent === "Prihlásiť sa" && document.title.includes("zo Slovenska"));
check("intro links kept", document.querySelector('[data-i18n-html="intro.ea"] a').href.startsWith("https://www.efektivnyaltruizmus.sk"));
const url = new URL(location.href);
check("URL names the language, filters kept", url.searchParams.get("lang") === "sk" && url.searchParams.get("q") === "policy", url.search);
check("remembered", localStorage.getItem("hireme.lang") === "sk");
check("switch now offers English", sw.textContent === "English" && /lang=en/.test(sw.getAttribute("href")));

localStorage.setItem("hireme.lang", "sk");
history.replaceState(null, "", "/?lang=en");
check("?lang= wins over the remembered one", pickLang() === "en" && localStorage.getItem("hireme.lang") === "en");
history.replaceState(null, "", "/");
check("then remembered without it", pickLang() === "en");
localStorage.removeItem("hireme.lang");
check("unknown ?lang ignored", (history.replaceState(null, "", "/?lang=xx"), pickLang()) === "en");
setLang("en");

const how = document.querySelector(".intro-how");
check("logged out: the whole intro", how.offsetParent !== null);
await signIn("user");
updateAuthUI();
check("logged in: headline and lead only", how.offsetParent === null && document.getElementById("introTitle").offsetParent !== null);
logout();
