import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const context = vm.createContext({ window: {} });
vm.runInContext(fs.readFileSync(path.join(root, "scripts/trip-journal.js"), "utf8"), context);
vm.runInContext(fs.readFileSync(path.join(root, "data/places.js"), "utf8"), context);
const journals = context.window.HB_TRIP_JOURNAL;
const plain = (value) => JSON.parse(JSON.stringify(value));

const placed = (id, placeId, title) => ({ id, title, place: { id: placeId } });
const makeTrip = () => ({
  days: [
    { id: "day-1", item: { timeline: [placed("stp_1", "plc_paris_louvre", "Louvre"), { id: "stp_2", title: "Free time" }] } },
    { id: "day-2", item: { timeline: [placed("stp_3", "plc_paris_orsay", "Orsay")] } }
  ]
});
const write = (journal, key, patch) => journals.updateEntry(journal, key, patch);
const louvre = "stop:day-1:plc_paris_louvre";

test("a note is found again after its stop is reordered, or its day moves", () => {
  const trip = makeTrip();
  const journal = write(journals.emptyJournal(), louvre, { note: "Go early", placeId: "plc_paris_louvre" });
  trip.days[0].item.timeline.reverse();
  trip.days.reverse();
  const view = journals.resolve(trip, journal);
  assert.equal(view.keyFor("day-1", 1), louvre);
  assert.equal(view.leftover.length, 0);
});

test("a rebuilt plan that visits the place on another day keeps its note", () => {
  const journal = write(journals.emptyJournal(), louvre, { note: "Go early", placeId: "plc_paris_louvre" });
  const rebuilt = { days: [{ id: "day-1", item: { timeline: [] } }, { id: "day-2", item: { timeline: [placed("stp_9", "plc_paris_louvre", "Louvre")] } }] };
  const view = journals.resolve(rebuilt, journal);
  assert.equal(view.keyFor("day-2", 0), louvre);
  assert.equal(view.leftover.length, 0);
});

test("notes from a swapped-out or removed stop are listed, never lost or moved to its replacement", () => {
  const trip = makeTrip();
  const journal = write(journals.emptyJournal(), louvre, { note: "Go early", placeId: "plc_paris_louvre", title: "Louvre" });
  trip.days[0].item.timeline[0] = placed("stp_8", "plc_paris_orangerie", "Orangerie");
  const view = journals.resolve(trip, journal);
  assert.notEqual(view.keyFor("day-1", 0), louvre);
  assert.deepEqual(plain(view.leftover), [louvre]);
  assert.equal(journal.entries[louvre].title, "Louvre");
  trip.days[0].item.removed = true;
  assert.deepEqual(plain(journals.resolve(trip, journal).leftover), [louvre]);
});

test("the same place on two days has two separate entries", () => {
  const trip = makeTrip();
  trip.days[1].item.timeline.push(placed("stp_4", "plc_paris_louvre", "Louvre again"));
  const journal = write(journals.emptyJournal(), louvre, { note: "First visit", placeId: "plc_paris_louvre" });
  const view = journals.resolve(trip, journal);
  assert.equal(view.keyFor("day-1", 0), louvre);
  assert.equal(view.keyFor("day-2", 1), "stop:day-2:plc_paris_louvre");
});

test("entries disappear when emptied, and unknown keys are refused", () => {
  let journal = write(journals.emptyJournal(), "trip", { note: "Lovely", visitedAt: "2026-12-27T10:00:00.000Z" });
  journal = write(journal, "trip", { note: "  " });
  assert.ok(journal.entries.trip, "still checked in");
  journal = write(journal, "trip", { visitedAt: "" });
  assert.deepEqual(plain(journal), { entries: {} });
  assert.throws(() => write(journal, "__proto__", { note: "x" }));
  assert.throws(() => write(journal, 'stop:"><img>:x', { note: "x" }));
});

