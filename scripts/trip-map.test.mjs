import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const context = vm.createContext({ window: {} });
vm.runInContext(fs.readFileSync(path.join(root, "scripts/trip-map.js"), "utf8"), context);
const map = context.window.HB_TRIP_MAP;
const plain = (value) => JSON.parse(JSON.stringify(value));

const stop = (title, lat, lng, extra = {}) => ({ title, time: "9:00 AM", place: { snapshot: { name: title, area: "Center", address: `${title} street`, lat, lng } }, ...extra });
const trip = {
  days: [
    { id: "day-1", dayLabel: "Day 1", item: { timeline: [
      { title: "Arrive and settle in", time: "8:00 AM" },
      stop("Museum", 48.86, 2.3364),
      { title: "Free time", kind: "flexible" },
      stop("Museum cafe", 48.86, 2.3364),
      stop("Tower", 48.8584, 2.2945)
    ] } },
    { id: "day-2", dayLabel: "Day 2", item: { timeline: [stop("Garden", 48.8462, 2.3372)] } },
    { id: "day-3", dayLabel: "Day 3", item: { removed: true, timeline: [stop("Removed stop", 48.85, 2.35)] } }
  ]
};

test("stops are numbered in visiting order within each day, and keep their place in the plan", () => {
  const stops = plain(map.collectStops(trip));
  assert.deepEqual(stops.map((item) => [item.dayId, item.number, item.stepIndex, item.title]), [
    ["day-1", 1, 1, "Museum"], ["day-1", 2, 3, "Museum cafe"], ["day-1", 3, 4, "Tower"], ["day-2", 1, 0, "Garden"]
  ]);
  assert.notEqual(stops[0].color, stops[3].color);
});

test("stops without a usable location are never placed on the map", () => {
  const bad = (lat, lng) => ({ days: [{ id: "d", item: { timeline: [stop("Bad", lat, lng)] } }] });
  for (const [lat, lng] of [[undefined, 2], [NaN, 2], [91, 2], [48, 181], ["48.8", "2.3"], [null, null]]) {
    assert.equal(map.collectStops(bad(lat, lng)).length, 0, `${lat}, ${lng}`);
  }
  assert.equal(map.collectStops(null).length, 0);
  assert.equal(map.collectStops({ days: [{ id: "d" }] }).length, 0);
});

test("the unmapped count covers named stops only, not free time or removed days", () => {
  assert.equal(map.countUnmappedStops(trip), 1);
  assert.equal(map.countUnmappedStops(trip, "day-2"), 0);
});

test("stops at the same spot are spread apart; others keep their exact position", () => {
  const spread = plain(map.spreadOverlaps(map.collectStops(trip)));
  assert.notDeepEqual(spread[0].offset, spread[1].offset);
  assert.ok(Math.hypot(spread[0].offset[0] - spread[1].offset[0], spread[0].offset[1] - spread[1].offset[1]) >= 30);
  assert.deepEqual(spread[2].offset, [0, 0]);
});

test("lines join each day's stops in order and never link two days", () => {
  const lines = plain(map.routeLines(map.collectStops(trip)));
  assert.equal(lines.features.length, 1);
  assert.deepEqual(lines.features[0].geometry.coordinates, [[2.3364, 48.86], [2.3364, 48.86], [2.2945, 48.8584]]);
});

test("every day color is readable behind a white number", () => {
  const luminance = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  for (let day = 0; day < 10; day += 1) {
    const color = map.dayColor(day);
    assert.ok(1.05 / (luminance(color) + 0.05) >= 4.5, `${color} on day ${day + 1}`);
  }
});

test("the planner loads the map before the trip code, and the privacy page names its providers", () => {
  const html = fs.readFileSync(path.join(root, "plan/index.html"), "utf8");
  assert.ok(html.indexOf("./scripts/trip-map.js") > 0 && html.indexOf("./scripts/trip-map.js") < html.indexOf("./scripts/app-trip.js"));
  for (const id of ["trip-map-canvas", "trip-map-frame", "trip-map-days", "trip-map-note", "trip-days"]) {
    assert.equal(html.split(`id="${id}"`).length, 2, id);
  }
  const privacy = fs.readFileSync(path.join(root, "privacy/index.html"), "utf8");
  assert.match(privacy, /jsDelivr/);
  assert.match(privacy, /OpenFreeMap/);
});
