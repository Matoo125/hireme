// Text in English and Slovak.
//
// In the HTML, elements name their text: data-i18n="key" (plain text),
// data-i18n-html="key" (text with links or markup; only ever filled from this
// file), data-i18n-ph / -title / -aria (placeholder, title, aria-label).
// In app.js: t(key, {vars}) and tn(key, n, {vars}) for counts, whose entries
// hold one form per plural category ({one, few, other}; {n} is the count).
//
// Not translated yet: the application tracker (notes, drafts, kit, board),
// the table layout, and what comes from the boards or from Claude (titles,
// descriptions, fit reasons). Job types and common cause areas are.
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
const EMPATIA_LINK = '<a href="https://projektempatia.sk/" target="_blank" rel="noopener">Projekt Empatia</a>';
const KEYS_HINT = (words) =>
  `${words[0]} (<kbd>Esc</kbd> ${words[1]}): <kbd>j</kbd>/<kbd>k</kbd> ${words[2]} · <kbd>l</kbd> ${words[3]} · ` +
  `<kbd>h</kbd> ${words[4]} · <kbd>u</kbd> ${words[5]} · <kbd>o</kbd> ${words[6]}`;

const I18N = {
  en: {
    "page.title": "Hireme.sk: EA jobs you can take from Slovakia",
    "lang.switch": "Slovensky",
    "nav.people": "People open to work",
    "nav.login": "Log in",
    "nav.profile": "Your profile",
    "nav.logout": "Log out",

    // Login page (#login)
    "login.title.login": "Log in",
    "login.title.register": "Create an account",
    "login.title.forgot": "Reset your password",
    "login.title.reset": "Set a new password",
    "login.help.login": "Log in to get fit scores for your CV, email alerts and a tracker for your applications.",
    "login.help.register": "Free, and nobody else sees your CV. You get fit scores for your CV, email alerts and a tracker for your applications.",
    "login.help.forgot": "Enter the email address of your account and we'll send you a link to set a new password.",
    "login.help.reset": "Choose a new password. Other devices where you're logged in will be logged out.",
    "login.name": "Your name",
    "login.identifier": "Email or username",
    "login.email": "Email",
    "login.password": "Password",
    "login.newPassword": "New password",
    "login.passwordHint": "At least 8 characters.",
    "login.submit.login": "Log in",
    "login.submit.register": "Create account",
    "login.submit.forgot": "Send reset link",
    "login.submit.reset": "Set password",
    "login.toForgot": "Forgot your password?",
    "login.newHere": "New here?",
    "login.toRegister": "Create an account",
    "login.haveAccount": "Already have an account?",
    "login.toLogin": "Log in",
    "login.shared": 'The account is shared with <a href="https://altfresh.sk/">altfresh.sk</a>: if you have one there, log in with it.',
    "login.working": "Just a moment…",
    "login.err.missing": "Fill in every field.",
    "login.err.email": "That doesn't look like an email address.",
    "login.err.short": "The password needs at least 8 characters.",
    "login.err.wrong": "Wrong email, username or password.",
    "login.err.exists": "There's already an account with this email. Log in, or reset your password.",
    "login.err.tooMany": "Too many attempts. Wait a minute and try again.",
    "login.err.network": "Couldn't reach the login server. Check your connection and try again.",
    "login.err.resetLink": "That reset link is invalid or has expired. Request a new one.",
    "login.err.other": "Something went wrong: {msg}",
    "login.sent": "If that address has an account, a reset link is on its way. Check your inbox.",
    "login.resetDone": "Password changed. Log in with the new one.",

    "intro.title": "Getting an EA job can be hard. We are here to help.",
    "intro.lead": "Every remote EA job you can take from Slovakia, ranked by how well it fits your CV.",
    "intro.how":
      `Every day we collect jobs from ${BOARD_LINKS} and ${AAC_LINK}. Log in and upload your CV: ` +
      "Claude scores how well each job fits you, so your best matches come first. You can also see " +
      'everything as a <a href="?layout=table">table</a> or download it as CSV.',
    "intro.ea":
      "New to effective altruism? It's about finding the best ways to help others and putting them " +
      `into practice. Start with ${EA_SK_LINK}.`,
    "intro.local":
      `Other ways to help in Slovakia: ${PAUSEAI_SK_LINK}, volunteers asking for an international pause on ` +
      `training the most powerful AI systems, and ${EMPATIA_LINK}, talks and workshops on empathy toward ` +
      "animals in Slovak schools.",

    // Profile
    "profile.back": "← Back to jobs",
    "profile.title": "Your profile",
    "profile.cv.title": "Your CV",
    "profile.cv.help":
      "Upload your CV as a PDF. Claude then gives every job a fit score from 0 to 100 with a one-line reason, " +
      "and the best matches come first. Nobody else sees your CV.",
    "cv.download": "Download",
    "cv.delete": "Delete",
    "cv.upload": "Upload CV",
    "cv.uploading": "Uploading…",
    "cv.done": "CV uploaded.",
    "cv.doneScoredLater": "CV uploaded. You've changed it a few times today, so jobs are scored against it with the next daily update.",
    "fit.unreadable": "Your CV couldn't be read, so jobs aren't scored. Check that the PDF opens without a password and isn't very long, then upload it again.",
    "cv.uploaded": "uploaded {date}",
    "cv.confirmDelete": "Delete your CV?",
    "cv.advice": "Suggest improvements",
    "cv.adviceAgain": "Suggest again",
    "cv.adviceHelp": "Compares your CV with the jobs you liked, track or fit best.",
    "cv.adviceGenerating": "Reading your CV next to your jobs… this takes up to a minute or two.",
    "cv.adviceStale": "These suggestions are for your previous CV. Ask again for your current one.",
    "cv.adviceDate": "Suggested {date}.",
    "cv.adviceChange": "What to change",
    "cv.adviceKeep": "Keep",
    "cv.adviceHelps": "Helps with: {titles}",
    "fit.scoring": "Scoring every job against your CV: {progress}. This takes a few minutes; you can keep browsing.",
    "fit.starting": "starting",
    "fit.progress": "{n} done so far",

    "profile.alerts.title": "New jobs for you",
    "profile.alerts.help": "When new jobs fit your CV well, get them by email or in a feed reader. Both need your CV first.",
    "digest.label": "Email me new jobs that fit my CV:",
    "digest.submit": "Email me",
    "digest.stop": "Stop emails",
    "digest.reminders": "Also remind me 3 days before a job I liked or track closes, if I haven't applied yet",
    "digest.unavailable": "Email digests aren't set up on this server yet.",
    "digest.pending": "Check {email} for a confirmation link. Nothing is sent until you confirm.",
    "digest.on": "On: an email after each daily update that finds new jobs with fit {min} or more, open to Europe.",
    "digest.onNoScores": "On, but your account has no fit scores yet, so nothing is sent until it does.",
    "digest.off": "Off.",
    "feed.label": "Get new jobs that fit my CV in a feed reader (RSS)",
    "feed.copy": "Copy link",
    "feed.rotate": "New link",
    "feed.off": "Off. Turn it on for a private link to add to your feed reader.",
    "feed.noScores": "Your account has no fit scores yet, so the feed stays empty until it does.",
    "feed.on": "New jobs from the last 30 days with fit {min} or more, open to Europe. Keep the link private: anyone with it can read the feed.",
    "feed.confirmRotate": "Make a new link? The current one stops working.",

    "profile.page.title": "Your public page",
    "profile.page.help": "A page at <em>your-name</em>.hireme.sk built from your CV, listed under “People open to work” if you want.",
    "page.enable": "Make a public page from my CV (you check it before it's published)",
    "page.openToWork": 'I\'m open to work (shows an "Open to work" badge on my page)',
    "page.slug": "your-name",
    "page.saveAddress": "Save address",
    "page.edit": "Edit page",
    "page.remake": "Remake from CV",
    "page.editorNote": "Nothing changes on your public page until you publish. It shows only what's here: leave out anything you don't want public.",
    "page.save": "Save and preview",
    "page.cancel": "Cancel",
    "page.off": "Your page is off. Turn it on to make one from your CV.",
    "page.noCv": "Upload a CV first. Your page is made from it.",
    "page.generating": "Making your page from your CV…",
    "page.pending": "Your page is being updated…",
    "page.review": "Your page is ready to check. Nobody else can see it until you publish it.",
    "page.reviewLive": "These changes aren't public yet. The version you last published stays up until you publish this one.",
    "page.publish": "Publish this page",
    "page.previewTitle": "Preview of your page",
    "page.live": "Your page is live at ",
    "page.liveEdited": ", with your edits.",
    "page.outdated": ", with your edits. You've uploaded a new CV since: remake the page to use it (this replaces your edits).",
    "page.confirmRemake": "Remake your page from your CV? Your edits will be replaced.",
    "contact.email": "Where messages from your page go",
    "contact.submit": "Let people message me",
    "contact.turnOff": "Turn off",
    "contact.off": "Visitors can write to you from a form on your page. Your address is never shown.",
    "contact.pending": "Check your inbox and confirm the address. The form appears on your page once you do.",
    "contact.on": "Your page has a contact form. Messages are emailed to this address; it's never shown.",
    "contact.unavailable": "Messages aren't set up on this server.",

    "profile.answers.title": "Saved answers",
    "answers.help": "Answer common application questions once: your drafts use them, and each tracked job's kit lets you copy them.",
    "answers.add": "Add a question",
    "answers.question": "Question",
    "answers.notAnswered": "Not answered yet",
    "answers.answerAria": "Answer: {q}",
    "answers.newQuestion": "new question",
    "answers.remove": "Remove {q}",
    "answers.thisQuestion": "this question",
    "answers.loadFailed": "Couldn't load your saved answers. Reload the page to try again.",
    "answers.saveFailed": "Couldn't save your answers.",

    // Checklist
    "setup.title": "Get started",
    "setup.count": "{n} of 3 done",
    "setup.hide": "Hide",
    "setup.cv": "Upload your CV",
    "setup.cvNote": "so every job gets a fit score",
    "setup.cvDone": "done: jobs show a fit score",
    "setup.cvScoring": "scoring jobs now, they'll sort by fit as scores come in",
    "setup.alerts": "Turn on email alerts",
    "setup.alertsNote": "for new jobs that fit you",
    "setup.shortlist": "Like or track a job",
    "setup.shortlistNote": "with ☆ Like or ○ Track on any card",

    // Filters
    "search.placeholder": "Search title, org, tags…",
    "search.label": "Search jobs",
    "sort.fit": "Best fit for you",
    "sort.newest": "Newest first",
    "sort.oldest": "Oldest first",
    "sort.closing": "Closing soon",
    "sort.org": "Organization A–Z",
    "view.all": "All jobs",
    "view.new": "New since last visit",
    "view.newCount": "New since last visit ({n})",
    "view.liked": "Liked",
    "view.likedCount": "Liked ({n})",
    "view.hidden": "Not relevant",
    "view.hiddenCount": "Not relevant ({n})",
    "view.tracked": "Tracked",
    "view.trackedCount": "Tracked ({n})",
    "layout.label": "Layout",
    "layout.cards": "Cards",
    "layout.table": "Table",
    "details.label": "On cards, show:",
    "details.sources": "Job board tags",
    "details.description": "Description",
    "details.tags": "Tags",
    "boards.label": "Job boards:",
    "count.jobs": { one: "{n} job", other: "{n} jobs" },
    "count.withLow": "{jobs} + {low} probably not",
    "count.loading": "Loading…",
    "lowFit.toggle": "Probably not for you ({n}): scored below {min}",
    "europe.show": "Show {n} not open to Europe",
    "europe.hide": "Hide {n} not open to Europe",
    "europe.help": "Jobs whose posting requires living or working outside Europe, as Claude read it",
    "closed.show": "Show {n} closed",
    "closed.hide": "Hide {n} closed",
    "closed.help": "Jobs whose posting page is gone (checked every few days)",
    "addJob.toggle": "+ Add a job",
    "addJob.link": "Paste a job link…",
    "addJob.title": "Title (optional, auto-detected if left blank)",
    "addJob.submit": "Add job",
    "csv.download": "Download CSV",
    "keys.hint": KEYS_HINT(["Keys", "leaves search", "move", "like", "hide", "undo", "open"]),

    // Cards
    "posted.today": "Posted today",
    "posted.yesterday": "Posted yesterday",
    "posted.days": { one: "Posted {n} day ago", other: "Posted {n} days ago" },
    "posted.weeks": { one: "Posted {n} week ago", other: "Posted {n} weeks ago" },
    "posted.date": "Posted {date}",
    "posted.title": "Posted: {date}",
    "closes.past": "Closed {date}",
    "closes.today": "Closes today",
    "closes.tomorrow": "Closes tomorrow",
    "closes.days": { one: "Closes in {n} day", other: "Closes in {n} days" },
    "closes.date": "Closes {date}",
    "closes.title": "Closes: {date}",
    "salary.unpaid": "Unpaid",
    "salary.upTo": "up to {amount}",
    "salary.year": "/yr",
    "salary.month": "/mo",
    "salary.week": "/wk",
    "salary.day": "/day",
    "salary.hour": "/hr",
    "level.Entry": "Entry",
    "level.Junior": "Junior",
    "level.Mid": "Mid",
    "level.Senior": "Senior",
    "level.range": "{range} level",
    "europe.open": "Open to Europe",
    "europe.openTitle": "Claude read the posting: someone living in Europe can take it",
    "europe.not": "Not open to Europe",
    "card.closed": "Posting closed: its page is gone (since {date})",
    "card.untitled": "Untitled role",
    "card.unknownOrg": "Unknown organization",
    "card.delisted": "No longer listed",
    "card.delistedTitle": "Job no longer listed",
    "apps.unsaved": {
      one: "{n} application change couldn't be saved to your account. It's kept in this browser and will be retried.",
      other: "{n} application changes couldn't be saved to your account. They're kept in this browser and will be retried.",
    },
    "card.new": "New",
    "card.newTitle": "First seen {first}, since your last visit on {previous}",
    "card.fitTitle": "How well this job fits your CV (0–100)",
    "card.showMore": "Show more",
    "card.showLess": "Show less",
    "card.moreTags": "+{n} more",
    "card.like": "☆ Like",
    "card.liked": "★ Liked",
    "card.likeTitle": "Mark as liked",
    "card.unlikeTitle": "Remove from liked",
    "card.hide": "✕ Not relevant",
    "card.restore": "↺ Restore",
    "card.hideTitle": "Hide as not relevant",
    "card.restoreTitle": "Restore to list",
    "card.track": "○ Track",
    "card.tracked": "◉ Tracked",
    "card.trackTitle": "Track this application",
    "card.untrackTitle": "Remove from tracked",
    "card.statusLabel": "Application status",
    "card.remove": "🗑 Remove",
    "card.removeTitle": "Remove this job you added",
    "status.interested": "Interested",
    "status.applied": "Applied",
    "status.interviewing": "Interviewing",
    "status.offered": "Offered",
    "status.rejected": "Rejected",
    "status.withdrawn": "Withdrawn",
    "undo.hidden": "Hidden: {title}",
    "undo.job": "job",
    "undo.undo": "Undo",
    "nudge.text": "Your likes and hidden jobs are saved only in this browser. Log in to keep them on every device.",
    "nudge.dismiss": "Dismiss",

    // Empty states
    "empty.liked": "You haven't liked any jobs yet. Like one (☆ or the l key) to keep it here.",
    "empty.hidden": "You haven't marked any jobs as not relevant.",
    "empty.tracked": "You aren't tracking any applications yet. Track a job (○ or the t key) to follow it here.",
    "empty.new": "Nothing new since your last visit.",
    "empty.default": "No jobs here yet.",
    "empty.showAll": "Show all jobs",
    "empty.noMatch": "No jobs match your filters. Remove one:",
    "empty.static": "No jobs match your filters.",
    "empty.search": "Search “{q}” ({jobs})",
    "empty.tag": "Tag {tag} ({jobs})",
    "empty.board": "Board {source} ({jobs})",
    "empty.notEurope": "Show jobs not open to Europe ({jobs})",
    "empty.closed": "Show closed jobs ({jobs})",
    "empty.clear": "Clear all filters",
  },

  sk: {
    "page.title": "Hireme.sk: EA práca, ktorú môžeš robiť zo Slovenska",
    "lang.switch": "English",
    "nav.people": "Ľudia hľadajúci prácu",
    "nav.login": "Prihlásiť sa",
    "nav.profile": "Tvoj profil",
    "nav.logout": "Odhlásiť sa",

    "login.title.login": "Prihlásenie",
    "login.title.register": "Vytvoriť účet",
    "login.title.forgot": "Obnovenie hesla",
    "login.title.reset": "Nové heslo",
    "login.help.login": "Po prihlásení dostaneš hodnotenie ponúk podľa tvojho CV, upozornenia e-mailom a prehľad svojich prihlášok.",
    "login.help.register": "Zadarmo a tvoje CV nikto iný neuvidí. Dostaneš hodnotenie ponúk podľa CV, upozornenia e-mailom a prehľad svojich prihlášok.",
    "login.help.forgot": "Zadaj e-mail svojho účtu a pošleme ti odkaz na nastavenie nového hesla.",
    "login.help.reset": "Zvoľ si nové heslo. Na ostatných zariadeniach ťa pritom odhlásime.",
    "login.name": "Meno",
    "login.identifier": "E-mail alebo používateľské meno",
    "login.email": "E-mail",
    "login.password": "Heslo",
    "login.newPassword": "Nové heslo",
    "login.passwordHint": "Aspoň 8 znakov.",
    "login.submit.login": "Prihlásiť sa",
    "login.submit.register": "Vytvoriť účet",
    "login.submit.forgot": "Poslať odkaz",
    "login.submit.reset": "Nastaviť heslo",
    "login.toForgot": "Zabudnuté heslo?",
    "login.newHere": "Prvýkrát tu?",
    "login.toRegister": "Vytvor si účet",
    "login.haveAccount": "Už máš účet?",
    "login.toLogin": "Prihlás sa",
    "login.shared": 'Účet je spoločný s <a href="https://altfresh.sk/">altfresh.sk</a>: ak tam už účet máš, prihlás sa ním.',
    "login.working": "Moment…",
    "login.err.missing": "Vyplň všetky polia.",
    "login.err.email": "Toto nevyzerá ako e-mailová adresa.",
    "login.err.short": "Heslo musí mať aspoň 8 znakov.",
    "login.err.wrong": "Nesprávny e-mail, používateľské meno alebo heslo.",
    "login.err.exists": "Účet s týmto e-mailom už existuje. Prihlás sa alebo si obnov heslo.",
    "login.err.tooMany": "Príliš veľa pokusov. Počkaj minútu a skús to znova.",
    "login.err.network": "Nepodarilo sa spojiť s prihlasovacím serverom. Skontroluj pripojenie a skús to znova.",
    "login.err.resetLink": "Odkaz na obnovenie je neplatný alebo vypršal. Vyžiadaj si nový.",
    "login.err.other": "Niečo sa pokazilo: {msg}",
    "login.sent": "Ak k tejto adrese existuje účet, posielame naň odkaz na obnovenie. Pozri si schránku.",
    "login.resetDone": "Heslo je zmenené. Prihlás sa novým heslom.",

    "intro.title": "Získať prácu v efektívnom altruizme môže byť ťažké. Sme tu, aby sme ti pomohli.",
    "intro.lead": "Všetky EA ponuky práce na diaľku, ktoré môžeš robiť zo Slovenska, zoradené podľa toho, ako sedia k tvojmu CV.",
    "intro.how":
      `Každý deň zbierame ponuky z ${BOARD_LINKS} a ${AAC_LINK}. Prihlás sa a nahraj svoje CV: ` +
      "Claude ohodnotí, ako ti sedí každá ponuka, a najlepšie zhody uvidíš ako prvé. Všetko si môžeš " +
      'pozrieť aj ako <a href="?layout=table">tabuľku</a> alebo stiahnuť ako CSV.',
    "intro.ea":
      "Efektívny altruizmus je pre teba nový? Ide o hľadanie najlepších spôsobov, ako pomáhať druhým, " +
      `a ich uplatňovanie v praxi. Začni na stránke ${EA_SK_LINK}.`,
    "intro.local":
      `Ďalšie spôsoby, ako pomôcť na Slovensku: ${PAUSEAI_SK_LINK}, dobrovoľníci, ktorí žiadajú medzinárodnú ` +
      `pauzu v tréningu najvýkonnejších systémov AI, a ${EMPATIA_LINK}, prednášky a workshopy o empatii ` +
      "voči zvieratám na slovenských školách.",

    "profile.back": "← Späť na ponuky",
    "profile.title": "Tvoj profil",
    "profile.cv.title": "Tvoje CV",
    "profile.cv.help":
      "Nahraj svoje CV ako PDF. Claude potom každej ponuke dá skóre zhody od 0 do 100 s krátkym zdôvodnením " +
      "a najlepšie zhody uvidíš ako prvé. Tvoje CV nikto iný neuvidí.",
    "cv.download": "Stiahnuť",
    "cv.delete": "Vymazať",
    "cv.upload": "Nahrať CV",
    "cv.uploading": "Nahrávam…",
    "cv.done": "CV je nahraté.",
    "cv.doneScoredLater": "CV je nahraté. Dnes si ho už niekoľkokrát zmenil/a, takže ponuky k nemu ohodnotíme pri najbližšej dennej aktualizácii.",
    "fit.unreadable": "Tvoje CV sa nepodarilo prečítať, preto ponuky nehodnotíme. Skontroluj, či sa PDF otvorí bez hesla a nie je príliš dlhé, a nahraj ho znova.",
    "cv.uploaded": "nahraté {date}",
    "cv.confirmDelete": "Vymazať tvoje CV?",
    "cv.advice": "Navrhnúť vylepšenia",
    "cv.adviceAgain": "Navrhnúť znova",
    "cv.adviceHelp": "Porovná tvoje CV s ponukami, ktoré sa ti páčia, sleduješ alebo ti najviac sedia.",
    "cv.adviceGenerating": "Čítam tvoje CV spolu s tvojimi ponukami… trvá to minútu či dve.",
    "cv.adviceStale": "Tieto návrhy sú k tvojmu predchádzajúcemu CV. Požiadaj o nové k aktuálnemu.",
    "cv.adviceDate": "Navrhnuté {date}.",
    "cv.adviceChange": "Čo zmeniť",
    "cv.adviceKeep": "Čo ponechať",
    "cv.adviceHelps": "Pomôže pri: {titles}",
    "fit.scoring": "Hodnotím každú ponuku podľa tvojho CV: {progress}. Trvá to pár minút, medzitým môžeš pokojne prehliadať.",
    "fit.starting": "začínam",
    "fit.progress": "zatiaľ hotovo {n}",

    "profile.alerts.title": "Nové ponuky pre teba",
    "profile.alerts.help": "Keď pribudnú ponuky, ktoré ti dobre sedia, pošleme ti ich e-mailom alebo do RSS čítačky. Oboje potrebuje najprv tvoje CV.",
    "digest.label": "Posielaj mi e-mailom nové ponuky, ktoré sedia k môjmu CV:",
    "digest.submit": "Posielať",
    "digest.stop": "Zastaviť e-maily",
    "digest.reminders": "Pripomeň mi aj 3 dni pred uzávierkou ponuky, ktorá sa mi páči alebo ktorú sledujem, ak prihláška ešte nie je odoslaná",
    "digest.unavailable": "E-mailové prehľady na tomto serveri zatiaľ nie sú nastavené.",
    "digest.pending": "Na adrese {email} nájdeš odkaz na potvrdenie. Kým nepotvrdíš, nič neposielame.",
    "digest.on": "Zapnuté: e-mail po každej dennej aktualizácii, ktorá nájde nové ponuky so zhodou {min} a viac, otvorené pre Európu.",
    "digest.onNoScores": "Zapnuté, no tvoj účet zatiaľ nemá skóre zhody, takže kým ho mať nebude, nič nepošleme.",
    "digest.off": "Vypnuté.",
    "feed.label": "Nové ponuky, ktoré sedia k môjmu CV, do RSS čítačky",
    "feed.copy": "Kopírovať odkaz",
    "feed.rotate": "Nový odkaz",
    "feed.off": "Vypnuté. Po zapnutí dostaneš súkromný odkaz pre svoju RSS čítačku.",
    "feed.noScores": "Tvoj účet zatiaľ nemá skóre zhody, takže kanál zostane prázdny, kým ho mať nebude.",
    "feed.on": "Nové ponuky z posledných 30 dní so zhodou {min} a viac, otvorené pre Európu. Odkaz si nechaj pre seba: kto ho má, môže kanál čítať.",
    "feed.confirmRotate": "Vytvoriť nový odkaz? Ten súčasný prestane fungovať.",

    "profile.page.title": "Tvoja verejná stránka",
    "profile.page.help": "Stránka na adrese <em>tvoje-meno</em>.hireme.sk vytvorená z tvojho CV. Ak chceš, bude aj medzi „Ľuďmi hľadajúcimi prácu“.",
    "page.enable": "Vytvoriť verejnú stránku z môjho CV (pred zverejnením si ju skontroluješ)",
    "page.openToWork": "Hľadám prácu (na stránke sa zobrazí štítok „Open to work“)",
    "page.slug": "tvoje-meno",
    "page.saveAddress": "Uložiť adresu",
    "page.edit": "Upraviť stránku",
    "page.remake": "Vytvoriť znova z CV",
    "page.editorNote": "Na verejnej stránke sa nič nezmení, kým zmeny nezverejníš. Stránka ukazuje len to, čo je tu: vynechaj všetko, čo nechceš mať verejné.",
    "page.save": "Uložiť a zobraziť náhľad",
    "page.cancel": "Zrušiť",
    "page.off": "Tvoja stránka je vypnutá. Zapni ju a vytvoríme ju z tvojho CV.",
    "page.noCv": "Najprv nahraj CV. Stránka sa vytvára z neho.",
    "page.generating": "Vytváram stránku z tvojho CV…",
    "page.pending": "Stránku aktualizujem…",
    "page.review": "Tvoja stránka je pripravená na kontrolu. Kým ju nezverejníš, nikto iný ju neuvidí.",
    "page.reviewLive": "Tieto zmeny ešte nie sú verejné. Kým ich nezverejníš, zostáva naposledy zverejnená verzia.",
    "page.publish": "Zverejniť túto stránku",
    "page.previewTitle": "Náhľad tvojej stránky",
    "page.live": "Tvoja stránka je zverejnená na adrese ",
    "page.liveEdited": ", s tvojimi úpravami.",
    "page.outdated": ", s tvojimi úpravami. Odvtedy pribudlo nové CV: ak ho chceš použiť, vytvor stránku znova (tvoje úpravy sa nahradia).",
    "page.confirmRemake": "Vytvoriť stránku znova z CV? Tvoje úpravy sa nahradia.",
    "contact.email": "Kam majú chodiť správy z tvojej stránky",
    "contact.submit": "Povoliť správy",
    "contact.turnOff": "Vypnúť",
    "contact.off": "Návštevníci ti môžu písať cez formulár na tvojej stránke. Tvoja adresa sa nikdy nezobrazí.",
    "contact.pending": "Pozri si schránku a potvrď adresu. Formulár sa na stránke objaví hneď potom.",
    "contact.on": "Tvoja stránka má kontaktný formulár. Správy chodia na túto adresu, ktorá sa nikde nezobrazuje.",
    "contact.unavailable": "Správy na tomto serveri nie sú nastavené.",

    "profile.answers.title": "Uložené odpovede",
    "answers.help": "Na časté otázky z prihlášok odpovedz raz: použijú ich tvoje koncepty a pri každej sledovanej ponuke si ich môžeš skopírovať.",
    "answers.add": "Pridať otázku",
    "answers.question": "Otázka",
    "answers.notAnswered": "Zatiaľ bez odpovede",
    "answers.answerAria": "Odpoveď: {q}",
    "answers.newQuestion": "nová otázka",
    "answers.remove": "Odstrániť {q}",
    "answers.thisQuestion": "túto otázku",
    "answers.loadFailed": "Uložené odpovede sa nepodarilo načítať. Skús stránku načítať znova.",
    "answers.saveFailed": "Odpovede sa nepodarilo uložiť.",

    "setup.title": "Začni tu",
    "setup.count": "hotovo {n} z 3",
    "setup.hide": "Skryť",
    "setup.cv": "Nahraj svoje CV",
    "setup.cvNote": "a každá ponuka dostane skóre zhody",
    "setup.cvDone": "hotovo: ponuky ukazujú skóre zhody",
    "setup.cvScoring": "práve hodnotím ponuky, zoradia sa podľa zhody, ako budú pribúdať skóre",
    "setup.alerts": "Zapni e-mailové upozornenia",
    "setup.alertsNote": "na nové ponuky, ktoré ti sedia",
    "setup.shortlist": "Označ alebo sleduj ponuku",
    "setup.shortlistNote": "cez ☆ Páči sa mi alebo ○ Sledovať na ktorejkoľvek karte",

    "search.placeholder": "Hľadaj v ponukách…",
    "search.label": "Hľadať ponuky",
    "sort.fit": "Najlepšia zhoda",
    "sort.newest": "Najnovšie",
    "sort.oldest": "Najstaršie",
    "sort.closing": "Čoskoro končí",
    "sort.org": "Organizácia A–Z",
    "view.all": "Všetky ponuky",
    "view.new": "Nové od poslednej návštevy",
    "view.newCount": "Nové od poslednej návštevy ({n})",
    "view.liked": "Páčia sa mi",
    "view.likedCount": "Páčia sa mi ({n})",
    "view.hidden": "Nerelevantné",
    "view.hiddenCount": "Nerelevantné ({n})",
    "view.tracked": "Sledované",
    "view.trackedCount": "Sledované ({n})",
    "layout.label": "Zobrazenie",
    "layout.cards": "Karty",
    "layout.table": "Tabuľka",
    "details.label": "Na kartách ukázať:",
    "details.sources": "Zdroje",
    "details.description": "Popis",
    "details.tags": "Štítky",
    "boards.label": "Zdroje ponúk:",
    "count.jobs": { one: "{n} ponuka", few: "{n} ponuky", other: "{n} ponúk" },
    "count.withLow": "{jobs} + {low} skôr nie",
    "count.loading": "Načítavam…",
    "lowFit.toggle": "Skôr nie pre teba ({n}): skóre pod {min}",
    "europe.show": "Ukázať aj {n} mimo Európy",
    "europe.hide": "Skryť {n} mimo Európy",
    "europe.help": "Ponuky, ktoré podľa toho, ako Claude prečítal inzerát, vyžadujú život alebo prácu mimo Európy",
    "closed.show": "Ukázať {n} uzavreté",
    "closed.hide": "Skryť {n} uzavreté",
    "closed.help": "Ponuky, ktorých stránka už neexistuje (kontrolujeme každých pár dní)",
    "addJob.toggle": "+ Pridať ponuku",
    "addJob.link": "Vlož odkaz na ponuku…",
    "addJob.title": "Názov (nepovinný, inak ho zistíme sami)",
    "addJob.submit": "Pridať",
    "csv.download": "Stiahnuť CSV",
    "keys.hint": KEYS_HINT(["Klávesy", "opustí hľadanie", "posun", "páči sa mi", "skryť", "späť", "otvoriť"]),

    "posted.today": "Pridané dnes",
    "posted.yesterday": "Pridané včera",
    "posted.days": { one: "Pridané pred {n} dňom", other: "Pridané pred {n} dňami" },
    "posted.weeks": { one: "Pridané pred týždňom", other: "Pridané pred {n} týždňami" },
    "posted.date": "Pridané {date}",
    "posted.title": "Pridané: {date}",
    "closes.past": "Uzávierka bola {date}",
    "closes.today": "Uzávierka dnes",
    "closes.tomorrow": "Uzávierka zajtra",
    "closes.days": { one: "Uzávierka o {n} deň", few: "Uzávierka o {n} dni", other: "Uzávierka o {n} dní" },
    "closes.date": "Uzávierka {date}",
    "closes.title": "Uzávierka: {date}",
    "salary.unpaid": "Neplatené",
    "salary.upTo": "do {amount}",
    "salary.year": "/rok",
    "salary.month": "/mes.",
    "salary.week": "/týž.",
    "salary.day": "/deň",
    "salary.hour": "/hod.",
    "level.Entry": "Bez praxe",
    "level.Junior": "Junior",
    "level.Mid": "Medior",
    "level.Senior": "Senior",
    "level.range": "{range}",
    "europe.open": "Otvorené pre Európu",
    "europe.openTitle": "Podľa toho, ako Claude prečítal inzerát, ju môže robiť niekto, kto žije v Európe",
    "europe.not": "Nie je otvorené pre Európu",
    "card.closed": "Ponuka je uzavretá: jej stránka už neexistuje (od {date})",
    "card.untitled": "Pozícia bez názvu",
    "card.unknownOrg": "Neznáma organizácia",
    "card.delisted": "Už nie je v ponuke",
    "card.delistedTitle": "Ponuka už nie je zverejnená",
    "apps.unsaved": {
      one: "{n} zmenu v prihláškach sa nepodarilo uložiť do tvojho účtu. Zostáva v tomto prehliadači a skúsime to znova.",
      few: "{n} zmeny v prihláškach sa nepodarilo uložiť do tvojho účtu. Zostávajú v tomto prehliadači a skúsime to znova.",
      other: "{n} zmien v prihláškach sa nepodarilo uložiť do tvojho účtu. Zostávajú v tomto prehliadači a skúsime to znova.",
    },
    "card.new": "Nové",
    "card.newTitle": "Prvýkrát videné {first}, po tvojej poslednej návšteve {previous}",
    "card.fitTitle": "Ako veľmi táto ponuka sedí k tvojmu CV (0–100)",
    "card.showMore": "Zobraziť viac",
    "card.showLess": "Zobraziť menej",
    "card.moreTags": "+{n} ďalšie",
    "card.like": "☆ Páči sa mi",
    "card.liked": "★ Páči sa mi",
    "card.likeTitle": "Označiť, že sa mi páči",
    "card.unlikeTitle": "Zrušiť označenie",
    "card.hide": "✕ Nerelevantné",
    "card.restore": "↺ Vrátiť",
    "card.hideTitle": "Skryť ako nerelevantné",
    "card.restoreTitle": "Vrátiť do zoznamu",
    "card.track": "○ Sledovať",
    "card.tracked": "◉ Sledované",
    "card.trackTitle": "Sledovať túto prihlášku",
    "card.untrackTitle": "Prestať sledovať",
    "card.statusLabel": "Stav prihlášky",
    "card.remove": "🗑 Odstrániť",
    "card.removeTitle": "Odstrániť túto vlastnú ponuku",
    "status.interested": "Zaujíma ma",
    "status.applied": "Prihlásené",
    "status.interviewing": "Pohovory",
    "status.offered": "Ponuka",
    "status.rejected": "Zamietnuté",
    "status.withdrawn": "Stiahnuté",
    "undo.hidden": "Skryté: {title}",
    "undo.job": "ponuka",
    "undo.undo": "Späť",
    "nudge.text": "Tvoje označené a skryté ponuky sú uložené len v tomto prehliadači. Prihlás sa a budeš ich mať na každom zariadení.",
    "nudge.dismiss": "Zavrieť",

    "empty.liked": "Zatiaľ nemáš žiadne označené ponuky. Označ niektorú (☆ alebo kláves l) a nájdeš ju tu.",
    "empty.hidden": "Žiadne ponuky zatiaľ nie sú označené ako nerelevantné.",
    "empty.tracked": "Zatiaľ nesleduješ žiadne prihlášky. Sleduj ponuku (○ alebo kláves t) a nájdeš ju tu.",
    "empty.new": "Od poslednej návštevy nič nové.",
    "empty.default": "Zatiaľ tu nie sú žiadne ponuky.",
    "empty.showAll": "Ukázať všetky ponuky",
    "empty.noMatch": "Filtrom nevyhovuje žiadna ponuka. Odstráň niektorý:",
    "empty.static": "Filtrom nevyhovuje žiadna ponuka.",
    "empty.search": "Hľadanie „{q}“ ({jobs})",
    "empty.tag": "Štítok {tag} ({jobs})",
    "empty.board": "Zdroj {source} ({jobs})",
    "empty.notEurope": "Ukázať ponuky mimo Európy ({jobs})",
    "empty.closed": "Ukázať uzavreté ponuky ({jobs})",
    "empty.clear": "Zrušiť všetky filtre",
  },
};

