#!/usr/bin/env node
/**
 * Build crawlable destination and country pages from the browser data.
 *
 * Examples:
 *   node scripts/generate-pages.mjs --base=/fun-app --out=. --dry-run
 *   node scripts/generate-pages.mjs --base=/fun-app --out=.
 *
 * The interactive planner lives at /plan/. These pages give each guide a
 * real URL and send visitors into the planner with their destination ready.
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { classifyItem, linkItem } from "./place-links.mjs";
import evidence from "./guide-evidence.cjs";
import { guideReviewStatus, SAMPLE_DAY_NOTICE } from "./guide-review-status.mjs";
import { reviewedSections } from "./guide-sections.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Cities whose planner days are built from checked places (docs/pilot-milestone.md).
const PILOT_CITY_NAMES = ["Paris", "London", "Berlin", "Hong Kong", "Singapore"];
const arg = (name, fallback) => {
  const match = process.argv.find((value) => value.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3) : fallback;
};
const hasFlag = (name) => process.argv.includes(`--${name}`);
const BASE = String(arg("base", "")).replace(/\/$/, "");
const OUT = path.resolve(arg("out", ROOT));
const ORIGIN = String(arg("origin", "https://hamiltondan20-sys.github.io")).replace(/\/$/, "");
const TIER1_ONLY = hasFlag("tier1-only");
const DRY_RUN = hasFlag("dry-run");
const AUDIT_JSON = hasFlag("audit-json");
if (AUDIT_JSON && !DRY_RUN) throw new Error("--audit-json requires --dry-run; audits must not rewrite pages.");
const requestedMaxPlaceholder = Number(arg("max-placeholder", "0.2"));
const MAX_PLACEHOLDER = Number.isFinite(requestedMaxPlaceholder)
  ? Math.min(Math.max(requestedMaxPlaceholder, 0), 1)
  : 0.2;
// Operating gate: keep 5 until sourcing changes the distribution materially.
// Possible future levels (8 or 15) are not scheduled increases. Report the
// resulting page counts and obtain user approval before changing any gate.
const requestedMinNamed = Number(arg("min-named", "5"));
if (!Number.isInteger(requestedMinNamed) || requestedMinNamed < 5) {
  throw new Error("--min-named must be an integer of at least 5.");
}
const MIN_NAMED_PLACES = requestedMinNamed;
const MIN_NAMED_CATEGORIES = 3;
const requestedMinWords = Number(arg("min-words", "350"));
const MIN_WORDS = Number.isFinite(requestedMinWords) && requestedMinWords > 0
  ? Math.floor(requestedMinWords)
  : 350;
const requestedMinCountryWords = Number(arg("min-country-words", "250"));
const MIN_COUNTRY_WORDS = Number.isFinite(requestedMinCountryWords) && requestedMinCountryWords > 0
  ? Math.floor(requestedMinCountryWords)
  : 250;

const dataFiles = [
  "data/destinations.js",
  "data/country-guides.js",
  "data/city-guides.js",
  "data/trip-content.js",
  "data/top-100-destinations.js",
  "data/destination-expansion.js",
  "data/destination-coverage.js",
  "data/city-source-ledger.js"
];

globalThis.window = globalThis.window || {};
for (const relative of dataFiles) {
  const file = path.join(OUT, relative);
  if (!fs.existsSync(file)) {
    throw new Error(`Missing ${relative}. Run this from the project root.`);
  }
  vm.runInThisContext(fs.readFileSync(file, "utf8"), { filename: file });
}

const DATA = globalThis.window.HB_DATA || {};
const HELPERS = globalThis.window.HB_TRIP_HELPERS || {};
const normalizeCountryName = typeof DATA.normalizeCountryName === "function"
  ? DATA.normalizeCountryName
  : (value) => String(value || "").trim();
const CLUSTERS = [
  {
    id: "see",
    heading: (name) => `What to see in ${name}`,
    lead: () => "The big reasons to go, plus a few ideas worth keeping in reserve.",
    layout: "columns",
    fields: [
      ["bestAttractions", "Do not miss"],
      ["bestFirstTimers", "First time here"],
      ["bestUnique", "Less obvious"]
    ]
  },
  {
    id: "eat",
    heading: (name) => `Where to eat and drink in ${name}`,
    lead: () => "Ideas you can actually fit into a day, from the first coffee to dinner.",
    layout: "grid",
    fields: [
      ["bestBreakfast", "Breakfast"],
      ["bestLunch", "Lunch"],
      ["bestDinner", "Dinner"],
      ["bestRestaurants", "Worth booking"],
      ["bestCoffee", "Coffee"],
      ["bestBakeries", "Bakeries"],
      ["bestCocktails", "Drinks"]
    ]
  },
  {
    id: "who",
    heading: (name) => `${name} depends on who you are traveling with`,
    lead: () => "The same destination can feel completely different depending on the trip you want.",
    layout: "columns",
    fields: [
      ["bestCouples", "Couples"],
      ["bestKids", "With kids"],
      ["bestSolo", "Solo"],
      ["bestBudget", "On a budget"],
      ["bestLuxury", "Worth the splurge"]
    ]
  }
];

const LANDMARK = /falls|pyramid|wall of|ruins|temple|cathedral|statue|tower|reef|crater|salt flats|stonehenge|petra|machu|angkor|borobudur|chichen|taj mahal/i;
const REGION = /island|park|canyon|desert|mountains?|glacier|peninsula|fjord|alps|coast|andes|patagonia|altai|alaska|highlands|lake district|safari|steppe|delta|valley|landforms|riviera/i;

function classifyDestination(key) {
  const head = String(key).split(",")[0];
  if (LANDMARK.test(head)) return "landmark";
  if (REGION.test(head)) return "region";
  return "city";
}

const SCHEMA_TYPE = {
  city: "TouristDestination",
  region: "TouristDestination",
  landmark: "TouristAttraction"
};

const KIND_LABEL = {
  city: "Travel Guide",
  region: "Travel Guide",
  landmark: "Visitor Guide"
};

function sampleDay(cityName) {
  if (typeof HELPERS.getTimelineTemplates !== "function" || typeof HELPERS.getAreaSet !== "function") return null;
  const inventedAreas = ["City center", "Old town", "Riverside"];
  const genericMarkers = [
    "Use the first hour to get comfortable",
    "let the neighborhood introduce itself",
    "Stay close to your base"
  ];
  try {
    const areas = HELPERS.getAreaSet(cityName);
    if (Array.isArray(areas) && inventedAreas.every((area, index) => areas[index] === area)) return null;
    const templates = HELPERS.getTimelineTemplates(cityName, areas);
    const day = Array.isArray(templates) ? templates[0] : null;
    if (!Array.isArray(day) || day.length < 2) return null;
    const copy = day.map((slot) => slot?.copy || "").join(" ");
    if (genericMarkers.some((marker) => copy.includes(marker))) return null;
    const usableDay = day.filter((slot) => slot && slot.time && slot.title);
    return usableDay.length >= 2 ? usableDay : null;
  } catch {
    return null;
  }
}

const slugify = (value) => String(value || "")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .replace(/[’']/g, "")
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "");

const cityName = (record) => String(record.title || record.city || "").split(",")[0].trim();
const cityCountries = (record) => String(record.city || "")
  .split(",")
  .at(-1)
  .split(/\s+and\s+|\s*&\s*/i)
  .map((value) => normalizeCountryName(value.trim()))
  .filter(Boolean);

