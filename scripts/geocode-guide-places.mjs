// Finds map locations for the places in reviewed city guides, using OpenStreetMap's Nominatim search.
//
//   node scripts/geocode-guide-places.mjs --cache=FOLDER rome-2026-10-21 lisbon-2026-10-21 ...
//
// Arguments are research records in docs/content-research. A place gets a location only when the
// result agrees with what the review recorded: the name plus the street address or the official
// website, or the exact street address. Everything else is reported and left off the map.
//
// Nominatim's policy allows small one-off jobs: one request at a time, at most one a second, with
// results kept. Answers are cached in --cache, so a repeat run sends nothing it already asked.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITS_IN = new Set(["meal", "cafe", "bar", "bakery"]);
const SERVES = new Set(["restaurant", "cafe", "bar", "pub", "fast_food", "food_court", "nightclub", "bakery", "pastry", "confectionery", "chocolate", "coffee", "deli", "ice_cream", "winery", "biergarten"]);
const NOT_A_PLACE = new Set(["highway", "railway", "place", "public_transport", "aeroway", "landuse"]);
// Things named after a sight without being it.
const NAMED_AFTER = new Set(["ferry_terminal", "bicycle_rental", "board", "map", "guidepost", "parking", "parking_entrance", "bus_station", "taxi", "toilets"]);
// Matches a person reviewed and turned down (2026-12-28 to 2026-12-31).
const TURNED_DOWN = {
  "Athens, Greece": { Hytra: "the map result is not at the address the guide checked" },
  "Dublin, Ireland": { "Vintage Cocktail Club": "the map still shows its old home in Crown Alley; it moved to Powerscourt Townhouse" },
  "Madrid, Spain": { "Museo Sorolla": "the map result is the house museum, which is temporarily closed; the open site is on Calle Zurbano" },
  "Chiang Mai, Thailand": {
    "Elephant Nature Park": "the map result is the booking office in town, not the park",
    "Café Kantary (Nimmanhaemin Soi 12)": "the map result is on a different side street"
  },
  "Santorini, Greece": {
    Selene: "the map result is not in Fira, where the guide checked it",
    "Santorini Sailing": "the map result is an office, not where trips leave",
    "Caldera Yachting": "the map result is an office, not where trips leave"
  },
  "San Francisco, United States": { "Cable cars (Powell & Market)": "a set of lines, not one place" },
  "Chicago, United States": { "Green City Market (Avondale winter market)": "the map result is another of its markets, not the winter one" },
  "Cape Town, South Africa": { "Bukhara (Church Street)": "the map result is the same address in another suburb" },
  "Shanghai, China": { "ROOF (The Shanghai EDITION)": "the map result is a different restaurant on another street" },
  "Bogota, Colombia": { "Museo El Chicó": "the map result is a university building on the same avenue", "Myriam Camhi (Parque 93)": "the map result is another branch" },
  "Cancun, Mexico": { "Fred's House": "the map result is a hotel at the same kilometer" },
  "Orlando, United States": { "Foxtail Coffee (Winter Park)": "the map result is another branch" },
  "Agra, India": { "Panchhi Petha (Taj East Gate)": "the map result is the Sadar Bazaar branch" },
  "Queenstown, New Zealand": { "RealNZ Milford Sound Signature Cruise": "70 km away over the mountains; it would zoom the whole trip map out" },
  "Phuket, Thailand": { "John Gray's Sea Canoe": "the map result is an office in town, not where trips leave" }
};
const MAX_KM = 45;

