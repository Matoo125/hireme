// Text in English and Slovak. Elements name their text with data-i18n="key"
// (plain text) or data-i18n-html="key" (text with links; only ever filled
// from this file). So far: the header and the intro; the rest of the page
// is English.
//
// The language: ?lang=sk|en in the URL (kept, so links can name it), else the
// last one chosen in this browser, else Slovak for a Slovak or Czech browser
// and English for any other.

const BOARD_LINKS =
  '<a href="https://jobs.80000hours.org" target="_blank" rel="noopener">80,000 Hours</a>, ' +
  '<a href="https://jobs.probablygood.org" target="_blank" rel="noopener">Probably Good</a>, ' +
  '<a href="https://www.effectivealtruism.org/opportunities" target="_blank" rel="noopener">EA Opportunities Board</a>';
const AAC_LINK = '<a href="https://animaladvocacycareers.org/job-board/" target="_blank" rel="noopener">Animal Advocacy Careers</a>';
const EA_SK_LINK = '<a href="https://www.efektivnyaltruizmus.sk/" target="_blank" rel="noopener">Efektívny altruizmus Slovensko</a>';
const PAUSEAI_SK_LINK = '<a href="https://pauseai.sk/" target="_blank" rel="noopener">PauseAI Slovensko</a>';

const I18N = {
  en: {
    "page.title": "Hireme.sk: EA jobs you can take from Slovakia",
    "lang.switch": "Slovensky",
    "nav.people": "People open to work",
    "nav.login": "Log in",
    "nav.profile": "Your profile",
    "nav.logout": "Log out",
    "intro.title": "Getting an EA job can be hard. We are here to help.",
    "intro.lead": "Every remote EA job you can take from Slovakia, ranked by how well it fits your CV.",
    "intro.how":
      `Every day we collect jobs from ${BOARD_LINKS} and ${AAC_LINK}. Log in and upload your CV: ` +
      "Claude scores how well each job fits you, so your best matches come first. You can also see " +
      'everything as a <a href="?layout=table">table</a> or download it as CSV.',
    "intro.ea":
      "New to effective altruism? It's about finding the best ways to help others and putting them " +
      `into practice. Start with ${EA_SK_LINK}.`,
    "intro.pauseai":
      `Worried about where AI is heading? ${PAUSEAI_SK_LINK} is a volunteer group asking for an ` +
      "international pause on training the most powerful AI systems.",
  },
  sk: {
    "page.title": "Hireme.sk: EA práca, ktorú môžeš robiť zo Slovenska",
    "lang.switch": "English",
    "nav.people": "Ľudia hľadajúci prácu",
    "nav.login": "Prihlásiť sa",
    "nav.profile": "Tvoj profil",
    "nav.logout": "Odhlásiť sa",
    "intro.title": "Získať prácu v efektívnom altruizme môže byť ťažké. Sme tu, aby sme ti pomohli.",
    "intro.lead": "Všetky EA ponuky práce na diaľku, ktoré môžeš robiť zo Slovenska, zoradené podľa toho, ako sedia k tvojmu CV.",
    "intro.how":
      `Každý deň zbierame ponuky z ${BOARD_LINKS} a ${AAC_LINK}. Prihlás sa a nahraj svoje CV: ` +
      "Claude ohodnotí, ako ti sedí každá ponuka, a najlepšie zhody uvidíš ako prvé. Všetko si môžeš " +
      'pozrieť aj ako <a href="?layout=table">tabuľku</a> alebo stiahnuť ako CSV.',
    "intro.ea":
      "Efektívny altruizmus je pre teba nový? Ide o hľadanie najlepších spôsobov, ako pomáhať druhým, " +
      `a ich uplatňovanie v praxi. Začni na stránke ${EA_SK_LINK}.`,
    "intro.pauseai":
      `Znepokojuje ťa, kam smeruje umelá inteligencia? ${PAUSEAI_SK_LINK} je dobrovoľnícka iniciatíva, ` +
      "ktorá žiada medzinárodnú dohodu o dočasnej pauze v tréningu najvýkonnejších systémov AI.",
  },
};

const LANG_KEY = "hireme.lang";

function pickLang() {
  const fromUrl = new URLSearchParams(location.search).get("lang");
  if (fromUrl in I18N) {
    try { localStorage.setItem(LANG_KEY, fromUrl); } catch {}
    return fromUrl;
  }
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved in I18N) return saved;
  } catch {}
  const browser = (navigator.languages || [navigator.language]).map((l) => String(l).slice(0, 2).toLowerCase());
  return browser.find((l) => l === "sk" || l === "cs") ? "sk" : "en";
}

let lang = pickLang();

// The text for key in the current language (English when Slovak lacks it).
function t(key) {
  return I18N[lang][key] ?? I18N.en[key] ?? key;
}

function applyI18n() {
  document.documentElement.lang = lang;
  document.title = t("page.title");
  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll("[data-i18n-html]")) el.innerHTML = t(el.dataset.i18nHtml);
  const other = lang === "sk" ? "en" : "sk";
  const link = document.getElementById("langSwitch");
  if (link) {
    link.lang = other;
    link.hreflang = other;
    const url = new URL(location.href);
    url.searchParams.set("lang", other);
    link.href = url.pathname + url.search;
  }
}

function setLang(next) {
  if (!(next in I18N)) return;
  lang = next;
  try { localStorage.setItem(LANG_KEY, lang); } catch {}
  const url = new URL(location.href);
  url.searchParams.set("lang", lang);
  history.replaceState(history.state, "", url);
  applyI18n();
}

document.addEventListener("click", (e) => {
  const link = e.target.closest("#langSwitch");
  if (!link) return;
  e.preventDefault();
  setLang(lang === "sk" ? "en" : "sk");
});

applyI18n();