const esc = (value) => String(value ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

// "an Amsterdam itinerary", "a Paris trip": by the name's first letter (vowel sound).
const article = (name) => (/^[AEIOU]/i.test(String(name || "").trim()) ? "an" : "a");

const clamp =(value, limit = 155) => {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text;
  const clipped = text.slice(0, limit).replace(/\s+\S*$/, "").trim();
  return `${clipped.replace(/[,;:.]$/, "")}...`;
};

const url = (route) => `${BASE}${route}`;
const absolute = (route) => `${ORIGIN}${BASE}${route}`;
const jsonld = (value) => `<script type="application/ld+json">${JSON.stringify(value).replace(/</g, "\\u003c")}</script>`;
const FALLBACK_HERO = {
  city: absolute("/assets/guide-city.svg"),
  region: absolute("/assets/guide-region.svg"),
  landmark: absolute("/assets/guide-landmark.svg")
};
const FALLBACK_OG_IMAGE = {
  city: absolute("/assets/guide-city.png"),
  region: absolute("/assets/guide-region.png"),
  landmark: absolute("/assets/guide-landmark.png")
};
const DEFAULT_OG_IMAGE = absolute("/assets/guide-country.png");

/**
 * Toolkit values that are grammatically fine but answer nothing. They contain
 * no template variables, so classifyItem() does not catch them. An FAQ entry
 * whose answer is filler is worse than no FAQ entry, so drop the Q&A and keep
 * whatever else the page has.
 *
 * Add to this list when a new generic string shows up; do not replace these
 * answers with invented facts.
 */
const NON_ANSWER_VALUES = [
  "Choose the clearest, most comfortable season",
  "Group the day by area",
  "Walkable neighborhood clusters with planned day-trip transfers",
  "Match the season to your main plans"
];

const isNonAnswer = (entry) =>
  NON_ANSWER_VALUES.some((phrase) => String(entry.value || "").includes(phrase));

function toolkitQuestion(cityName, label) {
  if (label === "Start here") return `What should I do first in ${cityName}?`;
  if (label === "Eating out") return `Where can I eat in ${cityName}?`;
  if (label === "When it works best") return `When is the best time to visit ${cityName}?`;
  if (label === "Where to stay") return `Where should I stay in ${cityName}?`;
  if (label === "Getting around") return `How do I get around ${cityName}?`;
  if (label === "Book early") return `What should I book in advance for ${cityName}?`;
  return `${label} for ${cityName}`;
}

const cityOverrides = {
  "Egyptian Pyramids and Valley of the Kings, Egypt": "egyptian-pyramids",
  "Capri and Neapolitan Islands, Italy": "capri",
  "Bagan and Mandalay, Myanmar": "bagan",
  "Baalbek and Byblos, Lebanon": "baalbek",
  "Djenne and Timbuktu, Mali": "djenne",
  "Guilin and Li River, China": "guilin",
  "Great Wall of China, China": "great-wall-of-china",
  "Antarctic Peninsula": "antarctic-peninsula"
};

const MANUAL_MERGES = new Map([
  ["Guilin and Li River, China", "Guilin, China"]
]);

const mergeSourceValues = (left, right) => {
  if (left == null) return right;
  if (right == null) return left;
  if (Array.isArray(left) && Array.isArray(right)) return [...new Set([...left, ...right])];
  if (typeof left === "object" && typeof right === "object") {
    const merged = { ...left };
    for (const [key, value] of Object.entries(right)) {
      merged[key] = key in merged ? mergeSourceValues(merged[key], value) : value;
    }
    return merged;
  }
  return left;
};

const recordScore = (record) => {
  const detail = DATA.cityGuideDetailData?.[record.city] || {};
  const itemCount = Object.values(detail)
    .filter(Array.isArray)
    .reduce((total, items) => total + items.length, 0);
  return itemCount
    + (record.summary ? 20 : 0)
    + (Array.isArray(record.highlights) ? record.highlights.length * 2 : 0)
    + (DATA.cityEditorialPageData?.[record.city] ? 100 : 0);
};

function foldDuplicateRecords(records) {
  const byKey = new Map();
  for (const record of records) {
    const original = String(record.city || record.title || "");
    const key = MANUAL_MERGES.get(original) || original;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...record, city: key, __sources: [original] });
      continue;
    }
    const winner = recordScore(record) > recordScore(existing) ? record : existing;
    byKey.set(key, {
      ...winner,
      city: key,
      highlights: mergeSourceValues(existing.highlights, record.highlights) || [],
      areas: mergeSourceValues(existing.areas, record.areas) || [],
      __sources: [...existing.__sources, original]
    });
    if (!AUDIT_JSON) console.log(`  merged duplicate city record: ${original} -> ${key}`);
  }
  return [...byKey.values()];
}

function pickBySource(map, record) {
  let merged = null;
  for (const source of record.__sources || [record.city]) {
    const value = map?.[source];
    if (value != null) merged = mergeSourceValues(merged, value);
  }
  return merged || map?.[record.city] || null;
}

const rawCities = foldDuplicateRecords(Array.isArray(DATA.cityGuideData) ? DATA.cityGuideData : []);
const usedSlugs = new Map();
const cities = rawCities.map((record) => {
  const key = String(record.city || record.title || "");
  const name = cityName(record);
  const countries = cityCountries(record);
  const baseSlug = cityOverrides[key] || slugify(name);
  let slug = baseSlug || "destination";
  if (usedSlugs.has(slug)) {
    const qualifiedSlug = slugify(`${name} ${countries.join(" ")}`) || `${baseSlug}-travel`;
    if (usedSlugs.has(qualifiedSlug)) {
      throw new Error(`Destination route collision for "${key}". The route "${qualifiedSlug}" is already assigned to "${usedSlugs.get(qualifiedSlug)}".`);
    }
    slug = qualifiedSlug;
  }
  if (usedSlugs.has(slug)) {
    throw new Error(`Destination route collision for "${key}". The route "${slug}" is already assigned to "${usedSlugs.get(slug)}".`);
  }
  usedSlugs.set(slug, key);
  const detail = pickBySource(DATA.cityGuideDetailData, record) || {};
  const ledger = pickBySource(DATA.citySourceLedger, record);
  const clusters = CLUSTERS.map((cluster) => ({
    id: cluster.id,
    heading: cluster.heading(name),
    lead: cluster.lead(name),
    layout: cluster.layout,
    blocks: cluster.fields
      .map(([field, label]) => ({
        field,
        label,
        items: evidence.renderedEntries(detail[field], ledger)
      }))
      .filter((block) => block.items.length)
  })).filter((cluster) => cluster.blocks.length);
  const editorial = pickBySource(DATA.cityEditorialPageData, record);
  const hero = pickBySource(DATA.destinationHeroData, record);
  const planningToolkit = pickBySource(DATA.cityPlanningToolkitData, record);
  const cleanPlanningToolkit = Array.isArray(planningToolkit)
    ? planningToolkit
        .filter((entry) => entry && entry.label && entry.value && entry.copy)
        .filter((entry) => ![entry.value, entry.copy].some((value) => classifyItem(value).kind === "placeholder"))
        .filter((entry) => !isNonAnswer(entry))
    : [];
  return {
    key,
    name,
    countries,
    country: countries[0] || "",
    slug,
    kind: classifyDestination(key),
    tier: editorial ? 1 : 2,
    summary: String(record.summary || ""),
    tip: String(record.tip || ""),
    highlights: Array.isArray(record.highlights) ? record.highlights.filter(Boolean).map(String) : [],
    editorial,
    hero,
    planningToolkit: cleanPlanningToolkit,
    reviewStatus: guideReviewStatus(ledger),
    clusters,
    // Undocumented is not the same as wrong. Keep unreviewed layouts intact;
    // only ledger-reviewed guides enter the approved display pilot.
    sections: ledger?.renderVerifiedOnly ? reviewedSections(clusters) : null,
    day: sampleDay(name)
  };
});

const countries = Object.entries(DATA.countryGuideData || {})
  .map(([name, guide]) => ({
    name,
    slug: slugify(name),
    guide: guide || {},
    editorial: DATA.countryEditorialPageData?.[name] || null,
    cities: cities.filter((city) => city.countries.includes(name)).sort((a, b) => a.name.localeCompare(b.name))
  }))
  .filter((country) => country.slug);

const pages = [];
// Account sync is on once scripts/site-config.js names a Supabase project; the policy follows it.
// When switching sync on, set SYNC_POLICY_DATE to the day it goes live (docs/account-sync.md).
const SYNC_ENABLED = /url:\s*"https:\/\/[^"]+"/.test(fs.readFileSync(path.join(ROOT, "scripts/site-config.js"), "utf8"));
const SYNC_POLICY_DATE = "October 16, 2026";
let publishedCitySlugs = new Set();
// Filled once country pages are reviewed; city pages link only to published country guides.
let publishedCountrySlugs = new Set();
// Guides whose recommendation lists were source-reviewed (citySourceLedger).
const reviewedSlugs = new Set(cities
  .filter((city) => city.reviewStatus.startsWith("Detail recommendations source-reviewed"))
  .map((city) => city.slug));

