#!/usr/bin/env node
/**
 * Build /help/index.html from help-content.json.
 * Dependency-free. Run: node scripts/build-help.mjs
 * Check: node scripts/build-help.mjs --check
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const JSON_PATH = join(ROOT, "help-content.json");
const OUT_PATH = join(ROOT, "help", "index.html");
const CHECK = process.argv.includes("--check");

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ALLOWED_LINK = /^(?:\/|#|https:\/\/helpd\.me\/|mailto:)/;
const DASH = /[\u2013\u2014]/;
const WARN_WORDS = ["donation", "donate", "tax-deductible", "charity"];

const COPY = {
  title: "helpd Help",
  description:
    "Answers about helpd: requests, gifts, fees, refunds, payouts, identity checks, privacy, and how to reach us.",
  canonical: "https://helpd.me/help/",
  h1: "helpd Help",
  introBefore: "Questions about helpd? Search below or browse by topic. Still stuck? Email ",
  introAfter: " and we'll reply within 2 business days.",
  searchLabel: "Search help",
  searchPlaceholder: "Search, like refund or payouts",
  topics: "Topics",
  related: "Related",
  backToTopics: "Back to topics",
  noResultsBefore: 'No answers match "',
  noResultsAfter:
    '". Try other words, or email helpd@helpd.me and we\'ll reply within 2 business days.',
};

function fail(msg) {
  console.error("build-help: " + msg);
  process.exit(1);
}

function warn(msg) {
  console.warn("build-help warning: " + msg);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(s) {
  return escapeHtml(s);
}

function stripLinkMarkup(text) {
  return String(text).replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
}

function plainAnswer(text) {
  return stripLinkMarkup(text).replace(/\n\n+/g, "\n\n").trim();
}

function allowedUrl(url) {
  return ALLOWED_LINK.test(url);
}

function collectMarkdownLinks(text) {
  const links = [];
  const re = /\[([^\]]+)\]\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(text))) links.push({ text: m[1], url: m[2] });
  return links;
}

function renderInline(text, ctx) {
  const parts = [];
  const re = /\[([^\]]+)\]\(([^)]+)\)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    parts.push(linkifyEmail(escapeHtml(text.slice(last, m.index))));
    const label = m[1];
    const url = m[2];
    if (!allowedUrl(url)) fail(`disallowed link in ${ctx}: ${url}`);
    parts.push(`<a href="${escapeAttr(url)}">${escapeHtml(label)}</a>`);
    last = m.index + m[0].length;
  }
  parts.push(linkifyEmail(escapeHtml(text.slice(last))));
  return parts.join("");
}

function linkifyEmail(escaped) {
  return escaped.replace(
    /helpd@helpd\.me/g,
    '<a href="mailto:helpd@helpd.me">helpd@helpd.me</a>'
  );
}

function renderAnswer(answer, ctx) {
  return answer
    .split(/\n\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `      <p>${renderInline(p.replace(/\n/g, " "), ctx)}</p>`)
    .join("\n");
}

function loadAndValidate() {
  let data;
  try {
    data = JSON.parse(readFileSync(JSON_PATH, "utf8"));
  } catch (err) {
    fail("could not read help-content.json: " + err.message);
  }

  if (!data || data.schemaVersion !== 1) fail("schemaVersion must be 1");
  if (!Array.isArray(data.categories) || !Array.isArray(data.entries)) {
    fail("categories and entries must be arrays");
  }
  const redirects = data.redirects && typeof data.redirects === "object" ? data.redirects : {};

  const categoryIds = new Set();
  for (const cat of data.categories) {
    if (!cat || !KEBAB.test(cat.id || "")) fail(`category id is not a lowercase kebab slug: ${cat && cat.id}`);
    if (categoryIds.has(cat.id)) fail(`duplicate category id: ${cat.id}`);
    if (!cat.title || !cat.description) fail(`category ${cat.id} needs title and description`);
    categoryIds.add(cat.id);
  }

  const entryIds = new Set();
  for (const entry of data.entries) {
    if (!entry || !KEBAB.test(entry.id || "")) fail(`entry id is not a lowercase kebab slug: ${entry && entry.id}`);
    if (entryIds.has(entry.id)) fail(`duplicate entry id: ${entry.id}`);
    if (categoryIds.has(entry.id)) fail(`entry id equals a category id: ${entry.id}`);
    if (entry.status !== "approved" && entry.status !== "draft") {
      fail(`status must be approved or draft: ${entry.id}`);
    }
    if (!entry.source || !String(entry.source).trim()) fail(`empty source: ${entry.id}`);
    if (!categoryIds.has(entry.category)) fail(`unknown category ${entry.category} on ${entry.id}`);
    if (DASH.test(entry.question || "") || DASH.test(entry.answer || "")) {
      fail(`em or en dash in question or answer: ${entry.id}`);
    }
    if (!entry.question || !entry.answer) fail(`empty question or answer: ${entry.id}`);
    entryIds.add(entry.id);
  }

  for (const [from, to] of Object.entries(redirects)) {
    if (!KEBAB.test(from)) fail(`redirect id is not a lowercase kebab slug: ${from}`);
    if (entryIds.has(from)) fail(`redirect id is still used by an entry: ${from}`);
    if (!entryIds.has(to) && !categoryIds.has(to)) fail(`redirect target does not exist: ${from} -> ${to}`);
  }

  const approved = data.entries.filter((e) => e.status === "approved");
  const approvedIds = new Set(approved.map((e) => e.id));
  const approvedCats = new Set(approved.map((e) => e.category));

  for (const entry of data.entries) {
    for (const rel of entry.related || []) {
      if (!entryIds.has(rel)) fail(`unknown related id ${rel} on ${entry.id}`);
    }
    for (const link of collectMarkdownLinks(entry.answer || "")) {
      if (!allowedUrl(link.url)) fail(`disallowed link in ${entry.id}: ${link.url}`);
      if (link.url.startsWith("#")) {
        const target = link.url.slice(1);
        if (!entryIds.has(target) && !categoryIds.has(target)) {
          fail(`#anchor does not exist in ${entry.id}: ${link.url}`);
        }
        if (entry.status === "approved" && !approvedIds.has(target) && !approvedCats.has(target)) {
          fail(`#anchor on approved entry points to a non-approved target: ${entry.id} -> ${link.url}`);
        }
      }
    }
    const blob = `${entry.question}\n${entry.answer}`.toLowerCase();
    for (const word of WARN_WORDS) {
      if (blob.includes(word)) warn(`"${word}" appears in ${entry.id}`);
    }
  }

  for (const [from, to] of Object.entries(redirects)) {
    if (!approvedIds.has(to) && !approvedCats.has(to)) {
      fail(`redirect target is not approved: ${from} -> ${to}`);
    }
  }

  return { data, approved, approvedIds, approvedCats, redirects };
}

function searchIndex(approved, categoriesById) {
  return approved.map((entry) => ({
    id: entry.id,
    category: entry.category,
    question: entry.question,
    answer: plainAnswer(entry.answer),
    keywords: entry.keywords || [],
    categoryTitle: categoriesById.get(entry.category).title,
  }));
}

function faqJsonLd(approved) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: approved.map((entry) => ({
      "@type": "Question",
      name: entry.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: plainAnswer(entry.answer),
      },
    })),
  };
}

function footerHtml() {
  return `  <footer class="site-footer">
    <nav aria-label="Footer">
      <a href="/help/" aria-current="page">Help</a>
      <span class="dot" aria-hidden="true">·</span>
      <a href="mailto:helpd@helpd.me">Contact</a>
      <span class="dot" aria-hidden="true">·</span>
      <a href="/terms/">Terms</a>
      <span class="dot" aria-hidden="true">·</span>
      <a href="/privacy/">Privacy</a>
    </nav>
    <p class="copyright">© 2027 helpd LLC</p>
  </footer>`;
}

function pageHtml({ data, approved, approvedIds, redirects }) {
  const categoriesById = new Map(data.categories.map((c) => [c.id, c]));
  const byCategory = new Map(data.categories.map((c) => [c.id, []]));
  for (const entry of approved) byCategory.get(entry.category).push(entry);

  const visibleCategories = data.categories.filter((c) => (byCategory.get(c.id) || []).length);

  const topics = visibleCategories
    .map(
      (c) =>
        `      <li><a href="#${escapeAttr(c.id)}">${escapeHtml(c.title)}</a></li>`
    )
    .join("\n");

  const sections = visibleCategories
    .map((cat) => {
      const entries = byCategory.get(cat.id) || [];
      const items = entries
        .map((entry) => {
          const related = (entry.related || []).filter((id) => approvedIds.has(id));
          const relatedHtml = related.length
            ? `      <p class="related">${escapeHtml(COPY.related)}: ${related
                .map((id) => {
                  const rel = approved.find((e) => e.id === id);
                  return `<a href="#${escapeAttr(id)}">${escapeHtml(rel.question)}</a>`;
                })
                .join(", ")}</p>`
            : "";
          return `    <details id="${escapeAttr(entry.id)}">
      <summary><h3>${escapeHtml(entry.question)}</h3></summary>
      <div class="answer">
${renderAnswer(entry.answer, entry.id)}
${relatedHtml}
      </div>
    </details>`;
        })
        .join("\n");
      return `  <section id="${escapeAttr(cat.id)}" class="topic">
    <h2>${escapeHtml(cat.title)}</h2>
    <p class="topic-desc">${escapeHtml(cat.description)}</p>
${items}
    <p class="back"><a href="#topics">${escapeHtml(COPY.backToTopics)}</a></p>
  </section>`;
    })
    .join("\n\n");

  const indexJson = JSON.stringify(searchIndex(approved, categoriesById)).replace(/</g, "\\u003c");
  const faqJson = JSON.stringify(faqJsonLd(approved)).replace(/</g, "\\u003c");
  const redirectsJson = JSON.stringify(redirects).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(COPY.title)}</title>
  <meta name="description" content="${escapeAttr(COPY.description)}">
  <link rel="canonical" href="${escapeAttr(COPY.canonical)}">
  <meta property="og:title" content="${escapeAttr(COPY.title)}">
  <meta property="og:description" content="${escapeAttr(COPY.description)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${escapeAttr(COPY.canonical)}">
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/favicon-32.png">
  <link rel="icon" type="image/png" sizes="16x16" href="/assets/favicon-16.png">
  <link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png">
  <style>
    body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","SF Pro Display","Helvetica Neue",Arial,sans-serif;line-height:1.55;max-width:42rem;margin:2rem auto;padding:0 1.25rem;color:#111;background:#fff}
    h1,h2,h3{line-height:1.25}
    h1{font-size:1.75rem;margin:0 0 0.7em}
    h2{font-size:1.2rem;margin-top:2rem}
    h3{font-size:1.05rem;margin:0;display:inline;font-weight:700}
    p,li{margin:0.7em 0}
    a{color:#111;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:2px;text-decoration-color:rgba(17,17,17,.3)}
    a:hover{text-decoration-color:rgba(17,17,17,.75)}
    a:focus-visible,summary:focus-visible,input:focus-visible{outline:2px solid #111;outline-offset:2px}
    .brand{display:flex;align-items:center;gap:0.6rem;margin:0 0 1.25rem;color:inherit;text-decoration:none;font-weight:700;letter-spacing:-0.03em}
    .brand img{width:32px;height:32px;border-radius:22%}
    .wm{font-weight:700}
    .tm{font-size:.38em;font-weight:600;line-height:0;vertical-align:baseline;position:relative;top:-1.05em;margin-left:.06em;letter-spacing:0}
    .intro{margin:0 0 1.25rem}
    .search{margin:0 0 1.5rem}
    .search input[type="search"]{width:100%;min-width:0;font:inherit;padding:0.55rem 0.7rem;border:1px solid #bbb;border-radius:8px;background:#fff;color:#111}
    .search-count{min-height:1.4em;margin:0.45em 0 0;color:#333}
    .no-results{margin:0.7em 0}
    .topics{margin:0 0 1.5rem;padding:0}
    .topics h2{margin-top:0}
    .topics ul{list-style:none;margin:0.4em 0 0;padding:0}
    .topics li{margin:0 0 12px}
    .topics li:last-child{margin-bottom:0}
    .topic-desc{color:#333}
    details{border-top:1px solid #e4e4e4}
    details:last-of-type{border-bottom:1px solid #e4e4e4}
    summary{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0}
    summary::-webkit-details-marker{display:none}
    summary::marker{content:""}
    summary::after{content:"";width:7px;height:7px;border-right:1.5px solid #111;border-bottom:1.5px solid #111;transform:rotate(45deg);flex:none;margin-top:-3px}
    details[open] summary::after{transform:rotate(-135deg);margin-top:3px}
    .answer{padding:0 0 0.7rem}
    .related{font-size:0.98rem}
    .back{margin:0.9em 0 0}
    .site-footer{margin:2.5rem 0 1.25rem;padding-top:1.15rem;border-top:1px solid #ddd;font-size:0.95rem;color:#333}
    .site-footer nav{display:flex;flex-wrap:wrap;align-items:center;gap:0.15rem 0}
    .site-footer .dot{opacity:.55;margin:0 .4rem}
    .site-footer .copyright{margin:0.7em 0 0}
    .visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
    [hidden]{display:none !important}
    @media (max-width:767px){body{padding-left:20px;padding-right:20px}}
  </style>
  <script type="application/ld+json">${faqJson}</script>
</head>
<body>
  <a class="brand" href="/" aria-label="helpd">
    <img src="/assets/helpd-icon.png" alt="" width="32" height="32">
    <span class="wm">helpd<sup class="tm" aria-hidden="true">™</sup></span>
  </a>
  <main>
    <h1>${escapeHtml(COPY.h1)}</h1>
    <p class="intro">${escapeHtml(COPY.introBefore)}<a href="mailto:helpd@helpd.me">helpd@helpd.me</a>${escapeHtml(COPY.introAfter)}</p>

    <form class="search" id="help-search" hidden>
      <div class="search-row">
        <label class="visually-hidden" for="help-q">${escapeHtml(COPY.searchLabel)}</label>
        <input id="help-q" type="search" name="q" placeholder="${escapeAttr(COPY.searchPlaceholder)}" autocomplete="off" spellcheck="false">
      </div>
      <p class="search-count" id="help-count" aria-live="polite"></p>
      <p class="no-results" id="help-empty" hidden></p>
    </form>

    <nav class="topics" id="topics" aria-labelledby="topics-heading">
      <h2 id="topics-heading">${escapeHtml(COPY.topics)}</h2>
      <ul>
${topics}
      </ul>
    </nav>

${sections}
  </main>
${footerHtml()}
  <script type="application/json" id="help-index">${indexJson}</script>
  <script type="application/json" id="help-redirects">${redirectsJson}</script>
  <script>
  (function () {
    var form = document.getElementById("help-search");
    var input = document.getElementById("help-q");
    var countEl = document.getElementById("help-count");
    var emptyEl = document.getElementById("help-empty");
    var index = [];
    var redirects = {};
    try { index = JSON.parse(document.getElementById("help-index").textContent); } catch (e) { index = []; }
    try { redirects = JSON.parse(document.getElementById("help-redirects").textContent); } catch (e) { redirects = {}; }

    form.hidden = false;

    function fold(s) {
      return String(s || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\\u0300-\\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
    }

    function wordsOf(s) {
      var folded = fold(s);
      return folded ? folded.split(/\\s+/) : [];
    }

    function haystack(entry) {
      return fold([entry.question, entry.answer, (entry.keywords || []).join(" "), entry.categoryTitle].join(" "));
    }

    function setCount(n, searching) {
      if (!searching) { countEl.textContent = ""; return; }
      countEl.textContent = n === 1 ? "1 answer" : n + " answers";
    }

    function restore() {
      var details = document.querySelectorAll("details[id]");
      for (var i = 0; i < details.length; i++) details[i].hidden = false;
      var sections = document.querySelectorAll("section.topic");
      for (var j = 0; j < sections.length; j++) sections[j].hidden = false;
      document.getElementById("topics").hidden = false;
      emptyEl.hidden = true;
      emptyEl.textContent = "";
      setCount(0, false);
    }

    function applySearch() {
      var raw = input.value;
      var words = wordsOf(raw);
      if (!words.length) { restore(); return; }

      var matched = {};
      var n = 0;
      for (var i = 0; i < index.length; i++) {
        var entry = index[i];
        var hay = haystack(entry);
        var ok = words.every(function (w) { return hay.indexOf(w) !== -1; });
        matched[entry.id] = ok;
        if (ok) n++;
      }

      var details = document.querySelectorAll("details[id]");
      for (var d = 0; d < details.length; d++) {
        details[d].hidden = !matched[details[d].id];
      }

      var sections = document.querySelectorAll("section.topic");
      for (var s = 0; s < sections.length; s++) {
        var visible = sections[s].querySelectorAll("details[id]:not([hidden])").length > 0;
        sections[s].hidden = !visible;
      }

      document.getElementById("topics").hidden = true;
      setCount(n, true);

      if (n === 0) {
        emptyEl.hidden = false;
        emptyEl.textContent = "";
        emptyEl.appendChild(document.createTextNode(${JSON.stringify(COPY.noResultsBefore)}));
        emptyEl.appendChild(document.createTextNode(raw));
        emptyEl.appendChild(document.createTextNode(${JSON.stringify('". Try other words, or email ')}));
        var mail = document.createElement("a");
        mail.href = "mailto:helpd@helpd.me";
        mail.textContent = "helpd@helpd.me";
        emptyEl.appendChild(mail);
        emptyEl.appendChild(document.createTextNode(${JSON.stringify(" and we'll reply within 2 business days.")}));
      } else {
        emptyEl.hidden = true;
        emptyEl.textContent = "";
      }
    }

    function clearSearch() {
      input.value = "";
      restore();
      input.focus();
    }

    input.addEventListener("input", applySearch);
    input.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        ev.preventDefault();
        clearSearch();
      }
    });
    form.addEventListener("submit", function (ev) { ev.preventDefault(); });

    function openHash() {
      var hash = (location.hash || "").replace(/^#/, "");
      if (!hash) return;
      var id = redirects[hash] || hash;
      if (redirects[hash] && id !== hash) {
        history.replaceState(null, "", "#" + id);
      }
      var el = document.getElementById(id);
      if (!el) return;
      if (el.tagName === "DETAILS") el.open = true;
      el.scrollIntoView();
    }

    window.addEventListener("hashchange", openHash);
    openHash();
  })();
  </script>
</body>
</html>
`;
}

function assertPageSafety(html, approved) {
  if (/noindex/i.test(html)) fail("help page must not be noindex");
  if (/<script[^>]+src=/i.test(html)) fail("help page must not load third-party or external scripts");
  if (/fonts\.googleapis|fonts\.gstatic|google-analytics|googletagmanager/i.test(html)) {
    fail("help page must not load third-party fonts or analytics");
  }
  if (/localStorage|sessionStorage|document\.cookie/i.test(html)) {
    fail("help page must not use cookies or storage");
  }
  if (!html.includes('<link rel="canonical" href="https://helpd.me/help/">')) {
    fail("canonical link missing");
  }
  if (!html.includes('"@type":"FAQPage"') && !html.includes('"@type": "FAQPage"')) {
    fail("FAQPage JSON-LD missing");
  }
  for (const entry of approved) {
    if (!html.includes(`id="${entry.id}"`)) fail(`approved entry missing from HTML: ${entry.id}`);
    if (!html.includes(escapeHtml(entry.question))) fail(`question missing from HTML: ${entry.id}`);
  }
}

const built = loadAndValidate();
const html = pageHtml(built);
assertPageSafety(html, built.approved);

if (CHECK) {
  let current = "";
  try {
    current = readFileSync(OUT_PATH, "utf8");
  } catch {
    fail("help/index.html is missing");
  }
  if (current !== html) fail("help/index.html is out of date; run node scripts/build-help.mjs");
  console.log("help/index.html is up to date (" + built.approved.length + " approved entries)");
} else {
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, html);
  console.log("wrote help/index.html (" + built.approved.length + " approved entries)");
}
