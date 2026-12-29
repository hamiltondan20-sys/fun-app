// Places from a city's reviewed guide that a visitor can see on the trip map and add to a day.
// The files in data/guide-places are built by scripts/geocode-guide-places.mjs and loaded one city at a time.
// Only `lookup` touches the network; everything else is unit-tested in Node.
(function initializeGuidePlaces(root) {
  const FOLDER = "./data/guide-places/";
  const ID_START = "plc_guide_";
  // step: how the planner shows the stop once added. at: a starting suggestion, in minutes after midnight.
  const KINDS = {
    museum: { label: "Museum", step: "landmark", at: 660 },
    landmark: { label: "Sight", step: "landmark", at: 660 },
    market: { label: "Market", step: "scenic", at: 660 },
    park: { label: "Park", step: "scenic", at: 900 },
    scenic: { label: "Scenic spot", step: "scenic", at: 900 },
    cafe: { label: "Café", step: "cafe", at: 570 },
    bakery: { label: "Bakery", step: "cafe", at: 570 },
    meal: { label: "Restaurant", step: "meal", at: 1140, food: true },
    bar: { label: "Bar", step: "meal", at: 1230, food: true }
  };
  const kindOf = (place) => KINDS[place?.kind] || KINDS.landmark;
  const isFood = (place) => ["meal", "cafe"].includes(kindOf(place).step);
  const isGuideStop = (step) => String(step?.place?.id || "").startsWith(ID_START);

  // Places that aren't already a stop somewhere in the trip.
  function remaining(trip, places) {
    const used = new Set((trip?.days || []).filter((day) => !day.item?.removed)
      .flatMap((day) => day.item?.timeline || []).map((step) => step?.place?.id).filter(Boolean));
    return (places || []).filter((place) => !used.has(place.id));
  }

  // A usual hour for this kind of place, moved later while another stop is within 45 minutes of it.
  function suggestMinutes(place, takenMinutes) {
    const start = kindOf(place).at;
    const taken = (takenMinutes || []).filter(Number.isFinite);
    for (let minutes = start; minutes <= start + 180 && minutes < 1410; minutes += 30) {
      if (taken.every((value) => Math.abs(value - minutes) >= 45)) return minutes;
    }
    return start;
  }

  // Where a stop at `minutes` belongs among the day's stop times. Untimed stops (null) stay where they are.
  function insertIndex(stepMinutes, minutes) {
    const index = stepMinutes.findIndex((value) => Number.isFinite(value) && value > minutes);
    return index < 0 ? stepMinutes.length : index;
  }

  const placeRecord = (place) => ({
    id: place.id,
    snapshot: { name: place.name, area: "", address: place.address || "", lat: place.lat, lng: place.lng },
    verification: { status: "location-checked", checkedOn: place.checkedOn, sourceUrl: place.url }
  });

  const plain = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "")
    .replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

  // The guide place a planned stop names: "Breakfast at Café Imperial" is Café Imperial. "Coffee near the
  // Pantheon" is not the Pantheon, and a branch ("Eska (Letná)") must be named in full. The first place
  // named wins, then the longer name ("Armando al Pantheon", not the Pantheon).
  function placeNamedIn(title, places) {
    const text = ` ${plain(title)} `;
    return (places || []).map((place) => {
      const name = plain(place.name);
      const oneWord = !name.includes(" ");
      const at = name.length < 4 ? -1 : (oneWord ? text : text.toLowerCase()).indexOf(` ${oneWord ? name : name.toLowerCase()} `);
      if (at < 0 || /\b(near|around|beside|behind|towards?|by|outside|past|over|before|after)( the)?$/i.test(text.slice(0, at + 1).trim())) return null;
      return { place, at, length: name.length };
    }).filter(Boolean).sort((a, b) => a.at - b.at || b.length - a.length)[0]?.place || null;
  }

  // Give stops the plan already names their map location. Returns how many stops gained one.
  function connect(trip, places) {
    let connected = 0;
    if (!places?.length) return connected;
    (trip?.days || []).forEach((day) => {
      const here = new Set((day.item?.timeline || []).map((step) => step?.place?.id).filter(Boolean));
      (day.item?.timeline || []).forEach((step) => {
        if (!step || step.place || step.kind === "flexible") return;
        const place = placeNamedIn(step.title, places);
        if (!place || here.has(place.id)) return;
        step.place = placeRecord(place);
        here.add(place.id);
        connected += 1;
      });
    });
    return connected;
  }

  function buildStep(place, time, city) {
    return {
      time,
      title: place.name,
      copy: `Added from our ${city} guide. Check opening hours before you go.`,
      kind: kindOf(place).step,
      place: placeRecord(place)
    };
  }

  // The central four-fifths of the places, so one day-trip sight doesn't zoom the map out to the region.
  function overview(places) {
    if (!places?.length) return [];
    const middle = (values) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const lat = middle(places.map((place) => place.lat));
    const lng = middle(places.map((place) => place.lng));
    const reach = (place) => Math.hypot(place.lat - lat, (place.lng - lng) * Math.cos((lat * Math.PI) / 180));
    return places.slice().sort((a, b) => reach(a) - reach(b)).slice(0, Math.max(1, Math.ceil(places.length * 0.8)));
  }

  const cities = new Map();
  let index = null;
  const fetchJson = async (file) => {
    const response = await root.fetch(`${FOLDER}${file}`);
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    return response.json();
  };

  // What is known now: { state: "loading" | "ready", places }. `onReady` runs once, when a first request finishes.
  function lookup(destination, onReady) {
    if (cities.has(destination)) return cities.get(destination);
    const entry = { state: "loading", places: [] };
    cities.set(destination, entry);
    (async () => {
      try {
        index = index || fetchJson("index.json");
        const slug = (await index)[destination]?.slug;
        if (slug) entry.places = (await fetchJson(`${slug}.json`)).places;
      } catch {
        // Offline or missing: the planner keeps its area map, and the next visit to the trip can try again.
        index = null;
        cities.delete(destination);
      }
      entry.state = "ready";
      onReady?.();
    })();
    return entry;
  }

  root.HB_GUIDE_PLACES = { kindOf, isFood, isGuideStop, remaining, suggestMinutes, insertIndex, placeNamedIn, connect, buildStep, overview, lookup };
})(typeof window !== "undefined" ? window : globalThis);
