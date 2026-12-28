import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const context = vm.createContext({ window: {} });
for (const file of ["trip-map", "trip-journal", "trip-recap"]) vm.runInContext(fs.readFileSync(path.join(root, `scripts/${file}.js`), "utf8"), context);
const { HB_TRIP_MAP: maps, HB_TRIP_JOURNAL: journals, HB_TRIP_RECAP: recaps } = context.window;
const plain = (value) => JSON.parse(JSON.stringify(value));

const at = (id, lat, lng) => ({ id: `stp_${id}`, title: id, time: "9:00 AM", place: { id: `plc_x_${id}`, snapshot: { lat, lng } } });
const makeTrip = () => ({
  days: [
    { id: "day-1", dayLabel: "Day 1", title: "First", item: { timeline: [at("a", 48.86, 2.33), at("skipped", 40, 2), at("b", 48.86, 2.35), { id: "stp_free", title: "Free time", kind: "flexible" }] } },
    { id: "day-2", dayLabel: "Day 2", title: "Nothing recorded", item: { timeline: [at("c", 48.9, 2.4)] } },
    { id: "day-3", dayLabel: "Day 3", title: "Third", item: { timeline: [at("d", 48.7, 2.1)] } }
  ]
});
const visited = "2026-12-27T10:00:00.000Z";
function recapOf(entries, trip = makeTrip()) {
  const journal = journals.normalize({ entries });
  const resolved = journals.resolve(trip, journal);
  return plain(recaps.buildRecap({ trip, journal, resolved, mapped: maps.collectStops(trip), distanceKm: maps.distanceKm, isoDate: (index) => `2027-01-0${index + 1}` }));
}

test("an untouched trip has an empty recap; nothing planned is presented as done", () => {
  const recap = recapOf({});
  assert.equal(recap.isEmpty, true);
  assert.deepEqual(recap.days, []);
  assert.equal(recap.stats.visited, 0);
  assert.equal(recap.stats.distanceKm, 0);
});

test("only recorded stops and days appear, in plan order, numbered like the recap map", () => {
  const entries = {
    "stop:day-1:plc_x_a": { visitedAt: visited },
    "stop:day-1:plc_x_b": { note: "Lovely" },
    "stop:day-1:stp_free": { note: "Found a bookshop" },
    "day:day-3": { note: "Rained" }
  };
  const recap = recapOf(entries);
  assert.deepEqual(recap.days.map((day) => [day.dayId, day.date, day.stops.map((stop) => [stop.title, stop.number])]), [
    ["day-1", "2027-01-01", [["a", 1], ["b", 2], ["Free time", null]]],
    ["day-3", "2027-01-03", []]
  ]);
  const trip = makeTrip();
  const resolved = journals.resolve(trip, journals.normalize({ entries }));
  const onMap = plain(maps.collectStops(trip, (dayId, index) => Boolean(entries[resolved.keyFor(dayId, index)])));
  assert.deepEqual(onMap.map((stop) => [stop.title, stop.number]), [["a", 1], ["b", 2]]);
});

test("distance joins recorded stops within a day only, skipping unrecorded ones", () => {
  const recap = recapOf({ "stop:day-1:plc_x_a": { visitedAt: visited }, "stop:day-1:plc_x_b": { visitedAt: visited }, "stop:day-3:plc_x_d": { visitedAt: visited } });
  assert.ok(Math.abs(recap.stats.distanceKm - 1.5) < 0.1, `about 1.5 km, got ${recap.stats.distanceKm}`);
  assert.equal(recap.stats.visited, 3);
});

test("entries from removed stops are kept in the story and the totals", () => {
  const recap = recapOf({ "stop:day-1:plc_x_gone": { note: "Closed, sadly", visitedAt: visited, title: "Old cafe", photos: [{ id: "pho_1" }] } });
  assert.equal(recap.isEmpty, false);
  assert.deepEqual(recap.leftover.map((item) => item.title), ["Old cafe"]);
  assert.deepEqual([recap.stats.visited, recap.stats.notes, recap.stats.photos], [1, 1, 1]);
  assert.equal(recap.coverPhoto.id, "pho_1");
});

test("the trip's own photo leads as the cover", () => {
  const recap = recapOf({ "stop:day-1:plc_x_a": { photos: [{ id: "pho_stop" }] }, trip: { photos: [{ id: "pho_trip" }] } });
  assert.equal(recap.coverPhoto.id, "pho_trip");
  assert.equal(recap.stats.photos, 2);
});

test("lifetime totals count only trips with a check-in, and each place once", () => {
  const entry = { entries: { trip: { visitedAt: visited } } };
  assert.deepEqual(plain(recaps.lifetimeStats([
    { destination: "Paris, France", journal: entry }, { destination: "Paris, France", journal: entry },
    { destination: "Lyon, France", journal: entry }, { destination: "Singapore, Singapore", journal: entry },
    { destination: "Rome, Italy", journal: { entries: { trip: { note: "Someday" } } } }, { destination: "Oslo, Norway" }
  ])), { trips: 4, visited: 4, places: 3, countries: 2 });
  assert.equal(recaps.lifetimeStats(null).visited, 0);
});

test("distances read naturally in miles and kilometers", () => {
  assert.equal(recaps.formatDistance(12.4), "7.7 mi (12 km)");
  assert.equal(recaps.formatDistance(3), "1.9 mi (3 km)");
  assert.equal(recaps.formatDistance(0.04), "");
  assert.equal(recaps.formatDistance(NaN), "");
});

test("the planner loads the recap before the trip code", () => {
  const html = fs.readFileSync(path.join(root, "plan/index.html"), "utf8");
  assert.ok(html.indexOf("./scripts/trip-recap.js") > 0 && html.indexOf("./scripts/trip-recap.js") < html.indexOf("./scripts/app-trip.js"));
  assert.equal(html.split('id="trip-recap"').length, 2);
});