function pageHead({ title, description, canonical, image = "", socialImage = "", schema = [], noindex = false }) {
  const previewImage = socialImage || image || DEFAULT_OG_IMAGE;
  return `<meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#176765" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <link rel="canonical" href="${esc(canonical)}" />
  <meta name="robots" content="${noindex ? "noindex, follow" : "index, follow, max-image-preview:large"}" />
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="The Fullest Life Travel" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="${esc(canonical)}" />
  <meta property="og:image" content="${esc(previewImage)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(description)}" />
  <meta name="twitter:image" content="${esc(previewImage)}" />
  <link rel="icon" href="${url("/assets/favicon.svg")}" type="image/svg+xml" />
  <link rel="manifest" href="${url("/manifest.webmanifest")}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Space+Grotesk:wght@500;600;700&display=swap" />
  <link rel="stylesheet" href="${url("/assets/app.css")}" />
  <link rel="stylesheet" href="${url("/assets/content.css")}" />
  <script defer src="${url("/scripts/site-config.js")}?v=20260913a"></script>
  <script defer src="${url("/scripts/app-analytics.js")}?v=20261016share"></script>
  ${schema.map(jsonld).join("\n  ")}`;
}

function breadcrumbSchema(items) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: absolute(item.path)
    }))
  };
}

function shell({ headHtml, breadcrumbs, body }) {
  const trail = breadcrumbs.map((item, index) => index === breadcrumbs.length - 1
    ? `<span aria-current="page">${esc(item.name)}</span>`
    : `<a href="${url(item.path)}">${esc(item.name)}</a>`).join(`<span class="crumb-sep" aria-hidden="true">/</span>`);
  return `<!doctype html>
<html lang="en">
<head>
  ${headHtml}
</head>
<body class="hb-content">
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="hb-site-header">
    <a class="hb-brand" href="${url("/")}">The Fullest Life Travel</a>
    <nav aria-label="Primary">
      <a href="${url("/destinations/")}">Destinations</a>
      <a href="${url("/countries/")}">Countries</a>
      <a class="hb-cta" href="${url("/plan/")}">Plan a trip</a>
    </nav>
  </header>
${breadcrumbs.length > 1 ? `  <nav class="hb-crumbs" aria-label="Breadcrumb">${trail}</nav>\n` : ""}  <main id="main">
${body}
  </main>
  <aside id="analytics-consent" class="hb-analytics-consent hidden" aria-label="Analytics choices">
    <p><strong>Help us improve trip planning?</strong></p>
    <p>Optional usage data helps us see which parts of the site need work. Your trip details are not included.</p>
    <p><a href="${url("/privacy/")}">Read our privacy policy</a></p>
    <div>
      <button id="analytics-decline" type="button">Not now</button>
      <button id="analytics-accept" type="button">Allow analytics</button>
    </div>
  </aside>
  <footer class="hb-site-footer">
    <p>The Fullest Life Travel | <a href="${url("/about/")}">About</a> | <a href="${url("/faq/")}">FAQ</a> | <a href="${url("/contact/")}">Contact</a> | <a href="${url("/privacy/")}">Privacy</a> | <a href="${url("/terms/")}">Terms</a></p>
  </footer>
</body>
</html>
`.replace(/[ \t]+\r?\n/g, "\n");
}

function cityPage(city) {
  const route = `/destinations/${city.slug}/`;
  const description = clamp(city.editorial?.dek || city.summary || `A practical travel guide to ${city.name}.`);
  const hasRealImage = Boolean(city.hero?.image);
  const image = city.hero?.image || FALLBACK_HERO[city.kind] || FALLBACK_HERO.city;
  const socialImage = hasRealImage ? image : (FALLBACK_OG_IMAGE[city.kind] || FALLBACK_OG_IMAGE.city);
  const planningToolkit = Array.isArray(city.planningToolkit)
    ? city.planningToolkit.filter((entry) => entry && entry.label && entry.value && entry.copy).slice(0, 4)
    : [];
  const schema = [
    breadcrumbSchema([
      { name: "Home", path: "/" },
      { name: "Destinations", path: "/destinations/" },
      { name: city.name, path: route }
    ]),
    {
      "@context": "https://schema.org",
      "@type": SCHEMA_TYPE[city.kind] || "TouristDestination",
      name: city.name,
      description,
      url: absolute(route),
      ...(image ? { image } : {}),
      ...(city.countries.length
        ? { containedInPlace: city.countries.map((name) => ({ "@type": "Country", name })) }
        : {}),
      ...(city.highlights.length
        ? {
            touristType: "Leisure",
            includesAttraction: city.highlights.map((name) => ({ "@type": "TouristAttraction", name }))
          }
        : {})
    },
    ...(city.sections ? city.sections.map(section => ({ label: section.label, items: section.entries.map(entry => entry.name) })) : city.clusters
      .flatMap((cluster) => cluster.blocks)
      .slice(0, 6))
      .map((block) => ({
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: `${block.label} in ${city.name}`,
      numberOfItems: block.items.length,
      itemListElement: block.items.map((item, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: item
      }))
      }))
  ];
  if (planningToolkit.length) {
    schema.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: planningToolkit.map((entry) => ({
        "@type": "Question",
        name: toolkitQuestion(city.name, entry.label),
        acceptedAnswer: {
          "@type": "Answer",
          text: `${entry.value}. ${entry.copy}`
        }
      }))
    });
  }

  const facts = [];
  if (city.editorial?.summaryCards?.length) {
    city.editorial.summaryCards.slice(0, 4).forEach(([label, copy]) => facts.push([label, copy]));
  } else {
    if (city.summary) facts.push(["Best for", city.summary]);
    if (city.highlights.length) facts.push(["Do not miss", city.highlights.join(" | ")]);
  }
  const quickFacts = facts.length
    ? `      <dl class="hb-facts">
${facts.map(([label, copy]) => `        <div><dt>${esc(label)}</dt><dd>${esc(copy)}</dd></div>`).join("\n")}
      </dl>`
    : "";

  const navTargets = [
    city.day ? ["day", "A first day"] : null,
    planningToolkit.length ? ["planning", "Before you book"] : null,
    ...(city.sections ? city.sections.map(section => [section.id, section.label]) : [
      city.clusters.some((cluster) => cluster.id === "see") ? ["see", "What to see"] : null,
      city.clusters.some((cluster) => cluster.id === "eat") ? ["eat", "Food and drinks"] : null,
      city.clusters.some((cluster) => cluster.id === "who") ? ["who", "Choose your style"] : null
    ]),
    city.tip ? ["tip", "Planning tip"] : null
  ].filter(Boolean);
  const jumpNav = navTargets.length > 1
    ? `      <nav class="hb-jump" aria-label="On this page">
        <span>On this page</span>
        <ul>${navTargets.map(([id, label]) => `<li><a href="#${id}">${esc(label)}</a></li>`).join("")}</ul>
      </nav>`
    : "";

  const planningBlock = planningToolkit.length
    ? `      <section class="hb-faq hb-planning" id="planning">
        <h2>Before you book</h2>
        <p class="hb-section-lead">A few practical details can make the whole trip feel easier.</p>
        <div class="hb-faq-list">
${planningToolkit.map((entry) => `          <details>
            <summary>${esc(toolkitQuestion(city.name, entry.label))}</summary>
            <p><strong>${esc(entry.value)}</strong> ${esc(entry.copy)}</p>
          </details>`).join("\n")}
        </div>
      </section>`
    : "";

  const dayBlock = city.day
    ? `      <section class="hb-day" id="day">
        <h2>A first day in ${esc(city.name)}</h2>
        <p class="hb-section-lead hb-review-status">${esc(SAMPLE_DAY_NOTICE)}</p>
        <p class="hb-section-lead">Here is one way the planner could shape an opening day. Your version changes with your dates, pace, and who you are traveling with.</p>
        <ol class="hb-timeline">
${city.day.map((slot) => `          <li>
            <span class="hb-time">${esc(slot.time)}</span>
            <div>
              <h3>${esc(slot.title)}</h3>
              ${slot.copy ? `<p>${esc(slot.copy)}</p>` : ""}
            </div>
          </li>`).join("\n")}
        </ol>
        <a class="hb-inline-cta" href="${url(`/plan/?destination=${encodeURIComponent(city.key)}`)}">Build the full ${esc(city.name)} itinerary</a>
      </section>`
    : "";

  const clusterMarkup = city.sections ? city.sections.map(section => `      <section class="hb-cluster hb-reviewed-section" id="${esc(section.id)}">
        <h2>${esc(section.label)}</h2>
        <ul class="hb-reviewed-list">${section.entries.map(entry => `<li><div>${linkItem(entry.name, city.key, DATA.cityPlaceQueries?.[city.key]?.[entry.name])}</div><p class="hb-recommendation-context">${entry.labels.map(esc).join(" / ")}</p></li>`).join("")}</ul>
      </section>`).join("\n") : city.clusters.map((cluster) => `      <section class="hb-cluster hb-cluster--${esc(cluster.layout)}" id="${esc(cluster.id)}">
        <h2>${esc(cluster.heading)}</h2>
        <p class="hb-section-lead">${esc(cluster.lead)}</p>
        <div class="hb-cluster-body">
${cluster.blocks.map((block) => `          <div class="hb-block">
            <h3>${esc(block.label)}</h3>
            <ul>${block.items.map((item) => `<li>${linkItem(item, city.key, DATA.cityPlaceQueries?.[city.key]?.[item])}</li>`).join("")}</ul>
          </div>`).join("\n")}
        </div>
      </section>`).join("\n");

  const intro = (city.editorial?.intro || []).map((paragraph) => `<p>${esc(paragraph)}</p>`).join("\n");
  const related = city.countries
    .flatMap((country) => countries.find((item) => item.name === country)?.cities || [])
    .filter((item) => item.slug !== city.slug && (!publishedCitySlugs.size || publishedCitySlugs.has(item.slug)))
    // Source-reviewed guides first, so they link to each other.
    .sort((a, b) => Number(reviewedSlugs.has(b.slug)) - Number(reviewedSlugs.has(a.slug)))
    .slice(0, 6);
  // Internal link to the city's country guide, when that guide is published.
  const countryGuide = city.countries
    .map((name) => countries.find((item) => item.name === name))
    .find((item) => item && publishedCountrySlugs.has(item.slug));
  const countryHref = countryGuide ? url(`/countries/${countryGuide.slug}/`) : "";
  const heroAlt = city.hero?.copy
    ? `${city.name}: ${city.hero.copy}`
    : city.hero?.image
      ? `${city.name} destination photo`
      : `${city.name} travel guide illustration`;
  const body = `    <article>
      <header class="hb-lede">
        <p class="hb-eyebrow">${countryHref && city.country === countryGuide.name
          ? `<a href="${countryHref}">${esc(city.country)}</a>`
          : esc(city.country || KIND_LABEL[city.kind] || "Travel guide")}</p>
        <h1>${esc(city.name)}</h1>
        <p class="hb-dek">${esc(city.editorial?.dek || city.summary || `A practical travel guide to ${city.name}.`)}</p>
        <p class="hb-review-status">${esc(city.reviewStatus)}</p>
      </header>
      ${image ? `<img class="hb-hero" src="${esc(image)}" alt="${esc(heroAlt)}" width="1200" height="800" loading="eager" fetchpriority="high" decoding="async" />` : ""}
${quickFacts}
${jumpNav}
${planningBlock}
${intro}
${dayBlock}
${clusterMarkup}
      ${city.tip ? `<aside class="hb-tip" id="tip"><h2>Planning tip</h2><p>${esc(city.tip)}</p></aside>` : ""}
      <section class="hb-convert">
        <h2>Build ${article(city.name)} ${esc(city.name)} ${city.kind === "landmark" ? "visit" : "itinerary"}</h2>
        <p>Turn these ideas into a trip built around your dates, pace, and priorities.</p>
        <a class="hb-cta-lg" href="${url(`/plan/?destination=${encodeURIComponent(city.key)}`)}">Plan ${article(city.name)} ${esc(city.name)} trip</a>
      </section>
      ${related.length || countryHref ? `<section class="hb-related">
        <h2>More places to consider</h2>
        ${related.length ? `<ul class="hb-city-list">
${related.map((item) => `          <li><a href="${url(`/destinations/${item.slug}/`)}">${esc(item.name)}</a></li>`).join("\n")}
        </ul>` : ""}
        ${countryHref ? `<p class="hb-related-country"><a href="${countryHref}">${esc(countryGuide.name)} travel guide: all destinations</a></p>` : ""}
      </section>` : ""}
    </article>`;
  return {
    route,
    html: shell({
      headHtml: pageHead({ title: `${city.name} ${KIND_LABEL[city.kind] || "Travel Guide"}${city.country && city.country !== city.name ? `, ${city.country}` : ""} | The Fullest Life`, description, canonical: absolute(route), image, socialImage, schema }),
      breadcrumbs: [
        { name: "Home", path: "/" },
        { name: "Destinations", path: "/destinations/" },
        { name: city.name, path: route }
      ],
      body
    })
  };
}

