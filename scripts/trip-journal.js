// Trip journal: a note, a check-in and photos for each stop, plus notes for each day and the whole trip.
//
// Text and check-ins are part of the saved trip (appState.journal), so they follow it through autosave,
// backups and account sync. They sit beside the itinerary, not inside it: swapping a stop, reordering
// days or restoring a version never removes what someone wrote. Shared links never include the journal.
//
// Photos are resized copies kept in IndexedDB on this device only; the journal stores just their ids.
// Re-encoding also drops the camera's hidden data, such as the GPS position.
//
// The functions above `openPhotoStore` have no DOM or storage and are unit-tested in Node.
(function initializeTripJournal(root) {
  const LIMITS = { note: 4000, title: 160, photos: 12, entries: 800 };
  const KEY = /^(?:trip|day:[\w-]{1,80}|stop:[\w-]{1,80}:[\w-]{1,160})$/;
  const PHOTO_ID = /^pho_[\w-]{1,80}$/;
  const PLACE_ID = /^plc_[\w-]{1,160}$/;

  const emptyJournal = () => ({ entries: {} });
  const dayKey = (dayId) => `day:${dayId}`;
  const stopKey = (dayId, step) => `stop:${dayId}:${step?.place?.id || step?.id || ""}`;
  const isEmpty = (entry) => !entry || (!entry.note?.trim() && !entry.visitedAt && !entry.photos?.length);

  function cleanDate(value) {
    if (typeof value !== "string" || value.length > 40) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
  }

  function cleanEntry(raw) {
    if (!raw || typeof raw !== "object") return null;
    const size = (value) => (Number.isFinite(value) && value > 0 && value <= 10000 ? Math.round(value) : 0);
    const entry = {
      note: typeof raw.note === "string" ? raw.note.slice(0, LIMITS.note) : "",
      visitedAt: cleanDate(raw.visitedAt),
      photos: (Array.isArray(raw.photos) ? raw.photos : [])
        .filter((photo) => PHOTO_ID.test(photo?.id || ""))
        .slice(0, LIMITS.photos)
        .map((photo) => ({ id: photo.id, width: size(photo.width), height: size(photo.height) })),
      title: typeof raw.title === "string" ? raw.title.slice(0, LIMITS.title) : "",
      placeId: PLACE_ID.test(raw.placeId || "") ? raw.placeId : ""
    };
    return isEmpty(entry) ? null : entry;
  }

  // Journals can come from a backup file or another device, so every field is rebuilt from an allow-list.
  // Planner versions before the per-stop journal kept one note per trip; it becomes the trip's note.
  function normalize(raw, legacy = {}) {
    const journal = emptyJournal();
    const source = raw && typeof raw === "object" && raw.entries && typeof raw.entries === "object" ? raw.entries : {};
    Object.keys(source).filter((key) => KEY.test(key)).slice(0, LIMITS.entries).forEach((key) => {
      const entry = cleanEntry(source[key]);
      if (entry) journal.entries[key] = entry;
    });
    const oldNote = typeof legacy.note === "string" ? legacy.note.trim() : "";
    if (oldNote && !journal.entries.trip) {
      const mood = typeof legacy.mood === "string" && legacy.mood && legacy.mood !== "Memorable" ? ` (${legacy.mood})` : "";
      journal.entries.trip = cleanEntry({ note: `${oldNote}${mood}` });
    }
    return journal;
  }

  // Returns a new journal; an entry with nothing left in it is dropped.
  function updateEntry(journal, key, patch) {
    if (!KEY.test(key)) throw new Error("Unknown journal entry.");
    const entries = { ...(journal?.entries || {}) };
    const entry = cleanEntry({ ...(entries[key] || {}), ...patch });
    if (entry) entries[key] = entry;
    else delete entries[key];
    return { entries };
  }

  // Match journal entries to the stops on screen. A stop owns the entry written for it; if the plan was
  // rebuilt or the stop moved to another day, an unclaimed entry for the same place follows it.
  // Whatever is left belongs to stops or days no longer in the plan, and is listed rather than hidden.
  function resolve(trip, journal) {
    const entries = journal?.entries || {};
    const keys = new Map();
    const claimed = new Set(["trip"]);
    const waiting = [];
    (trip?.days || []).forEach((day) => {
      claimed.add(dayKey(day.id));
      if (day.item?.removed) return;
      (day.item?.timeline || []).forEach((step, stepIndex) => {
        // A stop can gain a map location after a note was written for it; the note stays under the older key.
        const olderKey = step?.id ? stopKey(day.id, { id: step.id }) : "";
        const key = !entries[stopKey(day.id, step)] && entries[olderKey] && !claimed.has(olderKey) ? olderKey : stopKey(day.id, step);
        const slot = `${day.id}|${stepIndex}`;
        if (entries[key] && !claimed.has(key)) {
          keys.set(slot, key);
          claimed.add(key);
        } else {
          waiting.push({ slot, key, placeId: step?.place?.id || "" });
        }
      });
    });
    waiting.forEach(({ slot, key, placeId }) => {
      const moved = placeId && Object.keys(entries).find((item) => !claimed.has(item) && entries[item].placeId === placeId);
      if (moved) claimed.add(moved);
      keys.set(slot, moved || key);
    });
    return {
      keyFor: (dayId, stepIndex) => keys.get(`${dayId}|${stepIndex}`) || "",
      leftover: Object.keys(entries).filter((key) => !claimed.has(key))
    };
  }

  function summarize(journal) {
    const entries = Object.values(journal?.entries || {});
    return {
      visited: entries.filter((entry) => entry.visitedAt).length,
      notes: entries.filter((entry) => entry.note?.trim()).length,
      photos: entries.reduce((sum, entry) => sum + (entry.photos?.length || 0), 0)
    };
  }

  // Reads stored trips directly, so it cleans them first: a damaged entry must not stop a trip being deleted.
  const photoIds = (journal) => Object.values(normalize(journal).entries).flatMap((entry) => entry.photos.map((photo) => photo.id));

  // Two trips can point at the same photo (a backup restored next to the original), so a photo is only
  // removable once no remaining journal uses it.
  function unusedPhotoIds(removedIds, remainingJournals) {
    const used = new Set((remainingJournals || []).flatMap(photoIds));
    return [...new Set(removedIds)].filter((id) => !used.has(id));
  }

  function fitWithin(width, height, longest) {
    const scale = Math.min(1, longest / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  }

  // ---- Everything below needs a browser. ----

  const DATABASE = "hb-journal";
  const STORE = "photos";
  const LONGEST_SIDE = 1600;
  let databasePromise = null;
  const urls = new Map();

  function openPhotoStore() {
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
      const request = root.indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Photo storage is busy in another tab."));
    });
    databasePromise.catch(() => { databasePromise = null; });
    return databasePromise;
  }

  async function withStore(mode, run) {
    const database = await openPhotoStore();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async function shrink(file) {
    let bitmap;
    try {
      bitmap = await root.createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      throw new Error(`${file.name || "That file"} can't be read as a photo in this browser. Try a JPEG or PNG.`);
    }
    try {
      const size = fitWithin(bitmap.width, bitmap.height, LONGEST_SIDE);
      const canvas = document.createElement("canvas");
      Object.assign(canvas, size);
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff"; // JPEG has no transparency.
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
      if (!blob) throw new Error("This browser couldn't prepare the photo.");
      return { blob, ...size };
    } finally {
      bitmap.close?.();
    }
  }

  async function addPhoto(file) {
    const { blob, width, height } = await shrink(file);
    const id = root.HB_TRIP_FORMAT.newId("pho");
    try {
      await withStore("readwrite", (store) => store.put({ id, blob, width, height, addedAt: new Date().toISOString() }));
    } catch (error) {
      throw new Error(error?.name === "QuotaExceededError"
        ? "There isn't enough space left in this browser to save the photo."
        : "This browser couldn't save the photo. Private windows often block photo storage.");
    }
    // Ask the browser not to clear these when space runs low. It may say no; nothing depends on the answer.
    root.navigator?.storage?.persist?.().catch(() => {});
    return { id, width, height };
  }

  // An object URL for the photo, or "" when it isn't on this device (a restored backup, another browser).
  async function photoUrl(id) {
    if (urls.has(id)) return urls.get(id);
    const record = await withStore("readonly", (store) => store.get(id)).catch(() => null);
    if (!record?.blob) return "";
    if (!urls.has(id)) urls.set(id, root.URL.createObjectURL(record.blob));
    return urls.get(id);
  }

  // For printing, which can't wait: only photos already shown on this page.
  const loadedPhotoUrl = (id) => urls.get(id) || "";

  async function deletePhotos(ids) {
    if (!ids.length) return;
    await withStore("readwrite", (store) => {
      ids.forEach((id) => store.delete(id));
    });
    ids.forEach((id) => {
      if (urls.has(id)) root.URL.revokeObjectURL(urls.get(id));
      urls.delete(id);
    });
  }

  root.HB_TRIP_JOURNAL = {
    LIMITS, emptyJournal, dayKey, stopKey, normalize, updateEntry, resolve, summarize,
    photoIds, unusedPhotoIds, fitWithin, addPhoto, photoUrl, loadedPhotoUrl, deletePhotos
  };
})(typeof window !== "undefined" ? window : globalThis);
