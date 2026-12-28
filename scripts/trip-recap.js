// Trip recap ("Look back"): turns a trip and its journal into a day-by-day story with totals.
// Only things the traveler recorded appear: a planned stop with no check-in, note or photo is left out,
// so the recap never claims a visit that wasn't marked. No DOM, no storage; unit-tested in Node.
(function initializeTripRecap(root) {
  const hasContent = (entry) => Boolean(entry && (entry.visitedAt || entry.note?.trim() || entry.photos?.length));

  // resolved: HB_TRIP_JOURNAL.resolve(trip, journal). mapped: HB_TRIP_MAP.collectStops(trip).
  // distanceKm: HB_TRIP_MAP.distanceKm. isoDate(index): the calendar date of a day, or "".
  function buildRecap({ trip, journal, resolved, mapped = [], distanceKm = () => 0, isoDate = () => "" }) {
    const entries = journal?.entries || {};
    const points = new Map(mapped.map((stop) => [`${stop.dayId}|${stop.stepIndex}`, stop]));
    let distance = 0;
    const days = (trip?.days || []).map((day, dayIndex) => {
      let number = 0;
      let previous = null;
      const stops = day.item?.removed ? [] : (day.item?.timeline || []).flatMap((step, stepIndex) => {
        const key = resolved.keyFor(day.id, stepIndex);
        const entry = entries[key];
        if (!hasContent(entry)) return [];
        const point = points.get(`${day.id}|${stepIndex}`) || null;
        if (point) {
          number += 1;
          if (previous) distance += distanceKm(previous, point);
          previous = point;
        }
        // Numbered like the recap map, which shows the same stops and skips the rest.
        return [{ key, dayId: day.id, stepIndex, title: step.title || "Stop", time: step.time || "", entry, number: point ? number : null, color: point?.color || "" }];
      });
      const entry = hasContent(entries[`day:${day.id}`]) ? entries[`day:${day.id}`] : null;
      return { dayId: day.id, dayIndex, dayLabel: day.dayLabel || `Day ${dayIndex + 1}`, date: isoDate(dayIndex), title: day.title || "", entry, stops };
    }).filter((day) => day.entry || day.stops.length);
    const leftover = (resolved.leftover || []).filter((key) => hasContent(entries[key])).map((key) => ({ key, title: entries[key].title || "Earlier in the trip", entry: entries[key] }));
    const recorded = Object.values(entries).filter(hasContent);
    const tripEntry = hasContent(entries.trip) ? entries.trip : null;
    const photos = [tripEntry, ...days.flatMap((day) => [day.entry, ...day.stops.map((stop) => stop.entry)]), ...leftover.map((item) => item.entry)]
      .flatMap((entry) => entry?.photos || []);
    return {
      isEmpty: !recorded.length,
      tripEntry,
      days,
      leftover,
      coverPhoto: photos[0] || null,
      stats: {
        days: trip?.days?.length || 0,
        visited: recorded.filter((entry) => entry.visitedAt).length,
        notes: recorded.filter((entry) => entry.note?.trim()).length,
        photos: photos.length,
        distanceKm: Math.round(distance * 10) / 10
      }
    };
  }

  // Across every saved trip: only trips with at least one check-in count as traveled.
  function lifetimeStats(trips) {
    const places = new Set();
    const countries = new Set();
    let visited = 0;
    let traveled = 0;
    (trips || []).forEach(({ destination, journal }) => {
      const checkIns = Object.values(journal?.entries || {}).filter((entry) => entry?.visitedAt).length;
      if (!checkIns) return;
      traveled += 1;
      visited += checkIns;
      const name = String(destination || "").trim();
      if (!name) return;
      places.add(name.toLowerCase());
      countries.add(name.split(",").pop().trim().toLowerCase());
    });
    return { trips: traveled, visited, places: places.size, countries: countries.size };
  }

  function formatDistance(km) {
    if (!(km >= 0.1)) return "";
    const show = (value) => (value < 10 ? value.toFixed(1).replace(/\.0$/, "") : String(Math.round(value)));
    return `${show(km * 0.621371)} mi (${show(km)} km)`;
  }

  root.HB_TRIP_RECAP = { buildRecap, lifetimeStats, formatDistance };
})(typeof window !== "undefined" ? window : globalThis);