function countryPage(country) {
  const route = `/countries/${country.slug}/`;
  const description = clamp(country.editorial?.dek || country.guide.summary || `A practical travel guide to ${country.name}.`);
  const rawHero = country.editorial?.hero;
  const realImage = typeof rawHero === "string" ? rawHero : (rawHero?.image || "");
  const image = realImage || absolute("/assets/guide-country.svg");
  const socialImage = realImage || absolute("/assets/guide-country.png");
  const schema = [
    breadcrumbSchema([
      { name: "Home", path: "/" },
      { name: "Countries", path: "/countries/" },
      { name: country.name, path: route }
    ]),
    {
      "@context": "https://schema.org",
      "@type": "Country",
      name: country.name,
      description,
      url: absolute(route),
      ...(image ? { image } : {})
    },
    ...(country.cities.length
      ? [{
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: `Destinations in ${country.name}`,
          numberOfItems: country.cities.length,
          itemListElement: country.cities.map((city, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: city.name,
            url: absolute(`/destinations/${city.slug}/`)
          }))
        }]
      : [])
  ];
  const intro = (country.editorial?.intro || []).map((paragraph) => `<p>${esc(paragraph)}</p>`).join("\n");
  const cards = (country.guide.cards || []).map(([label, copy]) => `
        <div class="hb-card"><dt>${esc(label)}</dt><dd>${esc(copy)}</dd></div>`).join("");
  const cityList = country.cities.length ? `
      <section class="hb-section">
        <h2>Where to go in ${esc(country.name)}</h2>
        <ul class="hb-city-list">${country.cities.map((city) => `<li><a href="${url(`/destinations/${city.slug}/`)}">${esc(city.name)}</a><span>${esc(clamp(city.summary, 110))}</span></li>`).join("")}</ul>
      </section>` : "";
  const body = `    <article>
      <p class="hb-eyebrow">Country guide</p>
      <h1>${esc(country.editorial?.title || country.name)}</h1>
      ${country.editorial?.dek ? `<p class="hb-dek">${esc(country.editorial.dek)}</p>` : ""}
      ${image ? `<img class="hb-hero" src="${esc(image)}" alt="${esc(`${country.name} landscape`)}" width="1200" height="800" loading="eager" fetchpriority="high" decoding="async" />` : ""}
      ${country.guide.summary ? `<p>${esc(country.guide.summary)}</p>` : ""}
${intro}
      ${cards ? `<dl class="hb-cards">${cards}\n      </dl>` : ""}
${cityList}
      <section class="hb-convert">
        <h2>Plan a trip to ${esc(country.name)}</h2>
        <p>Choose a city, then shape the trip around what sounds good to you.</p>
        <a class="hb-cta-lg" href="${url("/plan/")}">Start planning</a>
      </section>
    </article>`;
  return {
    route,
    html: shell({
      headHtml: pageHead({ title: `${country.name} Travel Guide | The Fullest Life`, description, canonical: absolute(route), image, socialImage, schema }),
      breadcrumbs: [
        { name: "Home", path: "/" },
        { name: "Countries", path: "/countries/" },
        { name: country.name, path: route }
      ],
      body
    })
  };
}

function indexPage({ route, heading, title, description, groups, introLabel }) {
  const schema = [
    breadcrumbSchema([{ name: "Home", path: "/" }, { name: heading, path: route }]),
    { "@context": "https://schema.org", "@type": "CollectionPage", name: heading, description, url: absolute(route) }
  ];
  const groupMarkup = groups.map((group) => `
      <section class="hb-section">
        <h2>${esc(group.heading)}</h2>
        <ul class="hb-city-list">${group.items.map((item) => {
          const name = item.path
            ? `<a href="${url(item.path)}">${esc(item.name)}</a>`
            : `<span class="hb-index-name">${esc(item.name)}</span>`;
          const status = item.status ? `<span class="hb-index-status">${esc(item.status)}</span>` : "";
          const safeBlurb = item.blurb && classifyItem(item.blurb).kind !== "placeholder" ? item.blurb : "";
          const blurb = safeBlurb ? `<span>${esc(clamp(safeBlurb, 120))}</span>` : "";
          return `<li>${name}${status}${blurb}</li>`;
        }).join("")}</ul>
      </section>`).join("");
  const body = `    <article>
      <p class="hb-eyebrow">${esc(introLabel)}</p>
      <h1>${esc(heading)}</h1>
      <p class="hb-dek">${esc(description)}</p>
${groupMarkup}
    </article>`;
  return {
    route,
    html: shell({
      headHtml: pageHead({ title, description, canonical: absolute(route), schema }),
      breadcrumbs: [{ name: "Home", path: "/" }, { name: heading, path: route }],
      body
    })
  };
}

