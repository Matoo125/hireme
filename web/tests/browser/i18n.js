// Header and intro in English or Slovak: ?lang= wins and is remembered, the
// switch flips it in place (keeping filters in the URL), and logged in only
// the headline and lead of the intro stay.
layoutEl.value = "cards";
layoutEl.dispatchEvent(new Event("change"));
await wait(200);
const title = () => document.getElementById("introTitle").textContent;
const sw = document.getElementById("langSwitch");

check("English by default here", lang === "en" && /We are here to help/.test(title()) && document.documentElement.lang === "en");
check("switch offers Slovak", sw.textContent === "Slovensky" && /lang=sk/.test(sw.getAttribute("href")));

searchEl.value = "policy";
render();
sw.click();
check("switch turns the page Slovak", lang === "sk" && /Sme tu/.test(title()) && document.documentElement.lang === "sk");
check("header too", document.getElementById("loginBtn").textContent === "Prihlásiť sa" && document.title.includes("zo Slovenska"));
check("intro links kept", document.querySelector('[data-i18n-html="intro.ea"] a').href.startsWith("https://www.efektivnyaltruizmus.sk"));
check("intro names Projekt Empatia", document.querySelector('[data-i18n-html="intro.local"] a[href^="https://projektempatia.sk"]') !== null);
check("controls too", searchEl.placeholder.startsWith("Hľadaj") && sortEl.selectedOptions[0].textContent === "Najnovšie");
check("count with Slovak plurals", /^\d+ (ponuka|ponuky|ponúk)$/.test(countEl.textContent), countEl.textContent);
check("plural forms", tn("count.jobs", 1) === "1 ponuka" && tn("count.jobs", 3) === "3 ponuky" && tn("count.jobs", 5) === "5 ponúk"
  && tn("closes.days", 2) === "Uzávierka o 2 dni" && tn("posted.days", 5) === "Pridané pred 5 dňami");
check("board terms", boardTerm("Full-time") === "Plný úväzok" && boardTerm("Something new") === "Something new");
const facts = buildFactsRow({ job_type: "Part-time", cause_area: "Animal welfare", experience: "Entry-level", salary_min: "20", salary_max: "20", salary_currency: "EUR", salary_period: "hour", europe: "yes" });
check("card facts in Slovak", [...facts.children].map((x) => x.textContent).join(" | ") === "Čiastočný úväzok | Ochrana zvierat | Bez praxe | €20/hod. | Otvorené pre Európu",
  [...facts.children].map((x) => x.textContent).join(" | "));
const card = jobsEl.querySelector("article.job");
check("cards redrawn", /Páči sa mi/.test(card.textContent) && /Pridané|Uzávierka/.test(card.textContent), card.textContent.slice(0, 200));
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
check("back to English everywhere", countEl.textContent.endsWith("jobs") && /Like/.test(jobsEl.querySelector("article.job").textContent));

const how = document.querySelector(".intro-how");
check("logged out: the whole intro", how.offsetParent !== null);
await signIn("user");
updateAuthUI();
check("logged in: headline and lead only", how.offsetParent === null && document.getElementById("introTitle").offsetParent !== null);
logout();
