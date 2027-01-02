import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { displayAddress, distanceKm, judge, namesAgree, numberAgrees, roadAgrees } from "./geocode-guide-places.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const context = vm.createContext({ window: {}, URL });
["scripts/guide-places.js", "scripts/trip-map.js", "scripts/trip-share.js", "data/city-source-ledger.js"].forEach((file) => vm.runInContext(read(file), context));
const guide = context.window.HB_GUIDE_PLACES;
const ledger = context.window.HB_DATA.citySourceLedger;
const index = JSON.parse(read("data/guide-places/index.json"));
const cities = Object.entries(index).map(([city, { slug, places }]) => ({ city, slug, count: places, data: JSON.parse(read(`data/guide-places/${slug}.json`)) }));

const place = { id: "plc_guide_x_museum", name: "City Museum", kind: "museum", address: "Main Street 12", url: "https://museum.example/", checkedOn: "2026-10-21", lat: 52.36, lng: 4.88 };
const center = { lat: 52.37, lng: 4.9 };
const result = (extra = {}) => ({ lat: "52.36", lon: "4.88", category: "tourism", name: "City Museum", address: { road: "Main Street", house_number: "12" }, extratags: {}, ...extra });

test("the index lists exactly the city files that exist, with their counts", () => {
  const files = fs.readdirSync(path.join(root, "data/guide-places")).filter((file) => file !== "index.json").sort();
  assert.deepEqual(files, cities.map(({ slug }) => `${slug}.json`).sort());
  cities.forEach(({ city, count, data }) => {
    assert.equal(data.city, city);
    assert.equal(data.places.length, count);
    assert.match(data.attribution, /OpenStreetMap/);
  });
});