function homePage(featured) {
  const route = "/";
  const title = "Trip planner, travel journal and trip book | The Fullest Life";
  const description = `Plan each day on a map, keep notes and photos as you travel, and turn it into a trip book. Free, with ${featured.length} destination guides.`;
  const schema = [
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "The Fullest Life Travel",
      url: absolute(route),
      potentialAction: {
        "@type": "SearchAction",
        target: `${absolute("/plan/")}?destination={search_term_string}`,
        "query-input": "required name=search_term_string"
      }
    }
  ];
  // Real captures of the planner (scripts/capture-home-screenshots.mjs retakes them).
  const shot = ({ name, alt, desktop = true, phone = true, eager = false }) => {
    const loading = eager ? 'fetchpriority="high"' : 'loading="lazy"';
    const image = (file, width, height) => `<img src="${url(`/assets/home/${file}.webp`)}" alt="${esc(alt)}" width="${width}" height="${height}" ${loading} decoding="async" />`;
    if (!desktop) return image(`${name}-phone`, 780, 1440);
    return `<picture>${phone ? `<source media="(max-width: 40rem)" srcset="${url(`/assets/home/${name}-phone.webp`)}" width="780" height="1440" />` : ""}${image(`${name}-desktop`, 1920, 1200)}</picture>`;
  };
  const planForm = (id) => `<form class="hb-start" action="${url("/plan/")}" method="get">
          <label for="${id}">Where are you going?</label>
          <div><input id="${id}" name="destination" type="text" list="hb-destinations" placeholder="Paris, France" autocomplete="off" required /><button type="submit">Plan my trip</button></div>
        </form>`;
  const guideMapCities = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "data/guide-places/index.json"), "utf8"))).length;
  const features = [
    {
      id: "plan", kicker: "Plan", heading: "See every day on the map",
      copy: "Give us your dates, your pace and what you can't miss. You get a day-by-day plan you can reorder, swap and lighten until it feels right.",
      points: [
        "Numbered stops, colored by day, beside the plan",
        "Opening hours and travel time next to each stop, where they're published",
        `Mapped stops in ${PILOT_CITY_NAMES.slice(0, -1).join(", ")} and ${PILOT_CITY_NAMES.at(-1)}; checked places to add yourself in ${guideMapCities} more cities`
      ],
      media: null
    },
    {
      id: "journal", kicker: "Journal", heading: "Keep the moments, not just the itinerary",
      copy: "Check in at a stop, write a line or two and add your photos. It all stays with the trip.",
      points: ["Notes for a stop, a day or the whole trip", "Up to 12 photos for each entry", "Change the plan and your notes stay safe"],
      media: { name: "journal", desktop: false, alt: "The journal on a phone: the Eiffel Tower marked as visited, with a short note and two photos." }
    },
    {
      id: "look-back", kicker: "Look back", heading: "Come home to the whole story",
      copy: "Your check-ins, notes and photos become a day-by-day story with a map of where you really went. Turn it into a trip book and save it as a PDF.",
      points: ["Only the stops you recorded, never the ones you skipped", "Totals for stops, photos and distance", "A printable book with a cover, map and photos"],
      media: { name: "recap", alt: "Look back at a Paris trip: a cover photo, trip totals and a map of the stops visited." }
    }
  ];
  const cardImage = (city) => (typeof city.hero === "string" ? city.hero : city.hero?.image);
  const card = (city, badge = "", fallbackImage = "") => {
    const image = cardImage(city) || fallbackImage;
    return `<article class="hb-feature-card">
          ${image ? `<img src="${esc(image)}" alt="${esc(`${city.name} travel highlights`)}" width="720" height="420" loading="lazy" decoding="async" />` : ""}
          <div>${badge}<h3><a href="${url(`/destinations/${city.slug}/`)}">${esc(city.name)}</a></h3><p>${esc(clamp(city.summary, 120))}</p></div>
        </article>`;
  };
  // The pilot cities: full itineraries whose places, hours and travel times were checked against
  // each place's own website (docs/pilot-milestone.md). Listed first, and not repeated below.
  const pilots = PILOT_CITY_NAMES.map((name) => featured.find((city) => city.name === name)).filter(Boolean);
  // Pilots without a photo use the site's own city illustration, so the row stays even.
  const pilotCards = pilots.map((city) => card(city, `<p class="hb-checked-badge">Checked against official sources</p>`, url("/assets/guide-city.png"))).join("\n");
  const destinationCards = featured.filter((city) => cardImage(city) && !pilots.includes(city)).slice(0, 8).map((city) => card(city)).join("\n");
  // Guides whose recommendation lists were source-reviewed (citySourceLedger), linked by name.
  const reviewedGuides = featured.filter((city) => city.reviewStatus.startsWith("Detail recommendations source-reviewed") && !pilots.includes(city))
    .sort((a, b) => a.name.localeCompare(b.name));
  const body = `    <article>
      <header class="hb-home-hero">
        <div>
          <h1>Plan the trip. Remember every day of it.</h1>
          <p class="hb-dek">Get a day-by-day plan on a map, keep notes and photos as you go, and turn it all into a trip book when you're home.</p>
          ${planForm("hero-destination")}
          <p class="hb-start-note">Free to use, with no account needed.</p>
        </div>
        <figure>
          ${shot({ name: "plan", eager: true, alt: "A seven-day Paris plan beside a map, with each day's stops numbered and joined in order." })}
          <figcaption>A sample trip in the planner.</figcaption>
        </figure>
      </header>
      <datalist id="hb-destinations">${featured.map((city) => `<option value="${esc(city.key)}"></option>`).join("")}</datalist>

${features.map((feature) => `      <section class="hb-home-feature${feature.media ? "" : " hb-home-feature--text"}${feature.media?.desktop === false ? " hb-home-feature--phone" : ""}" id="${feature.id}">
        <div>
          <p class="hb-eyebrow">${esc(feature.kicker)}</p>
          <h2>${esc(feature.heading)}</h2>
          <p>${esc(feature.copy)}</p>
        ${feature.media ? `  <ul>${feature.points.map((point) => `<li>${esc(point)}</li>`).join("")}</ul>
        </div>
        ${shot(feature.media)}` : `</div>
        <ul>${feature.points.map((point) => `<li>${esc(point)}</li>`).join("")}</ul>`}
      </section>`).join("\n")}
      <p class="hb-home-credit">Screens show a sample trip. Sample photos are from Unsplash.</p>

      <section class="hb-home-trust">
        <h2>What you can count on</h2>
        <div>
          <div><h3>Checked at the source</h3><p>Places in ${pilots.length + reviewedGuides.length} of our ${featured.length} guides were checked on their own website, or that of the public body that runs them.</p></div>
          <div><h3>Yours stays yours</h3><p>${SYNC_ENABLED ? "Your trips and notes are saved in your browser, and in your account only if you sign in. Photos stay on your device." : "Your trips, notes and photos are saved in your browser. We don't receive them."}</p></div>
          <div><h3>Easy to take along</h3><p>Print the plan, add it to your calendar, or send someone a copy with a link.</p></div>
        </div>
      </section>

${pilotCards ? `      <section class="hb-cluster hb-cluster--grid" id="checked">
        <h2>Start with a fully mapped city</h2>
        <p class="hb-section-lead">Full day-by-day plans for these cities use places checked on their own websites, with published opening hours for your dates and timed travel between stops.</p>
        <div class="hb-feature-grid">
          ${pilotCards}
        </div>
      </section>

` : ""}${reviewedGuides.length ? `      <section class="hb-cluster" id="reviewed">
        <h2>Guides with source-reviewed recommendations</h2>
        <p class="hb-section-lead">Every place recommended in these guides was checked on its own website, or that of the public body that runs it.</p>
        <details class="hb-home-more"><summary>See all ${reviewedGuides.length} guides</summary>
        <ul class="hb-link-list">
          ${reviewedGuides.map((city) => `<li><a href="${url(`/destinations/${city.slug}/`)}">${esc(city.name)}</a></li>`).join("\n          ")}
        </ul></details>
      </section>

