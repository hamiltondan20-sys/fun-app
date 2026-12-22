#!/usr/bin/env node
// Lists sentences in the guide data that name a specific date which has already passed, such as an event
// "on 24 October 2026" or a closure "until 30 October". Run it before content pushes and rewrite or drop
// what it finds. Ranges ("from 12 to 23 October") count by their end date.
// Claims that END ("until 23 December", "12 November to 23 December") are listed first, marked ENDS. They are
// reported even when the same sentence also names a later date ("until 23 December, then closed until 5 January").
//
//   node scripts/report-stale-dates.mjs [--today=YYYY-MM-DD] [--within=DAYS]
// --within also lists dates that fall within that many days from today.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split("=")[1];
const today = new Date(`${arg("today") || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const horizon = new Date(today.getTime() + Number(arg("within") || 0) * 86400000);

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const month = `(${MONTHS.join("|")})`;
// "24 October 2026", "12 to 23 October", "October 29 and 30, 2026", "October 6 to November 29, 2026"
const patterns = [
  new RegExp(`\\b(\\d{1,2})(?:\\s*(?:-|–|to|and)\\s*(\\d{1,2}))?\\s+${month}(?:,?\\s+(\\d{4}))?`, "gi"),
  new RegExp(`\\b${month}\\s+(\\d{1,2})(?!\\d)(?:\\s*(?:-|–|to|and)\\s*(\\d{1,2})(?!\\d))?(?:,?\\s+(\\d{4}))?`, "gi")
];

function dateOf(day, monthName, year) {
  const index = MONTHS.indexOf(monthName.toLowerCase());
  // A date without a year is read as the next occurrence within a year of the copy's review, so take
  // this year and let dates far in the past roll forward.
  let resolved = Number(year) || today.getUTCFullYear();
  let date = new Date(Date.UTC(resolved, index, Number(day)));
  // A yearless date well in the past is next year's: "October 15 to May 15" ends next May.
  if (!year && date < new Date(today.getTime() - 60 * 86400000)) date = new Date(Date.UTC(resolved + 1, index, Number(day)));
  return date;
}

const file = path.join(root, "data/destination-expansion.js");
const lines = fs.readFileSync(file, "utf8").split("\n");
const findings = [];
let city = "";
lines.forEach((line, index) => {
  const header = line.match(/^\s*\/\/ (.+?): (?:source review|places added)/);
  if (header) city = header[1];
  // Comments and the trust line state when the review happened, not something the reader acts on.
  if (!city || /^\s*\/\//.test(line) || /^\s*trust:/.test(line)) return;
  for (const sentence of line.split(/(?<=[.!?])\s+|",\s*"/)) {
    // A sentence counts by its latest date, so "from 20 September to 31 January" is current until 31 January.
    // A lone start date ("from 18 October", "opened on 22 October") describes a change that is still in force.
    const ongoing = /\b(from|since|opened(?: on)?|reopened(?: on)?|have been|has been|were read on|was read on)\s*$/i;
    const matches = patterns.flatMap((pattern) => [...sentence.matchAll(pattern)].map((match) => ({ pattern, match })));
    const resolve = ({ pattern, match }) => (pattern === patterns[0]
      ? dateOf(match[2] || match[1], match[3], match[4])
      : dateOf(match[3] || match[2], match[1], match[4]));
    // An end date follows "until", "through" and so on, or closes a "from X to Y" range.
    const ends = matches
      .filter(({ match }) => /\b(until|till|through|to|ends?(?: on)?|ended(?: on)?)\s*$/i.test(sentence.slice(0, match.index)))
      .map((item) => ({ date: resolve(item), dated: Boolean(item.match[4]) }))
      // A yearless end more than two weeks gone is a yearly season ("1 April to 31 October"), not a one-off.
      .filter(({ date, dated }) => date <= horizon && (dated || date >= new Date(today.getTime() - 14 * 86400000)))
      .map(({ date }) => date);
    const dates = patterns.flatMap((pattern) => [...sentence.matchAll(pattern)]
      .filter((match) => !ongoing.test(sentence.slice(0, match.index)) || /\b(to|until|till|through)\b/i.test(sentence.slice(match.index)))
      .map((match) => (pattern === patterns[0]
        ? dateOf(match[2] || match[1], match[3], match[4])
        : dateOf(match[3] || match[2], match[1], match[4]))));
    if (!dates.length && !ends.length) continue;
    const latest = ends.length ? new Date(Math.max(...ends)) : new Date(Math.max(...dates));
    // "since" dates describe something already in place.
    if (latest <= horizon && (ends.length || !/\bsince\b/i.test(sentence))) {
      findings.push({ city, ends: ends.length > 0, line: index + 1, date: latest.toISOString().slice(0, 10), text: sentence.trim().replace(/^[\["]+/, "").slice(0, 220) });
    }
  }
});

const unique = [...new Map(findings.map((item) => [`${item.line}:${item.text}`, item])).values()];
unique.sort((a, b) => b.ends - a.ends);
for (const item of unique) console.log(`${item.ends ? "ENDS  " : ""}${item.date}  ${item.city} (line ${item.line}): ${item.text}`);
console.log(`${unique.length} dated claim(s) on or before ${horizon.toISOString().slice(0, 10)}, ${unique.filter((item) => item.ends).length} of them ending.`);