// The boards' job types and cause areas, as cards show them in Slovak. Any
// not listed stay as the board wrote them.
const BOARD_TERMS_SK = {
  "Full-time": "Plný úväzok",
  "Part-time": "Čiastočný úväzok",
  "Funding": "Grant",
  "Expression of interest": "Prejavenie záujmu",
  "Fellowship": "Fellowship",
  "Volunteer": "Dobrovoľníctvo",
  "Internship": "Stáž",
  "Contract": "Zmluva",
  "Course": "Kurz",
  "Training": "Školenie",
  "Temporary": "Dočasná práca",
  "AI safety & policy": "Bezpečnosť a regulácia AI",
  "Global health & development": "Globálne zdravie a rozvoj",
  "Animal welfare": "Ochrana zvierat",
  "Building effective altruism": "Budovanie efektívneho altruizmu",
  "Climate change": "Klimatická zmena",
  "Societal improvements": "Zlepšovanie spoločnosti",
  "Biosecurity & pandemic preparedness": "Biobezpečnosť a pripravenosť na pandémie",
  "Global priorities research": "Výskum globálnych priorít",
  "Nuclear security & conflict": "Jadrová bezpečnosť a konflikty",
  "Institutional decision-making": "Rozhodovanie v inštitúciách",
  "International security & cooperation": "Medzinárodná bezpečnosť a spolupráca",
  "Mental health & wellbeing": "Duševné zdravie a pohoda",
  "Other": "Iné",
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

const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m));