` : ""}      <section class="hb-cluster hb-cluster--grid" id="featured">
        <h2>Get inspired by a destination</h2>
        <p class="hb-section-lead">Browse guides for ${featured.length} places, with ideas for what to see, where to eat, and how to spend a day.</p>
        <div class="hb-feature-grid">
          ${destinationCards}
        </div>
        <a class="hb-inline-cta" href="${url("/destinations/")}">Browse all destinations</a>
      </section>

      <section class="hb-convert">
        <h2>Where to next?</h2>
        <p>Start with the details you know. You can fill in the rest as you go.</p>
        ${planForm("closing-destination")}
      </section>
    </article>`;
  return {
    route,
    html: shell({
      headHtml: pageHead({ title, description, canonical: absolute(route), schema }),
      breadcrumbs: [{ name: "Home", path: route }],
      body
    })
  };
}

function infoPage({ route, heading, title, description, label, sections, schema = [] }) {
  const body = `    <article class="hb-info-page">
      <p class="hb-eyebrow">${esc(label)}</p>
      <h1>${esc(heading)}</h1>
      <p class="hb-dek">${esc(description)}</p>
${sections.map((section) => `      <section class="hb-section"><h2>${esc(section.heading)}</h2><p>${esc(section.copy)}</p>${section.links ? `<p>${section.links.map((link) => `<a href="${esc(link.href)}">${esc(link.label)}</a>`).join(" | ")}</p>` : ""}${section.analyticsChoice ? '<p><button type="button" data-analytics-withdraw>Turn off analytics</button> <span data-analytics-status role="status" aria-live="polite"></span></p>' : ""}</section>`).join("\n")}
    </article>`;
  return {
    route,
    html: shell({
      headHtml: pageHead({
        title,
        description,
        canonical: absolute(route),
        schema: [breadcrumbSchema([{ name: "Home", path: "/" }, { name: heading, path: route }]), ...schema]
      }),
      breadcrumbs: [{ name: "Home", path: "/" }, { name: heading, path: route }],
      body
    })
  };
}

function looksLikePlannerApp(html) {
  return html.includes("app-bottom-bar") && html.length > 50000;
}

function plannerRedirectStub() {
  const target = "./plan/";
  return [
    "<!doctype html>",
    "<html lang=\"en\">",
    "<head>",
    "  <meta charset=\"utf-8\" />",
    "  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />",
    "  <meta name=\"robots\" content=\"noindex, follow\" />",
    `  <meta http-equiv=\"refresh\" content=\"0; url=${target}\" />`,
    `  <link rel=\"canonical\" href=\"${absolute("/plan/")}\" />`,
    "  <title>The Fullest Life Travel</title>",
    "</head>",
    "<body>",
    `  <p><a href=\"${target}#build\">Continue to The Fullest Life Travel</a></p>`,
    "  <script>",
    "    const target = new URL(" + JSON.stringify(target) + ", window.location.href);",
    "    target.search = window.location.search;",
    "    target.hash = window.location.hash || \"#build\";",
    "    window.location.replace(target.href);",
    "  </script>",
    "</body>",
    "</html>",
    ""
  ].join("\n");
}

function relocatePlannerApp() {
  if (DRY_RUN) return;

  const appSource = path.join(OUT, "code.html");
  const planDestination = path.join(OUT, "plan", "index.html");
  if (!fs.existsSync(appSource)) {
    throw new Error("Missing code.html. The planner app is required before generating pages.");
  }

  const currentApp = fs.readFileSync(appSource, "utf8");
  if (!looksLikePlannerApp(currentApp)) {
    if (fs.existsSync(planDestination) && looksLikePlannerApp(fs.readFileSync(planDestination, "utf8"))) {
      const existingPlan = fs.readFileSync(planDestination, "utf8");
      if (!existingPlan.includes('<base href="../" />')) {
        const normalizedPlan = existingPlan.replace(/<head>\s*/, `<head>\n  <base href="../" />\n  <meta name="robots" content="index, follow" />\n`);
        fs.writeFileSync(planDestination, normalizedPlan, "utf8");
      }
      fs.writeFileSync(appSource, plannerRedirectStub(), "utf8");
      console.log("  plan/      already relocated");
      return;
    }
    throw new Error("code.html is not the planner app and plan/index.html is missing or invalid.");
  }

  const planCanonical = absolute("/plan/");
  const planHtml = currentApp
    .replace(/<link id="canonical-url"[^>]*>/, `<link id="canonical-url" rel="canonical" href="${planCanonical}" />`)
    .replace(/<head>\s*/, `<head>\n  <base href="../" />\n  <meta name="robots" content="index, follow" />\n`)
    .replace("https://hamiltondan20-sys.github.io/fun-app/code.html", planCanonical);

  fs.mkdirSync(path.dirname(planDestination), { recursive: true });
  fs.writeFileSync(planDestination, planHtml, "utf8");
  fs.writeFileSync(appSource, plannerRedirectStub(), "utf8");
  console.log("  plan/      planner app relocated from code.html");
}

function renderedWordCount(html) {
  const main = html.match(/<main[\s\S]*?<\/main>/i)?.[0] || "";
  const text = main
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z0-9#]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.split(/\s+/).length : 0;
}

function namedPlaceCoverage(city) {
  // Toolkit values (such as seasons) are not place recommendations. Count only
  // detail entries, using the same classifier as the page's place links.
  const fields = city.clusters.flatMap((cluster) => cluster.blocks).map((block) => {
    const counts = { named: 0, descriptor: 0, placeholder: 0 };
    for (const item of block.items) counts[classifyItem(item).kind]++;
    return { field: block.field, ...counts };
  });
  const named = fields.reduce((total, field) => total + field.named, 0);
  const categories = fields.filter((field) => field.named > 0).length;
  return { named, categories, fields };
}

function reviewCityPage(city) {
  const page = cityPage(city);
  const categoryCount = city.clusters.reduce((total, cluster) => total + cluster.blocks.length, 0);
  const reasons = [];
  if (!city.summary.trim() && !city.editorial?.dek?.trim()) reasons.push("missing its own summary or editorial dek");
  if (categoryCount < 3) reasons.push(`has only ${categoryCount} populated detail categories`);
  const coverage = namedPlaceCoverage(city);
  if (coverage.named < MIN_NAMED_PLACES || coverage.categories < MIN_NAMED_CATEGORIES) {
    reasons.push(`has ${coverage.named} named places across ${coverage.categories} categories; needs at least ${MIN_NAMED_PLACES} named places across ${MIN_NAMED_CATEGORIES} categories`);
  }
  const words = renderedWordCount(page.html);
  if (words <= MIN_WORDS) reasons.push(`renders ${words} words, below the ${MIN_WORDS}-word minimum`);
  return { city, page, words, coverage, reasons, eligible: reasons.length === 0 };
}

function reviewCountryPage(country) {
  const page = countryPage(country);
  const cards = Array.isArray(country.guide?.cards)
    ? country.guide.cards.filter((card) => Array.isArray(card) && card[0] && card[1]).length
    : 0;
  const reasons = [];
  if (!country.guide?.summary?.trim() && !country.editorial?.dek?.trim()) reasons.push("missing its own summary or editorial dek");
  if (cards < 2 || country.cities.length < 2) reasons.push(`has ${cards} real cards and ${country.cities.length} linked cities`);
  const words = renderedWordCount(page.html);
  if (words <= MIN_COUNTRY_WORDS) reasons.push(`renders ${words} words, below the ${MIN_COUNTRY_WORDS}-word country minimum`);
  return { country, page, words, reasons, eligible: reasons.length === 0 };
}

const cityCandidates = TIER1_ONLY ? cities.filter((city) => city.tier === 1) : cities;
const cityReviews = cityCandidates.map(reviewCityPage);
const cityReviewByKey = new Map(cityReviews.map((review) => [review.city.key, review]));
const publishedCities = cityReviews.filter((review) => review.eligible).map((review) => review.city);
publishedCitySlugs = new Set(publishedCities.map((city) => city.slug));

const countryCandidates = (TIER1_ONLY ? countries.filter((country) => country.editorial) : countries)
  .filter((country) => !publishedCitySlugs.has(country.slug))
  .map((country) => ({
    ...country,
    cities: country.cities.filter((city) => publishedCitySlugs.has(city.slug))
  }));
const countryReviews = countryCandidates.map(reviewCountryPage);
const publishedCountries = countryReviews.filter((review) => review.eligible).map((review) => review.country);
publishedCountrySlugs = new Set(publishedCountries.map((country) => country.slug));
const excludedCountrySlugs = new Set(countries
  .filter((country) => publishedCitySlugs.has(country.slug))
  .map((country) => country.slug));
const heldBackCitySlugs = new Set(cityReviews.filter((review) => !review.eligible).map((review) => review.city.slug));
const heldBackCountrySlugs = new Set(countryReviews.filter((review) => !review.eligible).map((review) => review.country.slug));

