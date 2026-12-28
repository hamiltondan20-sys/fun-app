// Interactive trip map: numbered stops, one color per day, joined in visiting order.
// Uses MapLibre GL JS (loaded only when a trip with mapped stops is on screen) and OpenFreeMap tiles.
// Coordinates come only from each stop's checked place record; a stop without one is never guessed.
// The lines join stops in order. They are not walking or transit routes, and the page says so.
// The functions above `show` have no DOM and are unit-tested in Node.
(function initializeTripMap(root) {
  const LIBRARY = "https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.2/dist/";
  const LIBRARY_HASHES = {
    js: "sha256-6ZgdNFWrBbxJPxG37BYUjURFM1ci3B9I7/uKvM+Jbbk=",
    css: "sha256-qx5w1Z7EBGW65+cDDaLzzPKBM/1QLmK9WY7vut/XpzI="
  };
  const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
  // Each color has at least 4.5:1 contrast with the white pin number.
  const DAY_COLORS = ["#b04a32", "#176765", "#2f5f8f", "#7a4a8c", "#80590f", "#99405f", "#4a672c"];
  const SAME_SPOT_KM = 0.03;

  const dayColor = (dayIndex) => DAY_COLORS[((dayIndex % DAY_COLORS.length) + DAY_COLORS.length) % DAY_COLORS.length];

  function validPoint(lat, lng) {
    return typeof lat === "number" && typeof lng === "number"
      && Number.isFinite(lat) && Number.isFinite(lng)
      && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  }

  // Every stop with a known location, numbered in visiting order within its day. `include` narrows the
  // list (the recap shows only recorded stops) before numbering, so the numbers have no gaps.
  function collectStops(trip, include = null) {
    return (trip?.days || []).flatMap((day, dayIndex) => {
      if (day.item?.removed) return [];
      let number = 0;
      return (day.item?.timeline || []).flatMap((step, stepIndex) => {
        const point = step?.place?.snapshot;
        if (!point || !validPoint(point.lat, point.lng)) return [];
        if (include && !include(day.id, stepIndex)) return [];
        number += 1;
        return [{
          dayId: day.id, dayIndex, dayLabel: day.dayLabel || `Day ${dayIndex + 1}`, stepIndex, number,
          title: step.title || point.name || "Stop", time: step.time || "", area: point.area || "",
          address: point.address || "", lat: point.lat, lng: point.lng, color: dayColor(dayIndex)
        }];
      });
    });
  }

  // Named stops that can't be shown because their location isn't confirmed. Free time isn't a place.
  function countUnmappedStops(trip, dayId = "") {
    return (trip?.days || [])
      .filter((day) => !day.item?.removed && (!dayId || day.id === dayId))
      .flatMap((day) => day.item?.timeline || [])
      .filter((step) => step?.title && step.kind !== "flexible" && !validPoint(step.place?.snapshot?.lat, step.place?.snapshot?.lng))
      .length;
  }

  function distanceKm(a, b) {
    const radians = (value) => (value * Math.PI) / 180;
    const x = radians(b.lng - a.lng) * Math.cos(radians((a.lat + b.lat) / 2));
    return Math.hypot(x, radians(b.lat - a.lat)) * 6371;
  }

  // Stops at the same spot (a restaurant inside a museum) get pixel offsets so each pin stays clickable.
  function spreadOverlaps(stops) {
    const groups = [];
    stops.forEach((stop) => {
      const group = groups.find((items) => distanceKm(items[0], stop) < SAME_SPOT_KM);
      if (group) group.push(stop);
      else groups.push([stop]);
    });
    const offsets = new Map();
    groups.forEach((group) => group.forEach((stop, index) => {
      if (group.length === 1) return offsets.set(stop, [0, 0]);
      const angle = Math.PI + (index * 2 * Math.PI) / group.length;
      const radius = Math.max(16, group.length * 5);
      return offsets.set(stop, [Math.round(Math.cos(angle) * radius), Math.round(Math.sin(angle) * radius)]);
    }));
    return stops.map((stop) => ({ ...stop, offset: offsets.get(stop) }));
  }

  function routeLines(stops) {
    const byDay = new Map();
    stops.forEach((stop) => byDay.set(stop.dayId, [...(byDay.get(stop.dayId) || []), stop]));
    return {
      type: "FeatureCollection",
      features: [...byDay.values()].filter((items) => items.length > 1).map((items) => ({
        type: "Feature",
        properties: { color: items[0].color },
        geometry: { type: "LineString", coordinates: items.map((stop) => [stop.lng, stop.lat]) }
      }))
    };
  }

  function boundsOf(stops) {
    const lngs = stops.map((stop) => stop.lng);
    const lats = stops.map((stop) => stop.lat);
    return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
  }

  function directionsUrl(stop) {
    return `https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lng}`;
  }

  // ---- Everything below needs a browser. ----

  let libraryPromise = null;
  let map = null;
  let styleReady = false;
  let failed = false;
  let markers = [];
  let drawn = [];
  let placeMarkers = [];
  let openPlaceId = ""; // A guide place whose details are open; it isn't a stop yet.
  let popup = null;
  let current = null;
  let lastView = "";
  let fitCamera = null; // Repeats the last automatic view; cleared once the visitor moves the map.
  let sizeWatcher = null;

  function loadLibrary() {
    if (root.maplibregl) return Promise.resolve(root.maplibregl);
    if (libraryPromise) return libraryPromise;
    const add = (tag, attributes) => new Promise((resolve, reject) => {
      const element = document.createElement(tag);
      Object.assign(element, attributes, { crossOrigin: "anonymous", onload: resolve, onerror: () => reject(new Error("The map library could not be loaded.")) });
      document.head.appendChild(element);
    });
    libraryPromise = Promise.all([
      add("link", { rel: "stylesheet", href: `${LIBRARY}maplibre-gl.css`, integrity: LIBRARY_HASHES.css }),
      add("script", { src: `${LIBRARY}maplibre-gl.js`, integrity: LIBRARY_HASHES.js })
    ]).then(() => root.maplibregl);
    return libraryPromise;
  }

  function fail() {
    if (failed) return;
    failed = true;
    markers.forEach((marker) => marker.remove());
    markers = [];
    placeMarkers.forEach((marker) => marker.remove());
    placeMarkers = [];
    try { map?.remove(); } catch { /* already gone */ }
    map = null;
    current?.onFail?.();
  }

  // The plan and the journal sit outside the map, so a full-screen map would hide them.
  async function leaveFullscreen() {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  }

  function buildPopup(stop) {
    const wrap = document.createElement("div");
    wrap.className = "route-popup";
    const add = (tag, className, text) => {
      if (!text) return null;
      const element = document.createElement(tag);
      element.className = className;
      element.textContent = text;
      wrap.appendChild(element);
      return element;
    };
    add("p", "route-popup-kicker", [stop.dayLabel, stop.time].filter(Boolean).join(" · "));
    add("p", "route-popup-title", stop.title);
    add("p", "route-popup-area", stop.address || stop.area);
    const actions = document.createElement("div");
    actions.className = "route-popup-actions";
    const plan = document.createElement("button");
    plan.type = "button";
    plan.textContent = current?.openLabel || "See in day plan";
    plan.onclick = () => leaveFullscreen().then(() => current?.onOpenStop?.(stop.dayId, stop.stepIndex));
    const journal = document.createElement("button");
    journal.type = "button";
    journal.textContent = "Journal";
    journal.onclick = () => leaveFullscreen().then(() => current?.onJournal?.(stop.dayId, stop.stepIndex));
    const directions = document.createElement("a");
    directions.href = directionsUrl(stop);
    directions.target = "_blank";
    directions.rel = "noopener noreferrer";
    directions.textContent = "Directions";
    actions.append(plan, journal, directions);
    wrap.appendChild(actions);
    return wrap;
  }

  // A guide place that isn't in the plan: what it is, and a form to add it to a day.
  function buildPlacePopup(place) {
    const wrap = document.createElement("div");
    wrap.className = "route-popup";
    const add = (parent, tag, className, text) => {
      const element = document.createElement(tag);
      if (className) element.className = className;
      if (text) element.textContent = text;
      parent.appendChild(element);
      return element;
    };
    add(wrap, "p", "route-popup-kicker", place.label);
    add(wrap, "p", "route-popup-title", place.name);
    if (place.address) add(wrap, "p", "route-popup-area", place.address);

    const form = add(wrap, "form", "route-popup-form");
    const dayLabel = add(form, "label", "", "Day");
    const day = add(dayLabel, "select");
    current.placeDays.forEach((item) => { add(day, "option", "", item.label).value = item.id; });
    if (current.dayId) day.value = current.dayId;
    const timeLabel = add(form, "label", "", "Time");
    const time = add(timeLabel, "input");
    time.type = "time";
    time.required = true;
    const suggest = () => { time.value = current.suggestPlaceTime(place, day.value); };
    let touched = false;
    time.oninput = () => { touched = true; };
    day.onchange = () => { if (!touched) suggest(); };
    suggest();
    add(form, "button", "", "Add to plan").type = "submit";
    form.onsubmit = (event) => {
      event.preventDefault();
      const [dayId, clock] = [day.value, time.value];
      openPlaceId = "";
      leaveFullscreen().then(() => current?.onAddPlace?.(place, dayId, clock));
    };

    const actions = add(wrap, "div", "route-popup-actions");
    [["Website", place.url], ["Directions", directionsUrl(place)]].forEach(([text, href]) => {
      const link = add(actions, "a", "", text);
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    });
    return wrap;
  }

  function openPopup(point, content, anchor) {
    // Centered on narrow maps, so leave room for the zoom buttons on the right.
    const maxWidth = `${Math.min(260, Math.max(180, current.container.clientWidth - 110))}px`;
    popup = new root.maplibregl.Popup({ offset: 22, closeButton: true, closeOnClick: true, focusAfterOpen: false, maxWidth, ...(anchor ? { anchor } : {}) })
      .setLngLat([point.lng, point.lat])
      .setDOMContent(content)
      .addTo(map);
  }

  function drawPlaces(places) {
    placeMarkers.forEach((marker) => marker.remove());
    placeMarkers = places.map((place) => {
      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = `route-place${place.isFood ? " is-food" : ""}`;
      pin.onclick = (event) => {
        event.stopPropagation();
        openPlaceId = place.id;
        // Close any open stop without moving the camera back to the whole day.
        current.stepIndex = null;
        current.onSelectPlace?.();
        lastView = viewKey();
        draw();
        fitCamera = null;
        // The card sits above its dot; bring the dot low enough to show all of it on a small map.
        const height = popup?.getElement()?.offsetHeight || 0;
        map.easeTo({ center: [place.lng, place.lat], offset: [0, height + 36 - current.container.clientHeight / 2] });
        popup?.getElement()?.querySelector("select")?.focus({ preventScroll: true });
      };
      const marker = new root.maplibregl.Marker({ element: pin }).setLngLat([place.lng, place.lat]).addTo(map);
      pin.setAttribute("aria-label", `${place.name}, ${place.label}. See details or add it to a day`);
      return marker;
    });
  }

  // With guide places on the map the whole-trip view covers the city, so adding stops doesn't move it.
  function viewKey() {
    const { dayId, stepIndex, places = [] } = current;
    if (places.length && !dayId) return `city ${current.placesKey}`;
    return JSON.stringify([dayId, stepIndex, drawn.map((stop) => [stop.lat, stop.lng])]);
  }

  function draw() {
    if (!map || !styleReady || !current) return;
    const library = root.maplibregl;
    const { trip, dayId, stepIndex, places = [], overview = [] } = current;
    const all = collectStops(trip, current.include);
    const visible = spreadOverlaps(dayId ? all.filter((stop) => stop.dayId === dayId) : all);

    drawn = visible;
    map.getSource("trip-route").setData(routeLines(visible));
    markers.forEach((marker) => marker.remove());
    drawPlaces(places); // Before the stops, so numbered pins sit on top.
    const selected = visible.find((stop) => stop.dayId === dayId && stop.stepIndex === stepIndex) || null;
    markers = visible.map((stop) => {
      const pin = document.createElement("button");
      const isSelected = stop === selected;
      const isVisited = Boolean(current.isVisited?.(stop.dayId, stop.stepIndex));
      pin.type = "button";
      pin.className = `route-pin${isSelected ? " is-selected" : ""}${isVisited ? " is-visited" : ""}`;
      pin.style.setProperty("--pin-color", stop.color);
      pin.textContent = String(stop.number);
      pin.onclick = (event) => {
        event.stopPropagation();
        current?.onSelectStop?.(stop.dayId, stop.stepIndex);
      };
      const marker = new library.Marker({ element: pin, offset: stop.offset }).setLngLat([stop.lng, stop.lat]).addTo(map);
      // Set after creating the marker, which writes its own generic label.
      pin.setAttribute("aria-label", `${stop.dayLabel}, stop ${stop.number}: ${stop.title}${stop.time ? `, ${stop.time}` : ""}${isVisited ? ", visited" : ""}`);
      pin.setAttribute("aria-pressed", String(isSelected));
      return marker;
    });

    const keepOpen = openPlaceId;
    popup?.remove();
    popup = null;
    openPlaceId = keepOpen;
    if (selected) openPlaceId = "";
    const openPlace = places.find((place) => place.id === openPlaceId);
    if (selected) openPopup(selected, buildPopup(selected));
    else if (openPlace) {
      openPopup(openPlace, buildPlacePopup(openPlace), "bottom");
      popup.on("close", () => { openPlaceId = ""; });
    }

    // Move the camera only when the view changes, so redrawing the plan doesn't undo a visitor's panning.
    const view = viewKey();
    const frame = dayId ? visible : [...visible, ...overview];
    if (view === lastView || !frame.length) return;
    const first = !lastView;
    lastView = view;
    fitCamera = (animate) => {
      // A hidden trip screen has no size to fit into; the resize handler repeats this once it opens.
      if (!current?.container.clientWidth || !current.container.clientHeight) return;
      if (selected) {
        map.easeTo({ center: [selected.lng, selected.lat], zoom: Math.max(map.getZoom(), 14.5), offset: [0, 60], animate });
      } else {
        map.fitBounds(boundsOf(frame), { padding: 56, maxZoom: 15, animate });
      }
    };
    fitCamera(!first);
  }

  async function start() {
    if (map || failed || !current) return;
    try {
      const library = await loadLibrary();
      if (map || failed || !current) return;
      const stops = [...collectStops(current.trip, current.include), ...(current.overview || [])];
      map = new library.Map({
        container: current.container,
        style: STYLE_URL,
        bounds: stops.length ? boundsOf(stops) : undefined,
        fitBoundsOptions: { padding: 56, maxZoom: 15 },
        cooperativeGestures: true,
        attributionControl: { compact: true }
      });
      map.addControl(new library.NavigationControl({ showCompass: false }), "top-right");
      map.addControl(new library.FullscreenControl(), "top-right");
      map.on("error", () => {
        // Single tiles can fail and recover; without a style there is no map at all.
        if (!styleReady) fail();
      });
      map.on("resize", () => fitCamera?.(false));
      // Only moves made by the visitor carry the original mouse, touch or keyboard event.
      map.on("movestart", (event) => {
        if (event.originalEvent) fitCamera = null;
      });
      map.once("style.load", () => {
        styleReady = true;
        map.addSource("trip-route", { type: "geojson", data: routeLines([]) });
        map.addLayer({
          id: "trip-route", type: "line", source: "trip-route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": ["get", "color"], "line-width": 3, "line-dasharray": [1.5, 1.5], "line-opacity": 0.85 }
        });
        draw();
      });
    } catch {
      fail();
    }
  }

  // A still picture of the whole map for the printed trip book, pins included (they are page elements,
  // not part of the map's own canvas). Resolves to "" when there is no map or it can't finish in time.
  function snapshot() {
    if (!map || !styleReady || !drawn.length) return Promise.resolve("");
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        root.clearTimeout(timer);
        resolve(value);
      };
      const timer = root.setTimeout(() => finish(""), 6000);
      const capture = () => {
        // The map's canvas is only readable during the frame that drew it.
        map.once("render", () => {
          try {
            const source = map.getCanvas();
            const scale = source.width / source.clientWidth;
            const canvas = document.createElement("canvas");
            canvas.width = source.width;
            canvas.height = source.height;
            const context = canvas.getContext("2d");
            context.drawImage(source, 0, 0);
            context.textAlign = "center";
            context.textBaseline = "middle";
            context.font = `700 ${13 * scale}px Inter, Arial, sans-serif`;
            drawn.forEach((stop) => {
              const point = map.project([stop.lng, stop.lat]);
              const x = (point.x + stop.offset[0]) * scale;
              const y = (point.y + stop.offset[1]) * scale;
              context.beginPath();
              context.arc(x, y, 14 * scale, 0, Math.PI * 2);
              context.fillStyle = stop.color;
              context.fill();
              context.lineWidth = 2 * scale;
              context.strokeStyle = "#ffffff";
              context.stroke();
              context.fillStyle = "#ffffff";
              context.fillText(String(stop.number), x, y);
            });
            finish(canvas.toDataURL("image/jpeg", 0.9));
          } catch {
            finish("");
          }
        });
        map.triggerRepaint();
      };
      map.jumpTo(map.cameraForBounds(boundsOf(drawn), { padding: 48, maxZoom: 15 }));
      if (map.loaded()) capture();
      else map.once("idle", capture);
    });
  }

  // Guide places are optional: places, placesKey (which city), overview (the ones that frame the city), placeDays,
  // suggestPlaceTime, onSelectPlace, onAddPlace.
  // options: container, trip, include, dayId ("" for the whole trip), stepIndex (null for none), onSelectStop, onOpenStop, onFail.
  // Returns false when the interactive map can't be used, so the caller can show its fallback.
  function show(options) {
    current = options;
    if (failed || (!collectStops(options.trip, options.include).length && !options.places?.length)) return false;
    if (map) {
      draw();
      return true;
    }
    // The trip is rendered before its panel is visible; wait for a real size before creating the map.
    if (options.container.clientWidth && options.container.clientHeight) start();
    else if (!sizeWatcher && typeof ResizeObserver === "function") {
      sizeWatcher = new ResizeObserver(() => {
        if (!options.container.clientWidth || !options.container.clientHeight) return;
        sizeWatcher.disconnect();
        sizeWatcher = null;
        start();
      });
      sizeWatcher.observe(options.container);
    }
    return true;
  }

  root.HB_TRIP_MAP = { collectStops, countUnmappedStops, spreadOverlaps, routeLines, boundsOf, directionsUrl, dayColor, distanceKm, show, snapshot };
})(typeof window !== "undefined" ? window : globalThis);