// The text for key in the current language (English when Slovak lacks it),
// with {name} filled from vars.
function t(key, vars = {}) {
  const text = I18N[lang][key] ?? I18N.en[key] ?? key;
  return fill(typeof text === "string" ? text : text.other, vars);
}

// A count: the plural form for n in the current language; {n} is n.
function tn(key, n, vars = {}) {
  const forms = I18N[lang][key] ?? I18N.en[key];
  const form = forms[new Intl.PluralRules(lang).select(n)] ?? forms.other;
  return fill(form, { ...vars, n });
}

// A job type or cause area from the boards, in the current language.
function boardTerm(term) {
  return lang === "sk" ? (BOARD_TERMS_SK[term] ?? term) : term;
}

// The locale for dates and numbers.
function locale() {
  return lang === "sk" ? "sk-SK" : "en-US";
}

function applyI18n() {
  document.documentElement.lang = lang;
  document.title = t("page.title");
  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll("[data-i18n-html]")) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of document.querySelectorAll("[data-i18n-ph]")) el.placeholder = t(el.dataset.i18nPh);
  for (const el of document.querySelectorAll("[data-i18n-title]")) el.title = t(el.dataset.i18nTitle);
  for (const el of document.querySelectorAll("[data-i18n-aria]")) el.setAttribute("aria-label", t(el.dataset.i18nAria));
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

// app.js sets this to redraw what it wrote (cards, counts, statuses).
let onLanguageChange = () => {};

function setLang(next) {
  if (!(next in I18N)) return;
  lang = next;
  try { localStorage.setItem(LANG_KEY, lang); } catch {}
  const url = new URL(location.href);
  url.searchParams.set("lang", lang);
  history.replaceState(history.state, "", url);
  applyI18n();
  onLanguageChange();
}

document.addEventListener("click", (e) => {
  const link = e.target.closest("#langSwitch");
  if (!link) return;
  e.preventDefault();
  setLang(lang === "sk" ? "en" : "sk");
});

applyI18n();