test("a journal from a file is rebuilt from an allow-list", () => {
  const cleaned = plain(journals.normalize({ entries: {
    trip: { note: "x".repeat(9000), visitedAt: "not a date", extra: "dropped", photos: [{ id: "pho_1", width: -5, height: 1e9, src: "javascript:alert(1)" }, { id: "../etc" }, null] },
    "day:day-1": "text",
    "bad key": { note: "no" }
  } }));
  assert.deepEqual(Object.keys(cleaned.entries), ["trip"]);
  assert.equal(cleaned.entries.trip.note.length, 4000);
  assert.equal(cleaned.entries.trip.visitedAt, "");
  assert.equal("extra" in cleaned.entries.trip, false);
  assert.deepEqual(cleaned.entries.trip.photos, [{ id: "pho_1", width: 0, height: 0 }]);
  for (const junk of [null, undefined, "x", [], { entries: [] }]) assert.deepEqual(plain(journals.normalize(junk)), { entries: {} });
});

test("the old single note becomes the trip's note, once, and never replaces a newer one", () => {
  assert.equal(journals.normalize(undefined, { note: " Best meal ", mood: "Fun" }).entries.trip.note, "Best meal (Fun)");
  assert.equal(journals.normalize(undefined, { note: "Best meal", mood: "Memorable" }).entries.trip.note, "Best meal");
  assert.equal(journals.normalize({ entries: { trip: { note: "New" } } }, { note: "Old" }).entries.trip.note, "New");
  assert.deepEqual(plain(journals.normalize(undefined, { note: "", mood: "Fun" })), { entries: {} });
});

test("a photo is deleted only when no other trip still uses it", () => {
  const withPhoto = (id) => ({ entries: { trip: { photos: [{ id }] } } });
  assert.deepEqual(plain(journals.unusedPhotoIds(["pho_a", "pho_b", "pho_b"], [withPhoto("pho_a"), undefined])), ["pho_b"]);
  assert.deepEqual(plain(journals.photoIds({ entries: { trip: null, "day:day-1": { photos: "x" }, "day:day-2": { photos: [{ id: "pho_a" }] } } })), ["pho_a"], "damaged entries are skipped");
});

test("photos shrink to fit without being enlarged or losing their shape", () => {
  assert.deepEqual(plain(journals.fitWithin(4000, 3000, 1600)), { width: 1600, height: 1200 });
  assert.deepEqual(plain(journals.fitWithin(800, 600, 1600)), { width: 800, height: 600 });
  assert.deepEqual(plain(journals.fitWithin(5000, 1, 1600)), { width: 1600, height: 1 });
});

test("every registered place can hold a journal entry", () => {
  Object.values(context.window.HB_PLACES.places).forEach((place) => {
    const key = journals.stopKey("day-1", { place });
    assert.equal(write(journals.emptyJournal(), key, { note: "x", placeId: place.id }).entries[key].placeId, place.id);
  });
});

test("backups carry the journal's text, and shared copies never carry any of it", () => {
  const formatContext = vm.createContext({ window: {}, crypto: globalThis.crypto, Date, JSON, Math, Uint8Array });
  vm.runInContext(fs.readFileSync(path.join(root, "scripts/trip-format.js"), "utf8"), formatContext);
  const format = formatContext.window.HB_TRIP_FORMAT;
  const trip = makeTrip();
  trip.days.forEach((day) => day.item.timeline.forEach((step) => { step.time = "9:00 AM"; }));
  const journal = write(journals.emptyJournal(), louvre, { note: "SECRET NOTE", photos: [{ id: "pho_1" }] });
  const portable = format.tripFromApp({ id: "trp_1", appState: { destination: "Paris, France", journal }, currentTrip: trip });
  assert.equal(format.tripToApp(portable).appState.journal.entries[louvre].note, "SECRET NOTE");
  const shared = JSON.stringify(format.buildShareCopy(portable));
  assert.doesNotMatch(shared, /SECRET NOTE|pho_1|journal/);
});

test("the planner loads the journal before the trip code and keeps one panel for it", () => {
  const html = fs.readFileSync(path.join(root, "plan/index.html"), "utf8");
  assert.ok(html.indexOf("./scripts/trip-journal.js") > 0 && html.indexOf("./scripts/trip-journal.js") < html.indexOf("./scripts/app-trip.js"));
  assert.equal(html.split('id="trip-journal-panel"').length, 2);
  assert.match(fs.readFileSync(path.join(root, "privacy/index.html"), "utf8"), /hb-journal/);
});