function removeNonPublishedPages() {
  if (DRY_RUN) return;
  const keep = {
    destinations: new Set(publishedCities.map((city) => city.slug)),
    countries: new Set(publishedCountries.map((country) => country.slug))
  };
  for (const [label, keepSlugs] of Object.entries(keep)) {
    const root = path.resolve(OUT, label);
    let removed = 0;
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || keepSlugs.has(entry.name)) continue;
      const directory = path.resolve(root, entry.name);
      if (!directory.startsWith(`${root}${path.sep}`)) continue;
      fs.rmSync(directory, { recursive: true, force: true });
      removed += 1;
    }
    if (removed) console.log(`  ${label}/ removed ${removed} pages no longer published`);
  }
}

publishedCities.forEach((city) => pages.push(cityPage(city)));
publishedCountries.forEach((country) => pages.push(countryPage(country)));

const cityGroups = new Map();
cityCandidates.forEach((city) => {
  const group = city.country || "Elsewhere";
  if (!cityGroups.has(group)) cityGroups.set(group, []);
  const review = cityReviewByKey.get(city.key);
  cityGroups.get(group).push({
    name: city.name,
    path: review?.eligible ? `/destinations/${city.slug}/` : null,
    blurb: city.summary,
    status: review?.eligible ? "" : "More detail is coming soon."
  });
});

pages.push(indexPage({
  route: "/destinations/",
  heading: "Destinations",
  title: "Destination Guides | The Fullest Life",
  description: `Practical guides for ${publishedCities.length} places, with more destinations listed as the catalogue grows.`,
  introLabel: "Browse places",
  groups: [...cityGroups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([heading, items]) => ({ heading, items: items.sort((a, b) => a.name.localeCompare(b.name)) }))
}));

pages.push(indexPage({
  route: "/countries/",
  heading: "Countries",
  title: "Country Travel Guides | The Fullest Life",
  description: `Country guides for ${publishedCountries.length} places, with cities worth considering as a base.`,
  introLabel: "Start broad",
  groups: [{
    heading: "All countries",
    items: countryCandidates.sort((a, b) => a.name.localeCompare(b.name)).map((country) => {
      const review = countryReviews.find((candidate) => candidate.country.name === country.name);
      return {
        name: country.name,
        path: review?.eligible ? `/countries/${country.slug}/` : null,
        blurb: country.guide.summary,
        status: review?.eligible ? "" : "More detail is coming soon."
      };
    })
  }]
}));

pages.push(homePage([...publishedCities].sort((a, b) => (a.tier - b.tier) || a.name.localeCompare(b.name))));

const faqSections = [
  { heading: "How does the planner work?", copy: "Start with your destination, dates, travelers, and trip style. We then turn those choices into a practical day-by-day starting point." },
  { heading: "Can I change the plan?", copy: "Yes. Review the draft, adjust the details that matter, and generate a new version when the first pass does not feel right." },
  { heading: "Are prices and availability live?", copy: "The planner does not promise live availability. Check the linked airline, hotel, or booking source before you commit." },
  { heading: "Where does the guide information come from?", copy: "Guides are built from our own destination research and updated as the catalogue grows." }
];

pages.push(infoPage({
  route: "/faq/",
  heading: "Frequently asked questions",
  title: "FAQ | The Fullest Life",
  description: "Answers about The Fullest Life Travel trip planning, saved drafts, guide content, and travel information.",
  label: "Questions",
  sections: faqSections,
  schema: [{
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqSections.map((section) => ({
      "@type": "Question",
      name: section.heading,
      acceptedAnswer: { "@type": "Answer", text: section.copy }
    }))
  }]
}));

pages.push(infoPage({
  route: "/contact/",
  heading: "Contact The Fullest Life Travel",
  title: "Contact | The Fullest Life",
  description: "Send feedback or report an issue with a The Fullest Life Travel guide or trip plan.",
  label: "Get in touch",
  sections: [
    { heading: "Tell us what needs work", copy: "Email hamiltondan20@gmail.com with the destination, page, and detail that felt confusing, outdated, or too generic." },
    { heading: "Before you travel", copy: "For current entry rules, safety information, accessibility, and opening times, use official sources linked from the planner and destination pages." }
  ]
}));


pages.push(infoPage({
  route: "/privacy/",
  heading: "Privacy policy",
  title: "Privacy | The Fullest Life",
  description: "What stays in your browser, when third parties receive data, and how to manage your privacy choices.",
  label: SYNC_ENABLED ? `Updated ${SYNC_POLICY_DATE}` : "Updated December 27, 2026",
  sections: [
    { heading: "Who to contact", copy: "The Fullest Life Travel is an independently run travel-planning site based in Colorado, United States. For privacy questions or requests, email hamiltondan20@gmail.com. Please do not send passport details, payment information or other sensitive documents.", links: [{ label: "Email the site owner", href: "mailto:hamiltondan20@gmail.com" }] },
    SYNC_ENABLED ? { heading: "Saved plans and optional accounts", copy: "The planner works without an account: your trips are saved in your browser. If you choose Sign in to sync, an account is created with your email address, and copies of your trips are stored in our database so they appear on your other signed-in devices. Synced trips include their days, stops, trip details such as dates, flights and hotel, saved versions, booking progress and booking notes. Your planner profile (display name, optional profile email and home airport) is not synced. Each account can read and change only its own trips, up to 200. The database and sign-in service are run by Supabase, which sends the sign-in code email and keeps sign-in records such as your email address, sign-in times and network information to operate and protect the service. We use your email address only to sign you in, never for marketing. Other people using the same browser profile may be able to see trips saved in it.", links: [{ label: "Supabase privacy policy", href: "https://supabase.com/privacy" }] } : { heading: "Your saved plans stay in this browser", copy: "The planner has no online account service or backend for saved trips. Its application code does not upload your saved profile, drafts or booking notes to us. A local profile is not a registered account, and entering an email address there does not send an email or subscribe you to marketing. Other people using the same browser profile may be able to see your saved information." },
    { heading: "What the planner stores", copy: "Browser localStorage keeps your profile (display name, optional email, home airport, local/guest choice and save time) under hb-trip-profile-v1. hb-trip-draft-v1 stores trip inputs, preferences, generated plans, saved alternatives, profile details, booking items, journal notes and check-in times, and save times. If you add photos to your journal, resized copies are kept in this browser's hb-journal database without the camera's hidden data such as location; they are not uploaded, and they are not included in backups or shared links. hb-trip-booking-v1 stores the destination, booking progress, your notes and save time; it does not make a reservation or process a payment. hb-guide-memory-v1 remembers guide searches, filters, comparisons, selected activities and browsing position." + (SYNC_ENABLED ? " hb-trips-v2 lists the trips saved in this browser. When you are signed in, hb-account-session-v1 holds your sign-in session and hb-sync-base-v1 records what was last synced." : "") + " These records remain until replaced, removed or cleared by your browser; there is no automatic expiry." },
    { heading: "Optional Google Analytics", copy: "If analytics is configured and you choose Allow analytics, Google Analytics receives page visits and usage events, along with browser/device and network information needed to process those requests. Pages and URLs can reveal which destination you are viewing; do not put personal or sensitive information in a URL. We do not intentionally send saved profile fields, drafts or booking notes as analytics events. Google may use analytics cookies and process information outside your country. Analytics is not currently configured in this site's configuration file, so the tag does not load. Your choice is stored under hb.analytics.consent as granted or denied.", links: [{ label: "Google privacy policy", href: "https://policies.google.com/privacy" }] },
    { heading: "Change your analytics choice", copy: "You can turn off analytics below without deleting your trip. This saves a denied choice, disables future analytics events and reloads this page so the tag no longer loads. It does not erase information already sent to Google. To remove existing analytics cookies as well, clear this site's cookies in your browser. Clearing all site data also removes the saved consent choice; you may be asked again if analytics is enabled.", analyticsChoice: true },
    { heading: "Clear or move your saved data", copy: "Export a backup from the planner's Saved screen before clearing anything you want to keep. Use your browser's site-data settings to delete storage for hamiltondan20-sys.github.io, then reload the planner. This removes local profiles, drafts, booking notes and guide memory; it may also clear other projects on this same GitHub Pages domain. Downloaded backups are separate files and must be deleted separately. We cannot recover or remotely delete information that exists only in your browser." + (SYNC_ENABLED ? " If you have an account, Delete account on the Saved screen permanently deletes it and every trip stored with it online; trips in your browser stay until you remove them. Sign out offers to remove synced trips from the browser, which is worth doing on a shared computer. Deleted account data may remain in the provider's backups for a limited time before it is overwritten." : "") },
    { heading: "Hosting, photos, fonts and external links", copy: "GitHub Pages hosts the site and receives normal website requests, including network information. Google Fonts supplies fonts. Wikimedia Commons may receive requests for images and destination-photo searches containing a city and country, but not your saved profile or booking notes. External photo hosts receive image requests where used. When you open a trip, its map is drawn with code from jsDelivr and map images from OpenFreeMap, which receive normal website requests, including which part of the map you are looking at. Where exact stop locations aren't available, an embedded Google map loads instead with your destination and the area or stop you select. Google Maps links open Google's service when followed and may include a place, address or trip map query. These requests are separate from optional analytics and are governed by the providers' policies. Booking and other external sites receive information when you visit them.", links: [{ label: "GitHub privacy statement", href: "https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement" }, { label: "Wikimedia privacy policy", href: "https://foundation.wikimedia.org/wiki/Policy:Privacy_policy" }, { label: "Google privacy policy", href: "https://policies.google.com/privacy" }] },
    { heading: "If you email us", copy: "Choosing to email us sends your address, message and any attachments through your email provider and our Gmail inbox. We use the message to respond and investigate the issue you report. This is different from entering an optional email in your local profile. Contact us to request deletion of correspondence; we will explain any information we must retain rather than promise a deletion deadline we cannot confirm." },
    { heading: "Your privacy rights", copy: "Depending on your location and which laws apply, you may have rights to access, correct or delete personal information, restrict or object to processing, request a portable copy, withdraw consent, or complain to a privacy regulator. Email us with your request. " + (SYNC_ENABLED ? "We can help with information we hold, including your account and synced trips, but cannot access trips kept only in your browser or promise to delete a provider's independent records." : "We can help with information we hold, but cannot access local-only trip records or promise to delete a provider's independent records.") + " This policy does not claim that every regional law applies or that publishing a policy alone establishes compliance." }
  ]
}));