test("every mapped place is in its reviewed guide, near its city, with a usable id and link", () => {
  const ids = new Set();
  cities.forEach(({ city, data }) => {
    const sorted = (key) => data.places.map((item) => item[key]).sort((a, b) => a - b)[Math.floor(data.places.length / 2)];
    const middle = { lat: sorted("lat"), lng: sorted("lng") };
    data.places.forEach((item) => {
      assert.ok(ledger[city].placeSources[item.name], `${city}: ${item.name} isn't in the reviewed guide`);
      assert.ok(distanceKm(item, middle) < 60, `${city}: ${item.name} is far from the city`);
      assert.match(item.id, /^plc_[a-z0-9_-]{1,80}$/);
      assert.ok(!ids.has(item.id), `${item.id} is used twice`);
      ids.add(item.id);
      assert.match(item.url, /^https?:\/\//);
      assert.ok(item.basis && item.osm);
      assert.doesNotMatch(item.address, /["“”]|not published|no street/i);
      assert.ok(guide.kindOf(item).label);
    });
  });
});

test("a location is accepted only when it agrees with the reviewed record", () => {
  assert.equal(judge(place, result(), center), "name and street address");
  assert.equal(judge(place, result({ lat: "48.85", lon: "2.35" }), center), "", "another city");
  assert.equal(judge(place, result({ name: "Tram Museum" }), center), "", "another name");
  assert.equal(judge(place, result({ category: "highway" }), center), "", "a street, not a place");
  assert.equal(judge(place, result({ category: "amenity", type: "ferry_terminal" }), center), "", "a ferry stop named after it");
  assert.equal(judge(place, result({ category: "amenity", type: "cafe", address: {} }), center), "", "a cafe with a sight's name");
  const outside = { lat: "52.5", lon: "4.9", address: { road: "Main Street", house_number: "12", postcode: "46360" } };
  assert.equal(judge({ ...place, address: "Main Street 12, 46002" }, result(outside), center), "", "the same street in another town");
  assert.equal(judge({ ...place, address: "Main Street 12, 46360" }, result(outside), center), "name and street address");
  const cafe = { ...place, name: "Corner Cafe", kind: "cafe" };
  const branch = result({ name: "Corner Cafe", address: { road: "Other Road", house_number: "3" }, extratags: { website: "https://museum.example" } });
  assert.equal(judge(cafe, result({ name: "Corner Cafe", address: {} }), center), "", "a cafe needs more than its name");
  assert.equal(judge(cafe, branch, center, [branch]), "name and official website");
  assert.equal(judge(cafe, branch, center, [branch, { ...branch, lat: "52.39" }]), "", "two branches share the website");
});

test("name, street and number comparisons handle accents, short forms and postcodes", () => {
  assert.ok(namesAgree("St. Peter's Basilica", "Saint Peter's Basilica"));
  assert.ok(namesAgree("Musée d'Orsay", "Musee dOrsay"));
  assert.ok(!namesAgree("Bar Nou", "Bar Vell"));
  assert.ok(roadAgrees("Via dei Chiavari", "Via dei Chiavari 34, Roma"));
  assert.ok(!roadAgrees("Via Nazionale", "Via dei Chiavari 34, Roma"));
  assert.equal(numberAgrees("34", "Via dei Chiavari 34, 00186 Roma"), "agrees");
  assert.equal(numberAgrees("186", "Via dei Chiavari 34, 00186 Roma"), "conflicts");
  assert.equal(numberAgrees("", "Via dei Chiavari 34"), "unknown");
});

test("reviewers' notes don't reach travelers as part of an address", () => {
  assert.equal(displayAddress("\"Via dei Banchi Vecchi, 143 – 00186 – Roma\""), "Via dei Banchi Vecchi, 143 – 00186 – Roma");
  assert.equal(displayAddress("Via Alberto Cadlolo, 101 (hotel address; no separate restaurant address)"), "");
  assert.equal(displayAddress("No street address published; entrance on the square"), "");
  assert.equal(displayAddress("Conservancy listed at 717 Fifth Avenue, New York"), "");
  assert.equal(displayAddress("Museum Square 2 (from https://museum.example/visit)"), "Museum Square 2");
  assert.equal(displayAddress("Public entrance: Hill Road 28 | 1000 Town"), "Hill Road 28, 1000 Town");
  assert.equal(displayAddress("Map link on the site gives coordinates 36.42, 25.43"), "");
  assert.equal(displayAddress("Main Street 1 (main entrance); second shop: Other Road 2"), "Main Street 1");
});

test("a place already in the trip isn't offered again until its stop is removed", () => {
  const step = guide.buildStep(place, "11:00 AM", "Testville");
  const trip = { days: [{ id: "day-1", item: { timeline: [step] } }] };
  assert.equal(guide.remaining(trip, [place]).length, 0);
  assert.ok(guide.isGuideStop(step));
  assert.equal(guide.remaining({ days: [{ id: "day-1", item: { timeline: [] } }] }, [place]).length, 1);
  assert.equal(guide.remaining({ days: [{ id: "day-1", item: { removed: true, timeline: [step] } }] }, [place]).length, 1);
});

test("an added stop is mapped, and keeps its place in a shared copy", () => {
  const step = guide.buildStep(place, "11:00 AM", "Testville");
  const [stop] = context.window.HB_TRIP_MAP.collectStops({ days: [{ id: "day-1", item: { timeline: [step] } }] });
  assert.equal(stop.number, 1);
  assert.equal(stop.lat, 52.36);
  assert.equal(step.kind, "landmark");
  assert.match(step.copy, /Check opening hours/);
});

test("suggested times suit the place and avoid other stops; stops go in time order", () => {
  assert.equal(guide.suggestMinutes(place, []), 660);
  assert.equal(guide.suggestMinutes(place, [660]), 720);
  assert.equal(guide.suggestMinutes({ kind: "bar" }, [NaN, null]), 1230);
  assert.equal(guide.insertIndex([540, 780, 1110], 660), 1);
  assert.equal(guide.insertIndex([540, null, 1110], 1200), 3);
  assert.equal(guide.insertIndex([], 660), 0);
});

test("one far-off sight doesn't zoom the city view out", () => {
  const near = Array.from({ length: 9 }, (_, n) => ({ lat: 52.36 + n / 1000, lng: 4.88 }));
  const far = { lat: 52.7, lng: 5.4 };
  assert.ok(!guide.overview([...near, far]).includes(far));
  assert.equal(guide.overview([far]).length, 1);
  assert.equal(guide.overview([]).length, 0);
});

test("a planned stop is pinned only when it names the place itself", () => {
  const places = [["Pantheon"], ["Armando al Pantheon"], ["Café Imperial"], ["Eska (Letná)"], ["Eska (Karlín)"], ["Field"], ["Casa Batlló"]].map(([name], n) => ({ ...place, id: `plc_guide_x_${n}`, name }));
  const named = (title) => guide.placeNamedIn(title, places)?.name || "";
  assert.equal(named("Breakfast at Café Imperial"), "Café Imperial");
  assert.equal(named("Dinner at Armando al Pantheon"), "Armando al Pantheon");
  assert.equal(named("Piazza Navona + Pantheon walk"), "Pantheon");
  assert.equal(named("Casa Batllo or facade stroll"), "Casa Batlló");
  assert.equal(named("Coffee near the Pantheon"), "");
  assert.equal(named("Lunch at Eska"), "", "two branches");
  assert.equal(named("Lunch at Eska (Karlín)"), "Eska (Karlín)");
  assert.equal(named("Picnic in a field"), "");
});

test("connecting stops leaves free time, pinned stops and repeats alone, and is safe to run again", () => {
  const trip = { days: [{ id: "day-1", item: { timeline: [
    { id: "stp_a", title: "City Museum" }, { id: "stp_b", title: "Rest near City Museum" },
    { id: "stp_c", title: "City Museum shop", kind: "flexible" }, { id: "stp_d", title: "Back to City Museum" }
  ] } }] };
  assert.equal(guide.connect(trip, [place]), 1);
  assert.equal(guide.connect(trip, [place]), 0);
  assert.deepEqual(trip.days[0].item.timeline.map((step) => Boolean(step.place)), [true, false, false, false]);
  assert.equal(guide.remaining(trip, [place]).length, 0);
});

test("a note written before a stop had a location stays with that stop", () => {
  vm.runInContext(read("scripts/trip-journal.js"), context);
  const journals = context.window.HB_TRIP_JOURNAL;
  const trip = { days: [{ id: "day-1", item: { timeline: [{ id: "stp_a", title: "City Museum" }] } }] };
  const before = journals.resolve(trip, { entries: {} }).keyFor("day-1", 0);
  const journal = journals.updateEntry({ entries: {} }, before, { note: "Loved it" });
  guide.connect(trip, [place]);
  const after = journals.resolve(trip, journal);
  assert.equal(after.keyFor("day-1", 0), before);
  assert.equal(after.leftover.length, 0);
});

test("no plan names a placeholder where a neighborhood should be", () => {
  const planner = vm.createContext({ window: { HB_DATA: {} } });
  ["data/destinations.js", "data/country-guides.js", "data/city-guides.js", "data/trip-content.js", "data/top-100-destinations.js", "data/destination-expansion.js"].forEach((file) => vm.runInContext(read(file), planner));
  const helpers = planner.window.HB_TRIP_HELPERS;
  const names = planner.window.HB_DATA.cityGuideData.map((entry) => String(entry.city).split(",")[0]);
  assert.ok(names.length > 300);
  names.forEach((name) => {
    const areas = helpers.getAreaSet(name).map((area) => helpers.naturalAreaWording(area));
    const titles = (helpers.getConcreteTripTemplates(name, areas) || []).map((day) => day.title);
    [...areas, ...titles].forEach((text) => assert.doesNotMatch(text, /our main base|A nearby area|flexible day-trip area|undefined/, `${name}: ${text}`));
  });
});

test("guide-built days stay in one part of town and never use a place twice", () => {
  const planner = vm.createContext({ window: { HB_DATA: {} }, URL });
  ["data/destinations.js", "data/country-guides.js", "data/city-guides.js", "data/trip-content.js", "data/top-100-destinations.js", "data/destination-expansion.js", "scripts/guide-places.js"].forEach((file) => vm.runInContext(read(file), planner));
  const { HB_TRIP_HELPERS: helpers, HB_GUIDE_PLACES: places, HB_DATA: content } = planner.window;
  let grouped = 0;
  cities.forEach(({ city, data }) => {
    const name = city.split(",")[0];
    const days = places.planDays(content.cityGuideDetailData[city], data.places);
    if (!days) return;
    const located = new Map(data.places.map((item) => [item.name, item]));
    const used = days.flatMap((day) => Object.values(day));
    assert.equal(new Set(used).size, used.length, `${city} repeats a place`);
    days.forEach((day) => {
      if (!located.has(day.headline)) [day.breakfast, day.lunch].filter(Boolean).forEach((item) => assert.match(item, / near /, `${city}: ${item}`));
      const known = Object.values(day).map((item) => located.get(item)).filter(Boolean);
      known.forEach((a) => known.forEach((b) => assert.ok(distanceKm(a, b) < 9, `${city}: ${a.name} and ${b.name} are too far apart for one day`)));
      // Only a headline sight may lack a location; anything else would be a guess at "nearby".
      Object.entries(day).filter(([slot]) => !["headline", "second"].includes(slot)).forEach(([, item]) => assert.ok(located.has(item) || / near /.test(item), `${city}: ${item}`));
    });
    places.loadedFor = () => data.places;
    const templates = helpers.getConcreteTripTemplates(name, helpers.getAreaSet(name));
    if (!templates[0].title.includes("relaxed first evening")) return;
    grouped += 1;
    templates.forEach((day) => assert.doesNotMatch(day.title, /time around/i));
    templates.flatMap((day) => day.timeline).forEach((step) => {
      assert.doesNotMatch(step.title, /undefined|null| at (breakfast|lunch|coffee|dinner|evening drinks) near /);
      assert.equal(/^(Time around|(Breakfast|Lunch|Coffee|Dinner|Evening drinks) near) /.test(step.title), step.kind === "flexible", step.title);
      // Our own phrases start with a capital; a place may spell its name without one ("taku").
      if (!located.has(step.title)) assert.doesNotMatch(step.title, /^\p{Ll}/u);
    });
  });
  assert.ok(grouped >= 6, `${grouped} cities grouped`);
});

test("a very short place name counts only where the title ends by going there", () => {
  const short = [{ name: "Alo" }, { name: "+61" }];
  assert.equal(guide.placeNamedIn("Dinner at Alo", short)?.name, "Alo");
  assert.equal(guide.placeNamedIn("Lunch at +61", short)?.name, "+61");
  assert.equal(guide.placeNamedIn("Alo Yoga class", short), null);
  assert.equal(guide.placeNamedIn("Dinner at Alonso", short), null);
});

test("a guide with too few mapped sights keeps its own order", () => {
  assert.equal(guide.planDays({ bestFirstTimers: ["City Museum"], bestLunch: ["Cafe"] }, [place]), null);
  assert.equal(guide.loadedFor("Nowhere").length, 0);
});

test("the day's spread covers every pair, and says nothing when a stop has no location", () => {
  const at = (lat) => ({ place: { snapshot: { lat, lng: 14.42 } } });
  assert.equal(guide.spreadKm([at(50.08), at(50.085), at(50.1)]), 2.2);
  assert.equal(guide.spreadKm([at(50.08), { title: "Somewhere" }]), null);
  assert.equal(guide.spreadKm([at(50.08)]), null);
});

test("every location confirmed by hand is on the map as recorded, with a reason", () => {
  const confirmed = JSON.parse(read("scripts/confirmed-places.json")).places;
  Object.entries(confirmed).forEach(([city, entries]) => {
    const mapped = new Map(cities.find((item) => item.city === city).data.places.map((item) => [item.name, item]));
    Object.entries(entries).forEach(([name, { osm, lat, lng, why }]) => {
      const pin = mapped.get(name);
      assert.ok(pin, `${city}: ${name} has no pin`);
      assert.deepEqual([pin.osm, pin.lat, pin.lng], [osm, lat, lng], name);
      assert.ok(why.length > 5, name);
    });
  });
});

test("the rebuilt city plans use only reviewed places, once each, on compact days", () => {
  const planner = vm.createContext({ window: { HB_DATA: {} } });
  vm.runInContext(read("data/trip-content.js"), planner);
  const helpers = planner.window.HB_TRIP_HELPERS;
  // Their official sites couldn't be read, so the plan names them and says so instead of describing them.
  const unchecked = ["Colosseum and Roman Forum", "Acropolis", "Wat Pho", "Hagia Sophia", "Museo del Prado", "Art Institute of Chicago",
    "Museo Nacional de Antropología", "Recoleta Cemetery", "Jardin Majorelle", "Grand Egyptian Museum", "Egyptian Museum",
    "Great Wall at Mutianyu", "Humayun's Tomb", "Red Fort", "Qutub Minar", "Uluwatu Temple", "War Remnants Museum",
    "Chhatrapati Shivaji Maharaj Vastu Sangrahalaya", "Israel Museum", "Louvre Abu Dhabi", "Magic Kingdom", "Haedong Yonggungsa Temple", "Museo del Oro",
    "Giraffe Centre", "Nairobi National Park", "Jantar Mantar", "Amber Fort", "Albert Hall Museum", "Nahargarh Fort", "San Agustin Church",
    "Seongsan Ilchulbong", "City Wall", "Sultan Qaboos Grand Mosque", "Royal Opera House Muscat", "Amman Citadel", "Roman Theater",
    "The Jordan Museum", "Luxor Museum", "Medinet Habu", "Ramesseum", "Bou Inania Madrasa", "Gur-e-Amir", "Bibi-Khanym Mosque", "Shah-i-Zinda",
    "Ulugbek Observatory", "Afrasiab Museum", "Unfinished Obelisk", "Nubia Museum", "Basilica of Bom Jesus", "Du Fu Thatched Cottage Museum",
    "Wenshu Monastery",
    "Jagdish Temple", "Monsoon Palace", "Shilpgram", "Jokhang Temple", "Drepung Monastery", "Sera Monastery", "Tretyakov Gallery", "Imperial City",
    "Thien Mu Pagoda", "Royal Tombs", "Big Buddha"];
  // Days that leave town, or cross a very large one, on purpose.
  const outings = ["The Getty and Griffith Observatory", "Instant noodles and Expo Park", "Heide and a special dinner", "Coral Gables and a special dinner",
    "Red Rock Canyon", "Hoover Dam and a special dinner", "The Aga Khan Museum and a special dinner", "The Museum of Anthropology and a special dinner",
    "Coyoacán and the south", "Anima Garden and a special dinner", "The peninsula and a special dinner", "Saqqara", "The Summer Palace and the hutongs",
    "Water slides and Uluwatu", "The great pagoda and Bandra", "The Grand Mosque and the palace", "Pearl Harbor", "Epic Universe and a special dinner", "Red Rocks",
    "Zip lines and Kata", "El Meco, downtown and a floating party", "Arrowtown and Arthurs Point", "Kiwis, a bridge jump and a special dinner",
    "Baby elephants, giraffes and Karen", "Sunrise Peak and the diving women", "A stone-age village and a special dinner", "Ras Mohammed",
    "Water slides and SOHO Square", "Kalabsha and a special dinner", "Old Goa and a spice farm", "Giant pandas",
    "An ancient city and a special dinner",
    "Fatehpur Sikri", "Sikandara and a special dinner", "Yagul and Mitla", "The botanical garden and a special dinner",
    "Rockets and a special dinner", "The Son Tra peninsula and a special dinner"];
  const fewestPins = { "New York, United States": 19, "Rome, Italy": 16, "Tokyo, Japan": 11, "Barcelona, Spain": 16,
    "Amsterdam, Netherlands": 18, "Athens, Greece": 13, "Bangkok, Thailand": 14, "Istanbul, Turkey": 13, "Kyoto, Japan": 15,
    "Lisbon, Portugal": 13, "Madrid, Spain": 17, "San Francisco, United States": 15, "Seoul, South Korea": 12, "Sydney, Australia": 15,
    "Los Angeles, United States": 16, "Chicago, United States": 14, "Dubai, United Arab Emirates": 11, "Osaka, Japan": 14, "Melbourne, Australia": 17,
    "Miami, United States": 17, "Las Vegas, United States": 13, "Toronto, Canada": 13, "Vancouver, Canada": 14, "Montreal, Canada": 16,
    "Mexico City, Mexico": 13, "Rio de Janeiro, Brazil": 12, "Buenos Aires, Argentina": 12, "Porto, Portugal": 16, "Marrakech, Morocco": 13,
    "Cape Town, South Africa": 16, "Cairo, Egypt": 11, "Beijing, China": 10, "Shanghai, China": 10, "Delhi, India": 7,
    "Bali, Indonesia": 10, "Ho Chi Minh City, Vietnam": 12, "Lima, Peru": 14, "Mumbai, India": 10, "Jerusalem, Israel": 12, "Tel Aviv, Israel": 11,
    "Abu Dhabi, United Arab Emirates": 11, "Doha, Qatar": 9, "Honolulu, United States": 14, "Orlando, United States": 12, "Denver, United States": 15,
    "Quebec City, Canada": 14, "Phuket, Thailand": 8, "Busan, South Korea": 9, "Bogota, Colombia": 10, "Cancun, Mexico": 9, "Sao Paulo, Brazil": 14,
    "Helsinki, Finland": 18, "Auckland, New Zealand": 14, "Queenstown, New Zealand": 14,
    "Nairobi, Kenya": 12, "Jaipur, India": 8, "Havana, Cuba": 14, "Medellin, Colombia": 9, "Manila, Philippines": 17, "Jeju, South Korea": 9,
    "Xi'an, China": 6, "Casablanca, Morocco": 12, "Muscat, Oman": 5, "Amman, Jordan": 8, "Luxor, Egypt": 9, "Sharm El Sheikh, Egypt": 11,
    "Fes, Morocco": 10, "Samarkand, Uzbekistan": 7, "Aswan, Egypt": 8, "Zanzibar, Tanzania": 7, "Goa, India": 8, "Chengdu, China": 9,
    "Hangzhou, China": 11, "Macau, China": 14,
    "Agra, India": 13, "Udaipur, India": 13, "Lhasa, China": 7, "Oaxaca, Mexico": 13, "Tulum, Mexico": 6, "Puerto Vallarta, Mexico": 11,
    "Moscow, Russia": 12, "Da Nang, Vietnam": 11, "Hoi An, Vietnam": 10, "Hue, Vietnam": 7, "Krabi, Thailand": 6, "Koh Samui, Thailand": 7 };
  Object.entries(fewestPins).forEach(([city, fewest]) => {
    const { data } = cities.find((item) => item.city === city);
    const reviewed = Object.keys(ledger[city].placeSources).map((name) => ({ name }));
    const days = helpers.getConcreteTripTemplates(city.split(",")[0], ["A", "B", "C"]);
    assert.equal(days.length, 5, city);
    assert.match(days[4].timeline.at(-1).title, /^Pack and travel$/, city);
    const used = [];
    let pins = 0;
    days.forEach((day) => {
      // A day with free time or five stops is never padded with an invented stop.
      assert.ok(day.timeline.length >= 5 || day.timeline.some((step) => step.kind === "flexible"), day.title);
      const spots = day.timeline.filter((step) => step.kind !== "flexible").map((step) => {
        if (unchecked.includes(step.title)) {
          assert.match(step.copy, /haven't been able to confirm/);
          return null;
        }
        const named = guide.placeNamedIn(step.title, reviewed);
        assert.ok(named, `${city}: ${step.title} isn't in the reviewed guide`);
        used.push(named.name);
        return guide.placeNamedIn(step.title, data.places);
      }).filter(Boolean);
      pins += spots.length;
      spots.forEach((a) => spots.forEach((b) => assert.ok(distanceKm(a, b) < (outings.includes(day.title) ? 45 : 10), `${city}: ${a.name} and ${b.name}`)));
    });
    assert.equal(new Set(used).size, used.length, `${city} repeats a place`);
    assert.ok(pins >= fewest, `${city}: ${pins} pins`);
  });
});