export const fold = (value) => String(value || "").toLowerCase()
  .replace(/ß/g, "ss").replace(/œ/g, "oe").replace(/æ/g, "ae").replace(/ø/g, "o").replace(/ł/g, "l").replace(/ı/g, "i")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’`´]/g, "").replace(/&/g, " and ")
  .replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\bst(e?) (?=\p{L})/gu, "saint$1 ").trim();

const FILLER = new Set("the a an of de del della di da do la le el il los las les and y e et restaurant ristorante restaurante cafe caffe bar museum museo musee".split(" "));
const words = (value) => fold(value).split(" ").filter((word) => word && !FILLER.has(word));

// Same name: identical, or every meaningful word of one appears in the other.
export function namesAgree(left, right) {
  if (!fold(left) || !fold(right)) return false;
  if (fold(left) === fold(right)) return true;
  const a = words(left);
  const b = words(right);
  if (!a.length || !b.length) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.join("").length >= 4 && short.every((word) => long.includes(word)) && short.length / long.length >= 0.5;
}

const ROAD_WORDS = new Set("street st road rd avenue ave av boulevard blvd lane ln square sq place plaza piazza via viale vicolo corso largo rue calle carrer rua praca avenida paseo passeig ulica ul utca ut ter straat gracht plein cadde caddesi cad sokak sk soi thanon east west north south e w n s".split(" "));
const roadWords = (value) => fold(value).split(" ").filter((word) => word.length > 1 && !ROAD_WORDS.has(word));

export function roadAgrees(road, address) {
  const wanted = roadWords(road);
  const have = fold(address);
  return wanted.length > 0 && wanted.every((word) => ` ${have} `.includes(` ${word} `));
}

// "agrees", "conflicts" or "unknown" for a house number against a written address.
export function numberAgrees(houseNumber, address) {
  const wanted = fold(houseNumber).match(/\d+/g);
  const have = fold(String(address).replace(/\b\d{4,6}\b/g, " ")).match(/\d+/g);
  if (!wanted || !have) return "unknown";
  return wanted.some((number) => have.includes(number)) ? "agrees" : "conflicts";
}

const host = (url) => { try { return new URL(/^https?:/i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

export function distanceKm(a, b) {
  const radians = (value) => (value * Math.PI) / 180;
  const x = radians(b.lng - a.lng) * Math.cos(radians((a.lat + b.lat) / 2));
  return Math.hypot(x, radians(b.lat - a.lat)) * 6371;
}

const plainName = (name) => name.replace(/\s*\(.*?\)/g, "").trim();
// A record can give the name used locally, when the guide spells it another way ("Schoenbrunn Palace").
const knownAs = (place) => [place.localName, plainName(place.name)].filter(Boolean);
const namesOf = (result) => [result.name, ...Object.values(result.namedetails || {})].filter(Boolean);
const siteOf = (result) => host(result.extratags?.website || result.extratags?.["contact:website"] || result.extratags?.url || "");
const roadOf = (result) => result.address?.road || result.address?.pedestrian || result.address?.square || result.address?.footway || "";

// Same street names turn up in neighboring towns, so a result away from the center must share the postcode.
export function inAnotherTown(address, result, center) {
  const point = { lat: Number(result.lat), lng: Number(result.lon) };
  const found = String(result.address?.postcode || "").replace(/\s/g, "");
  if (distanceKm(point, center) < 5 || !/^\d{4,6}$/.test(found)) return false;
  const written = String(address).match(/\b\d{4,6}\b/g) || [];
  return written.some((code) => code.length === found.length) && !written.includes(found);
}

// Judge one search result against the reviewed record. Returns the reason it can be trusted, or "".
export function judge(place, result, center, siblings = []) {
  const point = { lat: Number(result.lat), lng: Number(result.lon) };
  const category = result.category || result.class;
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng) || distanceKm(point, center) > MAX_KM) return "";
  if (NOT_A_PLACE.has(category) || NAMED_AFTER.has(result.type)) return "";
  if (!namesOf(result).some((name) => knownAs(place).some((known) => namesAgree(name, known)))) return "";
  const road = roadAgrees(roadOf(result), place.address);
  const number = numberAgrees(result.address?.house_number, place.address);
  const elsewhere = inAnotherTown(place.address, result, center);
  if (road && number === "agrees" && !elsewhere) return "name and street address";
  const sameSite = siteOf(result) && siteOf(result) === host(place.url);
  // A chain's branches share a website, so the site settles it only when one branch was found.
  const branches = siblings.filter((other) => siteOf(other) === siteOf(result)
    && distanceKm(point, { lat: Number(other.lat), lng: Number(other.lon) }) > 0.15);
  if (sameSite && !branches.length && !(road && number === "conflicts") && !/\(/.test(place.name)) return "name and official website";
  // From here on only the name and perhaps the street agree, so the town has to as well.
  if (elsewhere) return "";
  if (road && number === "unknown") return "name and street";
  if (SITS_IN.has(place.kind)) return "";
  // "Belfort" the café is not Belfort the belfry.
  if (place.kind !== "market" && ["cafe", "restaurant", "bar", "pub", "fast_food", "hotel"].includes(result.type)) return "";
  // Sights are one of a kind: an exact name is enough when no other result carries it elsewhere.
  const isExact = (other) => namesOf(other).some((name) => knownAs(place).some((known) => fold(name) === fold(known)));
  const exact = isExact(result);
  const twins = siblings.filter((other) => isExact(other)
    && distanceKm(point, { lat: Number(other.lat), lng: Number(other.lon) }) > 0.6);
  return exact && !twins.length && ["tourism", "historic", "leisure", "amenity", "building", "man_made", "natural", "shop"].includes(category) ? "name of a one-of-a-kind sight" : "";
}

// The research records keep reviewers' quotes and notes; travelers only need the address.
export function displayAddress(address) {
  if (!address || /\b(listed at|office at|located (at|beneath|in|on)|bounded by|company address|moved to|will take you|directions link|map link|coordinates|beach near)\b/i.test(address) || /\b(no|not|without)\b.{0,30}\b(address|published|given)\b/i.test(address)) return "";
  return address.replace(/["“”«»]/g, "").replace(/\s*\([^)]*https?:[^)]*\)/gi, "").replace(/^([\p{L} ]{0,20}(ingresso|entrance|entrada|entr[ée]e|eingang|address|adresse|location)\s*:|the entrance of|exhibitions shown at)\s*/iu, "").replace(/\s+\|\s+/g, ", ").replace(/\s*\((?=[^)]*\b(address|entrance|office|shop|branch|second|site|page|listed|published|hotel|also|per|the|its|main|same|near|inside|as|given|gives|from|desk|impressum|legal notice|sic|rendered)\b)[^)]*\)/gi, "")
    .split(/[;]| \/ /)[0].replace(/\s+/g, " ").replace(/\s+([,.])/g, "$1").replace(/[\s,.–-]+$/, "").trim();
}

const slugOf = (value) => fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

function addressQuery(address, city) {
  if (!/\d/.test(address) || /no (street |postal )?address/i.test(address)) return "";
  const clean = address.replace(/\(.*?\)/g, " ").replace(/["“”]/g, "").split(/[;/]| - /)[0].replace(/\s+/g, " ").trim();
  return fold(clean).includes(fold(city.split(",")[0])) ? clean : `${clean}, ${city}`;
}

const confirmed = JSON.parse(fs.readFileSync(path.join(root, "scripts/confirmed-places.json"), "utf8")).places;

async function main() {
  const args = process.argv.slice(2);
  const cacheDir = args.find((arg) => arg.startsWith("--cache="))?.slice(8);
  const records = args.filter((arg) => !arg.startsWith("--"));
  if (!cacheDir || !records.length) throw new Error("Usage: node scripts/geocode-guide-places.mjs --cache=FOLDER RECORD...");
  fs.mkdirSync(cacheDir, { recursive: true });
  const context = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(path.join(root, "data/city-source-ledger.js"), "utf8"), context);
  const ledger = context.window.HB_DATA.citySourceLedger;
  const outDir = path.join(root, "data/guide-places");
  fs.mkdirSync(outDir, { recursive: true });

  let last = 0;
  let sent = 0;
  async function search(query, near = null) {
    const params = new URLSearchParams({ q: query, format: "jsonv2", limit: "6", addressdetails: "1", namedetails: "1", extratags: "1", "accept-language": "en" });
    // Some sights sit outside the city on paper (Vatican City), so look around the center instead.
    if (near) {
      params.set("viewbox", [near.lng - 0.35, near.lat + 0.25, near.lng + 0.35, near.lat - 0.25].map((value) => value.toFixed(3)).join(","));
      params.set("bounded", "1");
    }
    const file = path.join(cacheDir, `${crypto.createHash("sha1").update(params.toString()).digest("hex")}.json`);
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, last + 1300 - Date.now())));
    last = Date.now();
    sent += 1;
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { headers: { "User-Agent": "guide-place-lookup/1.0" }, signal: AbortSignal.timeout(30000) });
    // A refusal means stop, not try harder.
    if (!response.ok) throw new Error(`Nominatim answered ${response.status}; stopping.`);
    const results = await response.json();
    fs.writeFileSync(file, JSON.stringify(results));
    return results;
  }

  for (const record of records) {
    const research = JSON.parse(fs.readFileSync(path.join(root, `docs/content-research/${record}.json`), "utf8"));
    const city = research.city;
    const sources = ledger[city]?.placeSources;
    if (!sources) { console.log(`${city}: no reviewed guide, skipped`); continue; }
    const cityHit = (await search(city))[0];
    const center = { lat: Number(cityHit.lat), lng: Number(cityHit.lon) };
    const places = [];
    const missed = [];
    const listed = new Set(research.confirmed.map((entry) => entry.name));
    // Some places were reviewed outside the research record; a confirmed location is enough to show them.
    const extra = Object.entries(confirmed[city] || {}).filter(([name]) => !listed.has(name)).map(([name, { kind }]) => ({ name, kind }));
    const placeId = (name, osm) => `plc_guide_${record.replace(/-\d{4}-\d{2}-\d{2}$/, "").replace(/-/g, "_")}_${slugOf(name) || osm}`;
    for (const item of [...research.confirmed, ...extra].filter((entry) => sources[entry.name])) {
      const known = confirmed[city]?.[item.name];
      if (known) {
        places.push({ id: placeId(item.name, known.osm.replace("/", "-")), name: item.name, kind: String(item.kind || known.kind).toLowerCase(), address: displayAddress(item.address || ""), url: sources[item.name].url, checkedOn: sources[item.name].checkedOn, lat: known.lat, lng: known.lng, osm: known.osm, basis: `confirmed by hand: ${known.why}` });
        continue;
      }
      if (TURNED_DOWN[city]?.[item.name]) { missed.push(item.name); continue; }
      const place = { ...item, kind: String(item.kind || "").toLowerCase(), address: item.address || "", url: sources[item.name].url };
      let basis = "";
      let hit = null;
      const pick = (results) => results.forEach((result) => {
        const reason = judge(place, result, center, results);
        const rank = ["name and street address", "name and official website", "name and street", "name of a one-of-a-kind sight"];
        // Of two equal matches for somewhere to eat, take the one that serves food, not a hotel of that name.
        const better = hit && reason === basis && SITS_IN.has(place.kind) && SERVES.has(result.type) && !SERVES.has(hit.type);
        if (reason && (!hit || better || rank.indexOf(reason) < rank.indexOf(basis))) [hit, basis] = [result, reason];
      });
      pick(await search(`${knownAs(place)[0]}, ${city}`));
      const query = hit ? "" : addressQuery(place.address, city);
      if (query) {
        hit = (await search(query)).find((result) => distanceKm({ lat: Number(result.lat), lng: Number(result.lon) }, center) <= MAX_KM
          && result.address?.house_number && numberAgrees(result.address.house_number, query) === "agrees" && roadAgrees(roadOf(result), query) && !inAnotherTown(place.address, result, center)) || null;
        if (hit) basis = "street address";
      }
      if (!hit) pick(await search(knownAs(place)[0], center));
      if (!hit) { missed.push(place.name); continue; }
      places.push({
        id: placeId(place.name, `${hit.osm_type}-${hit.osm_id}`),
        name: place.name, kind: place.kind, address: displayAddress(place.address), url: place.url, checkedOn: sources[item.name].checkedOn,
        lat: Number(Number(hit.lat).toFixed(5)), lng: Number(Number(hit.lon).toFixed(5)), osm: `${hit.osm_type}/${hit.osm_id}`, basis
      });
    }
    const slug = record.replace(/-\d{4}-\d{2}-\d{2}$/, "");
    fs.writeFileSync(path.join(outDir, `${slug}.json`), `${JSON.stringify({ city, retrievedOn: new Date().toISOString().slice(0, 10), attribution: "© OpenStreetMap contributors, ODbL 1.0", places }, null, 1)}\n`);
    console.log(`${city}: ${places.length} mapped, ${missed.length} left off${missed.length ? ` (${missed.join("; ")})` : ""} [${sent} requests so far]`);
  }

  // Which cities have a file, so the planner never asks for one that isn't there.
  const index = {};
  for (const file of fs.readdirSync(outDir).filter((name) => name.endsWith(".json") && name !== "index.json").sort()) {
    const data = JSON.parse(fs.readFileSync(path.join(outDir, file), "utf8"));
    index[data.city] = { slug: file.replace(/\.json$/, ""), places: data.places.length };
  }
  fs.writeFileSync(path.join(outDir, "index.json"), `${JSON.stringify(index, null, 1)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) await main();