pages.push(infoPage({
  route: "/terms/",
  heading: "Terms of use",
  title: "Terms | The Fullest Life",
  description: "Use the guides and planner as starting points, and check current details before booking or traveling.",
  label: "Updated October 5, 2026",
  sections: [
    { heading: "Recommendations, not guarantees", copy: "Our guides are editorial suggestions, not guarantees about quality, suitability, safety or access. Businesses close, menus change and opening hours move. Confirm the details that matter with the attraction, business or official authority before you go." },
    { heading: "Check before you book", copy: "The planner does not promise live availability. Itineraries are starting points, not professional travel, medical, legal or immigration advice. Check prices, reservations, transport, accessibility, entry rules and current travel guidance yourself. We do not sell bookings, take payments or act as your travel agent." },
    { heading: "Third-party services", copy: "External links help you research places and arrange your own trip. A link is not an endorsement or a promise about a third party's service. Their terms, privacy policies, prices and cancellation rules apply when you use them." },
    { heading: "Keep a copy of your plans", copy: "Saved trip data is browser-local, not an online account or cloud backup. Export plans you want to keep. Clearing browser storage, changing devices or losing access to a browser may remove your saved work." },
    { heading: "Accuracy and responsibility", copy: "We provide the site as available, without a warranty that every detail is accurate, complete or current. Use your judgment when deciding whether a recommendation suits your trip. Nothing here excludes rights or responsibilities that cannot legally be excluded. Report an error to hamiltondan20@gmail.com so we can review it." },
    { heading: "Privacy and questions", copy: "Read our privacy policy for browser storage and third-party data flows. Contact the site owner with questions about these terms.", links: [{ label: "Privacy policy", href: url("/privacy/") }, { label: "Contact", href: url("/contact/") }] }
  ]
}));

pages.push(infoPage({
  route: "/about/",
  heading: "About The Fullest Life Travel",
  title: "About | The Fullest Life",
  description: "How destination recommendations are checked, documented and reviewed before they become part of a guide.",
  label: "How we review guides",
  sections: [
    { heading: "How source reviews work", copy: "Our source-review process starts with the destination's official tourism board. We then check attractions and businesses against their own current websites, including the exact branch, access information and operating evidence. Where available, we add independent corroboration. Dated provenance records keep the place name, checked URLs and evidence together. A website review is not a personal visit or a guarantee that a venue will be open on your travel date." },
    { heading: "What the records mean", copy: "Review status is documented in docs/city-verification-status.md, with per-place evidence in the source ledger and verification inventory. Source reviews are still in progress. Some published guides have passed automated content checks but have not completed a recorded source review. An automated match for a place name is not proof that the place exists or is currently open." },
    { heading: "Why some destinations are missing", copy: "Pages that fail the publication checks are withheld, including pages with too few named places or generic filler. During source review, recommendations without reliable supporting evidence are left out rather than replaced with invented places. Publication checks and source verification are different: we do not claim that every published guide has been fully source-checked." },
    { heading: "Suggest a correction", copy: "If a detail needs another look, send us the page, place name and a current official source where possible. Confirm opening times, access and booking details with the venue before traveling.", links: [{ label: "Contact", href: url("/contact/") }, { label: "Frequently asked questions", href: url("/faq/") }] }
  ]
}));

const sitemapRoutes = ["/", ...pages.map((page) => page.route), "/plan/"];

function routeFile(route) {
  return route === "/"
    ? path.join(OUT, "index.html")
    : path.join(OUT, route.replace(/^\//, ""), "index.html");
}

let gitLastmodByFile;

function loadGitLastmods() {
  if (gitLastmodByFile) return gitLastmodByFile;
  gitLastmodByFile = new Map();
  try {
    const output = execSync("git log --format=%cI --name-only --all -- .", {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "ignore"]
    }).toString();
    let commitDate = null;
    for (const line of output.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
        commitDate = trimmed.slice(0, 10);
        continue;
      }
      if (commitDate && !gitLastmodByFile.has(trimmed)) {
        gitLastmodByFile.set(trimmed.replaceAll("\\", "/"), commitDate);
      }
    }
  } catch {
    // A source checkout without git history can still generate a valid sitemap.
  }
  return gitLastmodByFile;
}

function gitLastmod(file) {
  const relative = path.relative(ROOT, file).split(path.sep).join("/");
  return loadGitLastmods().get(relative) || null;
}

function buildSitemap() {
  const entries = [...new Set(sitemapRoutes)].map((route) => {
    const lastmod = DRY_RUN ? null : gitLastmod(routeFile(route));
    const lastmodMarkup = lastmod ? `<lastmod>${lastmod}</lastmod>` : "";
    const priority = route === "/" ? "1.0" : route.split("/").filter(Boolean).length <= 1 ? "0.8" : "0.7";
    return `  <url><loc>${esc(absolute(route))}</loc>${lastmodMarkup}<changefreq>monthly</changefreq><priority>${priority}</priority></url>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}

if (!DRY_RUN) {
  for (const page of pages) {
    const directory = path.join(OUT, page.route);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "index.html"), page.html, "utf8");
  }
  removeNonPublishedPages();
  relocatePlannerApp();
  fs.writeFileSync(path.join(OUT, "sitemap.xml"), buildSitemap(), "utf8");
}

const heldBackReviews = [...cityReviews, ...countryReviews].filter((review) => !review.eligible);
const holdReasons = new Map();
heldBackReviews.flatMap((review) => review.reasons).forEach((reason) => holdReasons.set(reason, (holdReasons.get(reason) || 0) + 1));
if (AUDIT_JSON) {
  console.log(JSON.stringify({
    minNamed: MIN_NAMED_PLACES,
    minNamedCategories: MIN_NAMED_CATEGORIES,
    cityCount: publishedCities.length,
    countryCount: publishedCountries.length,
    sitemapCount: new Set(sitemapRoutes).size,
    cities: cityReviews.map(({ city, words, coverage, reasons, eligible }) => ({
      city: city.key, slug: city.slug, words, ...coverage, eligible, reasons
    }))
  }));
} else {
  console.log(`${DRY_RUN ? "Would write" : "Wrote"} ${pages.length} pages and ${new Set(sitemapRoutes).size} sitemap URLs.`);
  console.log(`Published ${publishedCities.length} destination guides and ${publishedCountries.length} country hubs (minimum ${MIN_NAMED_PLACES} named entries across ${MIN_NAMED_CATEGORIES} categories).`);
  console.log(`Held back ${heldBackReviews.length} pages by content gates (cities: ${MIN_WORDS} words, countries: ${MIN_COUNTRY_WORDS} words).`);
  for (const [reason, count] of holdReasons) console.log(`  ${count} ${reason}`);
}
