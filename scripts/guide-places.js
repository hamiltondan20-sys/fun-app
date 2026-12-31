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
  // named wins, then the longer name ("Armando al Pantheon", not the Pantheon). A very short name ("Alo")
  // counts only where the title says you go there: "Dinner at Alo".
  function placeNamedIn(title, places) {
    const text = ` ${plain(title)} `;
    return (places || []).map((place) => {
      const name = plain(place.name);
      const oneWord = !name.includes(" ");
      const isShort = name.length < 4;
      if (isShort && (!name || !text.endsWith(` at ${name} `))) return null;
      const at = isShort ? text.lastIndexOf(` ${name} `) : (oneWord ? text : text.toLowerCase()).indexOf(` ${oneWord ? name : name.toLowerCase()} `);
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

  function distanceKm(a, b) {
    const radians = (value) => (value * Math.PI) / 180;
    const x = radians(b.lng - a.lng) * Math.cos(radians((a.lat + b.lat) / 2));
    return Math.hypot(x, radians(b.lat - a.lat)) * 6371;
  }

  // The greatest distance between any two of these stops, to one decimal; null if one has no location.
  function spreadKm(steps) {
    const points = (steps || []).map((step) => step?.place?.snapshot);
    if (points.length < 2 || points.some((point) => !Number.isFinite(point?.lat) || !Number.isFinite(point?.lng))) return null;
    const longest = Math.max(...points.flatMap((a, index) => points.slice(index + 1).map((b) => distanceKm(a, b))));
    return Math.max(0.1, Math.round(longest * 10) / 10);
  }

  const unique = (...lists) => [...new Set(lists.flat().filter((name) => typeof name === "string" && name))];
  // Each day: its headline sight comes first, then the stops chosen to sit near it, by the list they come from.
  const DAY_SLOTS = [
    { breakfast: "breakfasts", lunch: "lunches", second: "sights", dinner: "dinners" },
    { lunch: "lunches", second: "sights", evening: "bars" },
    { lunch: "lunches", second: "sights", dinner: "dinners" },
    { breakfast: "breakfasts", lunch: "lunches", second: "sights", dinner: "dinners" },
    { breakfast: "breakfasts", lunch: "lunches", coffee: "coffees" }
  ];
  const RANK_KM = 0.12; // How much farther a place may be to be chosen over the next one in the guide's list.
  // How far a stop may be from the rest of its day. Past this, the plan says "lunch near ..." instead.
  const REACH_KM = { breakfast: 2, lunch: 2, coffee: 2, dinner: 4, evening: 4, second: 6 };
  const NEARBY = { breakfast: "breakfast", lunch: "lunch", coffee: "coffee", dinner: "dinner", evening: "evening drinks" };

  // Five days from a guide's own lists: headline sights in the guide's order, and around each one the
  // nearest places that no other day uses. A place without a location can still headline a day, but isn't
  // suggested as "nearby". Returns null when there's too little to group.
  function planDays(detail, places) {
    const located = new Map((places || []).map((place) => [place.name, place]));
    const food = unique(detail.bestBreakfast, detail.bestLunch, detail.bestDinner, detail.bestRestaurants, detail.bestCocktails, detail.bestBakeries, detail.bestCoffee);
    const isSight = (name) => (located.has(name) ? !isFood(located.get(name)) : true) && !food.includes(name);
    const eats = (name) => food.includes(name) || (located.has(name) && isFood(located.get(name)));
    const pools = {
      sights: unique(detail.bestFirstTimers, detail.bestAttractions, detail.bestUnique, detail.bestCouples, detail.bestSolo, detail.bestKids, detail.bestBudget, detail.bestLuxury).filter(isSight),
      breakfasts: unique(detail.bestBreakfast, detail.bestBakeries, detail.bestCoffee),
      lunches: unique(detail.bestLunch, detail.bestRestaurants, (detail.bestBudget || []).filter(eats)),
      dinners: unique(detail.bestDinner, detail.bestRestaurants, (detail.bestLuxury || []).filter(eats)),
      bars: unique(detail.bestCocktails, detail.bestDinner),
      coffees: unique(detail.bestCoffee, detail.bestBakeries, detail.bestBreakfast)
    };
    if (pools.sights.length < DAY_SLOTS.length || pools.sights.filter((name) => located.has(name)).length < 4 || ["breakfasts", "lunches", "dinners"].some((pool) => !pools[pool].length)) return null;

    // With too few sights to give every day two, next-door sights share a day instead of heading one each.
    const isShort = pools.sights.length < DAY_SLOTS.length + DAY_SLOTS.filter((slots) => slots.second).length;
    const apart = !isShort ? [] : pools.sights.reduce((chosen, name) => {
      const nextDoor = chosen.some((other) => located.has(name) && located.has(other) && distanceKm(located.get(name), located.get(other)) < 0.5);
      return nextDoor ? chosen : [...chosen, name];
    }, []);
    const headlines = (apart.length >= DAY_SLOTS.length ? apart : pools.sights).slice(0, DAY_SLOTS.length);
    const used = new Set(headlines);
    const days = headlines.map((headline) => ({ headline }));
    const centerOf = (items) => ({ lat: items.reduce((sum, item) => sum + item.lat, 0) / items.length, lng: items.reduce((sum, item) => sum + item.lng, 0) / items.length });
    // A day sits where its located stops are. A headline sight without a location could be out of town, so the
    // meals around it are "near" it; the later afternoon and evening are planned back in the center.
    const middle = centerOf(overview(places).slice(0, 5));
    const dayCenter = (day) => {
      const known = Object.values(day).map((name) => located.get(name)).filter(Boolean);
      return known.length ? centerOf(known) : middle;
    };
    // Settle the closest pairings first across all days, so one day can't take a place that suits another better.
    const fill = (slots) => {
      const centers = days.map(dayCenter);
      const choices = slots.flatMap(({ dayIndex, slot, pool }) => pools[pool].map((name, rank) => ({ dayIndex, slot, name, rank, place: located.get(name) })))
        .filter((choice) => choice.place && (located.has(days[choice.dayIndex].headline) || !["breakfast", "lunch"].includes(choice.slot)))
        .map((choice) => ({ ...choice, distance: distanceKm(centers[choice.dayIndex], choice.place) }))
        .filter((choice) => choice.distance <= (REACH_KM[choice.slot] || Infinity));
      choices.sort((x, y) => (x.distance + x.rank * RANK_KM) - (y.distance + y.rank * RANK_KM));
      choices.forEach(({ dayIndex, slot, name }) => {
        if (days[dayIndex][slot] || used.has(name)) return;
        days[dayIndex][slot] = name;
        used.add(name);
      });
      // Nothing suitable left: say where to look instead of repeating a place or crossing the city.
      slots.filter(({ dayIndex, slot }) => !days[dayIndex][slot]).forEach(({ dayIndex, slot }) => {
        const headline = days[dayIndex].headline;
        days[dayIndex][slot] = slot === "second"
          ? pools.sights.find((name) => !used.has(name) && !located.has(name)) || `time around ${headline.replace(/\s*\(.*?\)/g, "")}`
          : `${NEARBY[slot]} near ${headline.replace(/\s*\(.*?\)/g, "")}`;
        used.add(days[dayIndex][slot]);
      });
    };
    const slotsFor = (...names) => DAY_SLOTS.flatMap((slots, dayIndex) => names.filter((name) => slots[name]).map((slot) => ({ dayIndex, slot, pool: slots[slot] })));
    // Dinners and bars have the shortest lists, so they choose before lunches and cafés.
    [["second"], ["dinner", "evening"], ["lunch"], ["breakfast", "coffee"]].forEach((names) => fill(slotsFor(...names)));
    return days;
  }

  const cities = new Map();
  let index = null;
  const fetchJson = async (file) => {
    const response = await root.fetch(`${FOLDER}${file}`);
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    return response.json();
  };

  // What is known now: { state: "loading" | "ready", places }. While loading, the latest `onReady` is called when it finishes.
  function lookup(destination, onReady) {
    if (cities.has(destination)) {
      const known = cities.get(destination);
      if (known.state === "loading" && onReady) known.onReady = onReady;
      return known;
    }
    const entry = { state: "loading", places: [], onReady };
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
      entry.onReady?.();
    })();
    return entry;
  }

  // Places already loaded for a city given by name alone ("Prague"), for building a plan without waiting.
  const loadedFor = (cityName) => [...cities].find(([key, entry]) => entry.state === "ready" && (key === cityName || key.startsWith(`${cityName},`)))?.[1].places || [];

  root.HB_GUIDE_PLACES = { kindOf, isFood, isGuideStop, remaining, suggestMinutes, insertIndex, placeNamedIn, connect, buildStep, overview, planDays, distanceKm, spreadKm, lookup, loadedFor };
})(typeof window !== "undefined" ? window : globalThis);
