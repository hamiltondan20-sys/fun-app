(() => {
const { state: hbState, data: hbData, refs: hbRefs, utils: hbUtils } = window.HB_APP;
const { getCityName, getTripLength, buildTravelerText, getCountryOnlySelection, getCountryGuide, resolveCanonicalDestination, titleCase } = hbUtils;
const { getDayHighlights, getDayNotes, getTimelineTemplates, getConcreteTripTemplates, naturalAreaWording } = window.HB_TRIP_HELPERS;
    const getAreaSet = (city) => window.HB_TRIP_HELPERS.getAreaSet(city).map((area) => naturalAreaWording(area));
    const startWithCapital = (text) => String(text || "").replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
const DRAFT_STORAGE_KEY = "hb-trip-draft-v1";
const PROFILE_STORAGE_KEY = "hb-trip-profile-v1";
const BOOKING_STORAGE_KEY = "hb-trip-booking-v1";
const TRIPS_STORAGE_KEY = "hb-trips-v2";
const PREMIGRATION_STORAGE_KEY = "hb-trip-draft-v1-premigration";
const LOCAL_ACCOUNT_BACKUP_VERSION = 1;
const SYNC_BASE_KEY = "hb-sync-base-v1";
// Account sync is off unless scripts/site-config.js names a Supabase project.
const accountSync = (() => {
  const config = window.HB_SYNC_CONFIG || {};
  const client = config.url && config.publishableKey && window.HB_ACCOUNT_SYNC
    ? window.HB_ACCOUNT_SYNC.createClient({ url: config.url, publishableKey: config.publishableKey, fetch: (...args) => window.fetch(...args), storage: window.localStorage })
    : null;
  return { client, running: false, again: false, timer: 0, applyingRemote: false, lastSyncedAt: 0, message: "", error: "", lastVisibleSync: 0 };
})();

function getGuideSourceReasoning() {
      const context = hbState.guidePlanContext || {};
      if (!context.sourceType) return "";

      if (context.sourceType === "city") {
        return `You started with the ${context.sourceName} guide, so ${context.suggestedBase} stays near the start of the trip.`;
      }

      return `You started with the ${context.sourceName} country guide, with ${context.suggestedBase} as the likely base.`;
    }

function getBlueprintTopPlaces() {
      const details = hbData.cityGuideDetailData[hbState.appState.destination];
      if (details) {
        return [
          ...details.bestAttractions.slice(0, 3).map((item) => ({ type: "Top sight", name: item })),
          ...details.bestRestaurants.slice(0, 2).map((item) => ({ type: "Strong food pick", name: item })),
          ...details.bestUnique.slice(0, 1).map((item) => ({ type: "Something unique", name: item }))
        ];
      }

      return getDayHighlights(getCityName(), getAreaSet(getCityName())).slice(0, 5).map((item) => ({
        type: "Likely highlight",
        name: item
      }));
    }

    function isTripSectionExpanded(sectionKey, fallback = false) {
      const visibility = hbState.tripSectionVisibility || {};
      if (typeof visibility[sectionKey] === "boolean") return visibility[sectionKey];
      return fallback;
    }

    function syncTripSection(sectionKey, options = {}) {
      const panel = document.querySelector(`[data-trip-section="${sectionKey}"]`);
      if (!panel) return;

      const expanded = isTripSectionExpanded(sectionKey, options.fallback ?? false);
      const bodies = panel.querySelectorAll("[data-trip-section-body]");
      const toggle = panel.querySelector("[data-action='toggle-trip-section']");

      panel.classList.toggle("is-expanded", expanded);
      panel.classList.toggle("is-collapsed", !expanded);

      bodies.forEach((body) => {
        body.hidden = !expanded;
      });

      if (toggle) {
        toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
        toggle.innerHTML = `
          <span>${expanded ? (options.expandedLabel || "Hide") : (options.collapsedLabel || "Show")}</span>
          <span class="material-symbols-outlined" aria-hidden="true">${expanded ? "remove" : "add"}</span>
        `;
      }
    }

    // Single source of truth for flight status across readiness, next steps, and booking handoff.
    function getFlightPlanStatus(appState = hbState.appState) {
      const mode = appState.flightMode;
      if (mode === "not-needed") {
        return { mode, booked: false, hasTiming: false, handled: true, status: "No flights needed", copy: "Flights are not needed for this plan, so we can keep the focus on the destination." };
      }
      if (mode === "have-flights") {
        const hasTiming = Boolean(appState.arrivalFlight || appState.departureFlight || appState.flightNumber || appState.flightAirline);
        return hasTiming
          ? { mode, booked: true, hasTiming, handled: true, status: "Flights added", copy: "Your flight details are in the plan, so the first and last days can work around them." }
          : { mode, booked: true, hasTiming, handled: false, status: "Add flight times", copy: "You have flights, but no times yet. Add arrival or departure timing before booking tight first-day plans." };
      }
      if (mode === "need-help") {
        return { mode, booked: false, hasTiming: false, handled: false, status: "Not booked yet", copy: "You asked for help finding flights. Compare options before treating the first and last days as final." };
      }
      return { mode: mode || "", booked: false, hasTiming: false, handled: false, status: "Not provided", copy: "Flight plans have not been added yet." };
    }

    function buildFlightSummary() {
      if (hbState.appState.flightMode === "need-help") return `Need help finding flights • ${hbState.appState.flightPreference}`;
      if (hbState.appState.flightMode === "have-flights") {
        const airline = hbState.appState.flightAirline || "Flights added";
        const flightNumber = hbState.appState.flightNumber ? ` • ${hbState.appState.flightNumber}` : "";
        return `${airline}${flightNumber}`;
      }
      return "No flights needed";
    }

    function buildFlightCard() {
      if (hbState.appState.flightMode === "need-help") {
        return {
          title: "Flight booking help",
          copy: `We will look for ${hbState.appState.flightPreference.toLowerCase()} flight options and balance price with a trip that still feels comfortable.`,
          chips: ["Need help finding flights", hbState.appState.flightPreference, hbState.appState.budget],
          meta: [
            {
              label: "Current setup",
              value: "We are still choosing flights",
              copy: `Priority: ${hbState.appState.flightPreference}.`
            },
            {
              label: "Why this helps",
              value: "A better balance than the lowest fare",
              copy: "Lower fares should not mean long layovers or a harder trip overall."
            }
          ]
        };
      }

      if (hbState.appState.flightMode === "have-flights") {
        const arrival = hbState.appState.arrivalFlight ? new Date(hbState.appState.arrivalFlight).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Arrival time not added yet";
        const departure = hbState.appState.departureFlight ? new Date(hbState.appState.departureFlight).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Departure time not added yet";
        return {
          title: hbState.appState.flightAirline || "Current flights",
          copy: `${hbState.appState.flightNumber ? `${hbState.appState.flightNumber}. ` : ""}Arrive ${arrival}. Leave ${departure}.`,
          chips: ["Flights added", hbState.appState.flightPreference || "Balanced value", hbState.appState.flightNumber || "Flight number optional"],
          meta: [
            {
              label: "Current setup",
              value: hbState.appState.flightNumber || "Flight timing added",
              copy: `${arrival} arrival • ${departure} departure`
            },
            {
              label: "Why this helps",
              value: "Arrival and departure days can stay realistic",
              copy: "The trip can keep your first and last day lighter when travel timing already shapes those windows."
            }
          ]
        };
      }

      return {
        title: "No flights added yet",
        copy: "Flights are not part of this plan yet, so the itinerary will stay focused on the destination.",
        chips: ["No flights needed", hbState.appState.pace, hbState.appState.budget],
        meta: [
          {
            label: "Current setup",
            value: "Flights are not part of this plan yet",
            copy: "For now, we can keep the focus on the destination."
          },
          {
            label: "Why this helps",
            value: "Keep the plan focused",
            copy: "You can build the days now and add travel details later if you need them."
          }
        ]
      };
    }

    function formatDateTime(input) {
      const value = new Date(input);
      if (Number.isNaN(value.getTime())) return "";
      return value.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit"
      });
    }

    function formatDate(input) {
      const dateOnlyMatch = String(input || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const value = dateOnlyMatch
        ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
        : new Date(input);
      if (Number.isNaN(value.getTime())) return input;
      return value.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }

    function parseLocalDate(input) {
      const dateOnlyMatch = String(input || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return dateOnlyMatch
        ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
        : new Date(input);
    }

    function addLocalDays(input, days) {
      const date = parseLocalDate(input);
      if (Number.isNaN(date.getTime())) return date;
      date.setDate(date.getDate() + days);
      return date;
    }

    // Calendar date (YYYY-MM-DD) of the trip's Nth day, or "" when dates are not set.
    function getTripDayIsoDate(index) {
      const date = addLocalDays(hbState.appState.startDate, index);
      if (Number.isNaN(date.getTime())) return "";
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    }

    function escapeHtml(value) {
      return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function humanizeTripCopy(value) {
      return String(value ?? "")
        .replace(/\bnearby follow-through\b/gi, "nearby stop")
        .replace(/\bfollow-through stop\b/gi, "nearby stop")
        .replace(/\bfollow-through\b/gi, "nearby stop")
        .replace(/\bfollow through\b/gi, "nearby stop")
        .replace(/\bcontinuation\b/gi, "nearby stop")
        .replace(/\banchor the day\b/gi, "center the day")
        .replace(/\ban anchored\b/gi, "a centered")
        .replace(/\banchors\b/gi, "main stops")
        .replace(/\ban anchor\b/gi, "a main focus")
        .replace(/\bthe anchor\b/gi, "the main focus")
        .replace(/\banchor\b/gi, "main focus")
        .replace(/\bprotected first day\b/gi, "first day kept clear")
        .replace(/\bprotected downtime\b/gi, "downtime kept open")
        .replace(/\bprotected energy\b/gi, "energy kept in reserve")
        .replace(/\bprotected day\b/gi, "day set aside")
        .replace(/\bprotected\b/gi, "kept clear")
        .replace(/\bprotect\b/gi, "keep")
        .replace(/\bmeaningful\b/gi, "worthwhile")
        .replace(/\bplanner\b/gi, "trip plan")
        .replace(/\bsignals\b/gi, "details");
    }

    function escapeTripText(value) {
      return escapeHtml(humanizeTripCopy(value));
    }

    function renderTripTravelAlert() {
      const alert = document.getElementById("trip-travel-alert");
      if (!alert) return;
      const destination = resolveCanonicalDestination(hbState.appState.destination || "").trim();
      const country = destination.includes(",") ? destination.split(",").slice(-1)[0].trim() : destination;
      if (!country || !hbData.travelGuidelineCountries?.includes(country)) {
        alert.classList.add("hidden");
        alert.innerHTML = "";
        return;
      }

      alert.classList.remove("hidden");
      alert.innerHTML = `
        <div class="flex flex-col gap-3 rounded-[18px] bg-warm px-3 py-3 ring-1 ring-warm-line sm:flex-row sm:items-center sm:justify-between">
          <p class="flex items-start gap-2 text-sm leading-6 text-ink"><span class="material-symbols-outlined mt-0.5 text-primary" aria-hidden="true">warning</span><span>Safety, entry rules, and access can change. Check official guidance before you book or travel.</span></p>
          <a class="inline-flex min-h-10 shrink-0 items-center justify-center rounded-full bg-primary px-4 py-2 text-center text-sm font-semibold text-white transition hover:brightness-95" href="${hbData.travelGuidelinesUrl}" target="_blank" rel="noreferrer noopener">Check the Most Recent Travel Guidelines</a>
        </div>
      `;
    }

    function getDestinationGuideDetails() {
      const detailMap = hbData.cityGuideDetailData || {};
      const destination = hbState.appState.destination;
      const verdict = window.HB_COVERAGE?.resolveDestination?.(destination);
      if (verdict?.kind === "ambiguous") return null;
      if (detailMap[destination]) return detailMap[destination];

      const city = getCityName();
      const directKey = Object.keys(detailMap).find((key) => key === city || key.startsWith(`${city},`));
      return directKey ? detailMap[directKey] : null;
    }

    function getDestinationGuideEntry() {
      const destination = hbState.appState.destination;
      const city = getCityName();
      const verdict = window.HB_COVERAGE?.resolveDestination?.(destination);
      if (verdict?.kind === "ambiguous") return null;
      return (hbData.cityGuideData || []).find((item) => (
        item.city === destination
        || item.city === city
        || item.city?.startsWith(`${city},`)
        || item.title === city
      )) || null;
    }

    function getDestinationStoryData() {
      const city = getCityName();
      const guide = getDestinationGuideEntry();
      const details = getDestinationGuideDetails();
      const context = hbState.guidePlanContext || {};
      const uniqueItems = (...groups) => [...new Set(groups.flatMap((group) => Array.isArray(group) ? group : []).filter(Boolean))];
      const preferenceText = [
        formatTripStyles(),
        hbState.appState.memory,
        hbState.appState.budget,
        hbState.appState.children > 0 ? "family" : "",
        hbState.appState.mustHaves
      ].join(" ").toLowerCase();
      const foodItems = uniqueItems(
        details?.bestDinner,
        details?.bestRestaurants,
        details?.bestLunch
      );
      const preferenceAttractions = preferenceText.includes("family") || preferenceText.includes("kids")
        ? details?.bestKids
        : preferenceText.includes("romantic") || preferenceText.includes("couples")
          ? details?.bestCouples
          : preferenceText.includes("solo")
            ? details?.bestSolo
            : preferenceText.includes("luxury") || hbState.appState.budget === "Premium"
              ? details?.bestLuxury
              : preferenceText.includes("budget") || hbState.appState.budget === "Budget"
                ? details?.bestBudget
              : preferenceText.includes("adventurous") || preferenceText.includes("unique")
                  ? details?.bestUnique
                  : preferenceText.includes("food")
                    ? foodItems
                  : details?.bestFirstTimers;
      const attractions = uniqueItems(
        preferenceAttractions,
        details?.bestFirstTimers,
        details?.bestAttractions,
        guide?.highlights
      );
      const food = foodItems;
      const anchor = attractions[0] || `the highlights of ${city}`;
      const addOn = attractions[1] || food[0] || `a neighborhood worth wandering`;
      const breathingArea = getAreaSet(city)[0] || "a nearby neighborhood";
      const breathingRoom = `time to wander through ${breathingArea}`;
      const style = String(formatTripStyles() || "personal").replace(/\s*\+\s*/g, " and ").toLowerCase();
      const pace = String(hbState.appState.pace || "Balanced").toLowerCase();
      const styleArticle = /^[aeiou]/i.test(style) ? "an" : "a";
      const sourceName = context.sourceType && context.sourceName
        ? `${context.sourceName} guide`
        : guide?.title
          ? `${guide.title} guide`
          : `${city} destination guide`;
      const guideMustHave = context.signals?.mustHaves
        ? ` The guide also points you toward ${context.signals.mustHaves}.`
        : "";

      return {
        city,
        anchor,
        addOn,
        breathingRoom,
        style,
        pace,
        sourceName,
        buildKicker: `Best match for your ${style} trip`,
        buildTitle: `Start with ${anchor}.`,
        buildCopy: `Start with ${anchor}. If you want to add one more thing, try ${addOn} without packing too much into the day.`,
        buildPoints: [`Best match: ${anchor}`, `Worth adding: ${addOn}`, `${titleCase(pace)} pace`],
        blueprintKicker: `Best match for your trip`,
        blueprintTitle: `Start with ${anchor}. If you want to add one more thing, try ${addOn}.`,
        blueprintCopy: `We are putting ${anchor} first and keeping the rest of the day open for ${breathingRoom}, so it does not feel rushed.${guideMustHave}`,
        blueprintQuote: `From the ${sourceName}`,
        tripKicker: `Best match for your trip`,
        tripTitle: `${anchor}, then ${addOn} if you are up for it.`,
        tripPoints: [
          { icon: "star", text: `Best match: ${anchor}` },
          { icon: "add_location_alt", text: `Worth adding: ${addOn}` },
          { icon: "schedule", text: "Leave time to wander" }
        ]
      };
    }

    function renderDestinationStoryBands() {
      const story = getDestinationStoryData();
      const textMap = {
        "build-planning-note-kicker": story.buildKicker,
        "build-planning-note-title": story.buildTitle,
        "build-planning-note-copy": story.buildCopy,
        "blueprint-story-kicker": story.blueprintKicker,
        "blueprint-story-title": story.blueprintTitle,
        "blueprint-story-copy": story.blueprintCopy,
        "blueprint-story-quote": story.blueprintQuote,
        "trip-perspective-kicker": story.tripKicker,
        "trip-perspective-title": story.tripTitle
      };

      Object.entries(textMap).forEach(([id, value]) => {
        const element = document.getElementById(id);
        if (element) element.textContent = humanizeTripCopy(value);
      });

      const buildPoints = document.getElementById("build-planning-note-points");
      if (buildPoints) {
        buildPoints.innerHTML = story.buildPoints.map((item) => `<span>${escapeTripText(item)}</span>`).join("");
      }

      const tripPoints = document.getElementById("trip-perspective-points");
      if (tripPoints) {
        tripPoints.innerHTML = story.tripPoints.map((item) => `
          <span><span class="material-symbols-outlined" aria-hidden="true">${escapeHtml(item.icon)}</span>${escapeTripText(item.text)}</span>
        `).join("");
      }

      const mustHaveLead = String(hbState.appState.mustHaves || "")
        .split(/[,.]/)[0]
        .trim();
      const normalizedMustHaveLead = mustHaveLead
        .replace(/^The\b/, "the")
        .replace(/^A\b/, "a")
        .replace(/^An\b/, "an");
      const fitLead = normalizedMustHaveLead && (/^(?:the|a|an)\s+/i.test(normalizedMustHaveLead)
        || /^(?:[A-Z][a-z]+\s+){1,}[A-Z][a-z]+$/.test(normalizedMustHaveLead))
        ? normalizedMustHaveLead
        : normalizedMustHaveLead.charAt(0).toLowerCase() + normalizedMustHaveLead.slice(1);
      const fitCopy = mustHaveLead
        ? `You get ${fitLead}, with a ${story.pace} pace that keeps the day enjoyable.`
        : `It suits your ${story.style} style and ${story.pace} pace, with time to enjoy the day.`;
      const styleArticle = /^[aeiou]/i.test(story.style) ? "an" : "a";
      const styleDisplay = formatTripStyles();
      const sourceTag = hbState.guidePlanContext?.sourceType || getDestinationGuideEntry() || getDestinationGuideDetails()
        ? "From the guide"
        : "Personalized";
      const summaryMarkup = `
        <div class="match-summary-head">
          <div>
            <p class="text-xs font-semibold uppercase tracking-[0.16em] text-primary">A few good ideas to start with</p>
            <h4 class="mt-1 font-display text-xl font-bold">Your best starting points</h4>
          </div>
          <span class="rounded-full bg-blue-soft px-3 py-1 text-xs font-semibold text-secondary">${escapeHtml(sourceTag)}</span>
        </div>
        <div class="match-summary-grid">
          <article class="match-summary-card is-primary">
            <p class="match-summary-card-label">Best match for your trip</p>
            <p class="match-summary-card-value">${escapeHtml(story.anchor)}</p>
            <p class="match-summary-card-copy">A great fit for ${escapeHtml(styleArticle)} ${escapeHtml(story.style)} trip to ${escapeHtml(story.city)}.</p>
          </article>
          <article class="match-summary-card">
            <p class="match-summary-card-label">Worth adding</p>
            <p class="match-summary-card-value">${escapeHtml(story.addOn)}</p>
            <p class="match-summary-card-copy">A good follow-up if you want to do a little more.</p>
          </article>
          <article class="match-summary-card">
            <p class="match-summary-card-label">Why this fits you</p>
            <p class="match-summary-card-value">${escapeHtml(styleDisplay)} + ${escapeHtml(titleCase(story.pace))}</p>
            <p class="match-summary-card-copy">${escapeHtml(fitCopy)}</p>
          </article>
        </div>
      `;

      ["blueprint-match-summary", "trip-match-summary"].forEach((id) => {
        const summary = document.getElementById(id);
        if (summary) summary.innerHTML = summaryMarkup;
      });
    }

    function joinGuideItems(items, fallback) {
      const list = Array.isArray(items) ? items.filter(Boolean) : [];
      if (!list.length) return fallback;
      if (list.length === 1) return list[0];
      return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
    }

    function buildDestinationGuideSourceName() {
      const context = hbState.guidePlanContext || {};
      if (context.sourceType === "city" && context.sourceName) return `${context.sourceName} city guide`;
      if (context.sourceType === "country" && context.sourceName) return `${context.sourceName} country guide`;
      const guide = getDestinationGuideEntry();
      return guide ? `${guide.title} city guide` : `${getCityName()} destination guide`;
    }

    function getTripPlanningToolkit() {
      const guide = getDestinationGuideEntry();
      const customToolkit = hbData.cityPlanningToolkitData?.[hbState.appState.destination] || (guide ? hbData.cityPlanningToolkitData?.[guide.city] : null);
      if (customToolkit?.length) return customToolkit;
      const city = getCityName();
      return [
        {
          label: "Where to stay",
          value: "Base near the strongest trip area",
          copy: `Choose a place to stay that fits the way you want to spend your days in ${city}, not just the lowest price or a generic central label.`
        },
        {
          label: "Getting around",
          value: "Group the day by area",
          copy: guide?.tip || `${city} usually feels smoother when each day has one clear area instead of scattered stops.`
        },
        {
          label: "Book early",
          value: joinGuideItems(guide?.highlights?.slice(0, 2), "the moments that matter most"),
          copy: "Protect the attractions, meals, or experiences that would change the trip if they were missed."
        }
      ];
    }

    function buildTripDestinationDepthCards() {
      const guide = getDestinationGuideEntry();
      const details = getDestinationGuideDetails();
      if (!guide && !details) return [];

      const toolkit = getTripPlanningToolkit();
      const routeToolkit = toolkit.find((item) => /getting|around/i.test(item.label));
      const stayToolkit = toolkit.find((item) => /stay/i.test(item.label));
      const bookToolkit = toolkit.find((item) => /book/i.test(item.label));
      const guideSource = buildDestinationGuideSourceName();
      const guideHighlights = guide?.highlights || [];
      const protectedPicks = joinGuideItems((details?.bestFirstTimers || details?.bestAttractions || guideHighlights).slice(0, 2), guideHighlights[0] || getCityName());
      const foodPicks = joinGuideItems((details?.bestDinner || details?.bestRestaurants || details?.bestLunch || []).slice(0, 2), "one good local meal");
      const dayAreas = joinGuideItems((hbState.currentTrip?.days || []).map((day) => day.area).filter(Boolean).slice(0, 3), stayToolkit?.value || getCityName());

      return [
        {
          icon: "menu_book",
          label: "Guide source",
          value: `From the ${guideSource}`,
          copy: hasResearchedDays()
            ? `Researched days use checked places and are ordered around their opening days. An Easygoing pace frees the evening on the fullest days; budget does not change them yet. Must-haves are matched to them or listed as not scheduled.`
            : `The itinerary starts with guide recommendations, then adjusts them to your dates, pace, budget, and must-haves.`,
          chips: ["Guide picks", hbState.appState.pace, formatTripStyles()]
        },
        {
          icon: "route",
          label: "How the route fits",
          value: dayAreas,
          copy: routeToolkit?.copy || guide?.tip || `The trip keeps each day centered around one strong part of ${getCityName()} so the route feels easier to follow.`,
          chips: ["Area-based days", "Less backtracking", hbState.appState.spontaneity]
        },
        {
          icon: "star",
          label: "Top priorities",
          value: protectedPicks,
          copy: `These guide recommendations stay visible before we add lower-priority extras.`,
          chips: (details?.bestAttractions || guideHighlights).slice(0, 3)
        },
        {
          icon: "restaurant",
          label: "Food and reservations",
          value: foodPicks,
          copy: bookToolkit?.copy || `Meals help shape the day, so ${foodPicks} can anchor the plan instead of filling a gap.`,
          chips: (details?.bestDinner || details?.bestRestaurants || []).slice(0, 3)
        }
      ];
    }

    function uniqueGuidePlaces(...groups) {
      const seen = new Set();
      return groups.flat().filter((item) => {
        const key = String(item || "").trim();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    function getDaySearchText(day) {
      return [
        day.title,
        day.area,
        day.highlight,
        day.rationale,
        day.weather,
        day.item?.title,
        day.item?.body,
        day.item?.fit,
        ...(day.item?.timeline || []).flatMap((step) => [step.title, step.copy])
      ].join(" ").toLowerCase();
    }

    function pickGuidePlace(day, groups, index, fallback) {
      const candidates = uniqueGuidePlaces(...groups);
      if (!candidates.length) return fallback;

      const dayText = getDaySearchText(day);
      const exactMatch = candidates.find((item) => dayText.includes(String(item).toLowerCase()));
      return exactMatch || candidates[index % candidates.length] || fallback;
    }

    function trimPlanningText(value, maxLength = 96) {
      const text = String(value || "").replace(/\s+/g, " ").trim();
      if (!text) return "";
      if (text.length <= maxLength) return text;
      return `${text.slice(0, maxLength - 1).trim()}...`;
    }

    function cleanPlanningAnchor(value) {
      return String(value || "")
        .replace(/\s+/g, " ")
        .replace(/^[,\s]+|[.;,\s]+$/g, "")
        .replace(/^and\s+/i, "")
        .trim();
    }

    function getPlanningAnchorKey(value) {
      return cleanPlanningAnchor(value)
        .toLowerCase()
        .replace(/^(a|an|the)\s+/i, "")
        .replace(/[^a-z0-9]+/g, "");
    }

    function splitPlanningAnchors(value) {
      return String(value || "")
        .split(",")
        .map(cleanPlanningAnchor)
        .filter(Boolean);
    }

    function getGuideSignalAnchors() {
      const signals = hbState.guidePlanContext?.signals || {};
      if (Array.isArray(signals.mustHaveItems) && signals.mustHaveItems.length) {
        return signals.mustHaveItems.map(cleanPlanningAnchor).filter(Boolean);
      }
      return splitPlanningAnchors(signals.mustHaves);
    }

    function getGuideAnchorCatalog() {
      const details = getDestinationGuideDetails();
      if (!details) return [];
      const groups = [
        { items: details.bestDinner || [], type: "food" },
        { items: details.bestRestaurants || [], type: "food" },
        { items: details.bestLunch || [], type: "food" },
        { items: details.bestBreakfast || [], type: "food" },
        { items: details.bestBakeries || [], type: "food" },
        { items: details.bestCoffee || [], type: "food" },
        { items: details.bestFirstTimers || [], type: "sight" },
        { items: details.bestAttractions || [], type: "sight" },
        { items: details.bestUnique || [], type: "unique" },
        { items: details.bestBudget || [], type: "easy" },
        { items: details.bestCouples || [], type: "atmosphere" },
        { items: details.bestKids || [], type: "easy" },
        { items: details.bestSolo || [], type: "unique" }
      ];

      return groups.flatMap((group) => group.items.map((item) => ({
        label: cleanPlanningAnchor(item),
        key: getPlanningAnchorKey(item),
        type: group.type
      }))).filter((item) => item.label && item.key);
    }

    // Display form of a must-have: "the Eiffel Tower" -> "Eiffel Tower", "a slower final day" -> "Slower final day".
    function formatAnchorLabel(value) {
      const text = cleanPlanningAnchor(value).replace(/^(the|a|an)\s+/i, "");
      return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : "";
    }

    // Mid-sentence form: "One memorable dinner" -> "one memorable dinner", proper names like "Eiffel Tower" unchanged.
    function formatInlineAnchorLabel(label) {
      const text = String(label || "");
      return /^\S+\s+[a-z]/.test(text) ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
    }

    function classifyPlanningAnchor(anchor, guideKeys, catalog) {
      const label = formatAnchorLabel(anchor);
      const key = getPlanningAnchorKey(label);
      const catalogMatch = catalog.find((item) => item.key === key || item.key.includes(key) || key.includes(item.key));
      const text = label.toLowerCase();
      let type = catalogMatch?.type || "general";

      if (/dinner|lunch|breakfast|restaurant|meal|food|bakery|coffee|cafe|market/.test(text)) type = "food";
      if (/tower|museum|gallery|palace|temple|cathedral|landmark|sight|garden|bridge/.test(text)) type = "sight";
      if (/slower|slow|relax|beach|easy|final day|free time|downtime/.test(text)) type = "rest";
      if (/unique|hidden|local|neighborhood|viewpoint|market|wander/.test(text)) type = type === "general" ? "unique" : type;

      return {
        label,
        key,
        type,
        source: guideKeys.has(key) || Boolean(catalogMatch) ? "guide" : "traveler"
      };
    }

    function getProtectedMustHaveAnchors() {
      const enteredAnchors = splitPlanningAnchors(hbState.appState.mustHaves);
      if (!enteredAnchors.length) return [];

      const guideKeys = new Set(getGuideSignalAnchors().map(getPlanningAnchorKey).filter(Boolean));
      const catalog = getGuideAnchorCatalog();
      const seen = new Set();

      return enteredAnchors
        .map((anchor) => classifyPlanningAnchor(anchor, guideKeys, catalog))
        .filter((anchor) => {
          if (!anchor.label || !anchor.key || seen.has(anchor.key)) return false;
          seen.add(anchor.key);
          return true;
        });
    }


    // Fallback for drafts saved before trip-level scheduling: only anchors this day's stops actually contain.
    function buildDayProtectedAnchorMatches(day) {
      const anchors = getProtectedMustHaveAnchors();
      if (!anchors.length) return [];
      const steps = day.item?.timeline || [];
      return anchors.flatMap((anchor) => {
        const step = steps.find((item) => anchor.key && getPlanningAnchorKey(item?.title || "").includes(anchor.key));
        return step ? [{ ...anchor, scheduled: true, stepTitle: step.title, stepTime: step.time }] : [];
      }).slice(0, 2);
    }

    function getDayProtectedAnchors(day, index, totalDays) {
      // Anchors not marked as scheduled come from the old per-day guessing, so re-derive them.
      if (Array.isArray(day.protectedAnchors) && day.protectedAnchors.every((anchor) => anchor?.scheduled)) {
        return day.protectedAnchors;
      }
      return buildDayProtectedAnchorMatches(day, index, totalDays);
    }

    function getAnchorTypeLabel(type) {
      const labels = {
          food: "Food pick",
          sight: "Sight pick",
          rest: "Pace pick",
        unique: "Local texture",
        easy: "Easy win",
        atmosphere: "Trip vibe",
        general: "Must-have"
      };
      return labels[type] || "Must-have";
    }

    function getAnchorTypeIcon(type) {
      const icons = {
        food: "restaurant",
        sight: "account_balance",
        rest: "self_improvement",
        unique: "explore",
        easy: "check_circle",
        atmosphere: "palette",
        general: "push_pin"
      };
      return icons[type] || "push_pin";
    }

    function findAnchorTimelineStep(day, anchor) {
      const steps = day.item?.timeline || [];
      const anchorKey = getPlanningAnchorKey(anchor?.label || "");
      if (!anchorKey) return null;
      return steps.find((step) => {
        const stepKey = getPlanningAnchorKey(`${step?.title || ""} ${step?.copy || ""}`);
        return stepKey.includes(anchorKey) || anchorKey.includes(stepKey);
      }) || null;
    }

    function buildProtectedAnchorReason(day, anchor) {
      const step = anchor.stepTitle
        ? (day.item?.timeline || []).find((item) => item.title === anchor.stepTitle) || { title: anchor.stepTitle, time: anchor.stepTime }
        : (anchor.scheduled ? null : findAnchorTimelineStep(day, anchor));
      const label = formatInlineAnchorLabel(anchor.label) || "this must-have";

      if (step) {
        return `${step.time ? `Scheduled at ${step.time}` : "Scheduled"} as ${step.title}, so ${label} is part of the plan instead of buried in notes.`;
      }

      if (anchor.type === "rest") {
        return `Kept as a pacing priority, so this day leaves room to slow down instead of filling every open hour.`;
      }

      return `Included in ${day.dayLabel || "this day"}.`;
    }

    function renderDayGuideMustHaveCards(day, index, totalDays) {
      const anchors = getDayProtectedAnchors(day, index, totalDays);
      if (!anchors.length) return "";
      const guideCount = anchors.filter((anchor) => anchor.source === "guide").length;
      const heading = guideCount ? "Guide-applied must-haves" : "Must-haves inside this day";
      const copy = guideCount
        ? `These came from the destination guide and your preferences, and they are included in ${day.dayLabel}.`
        : `These came from your must-haves, and they keep ${day.dayLabel} focused.`;

      return `
        <div class="trip-day-anchor-logic mt-3">
          <div class="trip-day-anchor-logic-head">
            <div>
              <p class="trip-day-anchor-logic-label">${escapeHtml(heading)}</p>
              <p class="trip-day-anchor-logic-copy">${escapeHtml(copy)}</p>
            </div>
            <span class="trip-day-anchor-count">${anchors.length} included</span>
          </div>
          <div class="trip-day-anchor-grid">
            ${anchors.map((anchor) => `
              <div class="trip-day-anchor-card">
                <span class="material-symbols-outlined trip-day-anchor-icon" aria-hidden="true">${escapeHtml(getAnchorTypeIcon(anchor.type))}</span>
                <div>
                  <p class="trip-day-anchor-kicker">${anchor.source === "guide" ? "Guide-applied" : "Traveler must-have"} - ${escapeHtml(getAnchorTypeLabel(anchor.type))}</p>
                  <p class="trip-day-anchor-title">${escapeHtml(anchor.label)}</p>
                  <p class="trip-day-anchor-reason">${escapeHtml(buildProtectedAnchorReason(day, anchor, index, totalDays))}</p>
                </div>
              </div>
            `).join("")}
          </div>
        </div>
      `;
    }

    function renderDayProtectedAnchorStrip(day, index, totalDays) {
      const anchors = getDayProtectedAnchors(day, index, totalDays);
      if (!anchors.length) return "";
      const guideBacked = anchors.some((anchor) => anchor.source === "guide");
      const source = guideBacked ? `From ${buildDestinationGuideSourceName()}` : "From your must-haves";
      const label = guideBacked ? "Guide-applied must-haves" : "From your must-haves";

      return `
        <div class="trip-day-protected-strip mt-3">
          <div>
            <p class="trip-day-protected-label">
              <span class="material-symbols-outlined" aria-hidden="true">push_pin</span>
              ${escapeHtml(label)}
            </p>
            <p class="trip-day-protected-copy">${escapeHtml(source)}. Scheduled in ${escapeHtml(day.dayLabel || "this day")}: ${escapeHtml(joinGuideItems(anchors.map((anchor) => formatInlineAnchorLabel(anchor.label)), "your priority moments"))}.</p>
          </div>
          <div class="trip-day-protected-chips">
            ${anchors.map((anchor) => `
              <span>${anchor.source === "guide" ? "Guide: " : ""}${escapeHtml(anchor.label)}</span>
            `).join("")}
          </div>
        </div>
      `;
    }

    // A step only carries a must-have badge when that anchor was scheduled on this exact step.
    function getTimelineProtectedAnchors(step, day, dayAnchors) {
      if (!dayAnchors.length || !step?.title) return [];
      const stepKey = getPlanningAnchorKey(step.title);
      return dayAnchors.filter((anchor) => (anchor.scheduled
        ? anchor.stepTitle === step.title
        : Boolean(anchor.key) && stepKey.includes(anchor.key))).slice(0, 2);
    }

    function renderTimelineAnchorBadges(step, day, index, totalDays, stepIndex) {
      const dayAnchors = getDayProtectedAnchors(day, index, totalDays);
      const stepAnchors = getTimelineProtectedAnchors(step, day, dayAnchors, stepIndex);
      if (!stepAnchors.length) return "";

      return `
        <div class="timeline-anchor-badges">
          ${stepAnchors.map((anchor) => `
            <span>
              <span class="material-symbols-outlined" aria-hidden="true">push_pin</span>
              ${anchor.source === "guide" ? "Guide pick" : "Must-have"}: ${escapeHtml(anchor.label)}
            </span>
          `).join("")}
        </div>
      `;
    }

    function getProtectedAnchorSummary(day, index = 0, totalDays = hbState.currentTrip?.days?.length || 1) {
      const anchors = getDayProtectedAnchors(day, index, totalDays);
      return joinGuideItems(anchors.map((anchor) => anchor.label), "your must-haves");
    }

    function renderDayQualityControls(day, index, totalDays) {
      const adjustment = day.qualityAdjustment || null;
      const choices = [
        ["too-full", "remove_circle", "Too full"],
        ["too-light", "add_circle", "Too light"],
        ["wrong-area", "near_me", "Wrong area"],
        ["keep-this", "check_circle", "Keep this"]
      ];

      return `
        <div class="trip-day-quality mt-3">
          <div class="trip-day-quality-head">
            <div>
              <p class="trip-day-quality-label">Quick feedback</p>
              <p class="trip-day-quality-copy">Adjust the day while keeping your must-haves in view.</p>
            </div>
            <div class="trip-day-quality-actions" role="group" aria-label="Adjust ${escapeHtml(day.dayLabel)}">
              ${choices.map(([value, icon, label]) => `
                <button class="trip-day-quality-button ${adjustment?.feedback === value ? "is-active" : ""}" data-action="adjust-day-quality" data-day-id="${escapeHtml(day.id)}" data-feedback="${value}" type="button">
                  <span class="material-symbols-outlined" aria-hidden="true">${icon}</span>
                  <span>${label}</span>
                </button>
              `).join("")}
            </div>
          </div>
          ${adjustment ? `
            <div class="trip-day-adjustment-note">
              <span class="material-symbols-outlined" aria-hidden="true">${escapeHtml(adjustment.icon || "auto_fix_high")}</span>
              <div>
                <p class="trip-day-adjustment-title">${escapeHtml(adjustment.title)}</p>
                <p class="trip-day-adjustment-copy">${escapeHtml(adjustment.copy)}</p>
              </div>
            </div>
          ` : ""}
        </div>
      `;
    }

    // Only days whose stops matched a known area can claim to stay "in" that area.
    function getConfirmedDayArea(day) {
      return day.areaConfirmed === false ? "" : (day.area || "");
    }

    function buildDayOrderNote(day, index, totalDays) {
      // A researched day can explain its own route when the stops' distances would mislead
      // (e.g. a cable car that is not in timetable data).
      if (day.orderNote) return day.orderNote;
      const firstStop = day.item?.timeline?.[0]?.title || day.highlight || day.area;
      // Name the last real stop, not a free-time block like "Pack and travel".
      const namedStops = (day.item?.timeline || []).filter((step) => step.kind !== "flexible");
      const lastStop = namedStops[namedStops.length - 1]?.title || day.highlight || day.area;
      const area = getConfirmedDayArea(day);

      if (index === 0) {
        return area
          ? `Starts with ${firstStop} and keeps the day rooted in ${area}, so the trip feels active without becoming a cross-city sprint.`
          : `Starts with ${firstStop}, so the trip feels underway early without packing the first day.`;
      }

      if (index === totalDays - 1) {
        return `Ends with ${lastStop} and keeps the close lighter, so packing, checkout, or a slower final meal do not get squeezed.`;
      }

      // When stops are registered places, describe the route from their real distances.
      // Days with guide places: compare every pair of stops, since open time can sit between two of them.
      // A stop with no location could be anywhere, so then nothing is said about the whole day.
      const isGuideDay = namedStops.some((step) => window.HB_GUIDE_PLACES?.isGuideStop(step));
      const spreadKm = isGuideDay ? window.HB_GUIDE_PLACES.spreadKm(namedStops) : null;
      if (spreadKm !== null) {
        return spreadKm < 2.5
          ? `All named stops are within about ${spreadKm} km of each other, so most of the day can be on foot.`
          : `The farthest stops are about ${spreadKm} km apart in a straight line, so plan some public transport or a taxi.`;
      }
      const longestMove = isGuideDay ? null : (day.item?.timeline || [])
        .filter((step) => step.travelFromPrevious?.distanceKm != null)
        .sort((left, right) => right.travelFromPrevious.distanceKm - left.travelFromPrevious.distanceKm)[0];
      if (longestMove) {
        const travel = longestMove.travelFromPrevious;
        if (travel.basis === "routed") {
          return `The longest move is to ${longestMove.title}: about ${travel.minutes} min ${travel.mode === "walk" ? "on foot" : "by public transport"} (${travel.summary}).`;
        }
        if (travel.distanceKm >= 2) {
          return `The longest move is about ${travel.distanceKm} km (straight line) to ${longestMove.title}; plan public transport or a taxi. Its travel time is not calculated.`;
        }
        return `All scheduled stops are within about ${travel.distanceKm} km of each other, so most of the day can be on foot.`;
      }

      if (!area) {
        return `This day moves between a few parts of ${getCityName()}, so check travel time between stops before locking in reservations.`;
      }

      if (hbState.appState.pace === "Packed") {
        return `This day can carry more movement because the main stops stay connected around ${area} instead of scattering the route.`;
      }

      if (hbState.appState.memory === "Relaxing" || hbState.appState.styles.includes("Relaxing")) {
        return `The plan keeps the stronger stops close together, leaving enough room for slower meals and unplanned time in ${area}.`;
      }

      if (hbState.appState.memory === "Adventurous" || hbState.appState.styles.includes("Adventurous")) {
        return `This is a good discovery day: one clear highlight, then enough nearby texture to make ${area} feel explored.`;
      }

      return `The day has one clear highlight and nearby follow-through, so it feels planned without turning into a checklist.`;
    }

    // The restaurant a day actually schedules: its dinner stop first, then lunch, then a guide pick named in the day.
    function getDayMealVenue(day) {
      const steps = day.item?.timeline || day.timeline || [];
      for (const pattern of [/^(?:evening reservation|dinner)\s+at\s+(.+)$/i, /^lunch\s+at\s+(.+)$/i]) {
        const step = steps.find((item) => pattern.test(String(item?.title || "").trim()));
        if (step) return String(step.title).trim().match(pattern)[1].trim();
      }
      return "";
    }

    function pickGuidePlaceInDay(day, groups) {
      const dayText = getDaySearchText(day);
      return uniqueGuidePlaces(...groups).find((item) => dayText.includes(String(item).toLowerCase())) || "";
    }

    function buildDayBookingNote(day, index, totalDays) {
      const details = getDestinationGuideDetails();
      const restaurant = getDayMealVenue(day)
        || (details ? pickGuidePlaceInDay(day, [details.bestDinner, details.bestRestaurants, details.bestLunch]) : "");
      const attraction = (details ? pickGuidePlaceInDay(day, [details.bestFirstTimers, details.bestAttractions, details.bestUnique]) : "")
        || day.highlight;
      const dayText = getDaySearchText(day);
      const foodFocused = hbState.appState.foodImportance === "Food is a focus" || hbState.appState.memory === "Food-focused" || hbState.appState.styles.includes("Foodie");
      const looksMealLed = /dinner|lunch|breakfast|restaurant|reservation|food|market|bakery|coffee|cafe/.test(dayText);
      const looksTicketed = /museum|tower|palace|garden|bridge|view|cruise|show|tour|temple|colosseum|forum|acropolis|sagrada|louvre|vatican|gallery/.test(dayText);

      if (restaurant && (foodFocused || looksMealLed)) {
        return `Reserve ${restaurant} if you want to, then leave enough time for the meal before adding extra stops.`;
      }

      if (day.templateSlot >= 5) {
        return `Nothing here needs booking yet; keep the day open for whatever you want more of.`;
      }

      if (looksTicketed) {
        return `Check timing for ${attraction}; a morning or reserved slot usually makes the rest of the day smoother.`;
      }

      if (index === 0) {
        const area = getConfirmedDayArea(day);
        return `Save one reliable first meal${area ? ` near ${area}` : ""}; it keeps the opening day from turning into a last-minute search.`;
      }

      if (index === totalDays - 1) {
        return `Leave checkout or packing time alone first, then keep only one final food, view, or neighborhood stop that feels worth it.`;
      }

      return `If anything needs a booking, make it ${day.highlight}; keep the rest of the day easy to adjust.`;
    }

    function buildDaySwapNote(day, index) {
      const details = getDestinationGuideDetails();
      if (!details) {
        return `If this feels too full, keep the same area and remove the lowest-priority stop rather than changing the whole day.`;
      }

      if (hbState.appState.children > 0 && details.bestKids?.length) {
        const kidPick = pickGuidePlace(day, [details.bestKids], index, details.bestKids[0]);
        return `If the group needs an easier reset, swap in ${kidPick} and keep the rest of the day simple.`;
      }

      if (hbState.appState.budget === "Budget" && details.bestBudget?.length) {
        const budgetPick = pickGuidePlace(day, [details.bestBudget], index, details.bestBudget[0]);
        return `For a lower-cost version, use ${budgetPick} and save the splurge for the stop that matters most.`;
      }

      if (hbState.appState.pace === "Easygoing" || hbState.appState.memory === "Relaxing") {
        return `For a calmer version, skip the extra follow-through stop and keep more open time around the meal or walk.`;
      }

      if (hbState.appState.memory === "Adventurous" || hbState.appState.styles.includes("Adventurous")) {
        const uniquePick = pickGuidePlace(day, [details.bestUnique, details.bestSolo], index, details.bestUnique?.[0] || day.highlight);
        return `For more discovery, ${uniquePick} is an optional swap from the guide; check how far it is from the day's other stops first.`;
      }

      const flexiblePick = pickGuidePlace(day, [details.bestUnique, details.bestBudget, details.bestSolo], index, day.highlight);
      return `If the original plan is not quite right, ${flexiblePick} is an optional alternative from the guide; check the distance before swapping.`;
    }

    function buildDayMustHaveNote(day, index, totalDays) {
      const protectedAnchors = getDayProtectedAnchors(day, index, totalDays);
      const nonNegotiables = trimPlanningText(hbState.appState.nonNegotiables, 86);

      if (protectedAnchors.length) {
        const guideBacked = protectedAnchors.some((anchor) => anchor.source === "guide");
        const labels = joinGuideItems(protectedAnchors.map((anchor) => formatInlineAnchorLabel(anchor.label)), "your priority moments");
        return {
          icon: "push_pin",
          label: guideBacked ? "Guide-applied must-have" : "Must-have fit",
          copy: `Scheduled in ${day.dayLabel || "this day"}: ${labels}.`
        };
      }

      if (nonNegotiables) {
        return {
          icon: "rule",
          label: "Things to avoid",
          copy: `When you make changes, keep these in mind: ${nonNegotiables}`
        };
      }

      return null;
    }

    function buildDayGuideSourceNote(day, index) {
      const details = getDestinationGuideDetails();
      const guide = getDestinationGuideEntry();
      if (!details && !guide) return null;

      const guideSource = buildDestinationGuideSourceName();
      const dayText = getDaySearchText(day);
      // Name only guide places this day actually schedules; never rotate in one from elsewhere.
      const guidePlace = details
        ? pickGuidePlaceInDay(day, [details.bestFirstTimers, details.bestAttractions, details.bestUnique])
        : "";
      const guideMeal = details
        ? pickGuidePlaceInDay(day, [details.bestDinner, details.bestRestaurants, details.bestLunch])
        : "";
      const mealLed = guideMeal && /dinner|lunch|breakfast|restaurant|reservation|food|market|bakery|coffee|cafe/.test(dayText);
      const area = getConfirmedDayArea(day);

      if (!mealLed && !guidePlace) return null;

      return {
        icon: "menu_book",
          label: "From the city guide",
        copy: mealLed
          ? `From the ${guideSource}: ${guideMeal} is treated as a real anchor, so the rest of the day is planned around the meal.`
          : (area && guidePlace.toLowerCase() === area.toLowerCase()
            ? `From the ${guideSource}: ${guidePlace} is one of the guide's top picks, so this day stays there instead of crossing the city.`
            : `From the ${guideSource}: ${guidePlace} is the guide pick this day is built around${area ? `, which is why it stays in ${area}` : ""}.`)
      };
    }

    function buildDayPlanningNotes(day, index, totalDays) {
      const notes = [];
      const guideNote = buildDayGuideSourceNote(day, index);
      if (guideNote) notes.push(guideNote);
      notes.push(
        {
          icon: "route",
          label: "Why this order works",
          copy: buildDayOrderNote(day, index, totalDays)
        },
        {
          icon: "event_available",
          label: "Book ahead",
          copy: buildDayBookingNote(day, index, totalDays)
        }
      );
      const mustHaveNote = buildDayMustHaveNote(day, index, totalDays);
      notes.push(mustHaveNote || {
        icon: "swap_horiz",
        label: "Easy swap",
        copy: buildDaySwapNote(day, index)
      });
      if (mustHaveNote) {
        notes.push({
          icon: "swap_horiz",
          label: "Easy swap",
          copy: buildDaySwapNote(day, index)
        });
      }
      return notes.slice(0, 4);
    }

    function shortDestinationMode() {
      if (hbState.appState.depth === "Hidden gems" || hbState.appState.depth === "Deeper cut") return "more hidden gems and local spots";
      if (hbState.appState.depth === "Mix of both" || hbState.appState.depth === "Balanced") return "top sights with some local finds";
      return "top sights first";
    }

    function formatFoodPriority() {
      if (hbState.appState.foodImportance === "Keep it easy" || hbState.appState.foodImportance === "Supporting detail") return "easy meals";
      if (hbState.appState.foodImportance === "Food is a focus" || hbState.appState.foodImportance === "Major highlight") return "food-focused plans";
      return "good local restaurants";
    }

    function getTripQualitySignalText() {
      return [
        hbState.appState.destination,
        hbState.appState.budget,
        hbState.appState.memory,
        hbState.appState.foodImportance,
        hbState.appState.spontaneity,
        hbState.appState.pace,
        hbState.appState.pets,
        hbState.appState.mustHaves,
        hbState.appState.nonNegotiables,
        ...(hbState.appState.styles || [])
      ].join(" ").toLowerCase();
    }

    function getTripQualityProfile(city = getCityName()) {
      const text = getTripQualitySignalText();
      const adults = Number(hbState.appState.adults || 1);
      const children = Number(hbState.appState.children || 0);
      const hasFamily = children > 0 || /family|kid|kids|children|child|stroller|teen/.test(text);
      const hasPet = hbState.appState.pets && hbState.appState.pets !== "No pets";
      const romantic = /romantic|honeymoon|anniversary|couple|proposal/.test(text);
      const beach = /beach|coast|island|resort beach|swim|snorkel|ocean|shore|waterfront|sunset by the water/.test(text)
        || /cancun|miami|sydney|nadi|suva|roseau/.test(city.toLowerCase());
      const road = /road trip|drive|driving|rental car|parking|scenic route|route day|national park|highway/.test(text);
      // Researched days are not reshaped by budget yet, so they never claim a budget or luxury lens.
      const researched = hasResearchedDays(city);
      const budget = !researched && (hbState.appState.budget === "Budget" || /budget|cheap|low-cost|lower-cost|save money|affordable|free museum|free sight|free attraction|free walking/.test(text));
      const luxury = !researched && /luxury|splurge|high-end|private|vip|palace|resort spa|tasting menu|five-star/.test(text);
      const solo = (adults === 1 && children === 0 && !hasPet) || /solo|alone|single traveler/.test(text);
      const adventurous = /adventurous|adventure|active|hike|kayak|explor|outdoor outing|big outing/.test(text);
      const food = /foodie|food-focused|food is a focus|restaurant|reservation|dinner|market|bakery/.test(text);
      const relaxing = /relaxing|easygoing|rest|slow|calm|quiet|spa/.test(text);

      if (hasFamily && beach) {
        return {
          key: "family-beach",
          titleDescriptor: "Family Beach",
          summary: "Beach time, kid-friendly pacing, simple meals, and realistic resets are treated as core parts of the trip.",
          reasoning: "Family beach trips need fewer heroic transfers, more shade and snack windows, and backup options when energy changes.",
          lensValue: "Beach time and family logistics stay in the plan",
          signatureTitle: `${city} easy beach day`,
          signatureReason: "Chosen because this trip needs the beach to feel simple, fun, and manageable for the whole group.",
          dayLabel: "Family fit",
          dayNote: "Keep this day flexible around shade, snacks, bathrooms, and a clean way to head back if the group gets tired."
        };
      }

      if (romantic && luxury) {
        return {
          key: "luxury-romantic",
          titleDescriptor: "Luxury",
          summary: "The plan protects privacy, slower mornings, standout meals, and polished evenings instead of overfilling the schedule.",
          reasoning: "A luxury trip with a romantic mood should feel intentional and special, with reservations and scenic moments doing more for the trip than a packed checklist.",
          lensValue: "Romantic moments and a polished pace are shaping the trip",
          signatureTitle: `${city} private-feeling evening`,
          signatureReason: "Chosen because the trip should have one polished evening that feels worth dressing up for and planning around.",
          dayLabel: "Premium fit",
          dayNote: "Protect the romantic or premium anchor first, then keep the surrounding plans close enough that the day feels smooth."
        };
      }

      if (romantic || /romantic memory/.test(text)) {
        return {
          key: "romantic",
          titleDescriptor: "Romantic",
          summary: "The itinerary leaves room for atmosphere, slower meals, scenic walks, and one evening that feels intentionally special.",
          reasoning: "Romantic trips work best when the plan creates space for mood instead of treating every day like a sightseeing checklist.",
          lensValue: "Atmosphere, meals, and scenic timing stay in the plan",
          signatureTitle: `${city} sunset-to-dinner evening`,
          signatureReason: "Chosen because the trip needs one emotional high point that feels natural rather than staged.",
          dayLabel: "Romantic fit",
          dayNote: "Leave enough time before the evening anchor so the day can slow down instead of rushing into the best moment."
        };
      }

      if (hasFamily) {
        return {
          key: "family",
          titleDescriptor: "Family-Friendly",
          summary: "The plan keeps kid-friendly moments visible while leaving room for downtime, simpler transitions, and realistic meal timing.",
          reasoning: "Family trips need a plan that can bend without falling apart, so each day has a clear highlight and an easy fallback.",
          lensValue: "The trip is built to stay enjoyable for the whole group",
          signatureTitle: `${city} family highlight day`,
          signatureReason: "Chosen because it gives the group one clear memory without asking every traveler to keep adult sightseeing pace all day.",
          dayLabel: "Family fit",
          dayNote: "Keep one easy reset nearby, and avoid making this day depend on too many perfect transitions."
        };
      }

      if (hasPet) {
        return {
          key: "pet-friendly",
          titleDescriptor: "Pet-Friendly",
          summary: "Pet-friendly needs shape the day spacing, outdoor time, stay area, and booking reminders.",
          reasoning: "Pet-friendly trips need more attention to parks, outdoor meals, hotel rules, and shorter loops back to the stay.",
          lensValue: "Pet-friendly logistics are part of the route",
          signatureTitle: `${city} outdoor-friendly day`,
          signatureReason: "Chosen because the trip should work around pet needs instead of treating them like a footnote.",
          dayLabel: "Pet fit",
          dayNote: "Check pet rules before booking, and keep the route close enough to return to the stay without derailing the day."
        };
      }

      if (road) {
        return {
          key: "road-trip",
          titleDescriptor: "Road Trip",
          summary: "The itinerary treats drive time, parking, scenic stops, and lighter arrival windows as part of the trip design.",
          reasoning: "Road trips feel better when the route has fewer complicated transitions and each day has a clear reason to stop.",
          lensValue: "Drive time and the route are shaping the itinerary",
          signatureTitle: `${city} route-friendly highlight day`,
          signatureReason: "Chosen because this trip needs a strong stop that works with the route, not against it.",
          dayLabel: "Route fit",
          dayNote: "Keep parking, drive time, and one scenic or food stop in mind before adding another timed commitment."
        };
      }

      if (budget) {
        return {
          key: "budget",
          titleDescriptor: "Budget-Friendly",
          summary: "Free sights, walkable areas, casual meals, and one worthwhile splurge are prioritized over expensive filler.",
          reasoning: "Budget trips should still feel designed, so the plan protects value without making every day feel like a compromise.",
          lensValue: "Value-first choices are shaping the day order",
          signatureTitle: `${city} best-value day`,
          signatureReason: "Chosen because it gives the trip one strong payoff while keeping the rest of the day practical.",
          dayLabel: "Value fit",
          dayNote: "Favor free viewpoints, markets, parks, public transit, and casual meals unless this is the stop worth paying for."
        };
      }

      if (luxury) {
        return {
          key: "luxury",
          titleDescriptor: "Luxury",
          summary: "The trip uses fewer but better moments, with reservations, private-feeling time, and polished evenings carrying the experience.",
          reasoning: "Luxury trips should not just be busier or pricier; they should feel smoother, more deliberate, and easier to enjoy.",
          lensValue: "Premium moments and a polished pace are shaping the trip",
          signatureTitle: `${city} premium evening plan`,
          signatureReason: "Chosen because this is the moment where a better reservation, view, or private-feeling experience is worth protecting.",
          dayLabel: "Premium fit",
          dayNote: "Book the strongest experience early, then avoid overloading the day so the premium moment still feels worth it."
        };
      }

      if (solo) {
        return {
          key: "solo",
          titleDescriptor: "Solo",
          summary: "The plan keeps navigation simple, gives flexible meal options, and avoids days that depend on a group rhythm.",
          reasoning: "Solo trips work best when the itinerary feels confident but not overcommitted, with easy pivots between planned and open time.",
          lensValue: "Solo-friendly flow and flexible choices stay in the plan",
          signatureTitle: `${city} solo discovery day`,
          signatureReason: "Chosen because it gives the trip a clear personal highlight while keeping the day easy to change on the fly.",
          dayLabel: "Solo fit",
          dayNote: "Keep the main stop clear, then leave room for a cafe, shop, gallery, or walk that can change with your mood."
        };
      }

      if (beach) {
        return {
          key: "beach",
          titleDescriptor: "Beach",
          summary: "The itinerary protects beach time, shade, slower meals, and weather-flexible backup options.",
          reasoning: "Beach trips should not become overbuilt city itineraries; the plan needs room for water, weather, and easy resets.",
          lensValue: "Beach time and weather flexibility stay in the plan",
          signatureTitle: `${city} beach-and-sunset day`,
          signatureReason: "Chosen because the trip needs one day where the coast or water is clearly the point.",
          dayLabel: "Beach fit",
          dayNote: "Protect the best outdoor window first, then keep a weather-friendly backup nearby."
        };
      }

      if (adventurous) {
        return {
          key: "adventurous",
          titleDescriptor: "Adventurous",
          summary: "The trip adds more movement, viewpoints, markets, and exploratory stretches without turning every day into a forced march.",
          reasoning: "Adventurous trips need momentum, but they still need breaks and a route that makes sense.",
          lensValue: "Discovery and movement are shaping the trip",
          signatureTitle: `${city} active discovery day`,
          signatureReason: "Chosen because this is where the itinerary should feel more curious and alive.",
          dayLabel: "Adventure fit",
          dayNote: "Use the bigger outing as the main plan, then add one nearby discovery instead of scattering the route."
        };
      }

      if (food) {
        return {
          key: "food",
          titleDescriptor: "Food-Focused",
          summary: "Meals, markets, reservations, and neighborhood food areas are treated as real parts of the trip.",
          reasoning: "Food-focused trips fall flat when meals are placeholders, so the itinerary gives restaurants and markets room to matter.",
          lensValue: "Food and neighborhoods are shaping the best parts",
          signatureTitle: `${city} standout food day`,
          signatureReason: "Chosen because this meal or market should be one of the moments you remember, not something squeezed between sights.",
          dayLabel: "Food fit",
          dayNote: "Choose the meal first, then keep the surrounding stops close enough that it still feels like the point of the day."
        };
      }

      if (relaxing) {
        return {
          key: "relaxing",
          titleDescriptor: "Relaxing",
          summary: "The plan keeps mornings lighter, transfers lower, and the best pauses visible instead of treating rest as leftover time.",
          reasoning: "Relaxing trips should still feel planned, but the plan needs to protect energy as much as attractions.",
          lensValue: "The plan is keeping the days calmer and easier to enjoy",
          signatureTitle: `${city} slow afternoon`,
          signatureReason: "Chosen because this trip should feel calmer, with one easy anchor that leaves room to enjoy the place.",
          dayLabel: "Relaxed fit",
          dayNote: "Keep the pause in the plan, rather than treating it as empty time after everything else."
        };
      }

      return {
        key: "balanced",
        titleDescriptor: hbState.appState.styles[0] || "Balanced",
        summary: "The plan balances the biggest reasons to go with enough room for meals, neighborhoods, and realistic pacing.",
        reasoning: "A good general trip needs a few clear priorities, simple routing, and enough flexibility to work in real life.",
        lensValue: "The big sights stay in the plan without overloading the days",
        signatureTitle: `${city} signature essential`,
        signatureReason: "This stands out because it matches what you care about and gives the trip one moment that feels special.",
        dayLabel: "Trip fit",
        dayNote: "Keep the main anchor visible, then use nearby food, walks, or pauses to make the day feel complete."
      };
    }

    function buildTripTitle(city) {
      const descriptor = getTripQualityProfile(city).titleDescriptor;
      if (descriptor === "Road Trip") return `A ${city} Road Trip`;
      const article = /^[aeiou]/i.test(descriptor) ? "An" : "A";
      return `${article} ${descriptor} ${city} Trip`;
    }

    function formatPacePhrase() {
      const pace = String(hbState.appState.pace || "Balanced").toLowerCase();
      const article = /^[aeiou]/i.test(pace) ? "an" : "a";
      return `${article} ${pace} pace`;
    }

    function buildTripSummary(city) {
      const styleText = hbState.appState.styles.length > 1
        ? `${hbState.appState.styles[0].toLowerCase()} and ${hbState.appState.styles[1].toLowerCase()}`
        : (hbState.appState.styles[0] || "balanced").toLowerCase();
      if (hasResearchedDays(city)) {
        return `${buildTravelerText()} in ${city}: researched days at checked places, with open time between them. ${getTripQualityProfile(city).summary}`;
      }
      return `${buildTravelerText()} in ${city}, built around ${styleText} days and ${formatPacePhrase()}. ${getTripQualityProfile(city).summary}`;
    }

    function buildTripReasoning() {
      const guideReasoning = getGuideSourceReasoning();
      const baseReasoning = `Easy to follow and shaped around the things you care about.`;
      const qualityReasoning = getTripQualityProfile().reasoning;
      return guideReasoning ? `${guideReasoning} ${baseReasoning} ${qualityReasoning}` : `${baseReasoning} ${qualityReasoning}`;
    }

    function formatTripStyles() {
      if (!hbState.appState.styles.length) return "Balanced";
      if (hbState.appState.styles.length === 1) return hbState.appState.styles[0];
      if (hbState.appState.styles.length === 2) return `${hbState.appState.styles[0]} + ${hbState.appState.styles[1]}`;
      return `${hbState.appState.styles.slice(0, -1).join(", ")} + ${hbState.appState.styles[hbState.appState.styles.length - 1]}`;
    }

    function buildTripLensValue() {
      const profile = getTripQualityProfile();
      if (profile.key !== "balanced") return profile.lensValue;
      if (hbState.appState.memory === "Food-focused" || hbState.appState.memory === "Food memory") return "Food and neighborhoods are shaping the best parts";
      if (hbState.appState.memory === "Romantic" || hbState.appState.memory === "Romantic memory") return "The trip is leaning atmospheric and memorable";
      if (hbState.appState.memory === "Family-friendly" || hbState.appState.memory === "Family memory") return "The plan is staying easy to enjoy together";
      if (hbState.appState.memory === "Relaxing") return "The plan is keeping the days calmer and easier to enjoy";
      if (hbState.appState.memory === "Adventurous") return "The trip is leaning active, curious, and more exploratory";
      return "The big sights stay in the plan without overloading the days";
    }

    function buildTripLensDetail() {
      return `${hbState.appState.pace} pace - ${hbState.appState.spontaneity} - ${formatTripStyles()}`;
    }

    function buildTripQuickFacts() {
      const tripLength = getTripLength();
      const styleText = formatTripStyles();
      const guideEntry = getDestinationGuideEntry();
      const stayValue = hbState.appState.hotelName
        ? hbState.appState.hotelName
        : (hbState.appState.hotelArea ? hbState.appState.hotelArea : "Not added yet");
      const stayDetail = hbState.appState.hotelCheckIn || hbState.appState.hotelCheckOut
        ? [hbState.appState.hotelCheckIn ? `Check-in ${formatDate(hbState.appState.hotelCheckIn)}` : "", hbState.appState.hotelCheckOut ? `Check-out ${formatDate(hbState.appState.hotelCheckOut)}` : ""].filter(Boolean).join(" • ")
        : "Add lodging when you have it";
      const flightValue = hbState.appState.flightMode === "have-flights"
        ? (hbState.appState.flightAirline || "Flights added")
        : (hbState.appState.flightMode === "need-help" ? "Need help booking" : "No flights needed");
      const flightDetail = hbState.appState.flightMode === "have-flights"
        ? (hbState.appState.flightNumber || "Times can be added below")
        : hbState.appState.flightPreference;

      return [
        {
          id: "lens",
          label: "Trip style",
          value: buildTripLensValue(),
          detail: buildTripLensDetail(),
          badge: hbState.guidePlanContext?.sourceType ? "From the guide" : (guideEntry ? "Guide picks" : "Personalized"),
          featured: true,
          metaChips: Array.from(new Set([
            hbState.appState.memory,
            hbState.appState.pace,
            hbState.appState.spontaneity
          ]))
        },
        {
          id: "dates",
          label: "Dates",
          value: `${formatDate(hbState.appState.startDate)} - ${formatDate(hbState.appState.endDate)}`,
          detail: `${tripLength} day${tripLength === 1 ? "" : "s"} planned from arrival through wrap-up`
        },
        {
          id: "travelers",
          label: "Who's going",
          value: buildTravelerText(),
          detail: hbState.appState.pets !== "No pets" ? hbState.appState.pets : "No pets coming"
        },
        {
          id: "budget",
          label: "Budget",
          value: hbState.appState.budget,
          detail: `${hbState.appState.pace} pace • ${styleText} style`
        },
        {
          id: "travel",
          label: "Travel plans",
          value: flightValue,
          detail: flightDetail
        },
        {
          id: "stay",
          label: "Where you stay",
          value: stayValue,
          detail: stayDetail
        },
        {
          id: "memory",
          label: "What matters most",
          value: hbState.appState.mustHaves?.trim() ? "Your must-haves" : hbState.appState.memory,
          detail: hbState.appState.mustHaves?.trim()
            ? (buildMustHaveScheduleSummary() || hbState.appState.mustHaves.trim())
            : `${hbState.appState.spontaneity} - one of the main planning choices`
        }
      ];
    }

    // "Eiffel Tower: Day 3 · One memorable dinner: Day 4. Not scheduled yet: Food market."
    function buildMustHaveScheduleSummary(trip = hbState.currentTrip) {
      const days = trip?.days || [];
      if (!days.length) return "";
      const scheduled = new Map();
      days.forEach((day, index) => getDayProtectedAnchors(day, index, days.length).forEach((anchor) => {
        const entry = scheduled.get(anchor.key) || { label: anchor.label, days: [] };
        entry.days.push(day.dayLabel);
        scheduled.set(anchor.key, entry);
      }));
      const scheduledText = [...scheduled.values()].map((entry) => `${entry.label}: ${entry.days.join(", ")}`).join(" · ");
      const unscheduled = (trip.unscheduledMustHaves || []).filter((anchor) => !scheduled.has(anchor.key));
      const unscheduledText = unscheduled.length ? `Not scheduled yet: ${unscheduled.map((anchor) => anchor.label).join(", ")}.` : "";
      return [scheduledText ? `${scheduledText}.` : "", unscheduledText].filter(Boolean).join(" ");
    }

    function getPlanningReadiness() {
      const start = new Date(hbState.appState.startDate);
      const end = new Date(hbState.appState.endDate);
      const hasValidDates = Boolean(hbState.appState.startDate && hbState.appState.endDate)
        && !Number.isNaN(start.getTime())
        && !Number.isNaN(end.getTime())
        && end >= start;
      const adults = Number(hbState.appState.adults || 0);
      const destination = String(hbState.appState.destination || "").trim();
      const destinationVerdict = window.HB_COVERAGE?.resolveDestination?.(destination);
      const destinationIsAmbiguous = destinationVerdict?.kind === "ambiguous";
      const hasGuideData = Boolean(getDestinationGuideEntry() || getDestinationGuideDetails());
      const hasStay = Boolean(hbState.appState.hotelName || hbState.appState.hotelArea);
      const flightReady = getFlightPlanStatus().handled;
      const stylesReady = Boolean(hbState.appState.styles?.length);
      const basicsReady = Boolean(destination) && !destinationIsAmbiguous && hasValidDates && adults >= 1;
      const required = [
        {
          id: "destination-choice",
          title: "Specific destination",
          ready: !destinationIsAmbiguous,
          level: "required",
          panel: "build-panel",
          target: "destination-input",
          fixLabel: "Choose a city",
          readyCopy: "The place is specific enough to plan.",
          missingCopy: `We found more than one place named ${destination}. Choose the city and country you mean.`
        },
        {
          id: "destination",
          title: "Destination",
          ready: Boolean(destination),
          level: "required",
          panel: "build-panel",
          target: "destination-input",
          fixLabel: "Add destination",
          readyCopy: destination ? `${destination} is set.` : "",
          missingCopy: "Add the city or place you want to visit."
        },
        {
          id: "dates",
          title: "Dates",
          ready: hasValidDates,
          level: "required",
          panel: "build-panel",
          target: hasValidDates || hbState.appState.startDate ? "end-date-input" : "start-date-input",
          fixLabel: "Fix dates",
          readyCopy: hasValidDates ? `${formatDate(hbState.appState.startDate)} to ${formatDate(hbState.appState.endDate)}.` : "",
          missingCopy: "Add a start and end date so we know how many days to plan."
        },
        {
          id: "travelers",
          title: "Travelers",
          ready: adults >= 1,
          level: "required",
          panel: "build-panel",
          target: "adults-input",
          fixLabel: "Add travelers",
          readyCopy: adults >= 1 ? buildTravelerText() : "",
          missingCopy: "Add at least one adult traveler."
        }
      ];
      const optional = [
        {
          id: "preferences",
          title: "Trip style",
          ready: stylesReady,
          level: "recommended",
          panel: "details-panel",
          target: "preference-style-section",
          fixLabel: "Pick style",
          readyCopy: stylesReady ? `${formatTripStyles()} with a ${hbState.appState.pace.toLowerCase()} pace.` : "",
          missingCopy: "Pick at least one trip style so the draft feels intentional."
        },
        {
          id: "must-haves",
          title: "Must-haves",
          ready: Boolean(String(hbState.appState.mustHaves || "").trim()),
          level: "optional",
          panel: "details-panel",
          target: "must-haves-input",
          fixLabel: "Add must-haves",
          readyCopy: hbState.appState.mustHaves ? trimPlanningText(hbState.appState.mustHaves, 88) : "",
          missingCopy: "Add one or two moments the trip should protect if they matter."
        },
        {
          id: "rules",
          title: "Things to avoid",
          ready: Boolean(String(hbState.appState.nonNegotiables || "").trim()),
          level: "optional",
          panel: "details-panel",
          target: "non-negotiables-input",
          fixLabel: "Add things to avoid",
          readyCopy: hbState.appState.nonNegotiables ? trimPlanningText(hbState.appState.nonNegotiables, 88) : "",
          missingCopy: "Add dietary, accessibility, timing, or places-to-avoid details if the plan needs to work around them."
        },
        {
          id: "logistics",
          title: "Logistics",
          ready: hasStay && flightReady,
          level: "optional",
          panel: "build-panel",
          target: "build-logistics-section",
          fixLabel: "Add logistics",
          readyCopy: hasStay && flightReady ? "Stay and travel timing are enough for a realistic first and last day." : "",
          missingCopy: "Hotel area, hotel name, or known flight timing can make the itinerary more realistic."
        },
        {
          id: "guide",
          title: "Guide match",
          ready: hasGuideData,
          level: "context",
          panel: "city-guides-panel",
          target: "",
          fixLabel: "Browse guides",
          readyCopy: hasGuideData ? `The ${getCityName()} guide is helping shape this trip.` : "",
          missingCopy: "Without a matching guide, the plan will use general place and neighborhood ideas instead of local recommendations."
        }
      ];
      const blockers = required.filter((item) => !item.ready);
      const suggestions = optional.filter((item) => !item.ready);
      const readyCount = [...required, ...optional].filter((item) => item.ready).length;
      const totalCount = required.length + optional.length;

      return {
        basicsReady,
        generationReady: blockers.length === 0,
        blockers,
        suggestions,
        required,
        optional,
        all: [...required, ...optional],
        readyCount,
        totalCount
      };
    }

    function renderTripDestinationDepth() {
      const wrap = document.getElementById("trip-guide-depth");
      if (!wrap) return;

      const cards = buildTripDestinationDepthCards();
      if (!cards.length) {
        wrap.classList.add("hidden");
        wrap.innerHTML = "";
        return;
      }

      wrap.classList.remove("hidden");
      wrap.innerHTML = `
        <div class="destination-depth-head">
          <div>
            <p class="text-xs font-semibold uppercase tracking-[0.14em] text-primary">From the city guide</p>
            <h5 class="mt-1 font-display text-xl font-bold text-ink">Why these ideas made the plan</h5>
            <p class="mt-2 max-w-[46rem] text-sm leading-6 text-muted">The guide helped shape the routes, meals, and places worth making time for.</p>
          </div>
          <span class="self-start rounded-full bg-teal-soft px-3 py-1 text-xs font-semibold text-tertiary">Guide picks</span>
        </div>
        <div class="destination-depth-grid mt-4">
          ${cards.map((item) => `
            <article class="destination-depth-card">
              <div class="destination-depth-card-head">
                <span class="destination-depth-icon material-symbols-outlined" aria-hidden="true">${escapeHtml(item.icon)}</span>
                <div class="min-w-0">
                  <p class="destination-depth-label">${escapeHtml(item.label)}</p>
                  <h6 class="destination-depth-value">${escapeTripText(item.value)}</h6>
                </div>
              </div>
              <p class="destination-depth-copy">${escapeTripText(item.copy)}</p>
              <div class="destination-depth-chip-row">
                ${(item.chips || []).filter(Boolean).slice(0, 3).map((chip) => `<span class="destination-depth-chip">${escapeTripText(chip)}</span>`).join("")}
              </div>
            </article>
          `).join("")}
        </div>
      `;
    }

    function buildBlueprintSummary(city) {
      const styles = hbState.appState.styles.length > 1
        ? `${hbState.appState.styles[0].toLowerCase()} and ${hbState.appState.styles[1].toLowerCase()}`
        : (hbState.appState.styles[0] || "balanced").toLowerCase();
      return `A ${styles} trip to ${city} for ${buildTravelerText()}, with ${formatPacePhrase()} and ${formatFoodPriority()}.`;
    }

    function buildBlueprintReasoning() {
      const guideReasoning = getGuideSourceReasoning();
      const baseReasoning = `This plan starts with ${shortDestinationMode()}, keeps the days easy to enjoy, and keeps the must-haves you called out in view without filling every hour.`;
      return guideReasoning ? `${guideReasoning} ${baseReasoning}` : baseReasoning;
    }

    function buildSignatureEvent(city) {
      const profile = getTripQualityProfile(city);
      if (profile.key !== "balanced") {
        return {
          title: profile.signatureTitle,
          reason: profile.signatureReason
        };
      }

      if (hbState.appState.memory === "Food-focused" || hbState.appState.memory === "Food memory" || hbState.appState.foodImportance === "Food is a focus" || hbState.appState.foodImportance === "Major highlight") {
        return {
          title: `${city} signature dinner`,
          reason: `Chosen because food matters on this trip, it fits your ${hbState.appState.pace.toLowerCase()} pace, and it gives the trip one standout memory moment without forcing the rest of the day.`
        };
      }

      if (hbState.appState.memory === "Romantic" || hbState.appState.memory === "Romantic memory") {
        return {
          title: `Sunset evening in ${city}`,
          reason: "Chosen because your memory goal leans emotional and atmospheric, so this gives the trip one clear moment that feels special without feeling overbuilt."
        };
      }

      if (hbState.appState.memory === "Relaxing") {
        return {
          title: `${city} slow afternoon`,
          reason: "Chosen because this trip should feel calmer, with one easy anchor that leaves room to enjoy the place instead of rushing through it."
        };
      }

      if (hbState.appState.memory === "Adventurous") {
        return {
          title: `${city} exploratory day`,
          reason: "Chosen because this trip should include a little more discovery, movement, and curiosity without turning every day into a packed checklist."
        };
      }

      return {
        title: `${city} signature essential`,
        reason: "This stands out because it matches what you care about and gives the trip one moment that feels special."
      };
    }

    function getVibeContent(city, areas) {
      const mainArea = areas[1] || areas[0] || city;
      const eveningArea = areas[3] || areas[2] || mainArea;

      if (hbState.appState.memory === "Relaxing") {
        return {
          dayTwoTitle: `Relaxing day in ${mainArea}`,
          dayTwoRationale: `This day gives ${mainArea} enough space to feel easy, with fewer transfers and more time between the moments that matter.`,
          dayTwoTimeShape: "Easy, with open space",
          dayTwoItemTitle: "Slow neighborhood anchor + open stretch",
          dayTwoItemBody: "Plan one worthwhile stop, then protect time for a relaxed meal, a scenic walk, or a quiet stretch instead of stacking another attraction on top of it.",
          dayTwoFit: "It keeps the day intentional without turning rest into leftover time.",
          signatureTitle: `Slow afternoon into evening in ${eveningArea}`,
          signatureRationale: "This is the calmest anchor of the trip, so the day stays lighter around it and avoids the feeling of rushing to earn the evening.",
          signatureTimeShape: "Open afternoon + easy evening",
          signatureItemTitle: "Slow afternoon + easy evening plan",
          signatureItemBody: `Use ${eveningArea} for one gentle daytime anchor, then let the evening stay close enough for dinner, a view, or a quiet final walk.`,
          signatureFit: "It makes the trip feel restful on purpose, not underplanned.",
          finalItemBody: "Keep the last stretch simple: one good stop, one meal or walk worth remembering, and enough time to leave without feeling squeezed.",
          finalFit: "It helps the trip end calm and complete instead of crowded."
        };
      }

      if (hbState.appState.memory === "Adventurous") {
        return {
          dayTwoTitle: `Adventurous day around ${mainArea}`,
          dayTwoRationale: `This day adds more discovery and movement while still keeping the route readable, so the trip feels active without becoming chaotic.`,
          dayTwoTimeShape: "Active, with smart breaks",
          dayTwoItemTitle: "Viewpoint, market, or local find",
          dayTwoItemBody: "Build the day around one bigger outing, then add a nearby market, overlook, side street, or neighborhood find that gives the plan more momentum.",
          dayTwoFit: "It creates the feeling of discovery while still protecting meals, breaks, and a sensible route.",
          signatureTitle: `Exploratory day into ${eveningArea}`,
          signatureRationale: "This is the day that should feel most curious and alive, with a stronger sequence of stops instead of one passive highlight.",
          signatureTimeShape: "Fuller day + flexible evening",
          signatureItemTitle: "Active anchor + discovery stretch",
          signatureItemBody: `Start with a more active anchor near ${eveningArea}, then leave space for a viewpoint, market, waterfront, or side-street detour before dinner.`,
          signatureFit: "It gives the trip a memorable sense of movement without making every day feel packed.",
          finalItemBody: "Use the final stretch for one last local find or scenic stop, then keep enough room to close the trip cleanly.",
          finalFit: "It lets the trip finish with a little discovery instead of fading into logistics."
        };
      }

      if (hbState.appState.memory === "Food-focused" || hbState.appState.foodImportance === "Food is a focus") {
        return {
          dayTwoTitle: `Food-led day in ${mainArea}`,
          dayTwoRationale: `This day protects better meal timing, then keeps the nearby sightseeing simple enough that restaurants do not become an afterthought.`,
          dayTwoTimeShape: "Planned around meals",
          dayTwoItemTitle: "Local food stop + nearby highlight",
          dayTwoItemBody: "Choose the meal or food area first, then build the rest of the day nearby so the plan feels delicious and practical.",
          dayTwoFit: "It makes food part of the trip shape, not just something squeezed between sights.",
          signatureTitle: `Standout dinner plan in ${eveningArea}`,
          signatureRationale: "This is the food anchor, so the day leaves enough energy and timing for the meal to feel like a highlight.",
          signatureTimeShape: "Lighter afternoon + dinner focus",
          signatureItemTitle: "Daytime anchor + standout dinner",
          signatureItemBody: `Keep the afternoon near ${eveningArea}, then build toward the restaurant, market, or reservation that should carry the evening.`,
          signatureFit: "It gives the meal enough room to feel worth planning around.",
          finalItemBody: "End with one last food stop, coffee, bakery, market, or neighborhood meal, then leave enough room to pack and wrap up.",
          finalFit: "It lets the trip close with something memorable instead of a random final bite."
        };
      }

      return {
        dayTwoTitle: `${hbState.appState.styles[0] || "Balanced"} day with clear local focus`,
        dayTwoRationale: `This day works because it gives you a strong feel for the city without making you cross it back and forth.`,
        dayTwoTimeShape: hbState.appState.pace === "Packed" ? "Full, with one breather" : "Planned, with room to wander",
        dayTwoItemTitle: `${hbState.appState.styles[0] || "Balanced"} highlight + open stretch`,
        dayTwoItemBody: `Build the day around one strong stop, then leave enough room around it for a good meal, a slower walk, and whatever makes that part of the city worth staying in.`,
        dayTwoFit: `The day still feels substantial, but the time around the headline stop is what keeps it enjoyable instead of mechanical.`,
        signatureTitle: `${hbState.appState.styles[1] || hbState.appState.styles[0] || "Balanced"} day with one standout evening plan`,
        signatureRationale: `This is the part of the trip meant to feel the most memorable, so the rest of the day stays lighter around it.`,
        signatureTimeShape: "Open afternoon + special evening",
        signatureItemTitle: "Daytime anchor + standout evening",
        signatureItemBody: `Start with one real daytime stop in ${eveningArea}, keep lunch or a coffee break nearby, and then build toward the dinner, view, or reservation that should carry the evening.`,
        signatureFit: `It gives the day a visible sequence, so the memory moment feels earned instead of dropped onto an otherwise vague outline.`,
        finalItemBody: `Use the final stretch for one last worthwhile stop, one last meal or walk you will actually remember, then leave enough space to pack and close the trip calmly.`,
        finalFit: `It helps the trip finish on a high note instead of letting the last day get swallowed by checkout energy and loose ends.`
      };
    }

    function buildStayCopy(city) {
      return `A few strong stay areas in ${city}: one more central, one calmer, and one with stronger local character. We prioritize safety first, then explain the trade-offs in plain language.`;
    }

    function parseTimelineTimeToMinutes(value) {
      if (!value || typeof value !== "string") return null;
      const match = value.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
      if (!match) return null;
      let hours = Number(match[1]);
      const minutes = Number(match[2] || 0);
      const meridiem = match[3].toUpperCase();
      if (hours === 12) hours = 0;
      if (meridiem === "PM") hours += 12;
      return (hours * 60) + minutes;
    }

    function normalizeFirstDayTimeline(timeline, area) {
      if (!Array.isArray(timeline) || !timeline.length) return timeline;

      const firstStep = timeline[0];
      const firstStepMinutes = parseTimelineTimeToMinutes(firstStep.time);
      const looksLikeLateArrival = (firstStepMinutes !== null && firstStepMinutes >= 12 * 60)
        || /check in|arrival|settle/i.test(firstStep.title || "");

      if (!looksLikeLateArrival) return timeline;

      const normalized = timeline.map((step) => ({ ...step }));
      const targetTimesByCount = {
        3: ["9:00 AM", "1:00 PM", "6:30 PM"],
        4: ["9:00 AM", "11:30 AM", "3:00 PM", "7:00 PM"],
        5: ["8:30 AM", "11:00 AM", "1:30 PM", "4:30 PM", "7:30 PM"],
        6: ["8:00 AM", "10:30 AM", "1:00 PM", "3:30 PM", "6:30 PM", "8:30 PM"]
      };
      const targetTimes = targetTimesByCount[normalized.length] || targetTimesByCount[5];

      normalized.forEach((step, index) => {
        if (targetTimes[index]) step.time = targetTimes[index];
      });

      normalized[0] = {
        ...normalized[0],
        time: targetTimes[0] || "9:00 AM",
        title: `Morning start in ${area}`,
        copy: `Start the day in ${area} so the trip feels underway early, with enough room to enjoy the city before the evening sets in.`
      };

      if (normalized[1]) {
        normalized[1] = {
          ...normalized[1],
          time: targetTimes[1] || normalized[1].time
        };
      }

      if (normalized[2]) {
        normalized[2] = {
          ...normalized[2],
          time: targetTimes[2] || normalized[2].time
        };
      }

      return normalized;
    }

    // "First evening in the Canal Belt" already says where the first day belongs.
    function firstDayPlace(day) {
      return String(day?.title || "").match(/^First (?:evening|night|afternoon) (?:in|at) (.+)$/i)?.[1] || "";
    }

    function normalizeFirstDayTemplate(day, area) {
      const normalizedDay = {
        ...day,
        timeline: normalizeFirstDayTimeline(day.timeline, area)
      };

      // The day starts in the morning, so it isn't a first evening; where it happens stays the same.
      normalizedDay.title = String(normalizedDay.title || "").replace(/^First (?:evening|night|afternoon)\b/i, "First day");

      if (/arrival|first evening|arrival day/i.test(normalizedDay.rationale || "")) {
        normalizedDay.rationale = "This day starts earlier on purpose, so you can get into the city rhythm quickly and still keep the plan easy to enjoy.";
      }

      if (/arrival/i.test(normalizedDay.itemTitle || "")) {
        normalizedDay.itemTitle = "Morning start + neighborhood flow";
      }

      if (/arrival day|first night|settle in|check-?in/i.test(normalizedDay.itemBody || "")) {
        normalizedDay.itemBody = "Start the trip earlier in the day with one strong neighborhood stretch, a clear midday stop, and an evening that still feels easy instead of overloaded.";
      }

      if (/arrival day|late check-?in|travel delays/i.test(normalizedDay.fit || "")) {
        normalizedDay.fit = "It gives the first day a real daytime shape, so the trip feels active and personal right from the morning onward.";
      }

      return normalizedDay;
    }

    function formatTimelineMinutes(minutes) {
      const normalized = ((minutes % 1440) + 1440) % 1440;
      const hours24 = Math.floor(normalized / 60);
      const mins = normalized % 60;
      const meridiem = hours24 >= 12 ? "PM" : "AM";
      let hours12 = hours24 % 12;
      if (!hours12) hours12 = 12;
      return `${hours12}:${String(mins).padStart(2, "0")} ${meridiem}`;
    }

    function buildInsertedTimelineStep(kind, time, city, area, highlight) {
      const label = highlight || area;
      const citySpecificSteps = {
        Paris: {
          reset: { title: "Coffee and pastry stop", copy: "Take a short cafe break nearby so the morning feels like Paris, not just a route between pins." },
          followThrough: { title: "Side-street or riverside stroll", copy: "Give this side of Paris a little more room with an easy walk before dinner rather than jumping somewhere new." }
        },
        Rome: {
          reset: { title: "Espresso pause in the square", copy: "Stop for a quick espresso nearby so the day keeps its Roman rhythm without feeling rushed." },
          followThrough: { title: "Piazza pause and neighborhood wander", copy: "Use the afternoon for one more piazza or side street stretch so the area feels lived in, not rushed through." }
        },
        Tokyo: {
          reset: { title: "Convenience-store snack or coffee break", copy: "Pause for something quick nearby so the day stays grounded in the neighborhood instead of becoming too stop-and-go." },
          followThrough: { title: "Department store or side-street browse", copy: "Use the later stretch for an easy Tokyo follow-through that adds texture without adding real effort." }
        },
        "New York": {
          reset: { title: "Coffee and street-side reset", copy: "Grab a quick coffee and stay local so the day keeps its New York rhythm without adding another cross-town move." },
          followThrough: { title: "Block-by-block neighborhood walk", copy: "Give this part of the city a little more room so the day feels like a real neighborhood day, not just headline stops." }
        },
        London: {
          reset: { title: "Tea or coffee break nearby", copy: "Pause for a short break so the day stays comfortable and the neighborhood still has room to register." },
          followThrough: { title: "Side-street or park stretch", copy: "Let the afternoon breathe with one easy London walk instead of forcing another major attraction." }
        },
        Barcelona: {
          reset: { title: "Cafe con leche break", copy: "Take a lighter café pause nearby so the day keeps its Barcelona ease instead of feeling overmanaged." },
          followThrough: { title: "Shops or square-side wander", copy: "Use this stretch for one more easy neighborhood walk before the evening picks up." }
        },
        Lisbon: {
          reset: { title: "Pastel and coffee stop", copy: "Pause for a pastry and coffee so the hills and pace of the day stay enjoyable." },
          followThrough: { title: "Miradouro or side-street view stop", copy: "Add one easy Lisbon overlook or neighborhood lane before dinner rather than pushing into another district." }
        },
        Bangkok: {
          reset: { title: "Cafe or riverside cooldown", copy: "Use this break to cool down and reset nearby so the city still feels manageable and enjoyable." },
          followThrough: { title: "Market or riverfront follow-through", copy: "Give the area one more easy Bangkok moment before dinner, instead of turning the afternoon into another long transfer." }
        },
        Miami: {
          reset: { title: "Juice or coffee break", copy: "Pause for something easy nearby so the day keeps its beach-city energy without getting too full too fast." },
          followThrough: { title: "Boardwalk or neighborhood pause", copy: "Use the afternoon for one more local stretch before dinner rather than adding another full outing." }
        },
        Athens: {
          reset: { title: "Coffee and shaded reset", copy: "Take a short break nearby so the day stays comfortable, especially after the more exposed sights." },
          followThrough: { title: "Plaka or square-side wander", copy: "Let the afternoon breathe with one more easy Athens walk instead of adding another full ruin stop." }
        }
      };

      // Inserted steps are never specific venues, so they are always free-time blocks.
      const cityConfig = citySpecificSteps[city];
      if (cityConfig?.[kind]) {
        return { time, ...cityConfig[kind], kind: "flexible" };
      }

      if (kind === "reset") {
        return {
          time,
          title: `Coffee or reset near ${area}`,
          copy: `Use this stretch to pause, grab something easy, and stay in the same part of the city before moving into the next anchor.`,
          kind: "flexible"
        };
      }

      return {
        time,
        title: `Afternoon follow-through in ${area}`,
        copy: `Give ${label} a little more room with an easier follow-through stop, so the day feels fuller without becoming crowded.`,
        kind: "flexible"
      };
    }

    function expandTimelineSteps(timeline, city, area, highlight) {
      if (!Array.isArray(timeline) || timeline.length >= 5 || timeline.length < 3) return timeline;

      const expanded = timeline.map((step) => ({ ...step }));
      const stepMinutes = expanded.map((step) => parseTimelineTimeToMinutes(step.time));

      if (stepMinutes.some((value) => value === null)) {
        return timeline;
      }

      // Days that already schedule free time stay as written: padding them would invent stops.
      // So do researched days built from registry places: their timing is written deliberately
      // (a break inserted mid-visit would contradict "allow two hours").
      if (expanded.some((step) => step.kind === "flexible" || step.placeId)) return timeline;

      // Never pad a day with a kind of stop it already has (a second coffee break, a second stroll).
      const titles = expanded.map((step) => String(step.title || "").toLowerCase());
      const hasKind = {
        reset: titles.some((title) => /coffee|cafe|café|pastry|bakery|espresso|tea\b|breakfast/.test(title)),
        followThrough: titles.some((title) => /walk|stroll|wander|browse/.test(title))
      };

      if (expanded.length === 3) {
        const firstMinutes = stepMinutes[0];
        const secondMinutes = stepMinutes[1];
        const thirdMinutes = stepMinutes[2];
        const lateMorningMinutes = Math.max(firstMinutes + 90, Math.min(secondMinutes - 60, firstMinutes + 135));
        const midAfternoonMinutes = Math.max(secondMinutes + 120, Math.min(thirdMinutes - 90, secondMinutes + 180));

        return [
          expanded[0],
          ...(hasKind.reset ? [] : [buildInsertedTimelineStep("reset", formatTimelineMinutes(lateMorningMinutes), city, area, highlight)]),
          expanded[1],
          ...(hasKind.followThrough ? [] : [buildInsertedTimelineStep("followThrough", formatTimelineMinutes(midAfternoonMinutes), city, area, highlight)]),
          expanded[2]
        ];
      }

      const gaps = [];
      for (let index = 0; index < stepMinutes.length - 1; index += 1) {
        gaps.push({
          index,
          start: stepMinutes[index],
          end: stepMinutes[index + 1],
          size: stepMinutes[index + 1] - stepMinutes[index]
        });
      }

      const largestGap = gaps.sort((left, right) => right.size - left.size)[0];
      if (!largestGap || largestGap.size < 90) return timeline;

      const insertMinutes = Math.round((largestGap.start + largestGap.end) / 2 / 15) * 15;
      const preferredKind = largestGap.index === 0 || largestGap.end <= 13 * 60 ? "reset" : "followThrough";
      const fallbackKind = preferredKind === "reset" ? "followThrough" : "reset";
      const insertKind = !hasKind[preferredKind] ? preferredKind : (!hasKind[fallbackKind] ? fallbackKind : "");
      if (!insertKind) return timeline;
      const insertedStep = buildInsertedTimelineStep(insertKind, formatTimelineMinutes(insertMinutes), city, area, highlight);

      return [
        ...expanded.slice(0, largestGap.index + 1),
        insertedStep,
        ...expanded.slice(largestGap.index + 1)
      ];
    }

    function buildStayCard(city) {
      const stayAreas = getAreaSet(city).slice(0, 3);
      const recommendations = [
        {
          label: "More central",
          area: startWithCapital(stayAreas[0] || `${city} center`),
          copy: "Best when you want easier access to headline sights and do not mind a busier base."
        },
        {
          label: "More local",
          area: startWithCapital(stayAreas[1] || stayAreas[0] || `${city} neighborhood base`),
          copy: "Best when the trip should feel more neighborhood-led, with stronger food and street-level atmosphere."
        },
        {
          label: "Calmer option",
          area: startWithCapital(stayAreas[2] || stayAreas[1] || stayAreas[0] || `${city} quieter side`),
          copy: "Best when better sleep, easier pacing, or a little extra breathing room matters more than being in the thick of it."
        }
      ];

      if (hbState.appState.hotelName || hbState.appState.hotelArea || hbState.appState.hotelCheckIn || hbState.appState.hotelCheckOut) {
        const titleParts = [];
        if (hbState.appState.hotelName) titleParts.push(hbState.appState.hotelName);
        if (hbState.appState.hotelArea) titleParts.push(hbState.appState.hotelArea);
        const title = titleParts.join(" • ") || `Stay details in ${city}`;

        const copyParts = [];
        if (hbState.appState.hotelCheckIn) copyParts.push(`Check-in ${formatDateTime(hbState.appState.hotelCheckIn)}`);
        if (hbState.appState.hotelCheckOut) copyParts.push(`Check-out ${formatDateTime(hbState.appState.hotelCheckOut)}`);
        if (!copyParts.length) {
          copyParts.push("Hotel details saved. We can keep the trip centered around where you plan to stay.");
        }

        return {
          title,
          copy: `${copyParts.join(". ")}.`,
          tradeoffs: ["Your stay added", "Trip-centered planning", "Safety-aware location fit"],
          recommendations,
          meta: [
            {
              label: "Current setup",
              value: hbState.appState.hotelArea || hbState.appState.hotelName || `Stay details in ${city}`,
              copy: hbState.appState.hotelName && hbState.appState.hotelArea
                ? `${hbState.appState.hotelName} in ${hbState.appState.hotelArea}.`
                : "Your actual stay can now help shape the daily routing."
            },
            {
              label: "Why this helps",
            value: "Where you stay sets the rhythm",
              copy: "Once the base is known, it is easier to keep mornings, returns, and heavier sightseeing days more practical."
            }
          ]
        };
      }

      return {
        title: `Three strong areas to stay in ${city}`,
        copy: buildStayCopy(city),
        tradeoffs: ["Central vs. quiet", "Local vs. iconic", "Budget vs. comfort"],
        recommendations,
        meta: [
          {
            label: "Current setup",
            value: "Still choosing where to stay",
            copy: "These recommendations give you a few good areas to start with instead of an overwhelming hotel list."
          },
          {
            label: "Why this helps",
            value: "Location shapes the whole trip",
            copy: "A better base can reduce extra transit, make evenings easier, and improve how much the trip actually feels enjoyable."
          }
        ]
      };
    }

    function syncTripLogisticsInputs() {
      if (hbRefs.formBindings.tripHotelName) hbRefs.formBindings.tripHotelName.value = hbState.appState.hotelName;
      if (hbRefs.formBindings.tripHotelArea) hbRefs.formBindings.tripHotelArea.value = hbState.appState.hotelArea;
      if (hbRefs.formBindings.tripHotelCheckIn) hbRefs.formBindings.tripHotelCheckIn.value = hbState.appState.hotelCheckIn;
      if (hbRefs.formBindings.tripHotelCheckOut) hbRefs.formBindings.tripHotelCheckOut.value = hbState.appState.hotelCheckOut;
      if (hbRefs.formBindings.tripArrivalFlight) hbRefs.formBindings.tripArrivalFlight.value = hbState.appState.arrivalFlight;
      if (hbRefs.formBindings.tripDepartureFlight) hbRefs.formBindings.tripDepartureFlight.value = hbState.appState.departureFlight;

      const tripFlightLogistics = document.getElementById("trip-flight-logistics");
      if (tripFlightLogistics) {
        tripFlightLogistics.classList.toggle("hidden", hbState.appState.flightMode !== "have-flights");
      }
    }

    function syncPlanningInputsFromState() {
      hbRefs.formBindings.destination.value = hbState.appState.destination;
      hbRefs.formBindings.startDate.value = hbState.appState.startDate;
      hbRefs.formBindings.endDate.value = hbState.appState.endDate;
      hbRefs.formBindings.adults.value = hbState.appState.adults;
      hbRefs.formBindings.children.value = hbState.appState.children;
      hbRefs.formBindings.pets.value = hbState.appState.pets;
      hbRefs.formBindings.flightMode.value = hbState.appState.flightMode;
      hbRefs.formBindings.flightPreference.value = hbState.appState.flightPreference;
      hbRefs.formBindings.flightAirline.value = hbState.appState.flightAirline;
      hbRefs.formBindings.flightNumber.value = hbState.appState.flightNumber;
      hbRefs.formBindings.arrivalFlight.value = hbState.appState.arrivalFlight;
      hbRefs.formBindings.departureFlight.value = hbState.appState.departureFlight;
      hbRefs.formBindings.budget.value = hbState.appState.budget;
      hbRefs.formBindings.mustHaves.value = hbState.appState.mustHaves;
      if (hbRefs.formBindings.nonNegotiables) hbRefs.formBindings.nonNegotiables.value = hbState.appState.nonNegotiables || "";
      syncTripLogisticsInputs();
      hbUtils.updateModeUI?.();
      hbUtils.updateBudgetHelper?.();
      hbUtils.updateFlightUI?.();
      hbUtils.updateBuildFormHelpers?.();
      hbUtils.updatePreferenceHelpers?.();
      hbUtils.updateDestinationHelper?.();
      hbUtils.renderDestinationHero?.("build");
    }

    function updateStateFromTripLogistics() {
      hbState.appState.hotelName = hbRefs.formBindings.tripHotelName?.value.trim() || "";
      hbState.appState.hotelArea = hbRefs.formBindings.tripHotelArea?.value.trim() || "";
      hbState.appState.hotelCheckIn = hbRefs.formBindings.tripHotelCheckIn?.value || "";
      hbState.appState.hotelCheckOut = hbRefs.formBindings.tripHotelCheckOut?.value || "";

      if (hbState.appState.flightMode !== "not-needed") {
        hbState.appState.arrivalFlight = hbRefs.formBindings.tripArrivalFlight?.value || "";
        hbState.appState.departureFlight = hbRefs.formBindings.tripDepartureFlight?.value || "";
        hbRefs.formBindings.arrivalFlight.value = hbState.appState.arrivalFlight;
        hbRefs.formBindings.departureFlight.value = hbState.appState.departureFlight;
      }
    }

    // slot is the template's position in the day pool, so overrides follow the template, not the calendar day.
    // Written days (with their own timeline) keep their title and plan text, which describe the real stops;
    // the generic vibe copy names areas the day may never visit, so it only shapes the framing there.
    function applyVibeContentToDay(day, slot, isLastDay, vibeContent) {
      const next = { ...day };
      const keepWrittenPlan = Array.isArray(day.timeline) && day.timeline.length > 0;

      if (slot === 1) {
        next.rationale = vibeContent.dayTwoRationale;
        next.timeShape = vibeContent.dayTwoTimeShape;
        next.fit = vibeContent.dayTwoFit;
        if (!keepWrittenPlan) {
          next.title = vibeContent.dayTwoTitle;
          next.itemTitle = vibeContent.dayTwoItemTitle;
          next.itemBody = vibeContent.dayTwoItemBody;
        }
      }

      if (slot === 3) {
        next.rationale = vibeContent.signatureRationale;
        next.timeShape = vibeContent.signatureTimeShape;
        next.fit = vibeContent.signatureFit;
        if (!keepWrittenPlan) {
          next.title = vibeContent.signatureTitle;
          next.itemTitle = vibeContent.signatureItemTitle;
          next.itemBody = vibeContent.signatureItemBody;
        }
      }

      if (isLastDay) {
        next.fit = vibeContent.finalFit;
        if (!keepWrittenPlan) next.itemBody = vibeContent.finalItemBody;
      }

      return next;
    }

    // ---- Journal (scripts/trip-journal.js): notes, check-ins and photos beside the itinerary ----
    let journalView = null;

    function loadJournalFrom(appState) {
      hbState.tripView = "plan";
      hbState.appState.journal = window.HB_TRIP_JOURNAL.normalize(appState?.journal, { note: appState?.journalEntry, mood: appState?.journalMood });
      delete hbState.appState.journalEntry;
      delete hbState.appState.journalMood;
    }

    function getJournalEntry(key) {
      return hbState.appState.journal?.entries?.[key] || null;
    }

    // Match entries to the stops about to be drawn. Stops need their stable ids first.
    function refreshJournalView() {
      window.HB_TRIP_FORMAT.ensureIds(hbState.currentTrip);
      journalView = window.HB_TRIP_JOURNAL.resolve(hbState.currentTrip, hbState.appState.journal);
    }

    // Writing in the journal makes this a trip worth keeping, so it starts saving if it wasn't already.
    function saveJournalEntry(key, patch) {
      hbState.appState.journal = window.HB_TRIP_JOURNAL.updateEntry(hbState.appState.journal, key, patch);
      hbState.tripAutosaveEnabled = true;
      return persistTripDraft({ silent: true });
    }

    function getJournalTarget({ dayId = "", stepIndex = null, key = "" } = {}) {
      if (key) {
        return { key, kicker: key === "trip" ? "Whole trip" : "No longer in your plan", title: key === "trip" ? hbState.currentTrip.title : getJournalEntry(key)?.title || "Earlier stop", canCheckIn: key.startsWith("stop:") };
      }
      const day = findDay(dayId);
      if (!day) return null;
      if (stepIndex === null || stepIndex === undefined || stepIndex === "") {
        return { key: window.HB_TRIP_JOURNAL.dayKey(dayId), kicker: `${day.dayLabel} · ${day.date}`, title: day.title, canCheckIn: false };
      }
      const step = day.item?.timeline?.[Number(stepIndex)];
      if (!step) return null;
      return { key: journalView.keyFor(dayId, Number(stepIndex)), kicker: [day.dayLabel, step.time].filter(Boolean).join(" · "), title: step.title, placeId: step.place?.id || "", canCheckIn: true };
    }

    const journalMeta = (target) => ({ title: target.title, ...(target.placeId ? { placeId: target.placeId } : {}) });

    function toggleCheckIn(dayId, stepIndex) {
      const target = getJournalTarget({ dayId, stepIndex });
      if (!target) return;
      const visitedAt = getJournalEntry(target.key)?.visitedAt ? "" : new Date().toISOString();
      saveJournalEntry(target.key, { ...journalMeta(target), visitedAt });
      renderTrip();
      document.querySelector(`[data-action="journal-check-in"][data-day-id="${CSS.escape(dayId)}"][data-step-index="${Number(stepIndex)}"]`)?.focus({ preventScroll: true });
    }

    function renderJournalPhotos(photos, limit = Infinity) {
      if (!photos?.length) return "";
      const shown = photos.slice(0, limit);
      return `<div class="journal-photos">${shown.map((photo, index) => `<img class="journal-photo" data-journal-photo="${escapeHtml(photo.id)}" alt="Your photo ${index + 1} of ${photos.length}" />`).join("")}${photos.length > shown.length ? `<span class="journal-photo-more">+${photos.length - shown.length}</span>` : ""}</div>`;
    }

    // Photos live on this device only; say so where one is missing instead of showing a broken image.
    function hydrateJournalPhotos(container = document) {
      container.querySelectorAll("img[data-journal-photo]:not([src])").forEach(async (image) => {
        const url = await window.HB_TRIP_JOURNAL.photoUrl(image.dataset.journalPhoto);
        if (url) {
          image.src = url;
          return;
        }
        const missing = document.createElement("span");
        missing.className = "journal-photo is-missing";
        missing.textContent = "Photo not on this device";
        image.replaceWith(missing);
      });
    }

    function renderJournalContent(entry) {
      return `${entry?.note?.trim() ? `<p class="journal-note">${escapeHtml(entry.note.trim())}</p>` : ""}${renderJournalPhotos(entry?.photos, 4)}`;
    }

    function renderStopJournal(day, stepIndex) {
      const entry = getJournalEntry(journalView.keyFor(day.id, stepIndex));
      const at = `data-day-id="${escapeHtml(day.id)}" data-step-index="${stepIndex}"`;
      const hasContent = Boolean(entry?.note?.trim() || entry?.photos?.length);
      return `
        <div class="journal-strip">
          ${renderJournalContent(entry)}
          <div class="journal-actions">
            <button class="journal-check-in" data-action="journal-check-in" ${at} aria-pressed="${Boolean(entry?.visitedAt)}" type="button">
              <span class="material-symbols-outlined" aria-hidden="true">${entry?.visitedAt ? "check_circle" : "location_on"}</span>${entry?.visitedAt ? "Visited" : "Check in"}
            </button>
            <button class="journal-open" data-action="journal-open" ${at} type="button">
              <span class="material-symbols-outlined" aria-hidden="true">edit_note</span>${hasContent ? "Edit journal" : "Add note or photos"}
            </button>
          </div>
        </div>
      `;
    }

    function renderDayJournal(day) {
      const entry = getJournalEntry(window.HB_TRIP_JOURNAL.dayKey(day.id));
      return `
        <div class="journal-day">
          ${entry ? `<p class="trip-day-section-label">Your day</p>${renderJournalContent(entry)}` : ""}
          <button class="journal-open" data-action="journal-open" data-day-id="${escapeHtml(day.id)}" type="button">
            <span class="material-symbols-outlined" aria-hidden="true">edit_note</span>${entry ? "Edit this day's journal" : "Write about this day"}
          </button>
        </div>
      `;
    }

    function renderTripJournalPanel() {
      const panel = document.getElementById("trip-journal-panel");
      if (!panel) return;
      const totals = window.HB_TRIP_JOURNAL.summarize(hbState.appState.journal);
      const tripEntry = getJournalEntry("trip");
      const count = (value, one, many) => `<li><strong>${value}</strong> ${value === 1 ? one : many}</li>`;
      panel.innerHTML = `
        <p class="text-xs font-semibold uppercase tracking-[0.14em] text-primary">Travel journal</p>
        <h4 class="mt-1 font-display text-xl font-bold">Remember how it felt</h4>
        <p class="mt-2 text-sm leading-6 text-muted">Check in at stops, and add notes and photos as you go. Notes are saved with this trip in this browser. Photos stay on this device: they aren't in backups or shared links.</p>
        <ul class="journal-totals" aria-label="Journal so far">
          ${count(totals.visited, "stop visited", "stops visited")}
          ${count(totals.notes, "note", "notes")}
          ${count(totals.photos, "photo", "photos")}
        </ul>
        ${tripEntry ? renderJournalContent(tripEntry) : ""}
        <button class="journal-open" data-action="journal-open" data-journal-key="trip" type="button">
          <span class="material-symbols-outlined" aria-hidden="true">edit_note</span>${tripEntry ? "Edit the trip note" : "Write about the whole trip"}
        </button>
        ${journalView.leftover.length ? `
          <div class="journal-leftover">
            <p class="trip-day-section-label">From stops no longer in your plan</p>
            ${journalView.leftover.map((key) => `
              <div class="journal-leftover-item">
                <p class="journal-leftover-title">${escapeHtml(getJournalEntry(key).title || "Earlier day")}${getJournalEntry(key).visitedAt ? " · visited" : ""}</p>
                ${renderJournalContent(getJournalEntry(key))}
                <button class="journal-open" data-action="journal-open" data-journal-key="${escapeHtml(key)}" type="button">Edit</button>
              </div>
            `).join("")}
          </div>
        ` : ""}
      `;
    }

    // One editor for a stop, a day or the whole trip. Everything saves as it changes, so closing the
    // dialog any way at all keeps the work.
    function openJournal(options) {
      const target = getJournalTarget(options);
      if (!target) return;
      const journals = window.HB_TRIP_JOURNAL;
      const entry = () => getJournalEntry(target.key) || { note: "", visitedAt: "", photos: [] };
      const overlay = openDialog("journal-dialog", "journal-dialog-title", `
        <p class="hb-dialog-label">${escapeHtml(target.kicker)}</p>
        <h2 id="journal-dialog-title" class="hb-dialog-title">${escapeHtml(target.title)}</h2>
        ${target.canCheckIn ? `<label class="journal-visited"><input type="checkbox" data-journal-visited ${entry().visitedAt ? "checked" : ""}> I've been here</label>` : ""}
        <label class="hb-dialog-label" for="journal-note-field">Your note</label>
        <textarea id="journal-note-field" class="hb-dialog-field journal-note-field" maxlength="${journals.LIMITS.note}" placeholder="What do you want to remember?">${escapeHtml(entry().note)}</textarea>
        <p class="hb-dialog-label">Photos</p>
        <div class="journal-dialog-photos" data-journal-photos></div>
        <label class="hb-dialog-secondary journal-add-photo">Add photos<input class="sr-only" type="file" accept="image/*" multiple data-journal-files></label>
        <p class="hb-dialog-copy">Photos are resized copies stored on this device only. They aren't in backups or shared links, so keep your originals.</p>
        <p class="hb-dialog-status" role="status" aria-live="polite" data-journal-status></p>
        <div class="hb-dialog-actions"><button type="button" class="hb-dialog-primary" data-dialog-close>Done</button></div>
      `);
      overlay.dataset.returnFocus = ""; // Focus goes back to this exact stop, in the handler below.
      const status = overlay.querySelector("[data-journal-status]");
      const note = overlay.querySelector("#journal-note-field");
      const files = overlay.querySelector("[data-journal-files]");
      let timer = 0;
      const save = (patch) => {
        const saved = saveJournalEntry(target.key, { ...journalMeta(target), ...patch });
        status.textContent = saved ? "Saved" : "Couldn't save: this browser's storage is full or blocked. Copy your note before you close this.";
        return saved;
      };
      const saveNote = () => {
        window.clearTimeout(timer);
        timer = 0;
        if (note.value !== entry().note) save({ note: note.value });
      };
      const drawPhotos = () => {
        const wrap = overlay.querySelector("[data-journal-photos]");
        const photos = entry().photos || [];
        wrap.innerHTML = photos.map((photo, index) => `
          <figure class="journal-dialog-photo">
            <img class="journal-photo" data-journal-photo="${escapeHtml(photo.id)}" alt="Your photo ${index + 1} of ${photos.length}" />
            <button type="button" data-remove-photo="${escapeHtml(photo.id)}" aria-label="Remove photo ${index + 1}">Remove</button>
          </figure>`).join("");
        hydrateJournalPhotos(wrap);
        wrap.querySelectorAll("[data-remove-photo]").forEach((button) => {
          button.onclick = async () => {
            if (!window.confirm("Remove this photo from your journal? This deletes the copy stored here.")) return;
            const id = button.dataset.removePhoto;
            if (!save({ photos: entry().photos.filter((photo) => photo.id !== id) })) return;
            const others = readTripCollection().trips.map((item) => item.draft?.appState?.journal);
            await journals.deletePhotos(journals.unusedPhotoIds([id], others)).catch(() => {});
            drawPhotos();
            status.textContent = "Photo removed";
          };
        });
      };

      note.addEventListener("input", () => {
        status.textContent = "";
        window.clearTimeout(timer);
        timer = window.setTimeout(saveNote, 600);
      });
      overlay.querySelector("[data-journal-visited]")?.addEventListener("change", (event) => save({ visitedAt: event.target.checked ? new Date().toISOString() : "" }));
      files.addEventListener("change", async () => {
        const chosen = [...files.files];
        files.value = "";
        const room = journals.LIMITS.photos - (entry().photos || []).length;
        const problems = chosen.length > room ? [`Each journal entry holds up to ${journals.LIMITS.photos} photos.`] : [];
        let added = 0;
        files.disabled = true;
        for (const file of chosen.slice(0, Math.max(0, room))) {
          status.textContent = `Adding photo ${added + 1} of ${Math.min(chosen.length, room)}…`;
          try {
            const photo = await journals.addPhoto(file);
            if (!save({ photos: [...(entry().photos || []), photo] })) {
              await journals.deletePhotos([photo.id]).catch(() => {});
              problems.push("The photo couldn't be saved.");
              break;
            }
            added += 1;
          } catch (error) {
            problems.push(error.message);
          }
        }
        files.disabled = false;
        drawPhotos();
        status.textContent = [added ? `${added} photo${added === 1 ? "" : "s"} added.` : "", ...problems].filter(Boolean).join(" ");
      });
      overlay.querySelector("[data-dialog-close]").onclick = () => closeDialog("journal-dialog");
      overlay.addEventListener("hb:close", () => {
        saveNote();
        renderTrip();
        const at = options.key ? `[data-journal-key="${CSS.escape(options.key)}"]` : `[data-day-id="${CSS.escape(options.dayId)}"]${options.stepIndex === null || options.stepIndex === undefined ? ":not([data-step-index])" : `[data-step-index="${Number(options.stepIndex)}"]`}`;
        // The plan and the recap both have this button; return to the one on screen.
        const view = hbState.tripView === "recap" ? "#trip-recap" : ":is(.trip-workspace-plan, #trip-journal-panel)";
        document.querySelector(`${view} [data-action="journal-open"]${at}`)?.focus({ preventScroll: true });
      });
      drawPhotos();
    }

    function cloneData(data) {
      return JSON.parse(JSON.stringify(data));
    }

    function formatDraftSavedAt(date = new Date()) {
      return date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    }

    function getStoredTripDraft() {
      try {
        const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
        if (!raw) return null;
        const draft = JSON.parse(raw);
        if (!draft || typeof draft !== "object") return null;
        return draft;
      } catch (error) {
        return null;
      }
    }

    function getStoredTripProfile() {
      try {
        const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
        if (!raw) return null;
        const profile = JSON.parse(raw);
        if (!profile || typeof profile !== "object") return null;
        return profile;
      } catch (error) {
        return null;
      }
    }

    function hydrateTripProfile() {
      const stored = getStoredTripProfile();
      if (!stored) return;
      hbState.tripProfile = {
        ...hbState.tripProfile,
        displayName: stored.displayName || "",
        email: stored.email || "",
        homeAirport: stored.homeAirport || ""
      };
      if (stored.accountMethod) {
        hbState.appState.accountMethod = stored.accountMethod === "guest" ? "guest" : "local";
      }
    }

    function updateTripProfileFromInputs() {
      const getProfileInputValue = (savedId, modalId) => {
        const savedInput = document.getElementById(savedId);
        const modalInput = document.getElementById(modalId);
        const input = [savedInput, modalInput].find((field) => field && getComputedStyle(field).display !== "none") || savedInput || modalInput;
        return input?.value.trim() || "";
      };
      hbState.tripProfile = {
        ...hbState.tripProfile,
        displayName: getProfileInputValue("trip-profile-name-input", "local-account-name-input"),
        email: getProfileInputValue("trip-profile-email-input", "local-account-email-input"),
        homeAirport: getProfileInputValue("trip-profile-airport-input", "local-account-airport-input")
      };
    }

    function persistTripProfile(options = {}) {
      const { feedback = "Profile saved" } = options;
      updateTripProfileFromInputs();
      const payload = {
        ...hbState.tripProfile,
        accountMethod: hbState.appState.accountMethod || "guest",
        savedAt: formatDraftSavedAt()
      };

      try {
        window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(payload));
        hbState.profileSaveFeedback = feedback;
        window.setTimeout(() => {
          if (hbState.profileSaveFeedback !== feedback) return;
          hbState.profileSaveFeedback = "";
          if (hbState.activePanelId === "saved-panel") renderSavedPanel();
        }, 2400);
        return true;
      } catch (error) {
        hbState.profileSaveFeedback = "Unable to save profile on this browser";
        return false;
      }
    }

    function getDraftMetaFromPayload(payload) {
      if (!payload) return null;
      const trip = payload.currentTrip || payload.liveDraftTrip || null;
      const changeItems = getTripChangeItems(trip);
      return {
        savedAt: payload.savedAt || "",
        savedAtMs: payload.savedAtMs || 0,
        destination: payload.appState?.destination || hbState.appState.destination,
        title: trip?.title || "Saved trip draft",
        days: trip?.days?.length || 0,
        changeCount: changeItems.length,
        changeSummary: getTripChangeSummary(trip, "")
      };
    }

    function hydrateSavedDraftStatus() {
      hbState.savedDraft = getDraftMetaFromPayload(getStoredTripDraft());
    }

    // ---- Look back (scripts/trip-recap.js): the journal as a day-by-day story and a printable book ----
    const longDate = (iso, options = { weekday: "long", day: "numeric", month: "long" }) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { ...options, timeZone: "UTC" }) : "");

    function isRecorded(dayId, stepIndex) {
      return Boolean(getJournalEntry(journalView?.keyFor(dayId, stepIndex)));
    }

    function getTripRecap() {
      const maps = window.HB_TRIP_MAP;
      return window.HB_TRIP_RECAP.buildRecap({
        trip: hbState.currentTrip,
        journal: hbState.appState.journal,
        resolved: journalView,
        mapped: maps?.collectStops(hbState.currentTrip) || [],
        distanceKm: maps?.distanceKm,
        isoDate: getTripDayIsoDate
      });
    }

    function getRecapDates() {
      const start = getTripDayIsoDate(0);
      const end = getTripDayIsoDate((hbState.currentTrip?.days?.length || 1) - 1);
      const full = { day: "numeric", month: "long", year: "numeric" };
      return start ? (start === end ? longDate(start, full) : `${longDate(start, full)} to ${longDate(end, full)}`) : "";
    }

    function getRecapStats(stats) {
      const count = (value, one, many) => (value ? [[String(value), value === 1 ? one : many]] : []);
      const distance = window.HB_TRIP_RECAP.formatDistance(stats.distanceKm);
      return [
        ...count(stats.days, "day", "days"),
        ...count(stats.visited, "stop visited", "stops visited"),
        ...(distance ? [[distance, "between stops, in straight lines"]] : []),
        ...count(stats.photos, "photo", "photos"),
        ...count(stats.notes, "note", "notes")
      ];
    }

    function renderRecapEntry(entry) {
      const photos = entry?.photos || [];
      return `${entry?.note?.trim() ? `<p class="journal-note">${escapeHtml(entry.note.trim())}</p>` : ""}${photos.length ? `
        <div class="recap-photos">${photos.map((photo, index) => `<button class="recap-photo" data-action="view-photo" data-photo-id="${escapeHtml(photo.id)}" type="button" aria-label="Open photo ${index + 1} of ${photos.length}"><img class="journal-photo" data-journal-photo="${escapeHtml(photo.id)}" alt="" /></button>`).join("")}</div>` : ""}`;
    }

    function renderTripRecap() {
      const panel = document.getElementById("trip-recap");
      if (!panel) return;
      const recap = getTripRecap();
      if (recap.isEmpty) {
        panel.innerHTML = `
          <div class="recap-empty">
            <h4 class="font-display text-xl font-bold">Your story starts with the first check-in</h4>
            <p>Check in at a stop, or add a note or photo, and it appears here day by day. When you're home, you can turn it into a trip book.</p>
            <button class="recap-primary" data-action="trip-view" data-view="plan" type="button">Go to the plan</button>
          </div>`;
        return;
      }
      // The cover already shows this one large.
      const tripEntry = recap.tripEntry && { ...recap.tripEntry, photos: recap.tripEntry.photos.filter((photo) => photo.id !== recap.coverPhoto?.id) };
      const editButton = (attributes, label) => `<button class="recap-edit" data-action="journal-open" ${attributes} type="button">${label}</button>`;
      panel.innerHTML = `
        <header class="recap-cover">
          ${recap.coverPhoto ? `<img class="recap-cover-photo" data-journal-photo="${escapeHtml(recap.coverPhoto.id)}" alt="" />` : ""}
          <div class="recap-cover-copy">
            <p>${escapeHtml([hbState.appState.destination, getRecapDates()].filter(Boolean).join(" · "))}</p>
            <h4 class="font-display">${escapeHtml(hbState.currentTrip.title)}</h4>
          </div>
        </header>
        <dl class="recap-stats">${getRecapStats(recap.stats).map(([value, label]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>
        ${renderRecapEntry(tripEntry)}
        <div class="recap-actions">
          <button class="recap-primary" data-action="print-trip-book" type="button">Make a trip book (PDF)</button>
          ${editButton('data-journal-key="trip"', recap.tripEntry ? "Edit the trip note" : "Write about the whole trip")}
          <p class="recap-status" role="status" aria-live="polite"></p>
        </div>
        ${recap.days.map((day) => `
          <section class="recap-day">
            <h5>${escapeHtml(day.dayLabel)}${day.date ? ` · ${escapeHtml(longDate(day.date))}` : ""}</h5>
            <p class="recap-day-title">${escapeHtml(day.title)}</p>
            ${renderRecapEntry(day.entry)}
            <ol class="recap-stops">${day.stops.map((stop) => `
              <li class="recap-stop" data-day-id="${escapeHtml(stop.dayId)}" data-step-index="${stop.stepIndex}">
                <p class="recap-stop-title">${stop.number ? `<span class="route-pin-number" style="--pin-color: ${stop.color}">${stop.number}</span>` : ""}${escapeHtml(stop.title)}</p>
                ${renderRecapEntry(stop.entry)}
                <div class="recap-stop-actions">
                  ${stop.number ? `<button class="recap-edit" data-action="focus-trip-step" data-day-id="${escapeHtml(stop.dayId)}" data-step-index="${stop.stepIndex}" type="button">Show on map</button>` : ""}
                  ${editButton(`data-day-id="${escapeHtml(stop.dayId)}" data-step-index="${stop.stepIndex}"`, "Edit")}
                </div>
              </li>`).join("")}</ol>
            ${editButton(`data-day-id="${escapeHtml(day.dayId)}"`, day.entry ? "Edit this day's journal" : "Write about this day")}
          </section>`).join("")}
        ${recap.leftover.length ? `
          <section class="recap-day">
            <h5>Also from this trip</h5>
            <ol class="recap-stops">${recap.leftover.map((item) => `
              <li class="recap-stop"><p class="recap-stop-title">${escapeHtml(item.title)}</p>${renderRecapEntry(item.entry)}${editButton(`data-journal-key="${escapeHtml(item.key)}"`, "Edit")}</li>`).join("")}</ol>
          </section>` : ""}
      `;
    }

    function applyTripView() {
      const isRecap = hbState.tripView === "recap";
      document.getElementById("trip-card")?.classList.toggle("is-recap", isRecap);
      document.querySelectorAll("[data-action='trip-view'][aria-pressed]").forEach((button) => {
        button.setAttribute("aria-pressed", String((button.dataset.view === "recap") === isRecap));
      });
      const panel = document.getElementById("trip-recap");
      if (!panel) return;
      panel.hidden = !isRecap;
      if (isRecap) renderTripRecap();
      else panel.innerHTML = "";
    }

    function setTripView(view) {
      hbState.tripView = view === "recap" ? "recap" : "plan";
      hbState.currentTripMapQuery = "";
      hbState.currentTripMapStepIndex = null;
      renderTrip();
      document.querySelector(`[data-action="trip-view"][data-view="${hbState.tripView}"][aria-pressed]`)?.focus({ preventScroll: true });
    }

    async function viewPhoto(photoId) {
      const url = await window.HB_TRIP_JOURNAL.photoUrl(photoId);
      if (!url) return;
      const overlay = openDialog("photo-dialog", "photo-dialog-title", `
        <h2 id="photo-dialog-title" class="sr-only">Photo</h2>
        <img class="recap-photo-full" src="${escapeHtml(url)}" alt="Your photo" />
        <div class="hb-dialog-actions"><button type="button" class="hb-dialog-primary" data-dialog-close>Close</button></div>
      `);
      overlay.dataset.returnFocus = ""; // Focus goes back to this exact photo.
      overlay.classList.add("hb-dialog--wide");
      overlay.querySelector("[data-dialog-close]").onclick = () => closeDialog("photo-dialog");
      overlay.addEventListener("hb:close", () => document.querySelector(`#trip-recap [data-photo-id="${CSS.escape(photoId)}"]`)?.focus({ preventScroll: true }));
    }

    // The trip book: a cover, the map, then each day's notes and photos. Printed by the browser, which
    // also offers "Save as PDF", so nothing is uploaded.
    function renderTripBook(mapImage = "") {
      const recap = getTripRecap();
      const view = getPrintContainer();
      const photoUrl = window.HB_TRIP_JOURNAL.loadedPhotoUrl;
      const renderEntry = (entry) => {
        const photos = (entry?.photos || []).map((photo) => photoUrl(photo.id)).filter(Boolean);
        return `${entry?.note?.trim() ? `<p class="book-note">${escapeHtml(entry.note.trim())}</p>` : ""}${photos.length ? `<div class="book-photos${photos.length === 1 ? " is-single" : ""}">${photos.map((url) => `<img src="${escapeHtml(url)}" alt="" />`).join("")}</div>` : ""}`;
      };
      const cover = recap.coverPhoto ? photoUrl(recap.coverPhoto.id) : "";
      view.className = "is-book";
      view.innerHTML = `
        <header class="book-cover">
          <p class="print-brand">The Fullest Life Travel</p>
          ${cover ? `<img class="book-cover-photo" src="${escapeHtml(cover)}" alt="" />` : ""}
          <h1>${escapeHtml(hbState.currentTrip.title)}</h1>
          <p class="book-dates">${escapeHtml([hbState.appState.destination, getRecapDates()].filter(Boolean).join(" · "))}</p>
          <p class="book-stats">${getRecapStats(recap.stats).map(([value, label]) => `<span><strong>${escapeHtml(value)}</strong> ${escapeHtml(label)}</span>`).join("")}</p>
        </header>
        ${mapImage || recap.tripEntry ? `
          <section class="book-overview">
            ${recap.tripEntry ? renderEntry({ ...recap.tripEntry, photos: recap.tripEntry.photos.filter((photo) => photo.id !== recap.coverPhoto?.id) }) : ""}
            ${mapImage ? `<figure class="book-map"><img src="${escapeHtml(mapImage)}" alt="" /><figcaption>Stops in order; lines aren't exact routes. OpenFreeMap © OpenMapTiles. Data from OpenStreetMap.</figcaption></figure>` : ""}
          </section>` : ""}
        ${recap.days.map((day) => `
          <section class="book-day">
            <h2>${escapeHtml(day.dayLabel)}${day.date ? ` · ${escapeHtml(longDate(day.date))}` : ""}</h2>
            <p class="book-day-title">${escapeHtml(day.title)}</p>
            ${renderEntry(day.entry)}
            ${day.stops.map((stop) => `<article class="book-stop"><h3>${escapeHtml(stop.title)}</h3>${renderEntry(stop.entry)}</article>`).join("")}
          </section>`).join("")}
        ${recap.leftover.length ? `<section class="book-day"><h2>Also from this trip</h2>${recap.leftover.map((item) => `<article class="book-stop"><h3>${escapeHtml(item.title)}</h3>${renderEntry(item.entry)}</article>`).join("")}</section>` : ""}
      `;
      return view;
    }

    async function printTripBook() {
      const status = document.querySelector("#trip-recap .recap-status");
      if (hbState.isPrintingBook) return;
      hbState.isPrintingBook = true;
      if (status) status.textContent = "Preparing your trip book…";
      try {
        renderTripMap("all");
        const ids = window.HB_TRIP_JOURNAL.photoIds(hbState.appState.journal);
        const found = await Promise.all(ids.map((id) => window.HB_TRIP_JOURNAL.photoUrl(id)));
        const missing = found.filter((url) => !url).length;
        const mapImage = document.getElementById("trip-map-canvas")?.hidden ? "" : await window.HB_TRIP_MAP.snapshot();
        const view = renderTripBook(mapImage);
        // Printing doesn't wait for pictures, so load every one first.
        await Promise.all([...view.querySelectorAll("img")].map((image) => image.decode().catch(() => {})));
        if (status) status.textContent = `Choose "Save as PDF" in the print window to keep a copy.${missing ? ` ${missing} photo${missing === 1 ? " isn't" : "s aren't"} on this device and ${missing === 1 ? "was" : "were"} left out.` : ""}`;
        window.print();
      } catch {
        if (status) status.textContent = "The trip book couldn't be prepared in this browser.";
      } finally {
        hbState.isPrintingBook = false;
      }
    }

    // ---- Trip collection (several trips per browser) ----
    // The v1 draft key stays the working copy of the active trip, so every existing edit/save/
    // restore path is unchanged. The collection keeps a saved copy of each trip's draft.

    function readTripCollection() {
      try {
        const parsed = JSON.parse(window.localStorage.getItem(TRIPS_STORAGE_KEY) || "null");
        if (parsed && Array.isArray(parsed.trips)) return parsed;
      } catch (error) {
        // Fall through to an empty collection; the working draft is untouched.
      }
      return { activeTripId: null, trips: [] };
    }

    function writeTripCollection(collection) {
      window.localStorage.setItem(TRIPS_STORAGE_KEY, JSON.stringify(collection));
      scheduleAccountSync();
    }

    function describeTripEntry(draft) {
      const trip = draft.currentTrip || {};
      return {
        id: trip.tripId,
        title: trip.title || "Untitled trip",
        destination: draft.appState?.destination || "",
        startDate: draft.appState?.startDate || "",
        endDate: draft.appState?.endDate || "",
        days: trip.days?.length || 0,
        versionCount: draft.alternateTrips?.length || 0,
        updatedAtMs: draft.savedAtMs || Date.now(),
        draft
      };
    }

    function upsertTripEntry(draft, { makeActive = true } = {}) {
      const id = draft?.currentTrip?.tripId;
      if (!id) return;
      const collection = readTripCollection();
      const entry = describeTripEntry(draft);
      const index = collection.trips.findIndex((item) => item.id === id);
      if (index === -1) collection.trips.push(entry);
      else collection.trips[index] = entry;
      if (makeActive) collection.activeTripId = id;
      writeTripCollection(collection);
    }

    // One-time move from the single-draft layout. The old key keeps working as the active
    // trip's working copy, and an untouched copy is kept as a fallback.
    function migrateToTripCollection() {
      if (window.localStorage.getItem(TRIPS_STORAGE_KEY)) return;
      const draft = getStoredTripDraft();
      if (!draft?.currentTrip) {
        writeTripCollection({ activeTripId: null, trips: [] });
        return;
      }
      if (!window.localStorage.getItem(PREMIGRATION_STORAGE_KEY)) {
        window.localStorage.setItem(PREMIGRATION_STORAGE_KEY, JSON.stringify(draft));
      }
      draft.currentTrip.tripId = draft.currentTrip.tripId || window.HB_TRIP_FORMAT.newId("trp");
      window.HB_TRIP_FORMAT.ensureIds(draft.currentTrip);
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
      writeTripCollection({ activeTripId: draft.currentTrip.tripId, trips: [describeTripEntry(draft)] });
    }

    // Save the trip on screen before leaving it, but only when it really is the saved trip
    // (after a build or restore); otherwise the stored copy is already the truth.
    function saveActiveTripBeforeLeaving() {
      if (hbState.tripAutosaveEnabled && hbState.currentTrip) persistTripDraft({ silent: true });
    }

    function loadTripEntryIntoWorkspace(entry) {
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(entry.draft));
      window.localStorage.setItem(BOOKING_STORAGE_KEY, JSON.stringify({
        savedAt: entry.draft.savedAt || formatDraftSavedAt(),
        destination: entry.draft.appState?.destination || "",
        items: cloneData(entry.draft.bookingItems || {})
      }));
      const collection = readTripCollection();
      collection.activeTripId = entry.id;
      writeTripCollection(collection);
      hbState.openDayDetails = new Set();
      return restoreSavedDraft();
    }

    function openTripFromCollection(tripId) {
      saveActiveTripBeforeLeaving();
      const entry = readTripCollection().trips.find((item) => item.id === tripId);
      if (!entry) return false;
      const opened = loadTripEntryIntoWorkspace(entry);
      if (opened) hbState.draftSaveFeedback = `Opened "${entry.title}"`;
      return opened;
    }

    function renameTripInCollection(tripId, title) {
      const cleanTitle = String(title || "").trim().slice(0, 80);
      if (!cleanTitle) return false;
      const collection = readTripCollection();
      const entry = collection.trips.find((item) => item.id === tripId);
      if (!entry) return false;
      entry.title = cleanTitle;
      entry.draft.currentTrip.title = cleanTitle;
      if (entry.draft.liveDraftTrip) entry.draft.liveDraftTrip.title = cleanTitle;
      writeTripCollection(collection);
      if (hbState.currentTrip?.tripId === tripId) {
        hbState.currentTrip.title = cleanTitle;
        if (hbState.liveDraftTrip) hbState.liveDraftTrip.title = cleanTitle;
        persistTripDraft({ silent: true });
      }
      return true;
    }

    function duplicateTripInCollection(tripId) {
      saveActiveTripBeforeLeaving();
      const collection = readTripCollection();
      const entry = collection.trips.find((item) => item.id === tripId);
      if (!entry) return null;
      const draft = cloneData(entry.draft);
      const newTripId = window.HB_TRIP_FORMAT.newId("trp");
      draft.currentTrip.tripId = newTripId;
      draft.currentTrip.title = `${entry.title} (copy)`;
      if (draft.liveDraftTrip) {
        draft.liveDraftTrip.tripId = newTripId;
        draft.liveDraftTrip.title = draft.currentTrip.title;
      }
      // A duplicate is a fresh plan; what happened on the original trip stays with the original.
      if (draft.appState) {
        draft.appState.journal = { entries: {} };
        delete draft.appState.journalEntry;
        delete draft.appState.journalMood;
      }
      draft.savedAtMs = Date.now();
      collection.trips.push(describeTripEntry(draft));
      writeTripCollection(collection);
      return newTripId;
    }

    // Deleting the active trip opens the most recently updated remaining trip, or clears the
    // workspace when none are left. The caller confirms with the visitor first.
    function deleteTripFromCollection(tripId) {
      const collection = readTripCollection();
      const remaining = collection.trips.filter((item) => item.id !== tripId);
      if (remaining.length === collection.trips.length) return false;
      const removed = collection.trips.find((item) => item.id === tripId);
      const wasActive = collection.activeTripId === tripId || hbState.currentTrip?.tripId === tripId;
      collection.trips = remaining;
      if (wasActive) collection.activeTripId = null;
      writeTripCollection(collection);
      const journals = window.HB_TRIP_JOURNAL;
      if (journals) {
        const photos = journals.photoIds(removed.draft?.appState?.journal);
        journals.deletePhotos(journals.unusedPhotoIds(photos, remaining.map((item) => item.draft?.appState?.journal))).catch(() => {});
      }
      if (!wasActive) return true;
      const next = [...remaining].sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0))[0];
      if (next) {
        loadTripEntryIntoWorkspace(next);
      } else {
        clearTripWorkspace();
      }
      return true;
    }

    function clearTripWorkspace() {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      window.localStorage.setItem(BOOKING_STORAGE_KEY, JSON.stringify({ savedAt: formatDraftSavedAt(), destination: "", items: {} }));
      hbState.currentTrip = null;
      hbState.liveDraftTrip = null;
      hbState.likedTrip = null;
      hbState.alternateTrips = [];
      hbState.bookingItems = {};
      hbState.activeTripSource = { type: "live", versionId: "", name: "" };
      hbState.tripAutosaveEnabled = false;
      hbState.savedDraft = null;
      hbState.lastDraftSignature = null;
      hbState.openDayDetails = new Set();
      hbState.appState.journal = { entries: {} };
    }

    // "Plan a new trip": keep the current one in the list, then start from an empty workspace.
    // The next build gets a new trip id instead of overwriting the trip that was open.
    function startNewTrip() {
      saveActiveTripBeforeLeaving();
      const collection = readTripCollection();
      collection.activeTripId = null;
      writeTripCollection(collection);
      clearTripWorkspace();
      hbState.startNewTrip = true;
    }

    // Everything that makes up the saved trip except the save time, for change detection.
    function getDraftSignature(payload) {
      return JSON.stringify([payload.appState, payload.currentTrip, payload.liveDraftTrip, payload.likedTrip,
        payload.alternateTrips, payload.tripProfile, payload.bookingItems, payload.activeTripSource]);
    }

    function persistTripDraft(options = {}) {
      const { feedback = "Draft saved", silent = false } = options;
      // Edits can add stops; give them stable ids before anything is stored or exported.
      if (hbState.currentTrip) {
        window.HB_TRIP_FORMAT.ensureIds(hbState.currentTrip);
        hbState.currentTrip.tripId = hbState.currentTrip.tripId || window.HB_TRIP_FORMAT.newId("trp");
      }
      const payload = buildDraftPayload();
      const signature = getDraftSignature(payload);
      // Autosave runs on every render; only write when something actually changed.
      if (silent && signature === hbState.lastDraftSignature) return true;

      try {
        window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
        hbState.lastDraftSignature = signature;
        upsertTripEntry(payload);
        hbState.savedDraft = getDraftMetaFromPayload(payload);
        if (silent) return true;
        hbState.draftSaveFeedback = feedback;
        window.setTimeout(() => {
          if (hbState.draftSaveFeedback !== feedback) return;
          hbState.draftSaveFeedback = "";
          if (hbState.activePanelId === "trip-panel") renderTrip();
          if (hbState.activePanelId === "saved-panel") renderSavedPanel();
        }, 2600);
        return true;
      } catch (error) {
        hbState.draftSaveFeedback = "Unable to save on this browser";
        return false;
      }
    }

    function buildDraftPayload() {
      const now = new Date();
      return {
        savedAt: formatDraftSavedAt(now),
        savedAtMs: now.getTime(),
        appState: cloneData(hbState.appState),
        currentTrip: hbState.currentTrip ? cloneData(hbState.currentTrip) : null,
        liveDraftTrip: hbState.liveDraftTrip ? cloneData(hbState.liveDraftTrip) : null,
        likedTrip: hbState.likedTrip ? cloneData(hbState.likedTrip) : null,
        alternateTrips: cloneData(hbState.alternateTrips || []),
        tripProfile: cloneData(hbState.tripProfile || {}),
        bookingItems: cloneData(hbState.bookingItems || {}),
        activeTripSource: cloneData(hbState.activeTripSource || { type: "live", versionId: "", name: "" })
      };
    }

    // Returning visitors land on their active trip instead of a generated default. A planner
    // link from a guide (?destination=...) starts fresh planning for that place; the saved trip
    // stays in the list and the next build becomes a separate trip.
    function openActiveTripOnLoad() {
      if (new URLSearchParams(window.location.search).get("destination")) return false;
      if (!getStoredTripDraft()?.currentTrip) return false;
      return restoreSavedDraft({ onLoad: true });
    }

    function restoreSavedDraft(options = {}) {
      // onLoad: open quietly (no message) and without re-saving, so "last saved" stays accurate.
      const { onLoad = false } = options;
      const payload = getStoredTripDraft();
      if (!payload) {
        hydrateSavedDraftStatus();
        hbState.draftSaveFeedback = "No saved draft found";
        renderTrip();
        return false;
      }

      hbState.appState = {
        ...hbState.appState,
        ...(payload.appState || {})
      };
      loadJournalFrom(payload.appState);
      hbState.currentTrip = payload.currentTrip ? cloneData(payload.currentTrip) : (payload.liveDraftTrip ? cloneData(payload.liveDraftTrip) : null);
      hbState.liveDraftTrip = payload.liveDraftTrip ? cloneData(payload.liveDraftTrip) : (hbState.currentTrip ? cloneData(hbState.currentTrip) : null);
      hbState.likedTrip = payload.likedTrip ? cloneData(payload.likedTrip) : null;
      hbState.alternateTrips = Array.isArray(payload.alternateTrips) ? cloneData(payload.alternateTrips) : [];
      [hbState.currentTrip, hbState.liveDraftTrip, hbState.likedTrip, ...hbState.alternateTrips.map((version) => version?.trip)].forEach(restoreRewordedDays);
      hbState.tripProfile = {
        ...hbState.tripProfile,
        ...(payload.tripProfile || {})
      };
      hbState.bookingItems = payload.bookingItems ? cloneData(payload.bookingItems) : {};
      if (!onLoad) persistBookingItems({ feedback: "Booking progress restored" });
      hbState.activeTripSource = payload.activeTripSource || { type: "live", versionId: "", name: "" };
      hbState.compareVersionId = "";
      hbState.unsavedArrangement = { dirty: false, message: "" };
      hbState.savedDraft = getDraftMetaFromPayload(payload);
      hbState.draftSaveFeedback = onLoad ? "" : `Restored draft from ${hbState.savedDraft?.savedAt || "your saved draft"}`;
      hbState.tripAutosaveEnabled = Boolean(hbState.currentTrip);
      // Autosave skips unchanged content, so viewing a just-opened trip never rewrites it.
      hbState.lastDraftSignature = getDraftSignature(buildDraftPayload());
      syncPlanningInputsFromState();
      // On load, panels render when the visitor opens them (no hidden render, no map frame).
      if (!onLoad) {
        renderTrip();
        renderSavedPanel();
      }
      return true;
    }

    function getSafeBackupNamePart(value) {
      return String(value || "trip")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "trip";
    }

    function getLocalAccountPayload() {
      const draftPayload = getStoredTripDraft();
      const profilePayload = getStoredTripProfile();
      hydrateBookingItems();

      return {
        product: "The Fullest Life Travel",
        type: "local-account-backup",
        version: LOCAL_ACCOUNT_BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        exportedAtLabel: formatDraftSavedAt(),
        appState: cloneData(hbState.appState || {}),
        currentTrip: hbState.currentTrip ? cloneData(hbState.currentTrip) : null,
        liveDraftTrip: hbState.liveDraftTrip ? cloneData(hbState.liveDraftTrip) : null,
        likedTrip: hbState.likedTrip ? cloneData(hbState.likedTrip) : null,
        // Versions only load into memory after Restore draft; fall back to the stored list
        // so an export made straight from the Saved page still carries them.
        alternateTrips: cloneData(hbState.alternateTrips?.length ? hbState.alternateTrips : (draftPayload?.alternateTrips || [])),
        tripProfile: cloneData(hbState.tripProfile || {}),
        bookingItems: cloneData(hbState.bookingItems || {}),
        activeTripSource: cloneData(hbState.activeTripSource || { type: "live", versionId: "", name: "" }),
        storage: {
          draft: draftPayload ? cloneData(draftPayload) : null,
          profile: profilePayload ? cloneData(profilePayload) : null,
          booking: {
            savedAt: formatDraftSavedAt(),
            destination: hbState.appState.destination,
            items: cloneData(hbState.bookingItems || {})
          }
        }
      };
    }

    function getLocalAccountSnapshotCards() {
      const draftPayload = getStoredTripDraft();
      const profilePayload = getStoredTripProfile();
      hydrateBookingItems();
      const bookingCount = Object.keys(hbState.bookingItems || {}).length;
      const versionCount = hbState.alternateTrips?.length || draftPayload?.alternateTrips?.length || 0;
      return [
        {
          label: "Saved here",
          value: draftPayload ? "Draft recoverable" : "No draft yet",
          copy: draftPayload
            ? `Last saved ${draftPayload.savedAt || "recently"} on this browser.`
            : "Save a draft first so export has a trip to carry."
        },
        {
          label: "Backup includes",
          value: `${versionCount} version${versionCount === 1 ? "" : "s"} - ${bookingCount} booking note${bookingCount === 1 ? "" : "s"}`,
          copy: "Exports include trip inputs, itinerary drafts, named versions, booking statuses, notes, and profile fields."
        },
        {
          label: "Privacy",
          value: "You hold the file",
          copy: profilePayload?.email
            ? "The backup can include your profile email, so store it like a personal trip document."
            : "Nothing is sent to a server. Import only replaces this browser's local saved trip data."
        }
      ];
    }

    // v2 backup (docs/trip-format-v2.md). Versions in memory and in the stored draft are merged
    // by id so an export made before Restore draft still carries every named version.
    function buildBackupEnvelope() {
      const format = window.HB_TRIP_FORMAT;
      const draft = getStoredTripDraft() || {};
      hydrateBookingItems();
      const versions = [...(hbState.alternateTrips || [])];
      (draft.alternateTrips || []).forEach((version) => {
        if (!versions.some((item) => item?.id && item.id === version?.id)) versions.push(version);
      });
      // The open trip comes from the screen only when it is the saved trip (after a build or
      // restore); otherwise from its stored working copy.
      const useScreen = Boolean(hbState.tripAutosaveEnabled && hbState.currentTrip);
      const currentTrip = useScreen ? hbState.currentTrip : (draft.currentTrip || null);
      const trips = currentTrip ? [format.tripFromApp({
        id: currentTrip.tripId,
        appState: useScreen ? hbState.appState : (draft.appState || hbState.appState),
        currentTrip,
        alternateTrips: versions,
        bookingItems: useScreen ? (hbState.bookingItems || {}) : (draft.bookingItems || hbState.bookingItems || {})
      })] : [];
      // Every other trip in this browser's list.
      readTripCollection().trips
        .filter((entry) => entry.id && entry.id !== currentTrip?.tripId)
        .forEach((entry) => {
          trips.push(format.tripFromApp({
            id: entry.id,
            appState: entry.draft.appState || {},
            currentTrip: entry.draft.currentTrip,
            alternateTrips: entry.draft.alternateTrips || [],
            bookingItems: entry.draft.bookingItems || {}
          }));
        });
      return format.buildEnvelope({ kind: "backup", trips, activeTripId: currentTrip?.tripId || null, profile: getStoredTripProfile() || hbState.tripProfile || null, appBuild: "20261010" });
    }

    function exportLocalAccountBackup() {
      const payload = buildBackupEnvelope();
      const trip = payload.trips[0];
      const filename = `the-fullest-life-travel-${getSafeBackupNamePart([trip?.destination?.name, trip?.destination?.country].filter(Boolean).join(" ") || trip?.title || "profile")}-backup.json`;
      try {
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(url);
        hbState.localAccountFeedback = `Backup exported: ${filename}`;
      } catch (error) {
        hbState.localAccountFeedback = "Unable to export a backup from this browser";
      }
      renderSavedPanel();
    }

    // Calendar (.ics) export of the open trip: one event per timed, named stop, in the
    // destination's time zone. Built from the portable trip format (scripts/trip-export.js).
    function exportTripCalendar() {
      if (!hbState.currentTrip) return;
      try {
        const trip = window.HB_TRIP_FORMAT.tripFromApp({ id: hbState.currentTrip.tripId, appState: hbState.appState, currentTrip: hbState.currentTrip });
        const { ics, eventCount, skippedFreeTime } = window.HB_TRIP_EXPORT.buildCalendar(trip);
        const filename = `the-fullest-life-travel-${getSafeBackupNamePart(trip.destination?.name || trip.title || "trip")}-calendar.ics`;
        const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(url);
        hbState.draftSaveFeedback = `Calendar file downloaded: ${eventCount} stops${skippedFreeTime ? `; ${skippedFreeTime} free-time blocks left out` : ""}. Open it to add the trip to your calendar.`;
      } catch (error) {
        hbState.draftSaveFeedback = error?.message || "Unable to create a calendar file in this browser.";
      }
      renderTripDraftStatus();
    }

    function getPrintContainer() {
      let view = document.getElementById("trip-print-view");
      if (!view) {
        view = document.createElement("section");
        view.id = "trip-print-view";
        view.setAttribute("aria-hidden", "true");
        document.body.appendChild(view);
      }
      return view;
    }

    // A print-only page for the open trip (browser print or "Save as PDF"), using the same place,
    // hours and travel renderers as the planner so the printed plan matches the screen.
    function renderTripPrintView() {
      const trip = hbState.currentTrip;
      if (!trip) {
        document.getElementById("trip-print-view")?.remove();
        return;
      }
      const view = getPrintContainer();
      view.className = "";
      const startIso = getTripDayIsoDate(0);
      const endIso = getTripDayIsoDate(trip.days.length - 1);
      const timeZone = window.HB_TRIP_FORMAT?.tripFromApp({ appState: hbState.appState, currentTrip: { days: [] } })?.timeZone;
      const scheduled = getTripHandoffAnchors().map((anchor) => formatAnchorLabel(anchor.label));
      const unscheduled = (trip.unscheduledMustHaves || []).map((anchor) => formatAnchorLabel(anchor.label));
      const conflicts = getTripHoursConflicts(trip);
      const days = trip.days.map((day, index) => {
        const isoDate = getTripDayIsoDate(index);
        const steps = (day.item?.timeline || []).map((step) => `
          <li class="print-step">
            <p class="print-step-head"><span class="print-step-time">${escapeHtml(step.time || "")}</span> ${escapeHtml(step.title || "")}${step.kind === "flexible" ? ' <span class="print-step-tag">Free time</span>' : ""}</p>
            ${step.copy ? `<p class="print-step-copy">${escapeHtml(step.copy)}</p>` : ""}
            ${renderStepPlaceFacts(step, isoDate)}
          </li>
        `).join("");
        return `
          <section class="print-day">
            <h2>${escapeHtml(day.dayLabel || `Day ${index + 1}`)}${isoDate ? ` · ${escapeHtml(longDate(isoDate))}` : ""}</h2>
            <p class="print-day-title">${escapeHtml(day.title || day.item?.title || "")}</p>
            ${day.area ? `<p class="print-day-area">Area: ${escapeHtml(day.area)}</p>` : ""}
            <p class="print-day-fit">${escapeHtml(buildDayOrderNote(day, index, trip.days.length))}</p>
            <ol class="print-steps">${steps}</ol>
          </section>
        `;
      }).join("");
      view.innerHTML = `
        <header class="print-header">
          <p class="print-brand">The Fullest Life Travel</p>
          <h1>${escapeHtml(trip.title || "Your trip")}</h1>
          <p>${escapeHtml(hbState.appState.destination || "")}${startIso ? ` · ${escapeHtml(longDate(startIso))} to ${escapeHtml(longDate(endIso))}` : ""}${timeZone ? ` · Times are local (${escapeHtml(timeZone)})` : ""}</p>
          ${scheduled.length || unscheduled.length ? `<p>Must-haves: ${escapeHtml(scheduled.join(", ") || "none scheduled")}${unscheduled.length ? `. Not scheduled yet: ${escapeHtml(unscheduled.join(", "))}` : ""}.</p>` : ""}
          ${conflicts.length ? `<p class="print-warning">Check before you go: ${conflicts.map(({ day, step, check }) => `${escapeHtml(day.dayLabel)}: ${escapeHtml(step.title)} (${check.state === "closed" ? "closed that day" : "outside opening hours"})`).join("; ")}.</p>` : ""}
        </header>
        ${days}
        <footer class="print-footer">Places were checked against their own websites on the dates shown. This is a plan, not a booking: confirm opening hours and reservations before you go. Printed ${escapeHtml(new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }))}.</footer>
      `;
    }

    function printTrip() {
      renderTripPrintView();
      window.print();
    }

    // Ctrl+P or the browser's own Print menu prints the same clean view: the book while looking back
    // (with the photos already on screen), otherwise the plan.
    window.addEventListener("beforeprint", () => {
      if (hbState.isPrintingBook) return;
      if (hbState.currentTrip && hbState.tripView === "recap" && !getTripRecap().isEmpty) renderTripBook();
      else renderTripPrintView();
    });

    // ---- Share links (scripts/trip-share.js): a frozen, allow-listed copy carried in the link ----
    const SHARED_VIEW_KEY = "hb-shared-link";

    function openDialog(id, labelledBy, html) {
      closeDialog(id);
      const overlay = document.createElement("div");
      overlay.id = id;
      overlay.className = "hb-dialog";
      overlay.innerHTML = `<div class="hb-dialog-panel" role="dialog" aria-modal="true" aria-labelledby="${labelledBy}" tabindex="-1">${html}</div>`;
      overlay.addEventListener("click", (event) => { if (event.target === overlay) closeDialog(id); });
      overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") closeDialog(id); });
      document.body.appendChild(overlay);
      overlay.dataset.returnFocus = document.activeElement?.dataset?.action || "";
      (overlay.querySelector("[autofocus]") || overlay.querySelector(".hb-dialog-panel")).focus();
      return overlay;
    }

    function closeDialog(id) {
      const overlay = document.getElementById(id);
      if (!overlay) return;
      const returnTo = overlay.dataset.returnFocus;
      overlay.remove();
      overlay.dispatchEvent(new CustomEvent("hb:close"));
      if (returnTo) document.querySelector(`[data-action="${returnTo}"]`)?.focus();
    }

    function openShareDialog() {
      if (!hbState.currentTrip) return;
      const versions = (hbState.alternateTrips || []).filter((version) => version?.id && version?.trip);
      const stayArea = String(hbState.appState.hotelArea || "").trim();
      const overlay = openDialog("share-dialog", "share-dialog-title", `
        <h2 id="share-dialog-title" class="hb-dialog-title">Share a copy of this trip</h2>
        <p class="hb-dialog-copy">The link holds a frozen copy of the plan. Anyone with the link can open it, and it doesn't change when you edit your trip.</p>
        <fieldset class="hb-dialog-group">
          <legend>What to share</legend>
          <label><input type="radio" name="share-source" value="" checked autofocus> The current plan</label>
          ${versions.map((version) => `<label><input type="radio" name="share-source" value="${escapeHtml(version.id)}"> Saved version: ${escapeHtml(version.name || "Saved version")}</label>`).join("")}
          ${stayArea ? `<label><input type="checkbox" name="share-stay-area"> Include the area I'm staying in (${escapeHtml(stayArea)})</label>` : ""}
        </fieldset>
        <div class="hb-dialog-columns">
          <div>
            <p class="hb-dialog-label">Included</p>
            <ul><li>Trip title and dates</li><li>Days, stops and times</li><li>Checked addresses, opening-hours notes and travel times</li><li>Must-have labels</li></ul>
          </div>
          <div>
            <p class="hb-dialog-label">Never included</p>
            <ul><li>Booking status and notes</li><li>Flights and hotel name</li><li>Your name, email and home airport</li><li>Your other trips and saved versions</li></ul>
          </div>
        </div>
        <p class="hb-dialog-warning">A link can't be withdrawn once sent: the trip is inside the link itself, not stored on a server.</p>
        <div class="hb-dialog-result" hidden></div>
        <div class="hb-dialog-actions">
          <button type="button" class="hb-dialog-primary" data-share-create>Create link</button>
          <button type="button" class="hb-dialog-secondary" data-dialog-close>Close</button>
        </div>
      `);
      overlay.querySelector("[data-dialog-close]").onclick = () => closeDialog("share-dialog");
      overlay.querySelector("[data-share-create]").onclick = async (event) => {
        const button = event.currentTarget;
        const result = overlay.querySelector(".hb-dialog-result");
        button.disabled = true;
        try {
          const versionId = overlay.querySelector("input[name=share-source]:checked")?.value || null;
          const includeLogistics = Boolean(overlay.querySelector("input[name=share-stay-area]")?.checked);
          const trip = window.HB_TRIP_FORMAT.tripFromApp({ id: hbState.currentTrip.tripId, appState: hbState.appState, currentTrip: hbState.currentTrip, alternateTrips: hbState.alternateTrips || [] });
          const encoded = await window.HB_TRIP_SHARE.encodeShare(window.HB_TRIP_FORMAT.buildShareCopy(trip, { versionId, includeLogistics }));
          const link = `${window.location.origin}${window.location.pathname}#share=${encoded}`;
          result.hidden = false;
          result.innerHTML = `
            <label class="hb-dialog-label" for="share-link-field">Your link</label>
            <input id="share-link-field" class="hb-dialog-link" type="text" readonly value="${escapeHtml(link)}">
            <p class="hb-dialog-copy">${link.length.toLocaleString()} characters. Most messaging and email apps handle this length; paste it into a test message first if you're unsure.</p>
            <div class="hb-dialog-actions">
              <button type="button" class="hb-dialog-primary" data-share-copy>Copy link</button>
              ${typeof navigator.share === "function" ? '<button type="button" class="hb-dialog-secondary" data-share-native>Share…</button>' : ""}
            </div>
            <p class="hb-dialog-status" role="status" aria-live="polite"></p>
          `;
          const status = result.querySelector(".hb-dialog-status");
          const field = result.querySelector("#share-link-field");
          field.addEventListener("focus", () => field.select());
          result.querySelector("[data-share-copy]").onclick = async () => {
            try {
              await navigator.clipboard.writeText(link);
              status.textContent = "Link copied.";
            } catch (error) {
              field.focus();
              status.textContent = "Couldn't copy automatically: the link is selected, so press Ctrl+C (or Cmd+C).";
            }
          };
          const nativeButton = result.querySelector("[data-share-native]");
          if (nativeButton) nativeButton.onclick = () => navigator.share({ title: trip.title, url: link }).catch(() => {});
          button.textContent = "Create a new link";
        } catch (error) {
          result.hidden = false;
          result.innerHTML = `<p class="hb-dialog-warning" role="alert">${escapeHtml(error?.message || "Couldn't create a link in this browser.")}</p>`;
        }
        button.disabled = false;
      };
    }

    // A shared stop, rebuilt as the planner's step shape so the same renderers can show it.
    function sharedStopAsStep(stop) {
      return {
        time: window.HB_TRIP_FORMAT.toDisplayTime(stop.start) || "Flexible",
        title: stop.title,
        copy: stop.note,
        kind: stop.kind || undefined,
        place: stop.place?.id ? stop.place : null,
        travelFromPrevious: stop.travelFromPrevious || null
      };
    }

    function renderSharedTripView(shared, encoded) {
      const { trip, exportedAt } = shared;
      const unscheduled = trip.mustHaves.filter((item) => !item.scheduled).map((item) => item.label);
      const days = trip.days.map((day, index) => `
        <section class="shared-day">
          <h3>Day ${index + 1}${day.date ? ` · ${escapeHtml(longDate(day.date))}` : ""}</h3>
          <p class="shared-day-title">${escapeHtml(day.title)}${day.area ? ` · ${escapeHtml(day.area)}` : ""}</p>
          <ol class="shared-steps">
            ${day.stops.map((stop) => {
              const step = sharedStopAsStep(stop);
              return `
                <li class="shared-step">
                  <p class="shared-step-head"><span>${escapeHtml(step.time)}</span> ${escapeHtml(step.title)}${step.kind === "flexible" ? ' <span class="shared-step-tag">Free time</span>' : ""}</p>
                  ${step.copy ? `<p class="shared-step-copy">${escapeHtml(step.copy)}</p>` : ""}
                  ${step.place ? renderStepPlaceFacts(step, day.date) : ""}
                </li>
              `;
            }).join("")}
          </ol>
        </section>
      `).join("");
      const overlay = openDialog("shared-trip-view", "shared-trip-title", `
        <p class="hb-dialog-label">Shared copy${trip.sharedFrom?.versionName ? ` · ${escapeHtml(trip.sharedFrom.versionName)}` : ""}</p>
        <h2 id="shared-trip-title" class="hb-dialog-title">${escapeHtml(trip.title)}</h2>
        <p class="hb-dialog-copy">${escapeHtml([trip.destination.name, trip.destination.country].filter(Boolean).join(", "))}${trip.dates.start ? ` · ${escapeHtml(longDate(trip.dates.start))}${trip.dates.end ? ` to ${escapeHtml(longDate(trip.dates.end))}` : ""}` : ""}${trip.timeZone ? ` · Times are local (${escapeHtml(trip.timeZone)})` : ""}</p>
        ${trip.stayArea ? `<p class="hb-dialog-copy">Staying around ${escapeHtml(trip.stayArea)}.</p>` : ""}
        ${unscheduled.length ? `<p class="hb-dialog-copy">Not scheduled yet: ${escapeHtml(unscheduled.join(", "))}.</p>` : ""}
        <p class="hb-dialog-warning">This is a read-only copy someone shared${exportedAt ? ` on ${escapeHtml(new Date(exportedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }))}` : ""}. Opening hours shown are from this planner's own checks; confirm with venues before you go.</p>
        <div class="hb-dialog-actions">
          <button type="button" class="hb-dialog-primary" data-shared-save autofocus>Save a copy to my trips</button>
          <button type="button" class="hb-dialog-secondary" data-dialog-close>Close</button>
        </div>
        <p class="hb-dialog-status" role="status" aria-live="polite"></p>
        ${days}
      `);
      overlay.classList.add("hb-dialog--wide");
      const close = () => {
        try { window.sessionStorage.removeItem(SHARED_VIEW_KEY); } catch (error) { /* nothing stored */ }
        if (window.location.hash === "#shared-trip") window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
        closeDialog("shared-trip-view");
      };
      overlay.querySelector("[data-dialog-close]").onclick = close;
      overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
      overlay.querySelector("[data-shared-save]").onclick = (event) => {
        const status = overlay.querySelector(".hb-dialog-status");
        try {
          const draft = draftFromPortableTrip(portableTripFromShare(trip), null);
          upsertTripEntry(draft, { makeActive: false });
          event.currentTarget.disabled = true;
          status.textContent = `Saved to your trips as "${draft.currentTrip.title}". Open it from Saved; your current trip is unchanged.`;
          renderSavedPanel();
        } catch (error) {
          status.textContent = "Couldn't save a copy in this browser.";
        }
      };
      return encoded;
    }

    // A shared copy -> a portable trip that can sit in the visitor's own collection.
    function portableTripFromShare(trip) {
      const format = window.HB_TRIP_FORMAT;
      return {
        id: format.newId("trp"),
        title: `${trip.title} (shared copy)`,
        destination: { name: trip.destination.name, country: trip.destination.country },
        timeZone: trip.timeZone,
        timeZoneSource: trip.timeZone ? "destination" : "unknown",
        dates: { start: trip.dates.start, end: trip.dates.end, flexible: false },
        travelers: { adults: 1, children: 0, pets: "No pets" },
        preferences: { styles: [], pace: "", budget: "" },
        // Scheduled must-haves are already visible in the days; unscheduled ones stay listed.
        mustHaves: trip.mustHaves.filter((item) => !item.scheduled).map((item, index) => ({ id: `mh_shared_${index}`, label: item.label, key: getPlanningAnchorKey(item.label), type: "general", source: "shared", scheduled: [] })),
        days: trip.days.map((day) => ({
          id: format.newId("day"),
          date: day.date,
          title: day.title,
          area: { label: day.area, confirmed: Boolean(day.area) },
          stops: day.stops.map((stop) => ({ id: format.newId("stp"), start: stop.start, kind: stop.kind, title: stop.title, note: stop.note, place: stop.place?.id ? stop.place : null, travelFromPrevious: stop.travelFromPrevious })),
          feedback: null,
          display: null
        })),
        logistics: { flights: {}, stay: { name: "", area: trip.stayArea || "", checkIn: null, checkOut: null } },
        bookings: [],
        versions: [],
        inputs: { destination: [trip.destination.name, trip.destination.country].filter(Boolean).join(", "), startDate: trip.dates.start, endDate: trip.dates.end },
        // A shared copy has no planner preferences behind it, so its summary says what it is.
        display: {
          title: `${trip.title} (shared copy)`,
          summary: "A copy of a trip someone shared with you. Its days, stops and checked places are kept as they were shared.",
          reasoning: "Preferences, bookings and travel details were not part of the shared copy. Rebuild the trip from Build if you want the planner to adjust it.",
          signature: { title: trip.days[0]?.title || "Shared plan", reason: "The first day of the plan as it was shared." }
        },
        updatedAt: new Date().toISOString()
      };
    }

    // A share link pasted into a tab that already has the planner open changes only the fragment.
    window.addEventListener("hashchange", () => {
      if (window.location.hash.startsWith("#share=")) openSharedTripOnLoad();
    });

    // On load, a #share=... link opens the shared copy over the planner. The encoded trip moves
    // into session storage and the address becomes #shared-trip, so it is not kept in history,
    // bookmarks or analytics, while a refresh still reopens it.
    async function openSharedTripOnLoad() {
      let encoded = null;
      if (window.location.hash.startsWith("#share=")) {
        encoded = window.location.hash.slice("#share=".length);
        try { window.sessionStorage.setItem(SHARED_VIEW_KEY, encoded); } catch (error) { /* view still opens */ }
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#shared-trip`);
      } else if (window.location.hash === "#shared-trip") {
        try { encoded = window.sessionStorage.getItem(SHARED_VIEW_KEY); } catch (error) { encoded = null; }
      }
      if (!encoded) return false;
      try {
        renderSharedTripView(await window.HB_TRIP_SHARE.decodeShare(encoded), encoded);
        return true;
      } catch (error) {
        const overlay = openDialog("shared-trip-view", "shared-trip-title", `
          <h2 id="shared-trip-title" class="hb-dialog-title">This shared trip can't be opened</h2>
          <p class="hb-dialog-warning" role="alert">${escapeHtml(error?.message || "The link is damaged.")}</p>
          <div class="hb-dialog-actions"><button type="button" class="hb-dialog-secondary" data-dialog-close autofocus>Close</button></div>
        `);
        overlay.querySelector("[data-dialog-close]").onclick = () => {
          try { window.sessionStorage.removeItem(SHARED_VIEW_KEY); } catch (storageError) { /* nothing stored */ }
          window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
          closeDialog("shared-trip-view");
        };
        return false;
      }
    }

    // ---- Account sync (scripts/account-sync.js, docs/account-sync.md) ----
    // The trip collection stays the working copy. Sync copies whole trips to and from the visitor's
    // Supabase rows after saves, on load, when the tab returns, and when the connection comes back.

    function syncUser() {
      return accountSync.client?.currentUser() || null;
    }

    function readSyncBase() {
      const user = syncUser();
      try {
        const stored = JSON.parse(window.localStorage.getItem(SYNC_BASE_KEY) || "null");
        if (stored && stored.userId === user?.id && stored.trips && typeof stored.trips === "object") return stored;
      } catch (error) {
        // Start over: the next pass compares contents, so nothing is lost.
      }
      // localOnly: null until the visitor decides whether this browser's trips join the account.
      return { userId: user?.id || "", trips: {}, localOnly: null };
    }

    function writeSyncBase(base) {
      window.localStorage.setItem(SYNC_BASE_KEY, JSON.stringify(base));
    }

    function isTripOnScreen(tripId) {
      return Boolean(hbState.tripAutosaveEnabled && hbState.currentTrip?.tripId === tripId);
    }

    function storedTripHash(tripId) {
      const entry = readTripCollection().trips.find((item) => item.id === tripId);
      return entry ? window.HB_ACCOUNT_SYNC.contentHash(entry.draft) : null;
    }

    // Writes from sync never trigger another sync, and never replace a trip with unsaved changes
    // on screen or one that changed since the pass began (the next pass picks those up).
    const syncStore = {
      listEntries: () => readTripCollection().trips.map((entry) => ({ id: entry.id, draft: entry.draft })),
      putEntry(draft, { expectedHash }) {
        const tripId = draft.currentTrip.tripId;
        if (storedTripHash(tripId) !== expectedHash) return false;
        if (isTripOnScreen(tripId) && hbState.unsavedArrangement?.dirty) return false;
        const existing = readTripCollection().trips.find((item) => item.id === tripId);
        // Each browser keeps its own profile; synced copies never carry one.
        const merged = { ...draft, tripProfile: cloneData(existing?.draft?.tripProfile || hbState.tripProfile || {}) };
        accountSync.applyingRemote = true;
        try {
          upsertTripEntry(merged, { makeActive: false });
          const collection = readTripCollection();
          if (collection.activeTripId === tripId) {
            if (isTripOnScreen(tripId)) {
              loadTripEntryIntoWorkspace(collection.trips.find((item) => item.id === tripId));
              hbState.draftSaveFeedback = "Updated with changes from your other device";
            } else {
              window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(merged));
            }
          }
        } finally {
          accountSync.applyingRemote = false;
        }
        return true;
      },
      removeEntry(tripId, { expectedHash }) {
        if (storedTripHash(tripId) !== expectedHash) return false;
        if (isTripOnScreen(tripId) && hbState.unsavedArrangement?.dirty) return false;
        accountSync.applyingRemote = true;
        try {
          deleteTripFromCollection(tripId);
        } finally {
          accountSync.applyingRemote = false;
        }
        return true;
      },
      readBase: readSyncBase,
      writeBase: writeSyncBase
    };

    function scheduleAccountSync(delay = 4000) {
      if (accountSync.applyingRemote || !syncUser()) return;
      window.clearTimeout(accountSync.timer);
      accountSync.timer = window.setTimeout(() => runAccountSync(), delay);
    }

    function describeSyncResult(summary) {
      const notes = [];
      const count = (value, word) => `${value} ${word}${value === 1 ? "" : "s"}`;
      if (summary.downloaded) notes.push(`${count(summary.downloaded, "trip")} brought up to date from your account.`);
      if (summary.conflicts) notes.push(`${count(summary.conflicts, "trip")} changed on two devices at once, so both versions were kept: look for "(conflicting copy)" in your trips and delete the one you don't want.`);
      if (summary.removedHere) notes.push(`${count(summary.removedHere, "trip")} deleted on another device ${summary.removedHere === 1 ? "was" : "were"} removed here.`);
      for (const item of summary.skipped) {
        if (item.reason === "too-large") notes.push(`"${item.title}" is too large to sync and stays on this browser only.`);
        if (item.reason === "trip-limit") notes.push(`Your account holds up to ${window.HB_ACCOUNT_SYNC.MAX_TRIPS} trips, so "${item.title}" stays on this browser only. Delete trips you no longer need to make room.`);
        if (item.reason === "unreadable") notes.push("One synced trip couldn't be read here and was left as it is online.");
      }
      return notes.join(" ");
    }

    function refreshAfterSync() {
      if (hbState.activePanelId === "saved-panel") renderSavedPanel();
      if (hbState.activePanelId === "trip-panel" && hbState.currentTrip) renderTrip();
    }

    async function runAccountSync() {
      if (!syncUser()) return null;
      if (accountSync.running) {
        accountSync.again = true;
        return null;
      }
      if (navigator.onLine === false) {
        accountSync.error = "You're offline. Your trips are saved on this browser and will sync when you're back online.";
        refreshAfterSync();
        return null;
      }
      const base = readSyncBase();
      if (base.localOnly === null) {
        const localTrips = readTripCollection().trips;
        if (localTrips.length) {
          refreshAfterSync();
          openJoinAccountDialog(localTrips);
          return null;
        }
        writeSyncBase({ ...base, localOnly: [] });
      }
      accountSync.running = true;
      accountSync.error = "";
      refreshAfterSync();
      try {
        // Whatever is on screen is saved first, so the pass sees the latest edits.
        if (hbState.tripAutosaveEnabled && hbState.currentTrip) persistTripDraft({ silent: true });
        window.clearTimeout(accountSync.timer);
        const summary = await accountSync.client.lock(() => window.HB_ACCOUNT_SYNC.runSync({
          api: accountSync.client.api, store: syncStore, newId: window.HB_TRIP_FORMAT.newId
        }));
        accountSync.lastSyncedAt = Date.now();
        accountSync.message = describeSyncResult(summary);
        return summary;
      } catch (error) {
        if (error?.code === "signed-out") {
          accountSync.message = "";
          accountSync.error = "Your sign-in ended, so sync is paused. Sign in again to continue; your trips are still on this browser.";
        } else if (error?.offline) {
          accountSync.error = "You're offline. Your trips are saved on this browser and will sync when you're back online.";
        } else {
          accountSync.error = "Sync didn't finish. Your trips are safe on this browser; it will try again shortly.";
          scheduleAccountSync(60000);
        }
        return null;
      } finally {
        accountSync.running = false;
        refreshAfterSync();
        if (accountSync.again) {
          accountSync.again = false;
          scheduleAccountSync(500);
        }
      }
    }

    function openSignInDialog() {
      if (!accountSync.client) return;
      const overlay = openDialog("sync-sign-in", "sync-sign-in-title", `
        <h2 id="sync-sign-in-title" class="hb-dialog-title">Sign in to keep your trips on all your devices</h2>
        <form data-sync-step="email">
          <p class="hb-dialog-copy">Enter your email and we'll send you a 6-digit code. There's no password to remember, and the same email works on your phone, tablet and computer.</p>
          <label class="hb-dialog-label" for="sync-email">Email</label>
          <input id="sync-email" class="hb-dialog-field" type="email" autocomplete="email" inputmode="email" required autofocus>
          <p class="hb-dialog-copy">Stored online: your trips, with their saved versions and booking notes. Your planner profile (name, home airport) stays on this browser. <a href="${escapeHtml(new URL("../privacy/", window.location.href).pathname)}" target="_blank" rel="noopener">Privacy policy</a></p>
          <div class="hb-dialog-actions">
            <button type="submit" class="hb-dialog-primary">Email me a code</button>
            <button type="button" class="hb-dialog-secondary" data-dialog-close>Cancel</button>
          </div>
        </form>
        <form data-sync-step="code" hidden>
          <p class="hb-dialog-copy" data-sync-sent></p>
          <label class="hb-dialog-label" for="sync-code">Code</label>
          <input id="sync-code" class="hb-dialog-field" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" maxlength="10" required>
          <div class="hb-dialog-actions">
            <button type="submit" class="hb-dialog-primary">Sign in</button>
            <button type="button" class="hb-dialog-secondary" data-sync-resend>Send a new code</button>
            <button type="button" class="hb-dialog-secondary" data-sync-back>Use a different email</button>
          </div>
        </form>
        <p class="hb-dialog-status" role="status" aria-live="polite"></p>
      `);
      const emailForm = overlay.querySelector("[data-sync-step=email]");
      const codeForm = overlay.querySelector("[data-sync-step=code]");
      const status = overlay.querySelector(".hb-dialog-status");
      let email = "";
      const busy = (form, value) => form.querySelectorAll("button").forEach((button) => { button.disabled = value; });
      const sendCode = async (form) => {
        busy(form, true);
        status.textContent = "Sending…";
        try {
          await accountSync.client.sendCode(email);
          emailForm.hidden = true;
          codeForm.hidden = false;
          overlay.querySelector("[data-sync-sent]").textContent = `We sent a code to ${email}. It can take a minute to arrive; check your spam folder if you don't see it.`;
          status.textContent = "";
          overlay.querySelector("#sync-code").focus();
        } catch (error) {
          status.textContent = error?.message || "Couldn't send a code. Please try again.";
        }
        busy(form, false);
      };
      overlay.querySelector("[data-dialog-close]").onclick = () => closeDialog("sync-sign-in");
      emailForm.onsubmit = (event) => {
        event.preventDefault();
        email = overlay.querySelector("#sync-email").value.trim();
        if (email) sendCode(emailForm);
      };
      overlay.querySelector("[data-sync-resend]").onclick = () => sendCode(codeForm);
      overlay.querySelector("[data-sync-back]").onclick = () => {
        codeForm.hidden = true;
        emailForm.hidden = false;
        status.textContent = "";
        overlay.querySelector("#sync-email").focus();
      };
      codeForm.onsubmit = async (event) => {
        event.preventDefault();
        const code = overlay.querySelector("#sync-code").value.replace(/\s+/g, "");
        busy(codeForm, true);
        status.textContent = "Signing in…";
        try {
          await accountSync.client.verifyCode(email, code);
          closeDialog("sync-sign-in");
          accountSync.message = "";
          accountSync.error = "";
          await runAccountSync();
        } catch (error) {
          status.textContent = error?.message || "That code didn't work. Please try again.";
          busy(codeForm, false);
        }
      };
    }

    // First sign-in on a browser that already has trips: the visitor decides whether they join
    // the account. "Keep here" trips are never uploaded; trips made afterwards sync normally.
    function openJoinAccountDialog(localTrips) {
      const overlay = openDialog("sync-join", "sync-join-title", `
        <h2 id="sync-join-title" class="hb-dialog-title">Add this browser's trips to your account?</h2>
        <p class="hb-dialog-copy">This browser has ${localTrips.length} trip${localTrips.length === 1 ? "" : "s"}:</p>
        <ul class="hb-dialog-list">${localTrips.slice(0, 8).map((entry) => `<li>${escapeHtml(entry.title)}</li>`).join("")}${localTrips.length > 8 ? `<li>and ${localTrips.length - 8} more</li>` : ""}</ul>
        <p class="hb-dialog-copy">If you add them, they'll appear on every device where you sign in. If someone else planned these trips on a shared computer, keep them here instead.</p>
        <div class="hb-dialog-actions">
          <button type="button" class="hb-dialog-primary" data-sync-join="add" autofocus>Add them to my account</button>
          <button type="button" class="hb-dialog-secondary" data-sync-join="keep">Keep them on this browser only</button>
        </div>
      `);
      overlay.querySelectorAll("[data-sync-join]").forEach((button) => {
        button.onclick = () => {
          const keep = button.dataset.syncJoin === "keep";
          writeSyncBase({ ...readSyncBase(), localOnly: keep ? localTrips.map((entry) => entry.id) : [] });
          closeDialog("sync-join");
          runAccountSync();
        };
      });
      // Closing without choosing leaves the question for next time; nothing is uploaded.
    }

    function openSignOutDialog() {
      const user = syncUser();
      if (!user) return;
      const overlay = openDialog("sync-sign-out", "sync-sign-out-title", `
        <h2 id="sync-sign-out-title" class="hb-dialog-title">Sign out of ${escapeHtml(user.email)}?</h2>
        <p class="hb-dialog-copy">Your trips stay in your account. Choose whether this browser keeps its copies.</p>
        <p class="hb-dialog-copy">On a shared or borrowed computer, remove them, so the next person can't see your trips or booking notes.</p>
        <div class="hb-dialog-actions">
          <button type="button" class="hb-dialog-primary" data-sync-sign-out="keep" autofocus>Sign out, keep trips here</button>
          <button type="button" class="hb-dialog-secondary" data-sync-sign-out="remove">Sign out and remove my trips from this browser</button>
          <button type="button" class="hb-dialog-secondary" data-dialog-close>Cancel</button>
        </div>
        <p class="hb-dialog-status" role="status" aria-live="polite"></p>
      `);
      overlay.querySelector("[data-dialog-close]").onclick = () => closeDialog("sync-sign-out");
      overlay.querySelectorAll("[data-sync-sign-out]").forEach((button) => {
        button.onclick = async () => {
          const remove = button.dataset.syncSignOut === "remove";
          overlay.querySelectorAll("button").forEach((item) => { item.disabled = true; });
          let kept = 0;
          if (remove) {
            overlay.querySelector(".hb-dialog-status").textContent = "Syncing your latest changes first…";
            await runAccountSync();
          }
          const base = readSyncBase();
          window.clearTimeout(accountSync.timer);
          await accountSync.client.signOut();
          window.localStorage.removeItem(SYNC_BASE_KEY);
          if (remove) {
            // Only trips whose online copy matches are removed; anything not yet synced stays.
            accountSync.applyingRemote = true;
            try {
              for (const entry of readTripCollection().trips) {
                const synced = base.trips[entry.id]?.hash === window.HB_ACCOUNT_SYNC.contentHash(entry.draft);
                if (synced) deleteTripFromCollection(entry.id);
                else kept++;
              }
              // The untouched copy kept from the move to several trips (if any) goes too.
              window.localStorage.removeItem(PREMIGRATION_STORAGE_KEY);
            } finally {
              accountSync.applyingRemote = false;
            }
          }
          accountSync.lastSyncedAt = 0;
          accountSync.error = "";
          accountSync.message = remove
            ? `Signed out and removed your synced trips from this browser.${kept ? ` ${kept} trip${kept === 1 ? " that wasn't" : "s that weren't"} synced ${kept === 1 ? "was" : "were"} kept here.` : ""}`
            : "Signed out. Your trips are still on this browser.";
          closeDialog("sync-sign-out");
          if (remove && !hbState.currentTrip) hbUtils.setActivePanel?.("saved-panel");
          renderSavedPanel();
        };
      });
    }

    function openDeleteAccountDialog() {
      const user = syncUser();
      if (!user) return;
      const overlay = openDialog("sync-delete", "sync-delete-title", `
        <h2 id="sync-delete-title" class="hb-dialog-title">Delete your account?</h2>
        <p class="hb-dialog-copy">This permanently deletes the account for ${escapeHtml(user.email)} and every trip stored with it online. Other signed-in devices stop syncing.</p>
        <p class="hb-dialog-copy">Trips on this browser stay here. Export a backup first if you want a file copy.</p>
        <div class="hb-dialog-actions">
          <button type="button" class="hb-dialog-danger" data-sync-delete>Delete my account</button>
          <button type="button" class="hb-dialog-secondary" data-dialog-close autofocus>Cancel</button>
        </div>
        <p class="hb-dialog-status" role="status" aria-live="polite"></p>
      `);
      overlay.querySelector("[data-dialog-close]").onclick = () => closeDialog("sync-delete");
      overlay.querySelector("[data-sync-delete]").onclick = async (event) => {
        const status = overlay.querySelector(".hb-dialog-status");
        event.currentTarget.disabled = true;
        status.textContent = "Deleting…";
        try {
          window.clearTimeout(accountSync.timer);
          await accountSync.client.lock(() => accountSync.client.api.deleteAccount());
          window.localStorage.removeItem(SYNC_BASE_KEY);
          accountSync.lastSyncedAt = 0;
          accountSync.error = "";
          accountSync.message = "Your account and its online trips were deleted. Trips on this browser are unchanged.";
          closeDialog("sync-delete");
          renderSavedPanel();
        } catch (error) {
          status.textContent = error?.message || "Couldn't delete your account. Please try again.";
          event.currentTarget.disabled = false;
        }
      };
    }

    function renderAccountSyncBlock() {
      if (!accountSync.client) return "";
      const user = syncUser();
      const notice = accountSync.error || accountSync.message;
      const noticeHtml = notice ? `<p class="saved-sync-notice ${accountSync.error ? "is-warning" : ""}" role="status">${escapeHtml(notice)}</p>` : "";
      if (!user) {
        return `
          <section class="saved-sync mt-5" aria-labelledby="saved-sync-title">
            <div>
              <h4 id="saved-sync-title" class="font-display text-lg font-bold">Use your trips on every device</h4>
              <p class="mt-1 text-sm text-muted">Sign in with your email to keep your trips in step on your phone, tablet and computer. Free, no password.</p>
            </div>
            ${noticeHtml}
            <div class="saved-sync-actions">
              <button class="rounded-full bg-secondary px-4 py-2 text-sm font-semibold text-white" data-sync-action="sign-in" type="button">Sign in to sync</button>
            </div>
          </section>
        `;
      }
      const syncedAt = accountSync.lastSyncedAt ? new Date(accountSync.lastSyncedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
      const state = accountSync.running ? "Syncing…" : syncedAt ? `Synced at ${syncedAt}` : "Not synced yet on this visit";
      const localOnlyCount = (readSyncBase().localOnly || []).length;
      return `
        <section class="saved-sync mt-5" aria-labelledby="saved-sync-title">
          <div>
            <h4 id="saved-sync-title" class="font-display text-lg font-bold">Synced to your account</h4>
            <p class="mt-1 text-sm text-muted">Signed in as ${escapeHtml(user.email)} · ${escapeHtml(state)}</p>
            ${localOnlyCount ? `<p class="mt-1 text-sm text-muted">${localOnlyCount} trip${localOnlyCount === 1 ? " is" : "s are"} kept on this browser only.</p>` : ""}
          </div>
          ${noticeHtml}
          <div class="saved-sync-actions">
            <button class="rounded-full bg-secondary px-4 py-2 text-sm font-semibold text-white" data-sync-action="sync-now" type="button" ${accountSync.running ? "disabled" : ""}>Sync now</button>
            <button class="rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-sync-action="sign-out" type="button">Sign out</button>
            <button class="rounded-full bg-white px-4 py-2 text-sm font-semibold text-primary ring-1 ring-line" data-sync-action="delete-account" type="button">Delete account</button>
          </div>
        </section>
      `;
    }

    function bindAccountSyncActions(container) {
      container.querySelectorAll("[data-sync-action]").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          const action = button.dataset.syncAction;
          if (action === "sign-in") openSignInDialog();
          if (action === "sync-now") runAccountSync();
          if (action === "sign-out") openSignOutDialog();
          if (action === "delete-account") openDeleteAccountDialog();
        };
      });
    }

    function startAccountSyncOnLoad() {
      if (!accountSync.client) return;
      // Fallback for a sign-in link (instead of a code): tokens arrive in the fragment once.
      if (/[#&](access_token|error)=/.test(window.location.hash)) {
        const fragment = window.location.hash;
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
        accountSync.client.completeRedirect(fragment)
          .then((user) => { if (user) runAccountSync(); })
          .catch((error) => { accountSync.error = error?.message || "That sign-in link didn't work."; refreshAfterSync(); });
      } else if (syncUser()) {
        runAccountSync();
      }
      window.addEventListener("online", () => scheduleAccountSync(500));
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible" || Date.now() - accountSync.lastVisibleSync < 60000) return;
        accountSync.lastVisibleSync = Date.now();
        scheduleAccountSync(500);
      });
    }

    function applyLocalAccountBackup(payload) {
      if (!payload || typeof payload !== "object") {
        throw new Error("Backup file is empty or unreadable.");
      }
      if (payload.type && payload.type !== "local-account-backup") {
        throw new Error("This does not look like a The Fullest Life Travel backup.");
      }

      const draftPayload = payload.storage?.draft || {
        savedAt: payload.exportedAtLabel || formatDraftSavedAt(),
        savedAtMs: Date.parse(payload.exportedAt || "") || Date.now(),
        appState: payload.appState || {},
        currentTrip: payload.currentTrip || null,
        liveDraftTrip: payload.liveDraftTrip || payload.currentTrip || null,
        likedTrip: payload.likedTrip || null,
        alternateTrips: Array.isArray(payload.alternateTrips) ? payload.alternateTrips : [],
        tripProfile: payload.tripProfile || {},
        bookingItems: payload.bookingItems || {},
        activeTripSource: payload.activeTripSource || { type: "live", versionId: "", name: "" }
      };
      const profilePayload = payload.storage?.profile || payload.tripProfile || {};
      // Named versions can be newer than the last saved draft, but the export-time
      // list is empty when Export runs before versions load into memory. Merge both
      // by id (export-time entries win) so neither case loses a version.
      const exportVersions = Array.isArray(payload.alternateTrips) ? payload.alternateTrips : [];
      const storedVersions = Array.isArray(draftPayload.alternateTrips) ? draftPayload.alternateTrips : [];
      const mergedVersions = [...exportVersions];
      storedVersions.forEach((version) => {
        if (!mergedVersions.some((item) => item?.id && item.id === version?.id)) mergedVersions.push(version);
      });
      draftPayload.alternateTrips = cloneData(mergedVersions);
      const bookingPayload = payload.storage?.booking || {
        savedAt: payload.exportedAtLabel || formatDraftSavedAt(),
        destination: payload.appState?.destination || hbState.appState.destination,
        items: payload.bookingItems || {}
      };

      if (draftPayload) {
        window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draftPayload));
      }
      if (profilePayload && Object.keys(profilePayload).length) {
        window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profilePayload));
      }
      if (bookingPayload && Object.keys(bookingPayload).length) {
        window.localStorage.setItem(BOOKING_STORAGE_KEY, JSON.stringify(bookingPayload));
      }

      hbState.appState = {
        ...hbState.appState,
        ...(draftPayload?.appState || payload.appState || {})
      };
      loadJournalFrom(draftPayload?.appState || payload.appState);
      hbState.currentTrip = draftPayload?.currentTrip ? cloneData(draftPayload.currentTrip) : (payload.currentTrip ? cloneData(payload.currentTrip) : null);
      hbState.liveDraftTrip = draftPayload?.liveDraftTrip ? cloneData(draftPayload.liveDraftTrip) : (hbState.currentTrip ? cloneData(hbState.currentTrip) : null);
      hbState.likedTrip = draftPayload?.likedTrip ? cloneData(draftPayload.likedTrip) : (payload.likedTrip ? cloneData(payload.likedTrip) : null);
      hbState.alternateTrips = Array.isArray(draftPayload?.alternateTrips)
        ? cloneData(draftPayload.alternateTrips)
        : (Array.isArray(payload.alternateTrips) ? cloneData(payload.alternateTrips) : []);
      hbState.tripProfile = {
        ...hbState.tripProfile,
        ...(profilePayload || {}),
        ...(draftPayload?.tripProfile || {})
      };
      hbState.bookingItems = bookingPayload?.items && typeof bookingPayload.items === "object"
        ? cloneData(bookingPayload.items)
        : cloneData(payload.bookingItems || {});
      hbState.activeTripSource = draftPayload?.activeTripSource || payload.activeTripSource || { type: "live", versionId: "", name: "" };
      hbState.compareVersionId = "";
      hbState.unsavedArrangement = { dirty: false, message: "" };
      hbState.savedDraft = getDraftMetaFromPayload(draftPayload);
      hbState.localAccountFeedback = "Backup restored on this browser";
      syncPlanningInputsFromState();
      renderTrip();
      renderSavedPanel();
      return true;
    }

    function draftFromPortableTrip(trip, profile) {
      const app = window.HB_TRIP_FORMAT.tripToApp(trip);
      app.currentTrip.tripId = trip.id;
      return {
        savedAt: formatDraftSavedAt(),
        savedAtMs: Date.now(),
        appState: app.appState,
        currentTrip: app.currentTrip,
        liveDraftTrip: cloneData(app.currentTrip),
        likedTrip: null,
        alternateTrips: app.alternateTrips,
        // Restore draft reloads bookings from the draft, so they must live here too.
        bookingItems: app.bookingItems,
        tripProfile: profile || {},
        activeTripSource: { type: "live", versionId: "", name: "" }
      };
    }

    // Restore adds the backup's trips to this browser's list and opens the backup's active
    // trip. It never silently overwrites: a trip that already exists is replaced only if the
    // visitor says so, otherwise both are kept. v2 drafts go through the tested v1 restore path.
    function applyTripBackup(payload) {
      saveActiveTripBeforeLeaving();
      if (!payload?.format) {
        const restored = applyLocalAccountBackup(payload);
        if (hbState.currentTrip) {
          hbState.tripAutosaveEnabled = true;
          persistTripDraft({ silent: true });
        }
        return restored;
      }
      const envelope = window.HB_TRIP_FORMAT.readBackup(payload);
      if (envelope.kind === "share") throw new Error("This is a shared trip copy, not a backup. Open it from its share link instead.");
      if (!envelope.trips.length) {
        if (envelope.profile) window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(envelope.profile));
        hbState.localAccountFeedback = "Backup restored: profile only (the file had no trips)";
        renderSavedPanel();
        return true;
      }

      const existing = readTripCollection().trips;
      const imported = envelope.trips.map((trip) => {
        const clash = existing.find((item) => item.id === trip.id);
        const replace = clash && typeof window.confirm === "function"
          && window.confirm(`You already have "${clash.title}" on this browser.\n\nOK: replace it with the copy from the backup.\nCancel: keep both.`);
        const target = clash && !replace
          ? { ...cloneData(trip), id: window.HB_TRIP_FORMAT.newId("trp"), title: `${trip.title} (imported)` }
          : trip;
        const draft = draftFromPortableTrip(target, envelope.profile);
        upsertTripEntry(draft, { makeActive: false });
        return { sourceId: trip.id, draft, keptBoth: Boolean(clash && !replace), replaced: Boolean(replace) };
      });

      const active = imported.find((item) => item.sourceId === envelope.activeTripId) || imported[0];
      const restored = applyLocalAccountBackup({
        type: "local-account-backup",
        exportedAt: envelope.exportedAt,
        alternateTrips: active.draft.alternateTrips,
        storage: { draft: active.draft, profile: envelope.profile || null, booking: { items: active.draft.bookingItems } }
      });
      hbState.tripAutosaveEnabled = true;
      upsertTripEntry(active.draft);
      const keptBoth = imported.filter((item) => item.keptBoth).length;
      const replaced = imported.filter((item) => item.replaced).length;
      hbState.localAccountFeedback = [
        `Backup restored: ${imported.length} trip${imported.length === 1 ? "" : "s"} added to this browser`,
        replaced ? `${replaced} replaced` : "",
        keptBoth ? `${keptBoth} kept alongside your existing copy` : ""
      ].filter(Boolean).join(", ");
      renderSavedPanel();
      return restored;
    }

    function importLocalAccountBackup(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const payload = JSON.parse(String(reader.result || "{}"));
          applyTripBackup(payload);
        } catch (error) {
          hbState.localAccountFeedback = error?.message || "Unable to import this backup file";
          renderSavedPanel();
        }
      };
      reader.onerror = () => {
        hbState.localAccountFeedback = "Unable to read this backup file";
        renderSavedPanel();
      };
      reader.readAsText(file);
    }

    function createVersionId() {
      return `version-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    function getTripArrangementSummary(trip) {
      if (!trip?.days?.length) return "";
      return trip.days.map((day) => `${day.dayLabel}: ${day.area}`).join(" • ");
    }

    function getChangeFeedbackLabel(feedback) {
      const labels = {
        "too-full": "Made lighter",
        "too-light": "Added another idea",
        "wrong-area": "Area adjusted",
        "keep-this": "Marked keeper"
      };
      return labels[feedback] || "Adjusted";
    }

    function getTripChangeItems(trip = hbState.currentTrip) {
      const days = Array.isArray(trip?.days) ? trip.days : [];
      return days
        .filter((day) => day?.qualityAdjustment)
        .map((day) => ({
          dayLabel: day.dayLabel || "Day",
          area: day.area || "",
          feedback: day.qualityAdjustment.feedback || "",
          title: day.qualityAdjustment.title || getChangeFeedbackLabel(day.qualityAdjustment.feedback),
          copy: day.qualityAdjustment.copy || "",
          icon: day.qualityAdjustment.icon || "auto_fix_high",
          label: getChangeFeedbackLabel(day.qualityAdjustment.feedback)
        }));
    }

    function getTripChangeSummary(trip = hbState.currentTrip, fallback = "No day feedback yet") {
      const changes = getTripChangeItems(trip);
      if (!changes.length) return fallback;
      const leadChanges = changes.slice(0, 3).map((item) => `${item.dayLabel} ${item.label.toLowerCase()}`);
      const extra = changes.length > leadChanges.length ? `, plus ${changes.length - leadChanges.length} more` : "";
      return `${leadChanges.join(", ")}${extra}.`;
    }

    function renderTripChangeSummary() {
      const slot = document.getElementById("trip-change-summary");
      if (!slot) return;
      const changes = getTripChangeItems(hbState.currentTrip);
      const hasTrip = Boolean(hbState.currentTrip);
      const emptyCopy = hasTrip
        ? "Give feedback on any day and we will keep track of what changed."
        : "Build a trip first, then day feedback will appear here.";

      if (!changes.length) {
        slot.innerHTML = `
          <div class="trip-change-summary is-empty">
            <div class="trip-change-summary-head">
              <div>
                <p class="trip-change-summary-label">Trip changes</p>
                <h4 class="trip-change-summary-title">No day feedback yet</h4>
                <p class="trip-change-summary-copy">${escapeHtml(emptyCopy)}</p>
              </div>
              <span class="trip-change-summary-chip">Clean draft</span>
            </div>
          </div>
        `;
        return;
      }

      slot.innerHTML = `
        <div class="trip-change-summary">
          <div class="trip-change-summary-head">
            <div>
              <p class="trip-change-summary-label">Trip changes</p>
              <h4 class="trip-change-summary-title">${changes.length} ${changes.length === 1 ? "adjustment" : "adjustments"} made</h4>
              <p class="trip-change-summary-copy">${escapeHtml(getTripChangeSummary(hbState.currentTrip, ""))}</p>
            </div>
            <span class="trip-change-summary-chip">${changes.length} changed</span>
          </div>
          <div class="trip-change-summary-grid">
            ${changes.slice(0, 4).map((item) => `
              <div class="trip-change-card">
                <span class="material-symbols-outlined trip-change-card-icon" aria-hidden="true">${escapeHtml(item.icon)}</span>
                <div>
                  <p class="trip-change-card-label">${escapeHtml(item.dayLabel)}${item.area ? ` - ${escapeHtml(item.area)}` : ""}</p>
                  <p class="trip-change-card-title">${escapeHtml(item.label)}</p>
                  <p class="trip-change-card-copy">${escapeHtml(item.copy || item.title)}</p>
                </div>
              </div>
            `).join("")}
          </div>
          <div class="trip-change-actions">
            <button class="rounded-full bg-secondary px-4 py-2 text-sm font-semibold text-white" data-action="jump-trip-anchor" data-target-id="trip-versions-panel" data-section="versions" type="button">
              Save as a version
            </button>
          </div>
        </div>
      `;
    }

    function renderTripDraftStatus() {
      const status = document.getElementById("trip-draft-status");
      if (!status) return;

      hydrateSavedDraftStatus();
      const saved = hbState.savedDraft;
      const hasTrip = Boolean(hbState.currentTrip);
      const feedback = hbState.draftSaveFeedback ? `<p class="trip-draft-status-meta">${escapeHtml(hbState.draftSaveFeedback)}</p>` : "";
      const autosaved = Boolean(saved && hbState.tripAutosaveEnabled);
      const meta = saved ? `Last saved ${saved.savedAt}` : "Not saved yet";

      // Three distinct controls: automatic browser save, a named snapshot, and a portable backup file.
      status.innerHTML = `
        <div class="trip-draft-status-copy">
          <p class="trip-draft-status-label">${autosaved ? "Saved automatically in this browser" : (saved ? "Saved in this browser" : "Not saved yet")}</p>
          <p class="trip-draft-status-meta">${escapeHtml(meta)}. Only this browser keeps it; export a backup to move it.</p>
          ${feedback}
        </div>
        <div class="trip-draft-status-actions">
          ${autosaved ? "" : `
            <button class="rounded-full bg-secondary px-4 py-2 text-sm font-semibold text-white" data-action="save-current-draft" type="button" ${hasTrip ? "" : "disabled"}>
              Save in this browser
            </button>
          `}
          <button class="rounded-full ${autosaved ? "bg-secondary text-white" : "bg-white text-secondary ring-1 ring-line"} px-4 py-2 text-sm font-semibold" data-action="jump-trip-anchor" data-section="versions" data-target-id="trip-versions-panel" type="button" ${hasTrip ? "" : "disabled"}>
            Save a version
          </button>
          <button class="rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="export-local-backup" type="button">
            Export backup
          </button>
          <button class="rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="print-trip" type="button" ${hasTrip ? "" : "disabled"}>
            Print or save as PDF
          </button>
          <button class="rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="export-trip-calendar" type="button" ${hasTrip ? "" : "disabled"}>
            Add to calendar (.ics)
          </button>
          <button class="rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="share-trip" type="button" ${hasTrip ? "" : "disabled"}>
            Share a copy
          </button>
        </div>
      `;
      status.querySelector("[data-action='share-trip']").onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        openShareDialog();
      };
      status.querySelector("[data-action='export-local-backup']").onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        exportLocalAccountBackup();
      };
      status.querySelector("[data-action='print-trip']").onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        printTrip();
      };
      status.querySelector("[data-action='export-trip-calendar']").onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        exportTripCalendar();
      };
    }

    function getTripHandoffAnchors() {
      const days = hbState.currentTrip?.days || [];
      const seen = new Set();
      return days.flatMap((day, index) => getDayProtectedAnchors(day, index, days.length))
        .filter((anchor) => {
          const key = anchor?.key || getPlanningAnchorKey(anchor?.label || "");
          if (!key || seen.has(key)) return false;
          seen.add(key);
          return true;
        });
    }

    function buildTripHandoffItems() {
      hydrateSavedDraftStatus();
      const anchors = getTripHandoffAnchors();
      const foodAnchors = anchors.filter((anchor) => anchor.type === "food");
      const sightAnchors = anchors.filter((anchor) => anchor.type === "sight");
      const hasStay = Boolean(hbState.appState.hotelName || hbState.appState.hotelArea);
      const flightStatus = getFlightPlanStatus();
      const flightReady = flightStatus.handled;
      const hoursConflicts = getTripHoursConflicts();
      const scheduledKeys = new Set(anchors.map((anchor) => anchor.key));
      const unscheduled = (hbState.currentTrip?.unscheduledMustHaves || []).filter((anchor) => !scheduledKeys.has(anchor.key));
      const bookingAnchorLabel = joinGuideItems(
        uniqueGuidePlaces(
          foodAnchors.map((anchor) => anchor.label),
          sightAnchors.map((anchor) => anchor.label),
          (hbState.currentTrip?.days || []).map((day) => day.highlight).filter(Boolean)
        ).slice(0, 2),
        "your main stops"
      );

      return [
        {
          icon: "restaurant",
          status: foodAnchors.length ? "To book" : "Review",
          ready: false,
          title: "Meals to book",
          copy: foodAnchors.length
            ? (() => {
                const venue = getDayMealVenue({ timeline: foodAnchors.map((anchor) => ({ title: anchor.stepTitle })) });
                const goal = formatInlineAnchorLabel(foodAnchors[0].label);
                return venue
                  ? `Book ${venue} first; it is the reservation that covers ${goal}.`
                  : `Prioritize ${joinGuideItems(foodAnchors.map((anchor) => formatInlineAnchorLabel(anchor.label)).slice(0, 2), "the meal that matters most")} before adding extra food stops.`;
              })()
            : "Review the daily plan for any meals you want to book ahead.",
          cta: "Review days",
          action: "jump-trip-anchor",
          targetId: "trip-days",
          section: ""
        },
        {
          icon: "confirmation_number",
          status: sightAnchors.length ? "Check timing" : "Review",
          ready: false,
          title: "Tickets and timed entries",
          copy: sightAnchors.length
            ? `Check timing for ${joinGuideItems(sightAnchors.map((anchor) => anchor.label).slice(0, 2), "your main sights")} so the day order stays realistic.`
            : `Use ${bookingAnchorLabel} as the first place to check for tickets or timed entry.`,
          cta: "Open itinerary",
          action: "jump-trip-anchor",
          targetId: "trip-days",
          section: ""
        },
        {
          icon: "bed",
          status: hasStay ? "Stay added" : "Add a stay",
          ready: hasStay,
          title: "Stay fit",
          copy: hasStay
            ? `Your stay is in the plan, so routes can start and end near ${hbState.appState.hotelArea || hbState.appState.hotelName}.`
            : "Add a hotel name or area before treating the first and last day as final.",
          cta: hasStay ? "Review stay" : "Add stay",
          action: "jump-trip-anchor",
          targetId: "trip-stay-section",
          section: "stay"
        },
        {
          icon: "flight",
          status: flightStatus.status,
          ready: flightReady,
          title: "Flights and arrival windows",
          copy: flightStatus.copy,
          cta: flightReady ? "Review flights" : (flightStatus.mode === "need-help" ? "Find flights" : "Add flights"),
          action: "jump-trip-anchor",
          targetId: "trip-flights-section",
          section: "flights"
        },
        ...(hoursConflicts.length ? [{
          icon: "event_busy",
          status: "Check the schedule",
          ready: false,
          title: "Stops on a closed day or outside opening hours",
          copy: hoursConflicts.slice(0, 3).map(({ day, step, check }) => `${day.dayLabel}: ${step.place?.snapshot?.name || step.title} ${check.state === "closed" ? `is closed on ${WEEKDAY_NAMES[check.day]}s` : "is scheduled outside its opening hours"}`).join("; ")
            + (hoursConflicts.length > 3 ? `; and ${hoursConflicts.length - 3} more` : "") + ". Move the stop or swap days.",
          cta: "Review days",
          action: "jump-trip-anchor",
          targetId: "trip-days",
          section: ""
        }] : []),
        ...(unscheduled.length ? [{
          icon: "push_pin",
          status: "Not scheduled yet",
          ready: false,
          title: "Must-haves still missing",
          copy: `${joinGuideItems(unscheduled.map((anchor) => anchor.label), "A must-have")} ${unscheduled.length === 1 ? "is" : "are"} not in any day yet. Add ${unscheduled.length === 1 ? "it" : "them"} to a day, or drop ${unscheduled.length === 1 ? "it" : "them"} from your must-haves.`,
          cta: "Edit must-haves",
          action: "open-manual-adjust",
          targetId: "",
          section: ""
        }] : [])
      ];
    }

    function renderTripHandoffPanel() {
      const wrap = document.getElementById("trip-handoff-panel");
      if (!wrap) return;
      const items = buildTripHandoffItems();
      const todoCount = items.filter((item) => !item.ready).length;

      wrap.innerHTML = `
        <div class="trip-handoff-head">
          <div>
            <p class="text-xs font-semibold uppercase tracking-[0.14em] text-primary">Before you go</p>
            <h4 class="mt-1 font-display text-lg font-bold text-ink">What you still need to arrange</h4>
            <p class="mt-2 max-w-[44rem] text-sm leading-6 text-muted">Bookings and open decisions for this plan.</p>
          </div>
          <span class="trip-handoff-score">${todoCount ? `${todoCount} to arrange` : "All set"}</span>
        </div>
        <div class="trip-handoff-list">
          ${items.map((item) => `
            <article class="trip-handoff-item ${item.ready ? "is-ready" : "is-attention"}">
              <div class="trip-handoff-item-main">
                <span class="material-symbols-outlined trip-handoff-icon" aria-hidden="true">${escapeHtml(item.icon)}</span>
                <div>
                  <p class="trip-handoff-status">${escapeHtml(item.status)}</p>
                  <h5 class="trip-handoff-title">${escapeHtml(item.title)}</h5>
                  <p class="trip-handoff-copy">${escapeHtml(item.copy)}</p>
                </div>
              </div>
              <button class="trip-handoff-button ${item.ready ? "bg-white text-secondary ring-1 ring-line" : "bg-primary text-white"}" data-action="${escapeHtml(item.action)}" ${item.targetId ? `data-target-id="${escapeHtml(item.targetId)}"` : ""} ${item.section ? `data-section="${escapeHtml(item.section)}"` : ""} type="button">
                ${escapeHtml(item.cta)}
              </button>
            </article>
          `).join("")}
        </div>
      `;
    }

    function buildDayMovementDiff(currentDraft, compareDraft) {
      if (!currentDraft?.days?.length || !compareDraft?.days?.length) return [];

      const compareIndexById = new Map(compareDraft.days.map((day, index) => [day.id, index]));
      return currentDraft.days.map((day, index) => {
        const compareIndex = compareIndexById.get(day.id);
        const compareDay = typeof compareIndex === "number" ? compareDraft.days[compareIndex] : null;
        const moved = typeof compareIndex === "number" ? compareIndex !== index : true;
        return {
          id: day.id,
          currentIndex: index,
          compareIndex,
          movementDelta: typeof compareIndex === "number" ? compareIndex - index : null,
          moved,
          currentLabel: day.dayLabel,
          currentArea: day.area,
          compareLabel: compareDay?.dayLabel || "Not found",
          compareArea: compareDay?.area || "Not found"
        };
      });
    }

    // Classify by the stop's title first (copy is only a fallback), with whole-word matches,
    // and meals before coffee so "Lunch at Cafe Charlot" is a meal, not a coffee stop.
    // What we actually know about a stop: its checked address and the straight-line distance from
    // the previous stop. Travel time is shown as not calculated rather than guessed.
    function formatHoursRanges(ranges) {
      if (ranges.length === 1 && ranges[0][0] === "00:00" && ranges[0][1] === "24:00") return "around the clock";
      return ranges.map(([open, close]) => (close === null
        ? `from ${open} (closing time not published)`
        : `${open}–${close === "24:00" ? "midnight" : close}`)).join(" and ");
    }

    // "Usually closed on Wednesdays." for a stop whose plan carries its weekly closing days.
    function describeWeeklyClosing(step) {
      if (!step?.closedDays?.length) return "";
      return step.closedNote || `Usually closed on ${step.closedDays.map((key) => `${WEEKDAY_NAMES[key]}s`).join(" and ")}.`;
    }

    // Published hours for this stop on its calendar date, phrased as what we know and what we don't.
    function describeStopHours(step, isoDate) {
      const hours = window.HB_PLACES?.places?.[step.place?.id]?.hours;
      const result = checkStopHours(step, isoDate, hours);
      const dayName = WEEKDAY_NAMES[result.day] || "that day";
      const when = result.exception ? `on ${formatDate(isoDate)}` : `on ${dayName}s`;
      const checkedOn = hours?.checkedOn ? formatDate(hours.checkedOn) : "";
      const sourceLink = hours?.evidence?.url ? `<a href="${escapeHtml(hours.evidence.url)}" target="_blank" rel="noopener noreferrer">official hours</a>` : "official hours";
      const caveat = hours?.caveat ? `<li>${escapeHtml(hours.caveat)}</li>` : "";
      const weekly = describeWeeklyClosing(step);
      if (result.weekly) return { state: result.state, html: `<li class="is-warning"><strong>${escapeHtml(weekly)}</strong> Your date is a ${dayName}, so move this stop or swap days.</li>` };
      if (result.state === "closed") {
        return { state: result.state, html: `<li class="is-warning"><strong>Closed ${when}</strong> (${sourceLink}, checked ${checkedOn}). Move this stop or swap days.</li>${caveat}` };
      }
      if (result.state === "outside-hours") {
        return { state: result.state, html: `<li class="is-warning"><strong>Outside opening hours:</strong> open ${formatHoursRanges(result.ranges)} ${when} (${sourceLink}, checked ${checkedOn}). Adjust the time.</li>${caveat}` };
      }
      if (result.state === "open" || result.state === "open-day") {
        return { state: result.state, html: `<li>Open ${formatHoursRanges(result.ranges)} ${when} (${sourceLink}, checked ${checkedOn}). Unlisted holiday closures are not checked.</li>${caveat}` };
      }
      const why = hours?.status === "hours-checked" ? "The published hours don't cover this date or day." : "Opening hours for your dates not confirmed.";
      return { state: "unknown", html: `<li>${weekly ? `${escapeHtml(weekly)} ` : ""}${why}</li>${caveat}` };
    }

    // How to get here from the previous stop, labelled by where the number came from.
    function describeTravelLine(travel) {
      if (!travel || travel.distanceKm == null) return "";
      if (travel.basis === "routed" && travel.mode === "walk") {
        return `<li>About ${travel.minutes} min walk: ${escapeHtml(travel.summary)} (street route checked ${formatDate(travel.checkedOn)}).</li>`;
      }
      if (travel.basis === "routed") {
        return `<li>About ${travel.minutes} min by public transport: ${escapeHtml(travel.summary)} (timetable checked ${formatDate(travel.checkedOn)} for ${escapeHtml(travel.conditions)}; times vary by day and hour).</li>`;
      }
      if (travel.basis === "same-site") {
        return `<li>At the same site as the previous stop.</li>`;
      }
      if (travel.basis === "estimate") {
        return `<li>About ${travel.minutes} min walk (estimated from the ${travel.distanceKm} km distance).</li>`;
      }
      return `<li>About ${travel.distanceKm} km from the previous stop in a straight line; travel time not calculated.</li>`;
    }

    // What we actually know about a stop: its checked address, hours, and how to get there.
    function renderStepPlaceFacts(step, isoDate) {
      if (!step?.place) return step?.closedDays?.length ? `<ul class="timeline-place-facts">${describeStopHours(step, isoDate).html}</ul>` : "";
      const { snapshot, verification } = step.place;
      const checked = verification?.checkedOn
        ? `Location checked ${formatDate(verification.checkedOn)}${verification.sourceUrl ? ` (<a href="${escapeHtml(verification.sourceUrl)}" target="_blank" rel="noopener noreferrer">source</a>)` : ""}.`
        : "Location not yet checked.";
      const travel = describeTravelLine(step.travelFromPrevious);
      return `
        <ul class="timeline-place-facts">
          ${snapshot?.address ? `<li>${escapeHtml(snapshot.address)}</li>` : ""}
          <li>${checked}</li>
          ${describeStopHours(step, isoDate).html}
          ${travel}
        </ul>
      `;
    }

    // Scheduled stops that fall on a closed day or outside opening hours, for "Before you go".
    function getTripHoursConflicts(trip = hbState.currentTrip) {
      return (trip?.days || []).flatMap((day, index) => (day.item?.timeline || [])
        .filter((step) => step.place || step.closedDays)
        .map((step) => ({ day, step, check: checkStopHours(step, getTripDayIsoDate(index), window.HB_PLACES?.places?.[step.place?.id]?.hours) }))
        .filter(({ check }) => check.state === "closed" || check.state === "outside-hours"));
    }

    function getTimelineStepVisual(step) {
      if (step?.kind === "flexible") {
        return { icon: "schedule", label: "Free time", accent: "bg-surface-soft text-secondary" };
      }
      // Registered places say what they are; trust that over words in the title.
      const placeKinds = {
        landmark: { icon: "museum", label: "Landmark", accent: "bg-teal-soft text-tertiary" },
        scenic: { icon: "landscape", label: "Scenic", accent: "bg-blue-soft text-secondary" },
        meal: { icon: "restaurant", label: "Meal", accent: "bg-warm text-primary" },
        cafe: { icon: "local_cafe", label: "Coffee", accent: "bg-blue-soft text-secondary" }
      };
      if (step?.place && placeKinds[step.kind]) return placeKinds[step.kind];
      const rules = [
        [/\b(arrival|arrive|check[- ]?in|flight|landing|airport)\b/,{ icon: "luggage", label: "Arrival", accent: "bg-warm text-primary" }],
        [/\b(lunch|dinner|brunch|restaurant|meal|tapas|cocktails?|bar|food|reservation)\b/, { icon: "restaurant", label: "Meal", accent: "bg-warm text-primary" }],
        [/\b(breakfast|bakery|coffee|cafe|pastry|pastel|espresso|tea)\b/,{ icon: "local_cafe", label: "Coffee", accent: "bg-blue-soft text-secondary" }],
        [/\b(museum|gallery|palace|cathedral|temple|tower|bridge|landmark|monument|castle)\b/, { icon: "museum", label: "Landmark", accent: "bg-teal-soft text-tertiary" }],
        [/\b(walk|stroll|wander|views?|viewpoint|park|gardens?|beach|river|riverside|sunset|scenic|overlook|canal)\b/, { icon: "landscape", label: "Scenic", accent: "bg-blue-soft text-secondary" }]
      ];
      for (const text of [String(step?.title || "").toLowerCase(), String(step?.copy || "").toLowerCase()]) {
        const match = rules.find(([pattern]) => pattern.test(text));
        if (match) return match[1];
      }
      return { icon: "place", label: "Stop", accent: "bg-surface-soft text-secondary" };
    }

    // Badges describe the day's actual schedule: how long it runs and which kinds of stops it contains.
    function buildDayConfidenceSignals(day) {
      const signals = [];
      const steps = (day.item?.timeline || []).filter((step) => step?.title);
      const minutes = steps.map((step) => parseTimelineTimeToMinutes(step.time)).filter((value) => value !== null);
      const span = minutes.length > 1 ? Math.max(...minutes) - Math.min(...minutes) : 0;
      const kinds = steps.map((step) => getTimelineStepVisual(step).label);

      if (day.pace === "Packed" || steps.length >= 6 || span >= 10 * 60) {
        signals.push("Fuller day");
      } else if (steps.length <= 3 || (span && span <= 6 * 60)) {
        signals.push("Room to breathe");
      }

      if (steps.some((step) => /\b(reservation|dinner at)\b/i.test(step.title))) {
        signals.push("Book the dinner");
      }
      if (kinds.includes("Landmark")) {
        signals.push("Ticket timing helps");
      }
      if (kinds.filter((kind) => kind === "Scenic").length >= 2) {
        signals.push("Good walking day");
      }

      return Array.from(new Set(signals)).slice(0, 3);
    }

    function getMovementSummary(item) {
      if (typeof item.compareIndex !== "number") {
        return "New in this version";
      }
      if (!item.moved) {
        return `Stayed at position ${item.currentIndex + 1}`;
      }
      return `Position ${item.compareIndex + 1} -> ${item.currentIndex + 1}`;
    }

    function getActiveTripLabel() {
      return hbState.activeTripSource?.type === "saved"
        ? hbState.activeTripSource.name || "Saved trip version"
        : "Live draft";
    }

    function buildSuggestedVersionNames() {
      const city = getCityName();
      const leadArea = hbState.currentTrip?.days?.[0]?.area || city;
      const paceWord = (hbState.appState.pace || "Balanced").toLowerCase();
      const memoryWord = (hbState.appState.memory || "Iconic").replace(/ memory| moment/gi, "").trim();
      const changes = getTripChangeItems(hbState.currentTrip);
      if (changes.length) {
        const madeLighter = changes.some((item) => item.feedback === "too-full");
        const addedDepth = changes.some((item) => item.feedback === "too-light");
        const adjustedArea = changes.some((item) => item.feedback === "wrong-area");
        const specificName = madeLighter
          ? `Less packed ${city} version`
          : addedDepth
            ? `Richer ${city} version`
            : adjustedArea
              ? `Better-routed ${city} version`
              : `Keeper ${city} version`;
        return [
          `${city} adjusted draft`,
          specificName,
          `${memoryWord} saved edit`
        ];
      }
      return [
        `More relaxed ${city} version`,
        `${titleCase(paceWord)} ${city} edit`,
        `${memoryWord} ${leadArea} plan`
      ];
    }

    function getDefaultAlternateVersionName() {
      const city = getCityName();
      const count = hbState.alternateTrips.length + 1;
      return `${city} version ${count}`;
    }

    function getUniqueAlternateVersionName(name) {
      const existing = new Set(hbState.alternateTrips.map((item) => item.name.toLowerCase()));
      if (!existing.has(name.toLowerCase())) return name;
      let suffix = 2;
      let candidate = `${name} ${suffix}`;
      while (existing.has(candidate.toLowerCase())) {
        suffix += 1;
        candidate = `${name} ${suffix}`;
      }
      return candidate;
    }

    function markUnsavedArrangement(message) {
      hbState.unsavedArrangement = {
        dirty: true,
        message
      };
    }

    function clearUnsavedArrangement() {
      hbState.unsavedArrangement = {
        dirty: false,
        message: ""
      };
    }

    function clearAlternateVersionFeedback() {
      if (hbState.alternateVersionFeedbackTimeout) {
        clearTimeout(hbState.alternateVersionFeedbackTimeout);
        hbState.alternateVersionFeedbackTimeout = null;
      }
      hbState.alternateVersionFeedbackDeadline = 0;
      hbState.alternateVersionFeedbackRemaining = 0;
      hbState.alternateVersionFeedback = {
        id: "",
        name: "",
        savedAt: "",
        fromUnsavedEdits: false,
        unsavedMessage: ""
      };
    }

    function beginAlternateVersionFeedbackDismiss(delayMs) {
      if (hbState.alternateVersionFeedbackTimeout) {
        clearTimeout(hbState.alternateVersionFeedbackTimeout);
      }

      hbState.alternateVersionFeedbackRemaining = delayMs;
      hbState.alternateVersionFeedbackDeadline = Date.now() + delayMs;
      hbState.alternateVersionFeedbackTimeout = window.setTimeout(() => {
        const feedbackNode = document.getElementById("alternate-version-feedback");
        if (feedbackNode) {
          feedbackNode.classList.add("is-dismissing");
        }

        window.setTimeout(() => {
          clearAlternateVersionFeedback();
          if (hbState.activePanelId === "trip-panel") {
            renderTrip();
          } else if (hbState.activePanelId === "saved-panel") {
            renderSavedPanel();
          }
        }, 220);
      }, delayMs);
    }

    function scheduleAlternateVersionFeedbackDismiss() {
      beginAlternateVersionFeedbackDismiss(3200);
    }

    function pauseAlternateVersionFeedbackDismiss() {
      if (!hbState.alternateVersionFeedback?.id || !hbState.alternateVersionFeedbackTimeout) return;
      clearTimeout(hbState.alternateVersionFeedbackTimeout);
      hbState.alternateVersionFeedbackTimeout = null;
      hbState.alternateVersionFeedbackRemaining = Math.max(0, hbState.alternateVersionFeedbackDeadline - Date.now());
    }

    function resumeAlternateVersionFeedbackDismiss() {
      if (!hbState.alternateVersionFeedback?.id || hbState.alternateVersionFeedbackTimeout) return;
      const remaining = hbState.alternateVersionFeedbackRemaining || 0;
      if (remaining <= 0) return;
      beginAlternateVersionFeedbackDismiss(remaining);
    }

    function saveAlternateVersion(name) {
      if (!hbState.currentTrip) return;
      const baseName = (name || "").trim() || getDefaultAlternateVersionName();
      const trimmedName = getUniqueAlternateVersionName(baseName);
      const unsavedArrangementSnapshot = { ...(hbState.unsavedArrangement || { dirty: false, message: "" }) };
      const snapshot = cloneData(hbState.currentTrip);
      const changes = getTripChangeItems(snapshot);
      const savedVersion = {
        id: createVersionId(),
        name: trimmedName,
        savedAt: new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
        trip: snapshot,
        changes,
        changeCount: changes.length,
        changeSummary: getTripChangeSummary(snapshot, "")
      };
      hbState.alternateTrips.unshift(savedVersion);
      hbState.alternateVersionFeedback = {
        id: savedVersion.id,
        name: savedVersion.name,
        savedAt: savedVersion.savedAt,
        fromUnsavedEdits: Boolean(unsavedArrangementSnapshot.dirty),
        unsavedMessage: unsavedArrangementSnapshot.message || ""
      };
      if (hbRefs.formBindings.alternateVersionName) {
        hbRefs.formBindings.alternateVersionName.value = "";
      }
      clearUnsavedArrangement();
      renderTrip();
      renderSavedPanel();
      scheduleAlternateVersionFeedbackDismiss();
      window.requestAnimationFrame(() => {
        const feedbackNode = document.getElementById("alternate-version-feedback");
        const versionsNode = document.getElementById("alternate-versions-list");
        const target = feedbackNode && !feedbackNode.classList.contains("hidden") ? feedbackNode : versionsNode;
        target?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }

    function ensureLiveDraftSnapshot() {
      if (!hbState.currentTrip) return;
      if (hbState.activeTripSource?.type === "saved") return;
      hbState.liveDraftTrip = cloneData(hbState.currentTrip);
      hbState.activeTripSource = {
        type: "live",
        versionId: "",
        name: ""
      };
    }

    function restoreAlternateVersion(versionId) {
      const version = hbState.alternateTrips.find((item) => item.id === versionId);
      if (!version) return;
      ensureLiveDraftSnapshot();
      hbState.currentTrip = cloneData(version.trip);
      hbState.compareVersionId = "";
      hbState.activeTripSource = {
        type: "saved",
        versionId: version.id,
        name: version.name
      };
      clearUnsavedArrangement();
      renderTrip();
      renderSavedPanel();
    }

    function restoreLiveDraft() {
      if (!hbState.liveDraftTrip) return;
      hbState.currentTrip = cloneData(hbState.liveDraftTrip);
      hbState.compareVersionId = "";
      hbState.activeTripSource = {
        type: "live",
        versionId: "",
        name: ""
      };
      renderTrip();
      renderSavedPanel();
    }

    function compareAlternateVersion(versionId, options = {}) {
      const { preferLiveDraft = false } = options;
      const version = hbState.alternateTrips.find((item) => item.id === versionId);
      if (!version) return;

      if (preferLiveDraft && hbState.liveDraftTrip) {
        hbState.currentTrip = cloneData(hbState.liveDraftTrip);
        hbState.activeTripSource = {
          type: "live",
          versionId: "",
          name: ""
        };
      }

      hbState.compareVersionId = version.id;
      renderTrip();
      renderSavedPanel();
    }

    function buildGoogleMapEmbedUrl(query) {
      return `https://www.google.com/maps?q=${encodeURIComponent(query)}&output=embed`;
    }

    function buildGoogleHotelsUrl(city, area = "") {
      const query = area ? `${area}, ${city} hotels` : `${city} hotels`;
      return `https://www.google.com/travel/hotels/${encodeURIComponent(city)}?q=${encodeURIComponent(query)}`;
    }

    function buildGoogleFlightsUrl() {
      const destination = hbState.appState.destination || "Paris, France";
      const queryParts = [`Flights to ${destination}`];
      if (hbState.appState.startDate && hbState.appState.endDate) {
        queryParts.push(`${hbState.appState.startDate} to ${hbState.appState.endDate}`);
      }
      return `https://www.google.com/travel/flights?q=${encodeURIComponent(queryParts.join(" "))}`;
    }

    function buildGoogleSearchUrl(query) {
      return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    }

    function buildGoogleMapsSearchUrl(query) {
      return `https://www.google.com/maps/search/${encodeURIComponent(query)}`;
    }

    function getBookingItemState(itemId) {
      return hbState.bookingItems?.[itemId] || {
        status: "not-started",
        note: "",
        savedAt: ""
      };
    }

    function getBookingStatusLabel(status) {
      const labels = {
        "not-started": "Not started",
        searching: "Searching",
        booked: "Booked",
        skipped: "Skipped"
      };
      return labels[status] || "Not started";
    }

    function getBookingStatusTone(status) {
      if (status === "booked") return "is-booked";
      if (status === "searching") return "is-searching";
      if (status === "skipped") return "is-skipped";
      return "is-open";
    }

    function getBookingStatusOptions(selectedStatus) {
      const statuses = [
        ["not-started", "Not started"],
        ["searching", "Searching"],
        ["booked", "Booked"],
        ["skipped", "Skipped"]
      ];
      return statuses.map(([value, label]) => `
        <option value="${value}" ${selectedStatus === value ? "selected" : ""}>${label}</option>
      `).join("");
    }

    function hydrateBookingItems() {
      try {
        const raw = window.localStorage.getItem(BOOKING_STORAGE_KEY);
        if (!raw) return;
        const payload = JSON.parse(raw);
        if (!payload || typeof payload !== "object") return;
        hbState.bookingItems = payload.items && typeof payload.items === "object" ? payload.items : {};
      } catch (error) {
        hbState.bookingItems = {};
      }
    }

    function persistBookingItems(options = {}) {
      const { feedback = "Booking progress saved" } = options;
      try {
        window.localStorage.setItem(BOOKING_STORAGE_KEY, JSON.stringify({
          savedAt: formatDraftSavedAt(),
          destination: hbState.appState.destination,
          items: cloneData(hbState.bookingItems || {})
        }));
        // Bookings belong to a trip: keep the trip's saved copy in the list current too.
        if (hbState.tripAutosaveEnabled && hbState.currentTrip) persistTripDraft({ silent: true });
        hbState.bookingSaveFeedback = feedback;
        window.setTimeout(() => {
          if (hbState.bookingSaveFeedback !== feedback) return;
          hbState.bookingSaveFeedback = "";
          if (hbState.activePanelId === "trip-panel") renderTrip();
          if (hbState.activePanelId === "saved-panel") renderSavedPanel();
        }, 2400);
        return true;
      } catch (error) {
        hbState.bookingSaveFeedback = "Unable to save booking progress on this browser";
        return false;
      }
    }

    function updateBookingItemStatus(itemId, status) {
      if (!itemId) return;
      hbState.bookingItems = hbState.bookingItems || {};
      hbState.bookingItems[itemId] = {
        ...getBookingItemState(itemId),
        status: status || "not-started",
        savedAt: formatDraftSavedAt()
      };
      persistBookingItems({ feedback: "Booking status saved" });
      renderTrip();
      renderSavedPanel();
    }

    function updateBookingItemNote(itemId, note, options = {}) {
      if (!itemId) return;
      const { render = true, feedback = "Booking note saved" } = options;
      hbState.bookingItems = hbState.bookingItems || {};
      hbState.bookingItems[itemId] = {
        ...getBookingItemState(itemId),
        note: String(note || "").trim(),
        savedAt: formatDraftSavedAt()
      };
      persistBookingItems({ feedback });
      if (!render) return;
      renderTrip();
      renderSavedPanel();
    }

    function getBookingItemId(type, label) {
      return `${type}-${getPlanningAnchorKey(label || type) || "item"}`;
    }

    function buildBookingHubItems() {
      const savedPayload = hbState.currentTrip ? null : getStoredTripDraft();
      const bookingTrip = hbState.currentTrip || savedPayload?.currentTrip || savedPayload?.liveDraftTrip || null;
      const city = getCityName();
      const destination = hbState.appState.destination || city;
      const anchors = getTripHandoffAnchors();
      const foodAnchors = anchors.filter((anchor) => anchor.type === "food").slice(0, 3);
      const sightAnchors = anchors.filter((anchor) => anchor.type === "sight").slice(0, 3);
      const hotelArea = hbState.appState.hotelArea || bookingTrip?.days?.[0]?.area || city;
      const travelerText = buildTravelerText();
      const dateText = hbState.appState.startDate && hbState.appState.endDate
        ? `${formatDate(hbState.appState.startDate)} to ${formatDate(hbState.appState.endDate)}`
        : "Dates not set";
      const items = [
        {
          id: "flight-search",
          type: "flight",
          icon: "flight",
          label: "Flights",
          title: hbState.appState.flightMode === "have-flights" ? "Review saved flight details" : `Search flights to ${city}`,
          copy: hbState.appState.flightMode === "not-needed"
            ? "Flights are marked as not needed for this trip."
            : `${dateText} for ${travelerText}. Use Google Flights as a free handoff, then save the booking details here.`,
          priority: hbState.appState.flightMode === "not-needed" ? "Optional" : "Book first",
          href: buildGoogleFlightsUrl(),
          cta: "Open Google Flights"
        },
        {
          id: "hotel-search",
          type: "hotel",
          icon: "bed",
          label: "Hotel",
          title: hbState.appState.hotelName || `Search hotels near ${hotelArea}`,
          copy: hbState.appState.hotelName
            ? `${hbState.appState.hotelName}${hbState.appState.hotelArea ? ` in ${hbState.appState.hotelArea}` : ""}. Save confirmation notes here once booked.`
            : `Use the recommended area to compare hotels and places to stay for ${destination}.`,
          priority: "Book first",
          href: buildGoogleHotelsUrl(city, hotelArea),
          cta: "Open Google Hotels"
        }
      ];

      foodAnchors.forEach((anchor, index) => {
        items.push({
          id: getBookingItemId("meal", anchor.label),
          type: "meal",
          icon: "restaurant",
          label: "Meal",
          title: anchor.label,
          copy: `Search reservations or official restaurant pages before this meal gets squeezed by other plans.`,
          priority: index === 0 ? "Book first" : "Can wait",
          href: buildGoogleSearchUrl(`${anchor.label} ${destination} reservation`),
          cta: "Search reservations"
        });
      });

      sightAnchors.forEach((anchor, index) => {
        items.push({
          id: getBookingItemId("ticket", anchor.label),
          type: "ticket",
          icon: "confirmation_number",
          label: "Ticket",
          title: anchor.label,
          copy: `Check official tickets, timed entry, or opening hours so this must-have stays realistic.`,
          priority: index === 0 ? "Check timing" : "Can wait",
          href: buildGoogleSearchUrl(`${anchor.label} ${destination} official tickets opening hours`),
          cta: "Search tickets"
        });
      });

      (bookingTrip?.days || []).slice(0, 3).forEach((day) => {
        items.push({
          id: getBookingItemId("map", day.area),
          type: "map",
          icon: "map",
          label: "Map",
          title: `${day.dayLabel}: ${day.area}`,
          copy: `Open the day area in Maps before booking anything that depends on location or travel time.`,
          priority: "Plan route",
          href: buildGoogleMapsSearchUrl(`${day.areas?.[0] || day.area}, ${destination}`),
          cta: "Open map"
        });
      });

      return items.slice(0, 10);
    }

    function getBookingHubSummary(items = buildBookingHubItems()) {
      const states = items.map((item) => getBookingItemState(item.id));
      const booked = states.filter((state) => state.status === "booked").length;
      const searching = states.filter((state) => state.status === "searching").length;
      const skipped = states.filter((state) => state.status === "skipped").length;
      return {
        total: items.length,
        booked,
        searching,
        skipped,
        open: Math.max(0, items.length - booked - searching - skipped)
      };
    }

    function renderBookingHub() {
      const wrap = document.getElementById("trip-booking-hub");
      if (!wrap) return;
      hydrateBookingItems();
      const items = buildBookingHubItems();
      const summary = getBookingHubSummary(items);
      const feedback = hbState.bookingSaveFeedback ? `<p class="booking-hub-feedback">${escapeHtml(hbState.bookingSaveFeedback)}</p>` : "";

      wrap.innerHTML = `
        <div class="trip-collapsible-head booking-hub-head">
          <div>
            <p class="text-xs font-semibold uppercase tracking-[0.14em] text-primary">Free booking hub</p>
            <h4 class="mt-1 font-display text-lg font-bold text-ink">Book with free links, track progress here</h4>
            <p class="trip-collapsible-summary mt-2 text-sm leading-6 text-muted">Search flights, stays, meals, and tickets through public links, then save the booking status and notes here.</p>
            ${feedback}
          </div>
          <div class="trip-collapsible-actions">
            <span class="rounded-full bg-teal-soft px-3 py-1 text-xs font-semibold text-tertiary">${summary.booked} booked</span>
            <button class="trip-section-toggle" data-action="toggle-trip-section" data-section="booking" aria-expanded="false" type="button">
              <span>Show</span>
              <span class="material-symbols-outlined" aria-hidden="true">add</span>
            </button>
          </div>
        </div>
        <div data-trip-section-body hidden>
          <div class="booking-hub-summary">
            <div>
              <p class="booking-hub-summary-label">Progress</p>
              <p class="booking-hub-summary-value">${summary.booked} of ${summary.total} booked</p>
            </div>
            <div>
              <p class="booking-hub-summary-label">Currently searching</p>
              <p class="booking-hub-summary-value">${summary.searching}</p>
            </div>
            <div>
              <p class="booking-hub-summary-label">Still open</p>
              <p class="booking-hub-summary-value">${summary.open}</p>
            </div>
          </div>
          <div class="booking-hub-list">
            ${items.map((item) => {
              const state = getBookingItemState(item.id);
              const tone = getBookingStatusTone(state.status);
              return `
                <article class="booking-hub-item ${tone}">
                  <div class="booking-hub-item-main">
                    <span class="material-symbols-outlined booking-hub-icon" aria-hidden="true">${escapeHtml(item.icon)}</span>
                    <div class="booking-hub-copy">
                      <div class="booking-hub-row">
                        <p class="booking-hub-label">${escapeHtml(item.label)} - ${escapeHtml(item.priority)}</p>
                        <span class="booking-hub-status">${escapeHtml(getBookingStatusLabel(state.status))}</span>
                      </div>
                      <h5 class="booking-hub-title">${escapeHtml(item.title)}</h5>
                      <p class="booking-hub-detail">${escapeHtml(item.copy)}</p>
                    </div>
                  </div>
                  <div class="booking-hub-controls">
                    <a class="booking-hub-link" href="${escapeHtml(item.href)}" rel="noopener noreferrer" target="_blank">${escapeHtml(item.cta)}</a>
                    <label class="booking-hub-select-label">
                      <span>Status</span>
                      <select class="booking-hub-select" data-action="update-booking-status" data-booking-id="${escapeHtml(item.id)}">
                        ${getBookingStatusOptions(state.status)}
                      </select>
                    </label>
                    <label class="booking-hub-note-label">
                      <span>Confirmation or note</span>
                      <input class="booking-hub-note" data-action="update-booking-note" data-booking-id="${escapeHtml(item.id)}" type="text" value="${escapeHtml(state.note || "")}" placeholder="Example: confirmation #, time, booked site" />
                    </label>
                  </div>
                </article>
              `;
            }).join("")}
          </div>
        </div>
      `;
    }

    function renderExploreMap(selectedArea = "") {
      const city = getCityName();
      const areas = getAreaSet(city).slice(0, 3);
      const activeArea = selectedArea || hbState.currentExploreMapQuery || areas[0] || city;
      hbState.currentExploreMapQuery = activeArea;
      hbUtils.renderCountryGuide("explore");
      hbUtils.renderDestinationHero("build");

      const chips = document.getElementById("explore-map-chips");
      const frame = document.getElementById("explore-map-frame");
      if (!chips || !frame) return;

      chips.innerHTML = areas.map((area) => `
        <button class="rounded-full px-4 py-2 text-sm font-semibold ring-1 ${area === activeArea ? "bg-secondary text-white ring-secondary" : "bg-white text-secondary ring-line"}" data-action="focus-explore-map" data-area="${area}" type="button">
          ${startWithCapital(area)}
        </button>
      `).join("");

      frame.src = buildGoogleMapEmbedUrl(`${activeArea}, ${hbState.appState.destination}`);
    }

    // The map shows the whole trip, one day, or one stop. Called with no arguments (after any redraw of the
    // plan) it keeps the current focus. "all" returns to the whole trip.
    function renderTripMap(selectedDayId = "", selectedStepIndex = null) {
      const canvas = document.getElementById("trip-map-canvas");
      const frame = document.getElementById("trip-map-frame");
      const dayTabs = document.getElementById("trip-map-days");
      const note = document.getElementById("trip-map-note");
      if (!canvas || !frame || !dayTabs) return;

      const trip = hbState.currentTrip;
      const days = trip?.days || [];
      // Day ids repeat between trips, so a different trip starts from its own overview.
      const tripKey = [hbState.appState.destination, hbState.appState.startDate, days.length].join("|");
      if (tripKey !== hbState.tripMapKey) {
        hbState.tripMapKey = tripKey;
        hbState.currentTripMapQuery = "";
        hbState.currentTripMapStepIndex = null;
      }
      if (selectedDayId) {
        hbState.currentTripMapQuery = selectedDayId === "all" ? "" : selectedDayId;
        hbState.currentTripMapStepIndex = selectedStepIndex === null ? null : Number(selectedStepIndex);
      }

      const activeDay = days.find((day) => day.id === hbState.currentTripMapQuery) || null;
      if (!activeDay) hbState.currentTripMapQuery = "";
      if (!activeDay?.item?.timeline?.[hbState.currentTripMapStepIndex]) hbState.currentTripMapStepIndex = null;
      const stepIndex = hbState.currentTripMapStepIndex;
      const activeStep = stepIndex === null ? null : activeDay.item.timeline[stepIndex];

      const isRecap = hbState.tripView === "recap";
      const include = isRecap && window.HB_TRIP_MAP?.collectStops(trip, isRecorded).length ? isRecorded : null;
      const tabDays = days.map((day, index) => ({ day, index })).filter(({ day }) => !include || window.HB_TRIP_MAP.collectStops({ days: [day] }, include).length);
      dayTabs.innerHTML = !days.length ? "" : [
        `<button class="route-map-day" data-action="focus-trip-map" data-day-id="all" aria-pressed="${!activeDay}" type="button">Whole trip</button>`,
        ...tabDays.map(({ day, index }) => `<button class="route-map-day" style="--pin-color: ${window.HB_TRIP_MAP?.dayColor(index) || "currentColor"}" data-action="focus-trip-map" data-day-id="${escapeHtml(day.id)}" aria-pressed="${day === activeDay}" type="button"><span class="route-map-dot" aria-hidden="true"></span>${escapeHtml(day.dayLabel)}</button>`)
      ].join("");
      syncTripMapFocus(activeDay?.id || "", stepIndex);

      const showFallback = () => {
        canvas.hidden = true;
        frame.hidden = false;
        const area = activeDay ? activeDay.areas?.[0] || activeDay.area : "";
        const nextSrc = buildGoogleMapEmbedUrl([activeStep?.title, area, hbState.appState.destination].filter(Boolean).join(", "));
        if (frame.src !== nextSrc) frame.src = nextSrc;
        if (note) note.textContent = window.HB_TRIP_MAP?.collectStops(trip).length
          ? "The interactive map couldn't load, so this shows the general area. Your stops and addresses are in the day plan."
          : `Exact stop locations aren't available for ${getCityName()} yet, so this map shows the general area.`;
      };

      // Cities without a hand-built plan can still show the checked places from their guide.
      const destination = hbState.appState.destination;
      const guide = isRecap || !days.length || isResearchedTrip(trip) ? null : window.HB_GUIDE_PLACES?.lookup(destination); // renderTrip asked first and redraws when it arrives.
      const guidePlaces = guide ? window.HB_GUIDE_PLACES.remaining(trip, guide.places) : [];
      if (guide?.state === "loading" && !window.HB_TRIP_MAP?.collectStops(trip).length) {
        canvas.hidden = false;
        frame.hidden = true;
        if (note) note.textContent = "Loading the map…";
        return;
      }

      canvas.hidden = false;
      const isInteractive = window.HB_TRIP_MAP?.show({
        container: canvas,
        trip,
        include,
        openLabel: isRecap ? "See in your story" : "See in day plan",
        dayId: activeDay?.id || "",
        stepIndex,
        onSelectStop: (dayId, index) => focusTripStop(dayId, index, window.matchMedia("(min-width: 1100px)").matches),
        onOpenStop: (dayId, index) => focusTripStop(dayId, index, true),
        onJournal: (dayId, index) => openJournal({ dayId, stepIndex: index }),
        isVisited: (dayId, index) => Boolean(getJournalEntry(journalView?.keyFor(dayId, index))?.visitedAt),
        onFail: showFallback,
        places: guidePlaces.map((place) => ({ ...place, label: window.HB_GUIDE_PLACES.kindOf(place).label, isFood: window.HB_GUIDE_PLACES.isFood(place) })),
        placesKey: destination,
        overview: guide ? window.HB_GUIDE_PLACES.overview(guide.places) : [],
        placeDays: days.filter((day) => !day.item?.removed).map((day) => ({ id: day.id, label: day.dayLabel })),
        suggestPlaceTime: (place, dayId) => {
          const taken = (findDay(dayId)?.item?.timeline || []).map((step) => parseTimelineTimeToMinutes(step.time));
          const minutes = window.HB_GUIDE_PLACES.suggestMinutes(place, taken);
          return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
        },
        onSelectPlace: () => {
          hbState.currentTripMapStepIndex = null;
          syncTripMapFocus(hbState.currentTripMapQuery, null);
        },
        onAddPlace: addGuidePlace
      });
      if (!isInteractive) {
        showFallback();
        return;
      }

      frame.hidden = true;
      if (note) {
        const placesNote = `Small dots are places from our ${getCityName()} guide: green for sights, red for food and drink. Choose one to see it or add it to a day.`;
        const unmapped = include || guidePlaces.length ? 0 : window.HB_TRIP_MAP.countUnmappedStops(trip, activeDay?.id || "");
        const hasLines = window.HB_TRIP_MAP.collectStops(trip, include).length > 0;
        note.textContent = (guidePlaces.length ? placesNote : "")
          + (hasLines ? `${guidePlaces.length ? " " : ""}Lines join your stops in order; they aren't exact walking or transit routes.` : "")
          + (unmapped ? ` ${unmapped} stop${unmapped === 1 ? "" : "s"} without a confirmed location ${unmapped === 1 ? "isn't" : "aren't"} shown.` : "");
      }
    }

    const isResearchedTrip = (trip) => (trip?.days || []).some((day) => (day.item?.timeline || []).some((step) => step?.placeId));

    // Put a guide place into a day at the time the visitor chose on the map.
    function addGuidePlace(place, dayId, clock) {
      const day = findDay(dayId);
      const [hours, minutes] = String(clock).split(":").map(Number);
      if (!day?.item?.timeline || !Number.isFinite(hours) || !Number.isFinite(minutes)) return;
      const at = hours * 60 + minutes;
      const index = window.HB_GUIDE_PLACES.insertIndex(day.item.timeline.map((step) => parseTimelineTimeToMinutes(step.time)), at);
      day.item.timeline.splice(index, 0, window.HB_GUIDE_PLACES.buildStep(place, formatTimelineMinutes(at), getCityName()));
      window.HB_TRIP_FORMAT.ensureIds(hbState.currentTrip);
      day.expanded = true;
      hbState.currentTripMapStepIndex = null;
      markUnsavedArrangement(`You added ${place.name} to ${day.dayLabel}. Save this version to keep it handy.`);
      renderTrip();
      document.querySelector(`.timeline-step[data-day-id="${CSS.escape(dayId)}"][data-step-index="${index}"]`)?.focus({ preventScroll: true });
    }

    function removeGuideStop(dayId, stepIndex) {
      const day = findDay(dayId);
      const step = day?.item?.timeline?.[stepIndex];
      if (!window.HB_GUIDE_PLACES?.isGuideStop(step)) return;
      day.item.timeline.splice(stepIndex, 1);
      hbState.currentTripMapStepIndex = null;
      markUnsavedArrangement(`You removed ${step.title} from ${day.dayLabel}. It's still on the map if you want it back.`);
      renderTrip();
    }

    // Selecting a pin opens its day and, when there's room beside the map (or when asked), scrolls to the stop.
    function focusTripStop(dayId, stepIndex, scrollToStop) {
      const day = findDay(dayId);
      if (!day) return;
      const isRecap = hbState.tripView === "recap";
      if (scrollToStop && !day.expanded && !isRecap) {
        day.expanded = true;
        hbState.currentTripMapQuery = dayId;
        hbState.currentTripMapStepIndex = Number(stepIndex);
        renderTrip();
      } else {
        renderTripMap(dayId, stepIndex);
      }
      if (!scrollToStop) return;
      const stop = document.querySelector(`${isRecap ? ".recap-stop" : ".timeline-step"}[data-day-id="${CSS.escape(dayId)}"][data-step-index="${Number(stepIndex)}"]`);
      stop?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }

    // Mark the focused day and stop in the plan without redrawing it.
    function syncTripMapFocus(dayId, stepIndex) {
      document.querySelectorAll("#trip-days .trip-day-card").forEach((card) => {
        const isActive = card.dataset.dayId === dayId;
        card.classList.toggle("is-map-active", isActive);
        card.setAttribute("aria-current", String(isActive));
        const button = card.querySelector(".trip-day-map-button");
        if (button) button.textContent = isActive && stepIndex === null ? "Showing on map" : "Show day on map";
      });
      document.querySelectorAll("#trip-recap .recap-stop").forEach((stop) => {
        stop.classList.toggle("is-map-focused", stop.dataset.dayId === dayId && Number(stop.dataset.stepIndex) === stepIndex);
      });
      document.querySelectorAll("#trip-days .timeline-step").forEach((step) => {
        const isActive = step.dataset.dayId === dayId && Number(step.dataset.stepIndex) === stepIndex;
        step.classList.toggle("is-map-focused", isActive);
        const button = step.querySelector(".timeline-map-button");
        if (!button) return;
        button.classList.toggle("is-active", isActive);
        button.textContent = isActive ? "On map" : "Show on map";
      });
    }

    function applyTripQualityToDay(day, index, totalDays, city) {
      const profile = getTripQualityProfile(city);
      if (!day?.item || profile.key === "balanced") return day;

      const next = cloneData(day);

      next.item.label = profile.dayLabel;

      if (profile.key === "budget" && index === 1) {
        next.item.body = `${next.item.body} Choose the free or low-cost version first, then spend where it will make the day better.`;
      }

      if ((profile.key === "luxury" || profile.key === "luxury-romantic") && (index === 3 || index === totalDays - 1)) {
        next.item.body = `${next.item.body} Keep the afternoon cleaner around the premium reservation or private-feeling moment so it does not feel rushed.`;
      }

      if ((profile.key === "family" || profile.key === "family-beach") && index === 1) {
        next.timeShape = next.timeShape.includes("reset") ? next.timeShape : `${next.timeShape} + easy reset`;
        next.item.body = `${next.item.body} Keep one backup stop or return-to-hotel window nearby so the day still works if energy drops.`;
      }

      if (profile.key === "pet-friendly") {
        next.weather = `${next.weather} Confirm pet rules, outdoor seating, and a short route back to the stay before locking the day.`;
      }

      if (profile.key === "road-trip") {
        next.weather = `${next.weather} Treat parking, drive time, and the next departure as part of the plan.`;
      }

      if (profile.key === "beach" || profile.key === "family-beach") {
        next.weather = `${next.weather} Keep a weather backup and protect the best beach window rather than filling every hour.`;
      }

      if (profile.key === "solo") {
        next.item.body = `${next.item.body} Keep the main stop clear, then let the open stretch flex around what feels good once you are there.`;
      }

      if (profile.key === "romantic") {
        next.item.body = `${next.item.body} Leave enough time before the evening anchor so the day can feel atmospheric instead of rushed.`;
      }

      return next;
    }

    function getFlexibleDayCopy(city, areas) {
      const profile = getTripQualityProfile(city);
      const open = {
        title: `Open day near ${areas[0]}`,
        rationale: `This extra day leaves room for weather, a favorite repeat stop, or a slower local experience without forcing another checklist day.`,
        highlight: `Flexible time near ${areas[0]}`,
        timeShape: "Open and weather-flexible",
        weather: "Keep this day adjustable so the trip can follow the best weather, energy, or local recommendation.",
        itemTitle: "Flexible time + one favorite return",
        itemBody: "Use the day for a repeat favorite, a slower local experience, or a stop you discover along the way. Keep one easy backup nearby instead of filling every hour.",
        fit: "It gives the trip breathing room and leaves space for a favorite return or a local suggestion."
      };
      const final = {
        title: `Final day near ${areas[1]}`,
        rationale: "The last full day keeps one worthwhile experience visible while protecting enough time for packing, checkout, and a calm departure.",
        highlight: `Final favorite in ${areas[1]}`,
        timeShape: "Last favorite moment + easy close",
        weather: "Keep the final day simple and leave enough time for packing, weather changes, and the trip home.",
        itemTitle: "Last favorite + easy close",
        itemBody: "Choose one final favorite, have an easy meal nearby, and leave the rest of the day open for packing and a calm finish.",
        fit: "It protects the final memory without creating a stressful last push."
      };

      if (profile.key === "family" || profile.key === "family-beach") {
        open.fit = "It gives the group breathing room and lets everyone choose what feels best once they know the destination.";
        final.highlight = `Final family favorite in ${areas[1]}`;
        final.itemTitle = "Final family favorite + easy close";
        final.itemBody = "Choose one last family favorite, keep the meal nearby, and leave enough time for packing and a calm finish.";
        final.fit = "It gives the group one more good memory without making the last day hard to manage.";
      } else if (profile.key === "pet-friendly") {
        open.fit = "It gives the day room for a park break, a shorter loop, or a flexible return to the stay.";
        final.highlight = `Final park walk near ${areas[1]}`;
        final.itemTitle = "Final park walk + easy close";
        final.itemBody = "Take one last nearby walk, keep the meal and stay route simple, and leave enough time for packing.";
        final.fit = "It gives the trip a comfortable close without making the final outing hard on the pet or the traveler.";
      } else if (profile.key === "solo") {
        open.fit = "It gives you breathing room and lets you follow the neighborhood, meal, or stop that feels best in the moment.";
        final.highlight = `One favorite return in ${areas[1]}`;
        final.itemTitle = "Favorite return + easy close";
        final.itemBody = "Return to one favorite neighborhood or meal, then keep the rest of the day simple for packing and the trip home.";
        final.fit = "It lets you end on a place you actually enjoyed instead of forcing in one more major sight.";
      } else if (profile.key === "romantic" || profile.key === "luxury-romantic") {
        open.fit = "It gives the day room to follow the mood, repeat a favorite, or leave space for an unplanned evening.";
        final.highlight = `Last slow morning in ${areas[1]}`;
        final.itemTitle = "Last slow morning + easy close";
        final.itemBody = "Leave time for one final slow morning, an easy meal, and a calm finish before packing takes over.";
        final.fit = "It lets the trip end with atmosphere instead of turning the last day into a checklist.";
      } else if (profile.key === "budget") {
        open.fit = "It keeps a free or low-cost option open so the trip can flex without adding filler.";
        final.highlight = `Free final stop in ${areas[1]}`;
        final.itemTitle = "Free final stop + easy close";
        final.itemBody = "Choose one free viewpoint, park, market, or neighborhood walk, then keep the meal and departure route simple.";
        final.fit = "It keeps the final day useful and memorable without adding a last-minute expense.";
      } else if (profile.key === "luxury") {
        open.fit = "It leaves room for a slower start, a favorite return, or one premium detail worth protecting.";
        final.highlight = `Last polished moment in ${areas[1]}`;
        final.itemTitle = "Last polished moment + easy close";
        final.itemBody = "Keep one final reservation, view, or well-placed meal, then leave enough time for packing and a smooth departure.";
        final.fit = "It keeps the ending polished without making the last day feel overproduced.";
      }

      return { open, final };
    }

    // ---- itinerary-logic: pure helpers (sliced by scripts/itinerary-logic.test.mjs) ----

    // Full five-day city sets end on a written closing day; shorter sets (Rome, Tokyo...) end mid-trip.
    function isClosingTemplate(template, templateCount) {
      if (!template || templateCount < 5) return false;
      return /last|final|pack|departure|wind-down|closing|close\b/i.test(`${template.title} ${template.rationale} ${template.timeShape} ${template.itemBody}`);
    }

    // Split city templates into in-order core days plus the day that closes the trip, falling back to generic templates.
    function planDayTemplatePool(concreteTemplates, genericTemplates) {
      if (!concreteTemplates?.length) {
        return { coreTemplates: genericTemplates.slice(0, 4), closingTemplate: genericTemplates[4] };
      }
      const last = concreteTemplates[concreteTemplates.length - 1];
      if (isClosingTemplate(last, concreteTemplates.length)) {
        return { coreTemplates: concreteTemplates.slice(0, -1), closingTemplate: last };
      }
      return {
        coreTemplates: [...concreteTemplates, ...genericTemplates.slice(concreteTemplates.length, 4)],
        closingTemplate: genericTemplates[4]
      };
    }

    // Middle days use the core templates in order (then open/flexible days); the closing template is always the last day.
    function selectDayTemplates({ coreTemplates, closingTemplate, openTemplate, count, buildFlexibleTemplate }) {
      const middleCount = Math.max(count - 1, 0);
      const middle = Array.from({ length: middleCount }, (_, index) => {
        if (coreTemplates[index]) return { template: coreTemplates[index], slot: index };
        if (index === coreTemplates.length && openTemplate) return { template: openTemplate, slot: 5 };
        return { template: buildFlexibleTemplate(index), slot: index };
      });
      const closing = closingTemplate
        ? { template: closingTemplate, slot: 4 }
        : { template: buildFlexibleTemplate(middleCount), slot: middleCount };
      return [...middle, closing];
    }

    // Easygoing pace on a researched day: the template names the stop it drops (its third main stop)
    // and the copy that describes the lighter day. Days without an easygoing variant are unchanged.
    function applyPaceToTemplate(template, pace) {
      const variant = template?.easygoing;
      if (pace !== "Easygoing" || !variant || !Array.isArray(template.timeline)) return template;
      const { drop, replacement, ...copy } = variant;
      if (!template.timeline.some((step) => step?.placeId === drop)) return template;
      return {
        ...template,
        ...copy,
        timeline: template.timeline.map((step) => (step?.placeId === drop ? { ...replacement } : step)),
        paceAdjusted: "Easygoing"
      };
    }

    // Day text that names the day's stops, replaced together with a stop so the summary always
    // matches the schedule.
    const STOP_ALTERNATE_COPY_FIELDS = ["title", "rationale", "highlight", "timeShape", "weather", "itemTitle", "itemBody", "fit"];

    // "Try alternate" on a researched day: a template's checked alternates (each swaps one named stop
    // for another registry place, with its own copy). An alternate's copy is written for the full
    // day, so a pace-adjusted (Easygoing) day offers none.
    function getTemplateStopAlternates(template) {
      if (template?.paceAdjusted) return [];
      const placeIds = new Set((template?.timeline || []).map((step) => step?.placeId).filter(Boolean));
      return (Array.isArray(template?.alternates) ? template.alternates : [])
        .filter((alternate) => alternate?.step?.placeId && placeIds.has(alternate.replaces))
        .map((alternate) => ({ kind: "stop", ...JSON.parse(JSON.stringify(alternate)) }));
    }

    // "Make lighter" on a researched day reuses the template's Easygoing variant for that one day:
    // the chosen stop becomes free time and the copy fields change to match. Offered only while that
    // stop is in the day (not on a day already at Easygoing pace).
    function getTemplateLighterVariant(template) {
      const variant = template?.easygoing;
      if (template?.paceAdjusted || !variant?.drop || !variant.replacement) return null;
      if (!(template.timeline || []).some((step) => step?.placeId === variant.drop)) return null;
      return JSON.parse(JSON.stringify(variant));
    }

    function applyLighterVariant({ timeline, copy }, variant, registry, routes) {
      const index = (timeline || []).findIndex((step) => step?.placeId && step.placeId === variant?.drop);
      if (index < 0 || !variant.replacement) return null;
      const original = timeline[index];
      const fields = STOP_ALTERNATE_COPY_FIELDS.filter((key) => typeof variant[key] === "string");
      // The variant's free-time note is written for the Easygoing pace; here the traveler chose it.
      const note = String(variant.replacement.copy || "").replace(/^Easygoing pace:\s*/i, "");
      const freeTime = { ...variant.replacement, kind: "flexible", copy: note.charAt(0).toUpperCase() + note.slice(1), lighterOf: variant.drop };
      const { place, travelFromPrevious, ...originalStep } = original;
      return {
        timeline: attachPlaces(timeline.map((step, stepIndex) => (stepIndex === index ? freeTime : step)), registry, routes),
        copy: { ...copy, ...Object.fromEntries(fields.map((key) => [key, variant[key]])) },
        undo: { marker: variant.drop, step: originalStep, copy: Object.fromEntries(fields.map((key) => [key, copy[key]])) },
        removedTitle: original.title
      };
    }

    // "Make lighter" on a day not built from checked places (no Easygoing variant to follow): like
    // Easygoing, the day's last main stop becomes free time. Arrival, check-in and departure steps
    // and stops that hold a must-have stay; a day with fewer than three main stops is already light.
    const STRUCTURAL_STEP = /arrival|arrive|hotel|check-?in|check-?out|flight|departure|pack and travel/i;

    function chooseRegularLighterStop(timeline, holdsMustHave) {
      const main = (timeline || [])
        .map((step, index) => ({ step, index }))
        .filter(({ step }) => step?.title && step.kind !== "flexible" && !STRUCTURAL_STEP.test(`${step.title} ${step.copy || ""}`));
      if (main.length < 3) return null;
      const candidates = main.filter(({ index }) => index > 0);
      const free = [...candidates].reverse().find(({ step }) => !holdsMustHave(step));
      return free ? { index: free.index, title: free.step.title } : { blocked: candidates[candidates.length - 1].step.title };
    }

    function applyRegularLighter({ timeline, copy }, index) {
      const original = timeline?.[index];
      if (!original || original.kind === "flexible") return null;
      const freeTime = { time: original.time, title: "Free time", copy: `You made this day lighter: ${original.title} is off the plan. Rest, or go if you still feel like it.`, kind: "flexible", lighterOf: "regular" };
      // These days' summaries are written around their stops, so the summary says what changed.
      const itemBody = `${copy?.itemBody || ""} Made lighter: ${original.title} is now free time.`.trim();
      return {
        timeline: timeline.map((step, stepIndex) => (stepIndex === index ? freeTime : step)),
        copy: { ...copy, itemBody },
        undo: { marker: "regular", step: original, copy: { itemBody: copy?.itemBody } },
        removedTitle: original.title
      };
    }

    // Put the dropped stop back where its free time is, with the copy it had.
    function undoLighterVariant({ timeline, copy }, undo, registry, routes) {
      const marker = undo?.marker ?? undo?.step?.placeId;
      const index = (timeline || []).findIndex((step) => step?.lighterOf && step.lighterOf === marker);
      if (index < 0) return null;
      return {
        timeline: attachPlaces(timeline.map((step, stepIndex) => (stepIndex === index ? { ...undo.step } : step)), registry, routes),
        copy: { ...copy, ...undo.copy }
      };
    }

    // Swap one stop for its checked alternate: the new place takes the old stop's time, travel is
    // recalculated from the registry, and the day's copy fields come from the alternate. Returns the
    // new timeline and copy plus the reverse swap, or null if the stop or place is missing.
    function applyStopAlternate({ timeline, copy }, alternate, registry, routes) {
      const index = (timeline || []).findIndex((step) => step?.placeId && step.placeId === alternate?.replaces);
      if (index < 0 || !registry?.[alternate.step?.placeId]) return null;
      const original = timeline[index];
      const fields = STOP_ALTERNATE_COPY_FIELDS.filter((key) => typeof alternate[key] === "string");
      // Free-time slots named after the old stop's neighbourhood can be renamed too.
      const retitle = Array.isArray(alternate.retitle) ? alternate.retitle : [];
      const reverseRetitle = [];
      const swapped = timeline.map((step, stepIndex) => {
        // The new stop keeps the old one's time unless it has its own (e.g. a later opening).
        if (stepIndex === index) return { ...alternate.step, time: alternate.step.time || original.time };
        const rename = !step?.placeId && retitle.find((item) => item.from === step?.title);
        if (!rename) return step;
        reverseRetitle.push({ from: rename.title, title: step.title, copy: step.copy });
        return { ...step, title: rename.title, copy: rename.copy ?? step.copy };
      });
      const { place, travelFromPrevious, time, ...originalStep } = original;
      return {
        timeline: attachPlaces(swapped, registry, routes),
        copy: { ...copy, ...Object.fromEntries(fields.map((key) => [key, alternate[key]])) },
        // Going back restores the original stop and copy; going back again offers the alternate as first written.
        undo: alternate.restores ? alternate.original : {
          kind: "stop",
          restores: true,
          replaces: alternate.step.placeId,
          step: originalStep,
          note: `Go back to the original plan with ${original.title}.`,
          ...Object.fromEntries(fields.map((key) => [key, copy[key]])),
          retitle: reverseRetitle,
          original: alternate
        },
        removedTitle: original.title
      };
    }

    // Stops on a date their place is closed: from its registry hours, or the weekly closing days written with the stop.
    function countClosedStops(template, isoDate, registry) {
      return (Array.isArray(template?.timeline) ? template.timeline : []).filter((step) => {
        const place = step?.placeId && registry?.[step.placeId];
        return (place || step?.closedDays) && checkStopHours(step, isoDate, place?.hours).state === "closed";
      }).length;
    }

    // Swap days so a named stop does not land on a date its place is closed (e.g. a museum on a
    // Monday). Any day but the closing one can move, so an open day can take the closed date. A swap
    // is made only when both days end up with no closed stops; otherwise the day keeps its place and
    // the conflict is flagged to the traveler.
    function orderDaysForOpeningHours(selected, isoDates, registry) {
      const order = selected.slice();
      const movable = order.map((_, index) => index).slice(0, -1);
      movable.forEach((index) => {
        if (!countClosedStops(order[index].template, isoDates[index], registry)) return;
        const swapWith = movable
          .filter((other) => other !== index)
          .sort((left, right) => Math.abs(left - index) - Math.abs(right - index) || left - right)
          .find((other) => !countClosedStops(order[index].template, isoDates[other], registry)
            && !countClosedStops(order[other].template, isoDates[index], registry));
        if (swapWith !== undefined) [order[index], order[swapWith]] = [order[swapWith], order[index]];
      });
      return rotateDaysAroundClosures(order, movable, isoDates, registry);
    }

    // When no single swap clears a closed stop, three or more days may still trade places: the day takes the
    // nearest date it can, and whoever had that date looks for another. If someone can't, nothing moves.
    function rotateDaysAroundClosures(order, movable, isoDates, registry) {
      const fits = (from, date) => !countClosedStops(order[from].template, isoDates[date], registry);
      const dayOn = new Map(movable.filter((index) => fits(index, index)).map((index) => [index, index]));
      const place = (from, tried) => movable.slice()
        .sort((left, right) => Math.abs(left - from) - Math.abs(right - from) || left - right)
        .some((date) => {
          if (tried.has(date) || !fits(from, date)) return false;
          tried.add(date);
          if (dayOn.has(date) && !place(dayOn.get(date), tried)) return false;
          dayOn.set(date, from);
          return true;
        });
      const isSettled = movable.filter((index) => !dayOn.has(index)).every((index) => place(index, new Set()));
      return isSettled ? order.map((day, index) => (dayOn.has(index) ? order[dayOn.get(index)] : day)) : order;
    }

    // Straight-line distance in km between two registry coordinates (not a travel time).
    function straightLineKm(from, to) {
      const radians = (value) => (value * Math.PI) / 180;
      const dLat = radians(to.lat - from.lat);
      const dLng = radians(to.lng - from.lng);
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.sin(dLng / 2) ** 2;
      return Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
    }

    // Resolve template stops that name a registry place: attach a minimal place snapshot and the
    // straight-line distance from the previous placed stop. Travel time stays unknown (null);
    // a distance is never presented as a timing. Template objects are not mutated.
    // Walking estimate for short hops: straight-line distance plus 30% for the street layout, at
    // 4.8 km/h. Always labelled an estimate.
    const WALK_ESTIMATE_MAX_KM = 1.5;
    const SAME_SITE_MAX_KM = 0.05;
    function estimateWalkMinutes(distanceKm) {
      return Math.max(1, Math.round((distanceKm * 1.3 / 4.8) * 60));
    }

    // Travel from the previous placed stop: a stored timetable journey when one exists, a walking
    // estimate for short hops, otherwise unknown (minutes null). Distances use a site's visitor
    // entrance when the registry has one (e.g. a large park), not its centre point.
    function describeTravel(previousPlace, place, routes) {
      const from = previousPlace.entrance || previousPlace.coordinates;
      const to = place.entrance || place.coordinates;
      const distanceKm = straightLineKm(from, to);
      const journey = routes?.journeys?.[`${previousPlace.id}|${place.id}`];
      if (journey) {
        return { distanceKm, minutes: journey.minutes, mode: journey.mode, basis: "routed", summary: journey.summary, conditions: journey.conditions, checkedOn: journey.checkedOn, source: journey.source || routes.source };
      }
      // Places registered at the same point (e.g. a restaurant inside a museum) share a site.
      if (distanceKm < SAME_SITE_MAX_KM) {
        return { distanceKm, minutes: 0, mode: "walk", basis: "same-site" };
      }
      if (distanceKm < WALK_ESTIMATE_MAX_KM) {
        return { distanceKm, minutes: estimateWalkMinutes(distanceKm), mode: "walk", basis: "estimate" };
      }
      return { distanceKm, minutes: null, mode: null, basis: "straight-line" };
    }

    function attachPlaces(timeline, registry, routes) {
      if (!Array.isArray(timeline)) return timeline;
      let previous = null;
      return timeline.map((step) => {
        const next = { ...step };
        const place = step.placeId ? registry?.[step.placeId] : null;
        if (step.placeId && !place) next.placeMissing = true;
        if (place) {
          next.kind = next.kind || place.kind;
          next.place = {
            id: place.id,
            snapshot: { name: place.name, area: place.area, address: place.address, lat: place.coordinates.lat, lng: place.coordinates.lng },
            verification: { status: place.verification.status, checkedOn: place.verification.checkedOn, sourceUrl: place.verification.evidence[0]?.url || "" }
          };
          if (previous) next.travelFromPrevious = describeTravel(previous, place, routes);
          previous = place;
        }
        return next;
      });
    }

    const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    const WEEKDAY_NAMES = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

    // "2026-11-09" -> "mon" (calendar date, independent of the viewer's time zone).
    function weekdayKeyForIsoDate(isoDate) {
      const match = String(isoDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!match) return null;
      return WEEKDAY_KEYS[new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay()];
    }

    function clockToMinutes(value) {
      const match = String(value || "").match(/^(\d{2}):(\d{2})$/);
      return match ? Number(match[1]) * 60 + Number(match[2]) : null;
    }

    // Published hours for one calendar date: a dated exception first, then the weekly schedule of
    // the researched period that contains the date. Outside every period the answer is unknown.
    function getHoursForDate(hours, isoDate) {
      const day = weekdayKeyForIsoDate(isoDate);
      if (!hours || hours.status !== "hours-checked" || !day) return { day, ranges: null };
      const exception = (hours.exceptions || []).find((item) => item.date === isoDate);
      if (exception) return { day, ranges: exception.hours, exception };
      const period = (hours.periods || []).find((item) => item.from <= isoDate && isoDate <= item.to);
      return { day, ranges: period ? period.weekly?.[day] ?? null : null };
    }

    // Compare a scheduled stop with the place's published hours on that calendar date.
    // states: open | closed | outside-hours | open-day (untimed stop) | unknown
    // A range with no closing time ([open, null]) means only the opening time is published.
    function checkStopHours(step, isoDate, hours) {
      const { day, ranges, exception } = getHoursForDate(hours, isoDate);
      if (!Array.isArray(ranges)) {
        // Written plans can carry a stop's weekly closing days from its reviewed source, without full hours.
        return step?.closedDays?.includes(day) ? { state: "closed", day, ranges: [], weekly: true } : { state: "unknown", day };
      }
      if (!ranges.length) return { state: "closed", day, ranges, exception };
      const minutes = parseTimelineTimeToMinutes(step?.time);
      if (minutes === null) return { state: "open-day", day, ranges, exception };
      // A closing time at or before the opening time runs past midnight (e.g. 05:00-02:00).
      const inside = ranges.some(([open, close]) => {
        const openMinutes = clockToMinutes(open);
        if (close === null) return openMinutes <= minutes;
        const closeMinutes = clockToMinutes(close) <= openMinutes ? clockToMinutes(close) + 24 * 60 : clockToMinutes(close);
        return openMinutes <= minutes && minutes < closeMinutes;
      });
      return { state: inside ? "open" : "outside-hours", day, ranges, exception };
    }

    // A day's area comes from the places it actually visits (title, highlight, stop titles), never from its position.
    function resolveDayArea(day, areas, city) {
      // Registered places carry their own area; prefer them over matching words in titles.
      const placeAreas = (Array.isArray(day?.timeline) ? day.timeline : [])
        .map((step) => step?.place?.snapshot?.area)
        .filter(Boolean);
      if (placeAreas.length) {
        const counts = new Map();
        placeAreas.forEach((area) => counts.set(area, (counts.get(area) || 0) + 1));
        const ranked = [...counts.keys()].sort((left, right) => counts.get(right) - counts.get(left) || placeAreas.indexOf(left) - placeAreas.indexOf(right)).slice(0, 2);
        return { areas: ranked, primary: ranked[0], label: ranked.join(" + "), confirmed: true };
      }
      const stopText = [day?.title, day?.highlight, ...(Array.isArray(day?.timeline) ? day.timeline.map((step) => step?.title) : [])]
        .filter(Boolean)
        .join(" | ")
        .toLowerCase();
      const matched = (areas || []).filter(Boolean).filter((area) => area.toLowerCase().split("/")
        .map((part) => part.trim())
        .filter((part) => part.length > 2)
        .some((part) => new RegExp(`(^|[^\\p{L}])${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}])`, "u").test(stopText)))
        .slice(0, 2);
      return matched.length
        ? { areas: matched, primary: matched[0], label: matched.join(" + "), confirmed: true }
        : { areas: [], primary: "", label: city || "", confirmed: false };
    }

    // Each must-have lands only on days whose stops contain it. Trip-level goals ("one memorable dinner",
    // "a slower final day") go to exactly one day that structurally fits; everything else stays unscheduled.
    function scheduleMustHaveAnchors(anchors, days) {
      const byDay = days.map(() => []);
      const unscheduled = [];
      const stepsOf = (day) => (day.item?.timeline || []).filter((step) => step?.title);
      const mark = (anchor, step) => ({ ...anchor, scheduled: true, stepTitle: step?.title || "", stepTime: step?.time || "" });

      (anchors || []).forEach((anchor) => {
        const exactDays = [];
        days.forEach((day, index) => {
          if (!anchor.key) return;
          // A stop matches by its title or by the must-haves it is written to cover (e.g. a market hall: "food market").
          const step = stepsOf(day).find((item) => [item.title, ...(Array.isArray(item.covers) ? item.covers : [])]
            .some((label) => getPlanningAnchorKey(label).includes(anchor.key)));
          if (step) exactDays.push({ index, step });
        });
        if (exactDays.length) {
          exactDays.forEach(({ index, step }) => byDay[index].push(mark(anchor, step)));
          return;
        }

        const text = String(anchor.label || "").toLowerCase();
        if (anchor.type === "food" && /dinner|meal|restaurant|reservation/.test(text)) {
          const dinners = days
            .map((day, index) => ({ index, slot: day.templateSlot, step: stepsOf(day).find((item) => /^(evening reservation|dinner)\b/i.test(item.title)) }))
            .filter((candidate) => candidate.step);
          const pick = dinners.find((candidate) => candidate.slot === 3)
            || dinners.find((candidate) => /reservation/i.test(candidate.step.title));
          if (pick) {
            byDay[pick.index].push(mark(anchor, pick.step));
            return;
          }
        }
        if (anchor.type === "rest" && /final|last/.test(text) && days.length) {
          byDay[days.length - 1].push(mark(anchor, null));
          return;
        }
        unscheduled.push(anchor);
      });

      return { byDay, unscheduled };
    }

    // An open day is all free time in one area, so its real alternative is another area. The next
    // area is one no other day centers on (no repeated neighbourhoods); after those, back to the
    // original. Returns null when there is nowhere else to go.
    function chooseOpenDayArea(areas, currentArea, usedAreas, originalArea) {
      const used = new Set((usedAreas || []).map((area) => String(area).toLowerCase()));
      const list = (areas || []).filter(Boolean);
      // A fixed loop: the unused areas in guide order after the original, then the original again.
      const start = list.indexOf(originalArea);
      const rotated = start < 0 ? list : [...list.slice(start + 1), ...list.slice(0, start)];
      const loop = [...rotated.filter((area) => area !== originalArea && !used.has(area.toLowerCase())), originalArea].filter(Boolean);
      if (loop.length < 2) return null;
      const position = loop.indexOf(currentArea);
      return loop[(position + 1) % loop.length];
    }

    // Rename the area everywhere the open day mentions it: its copy and its free-time blocks.
    function moveOpenDayArea({ timeline, copy }, fromArea, toArea) {
      if (!fromArea || !toArea || fromArea === toArea) return null;
      const pattern = new RegExp(`(^|[^\\p{L}])${fromArea.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}])`, "gu");
      const rename = (text) => (typeof text === "string" ? text.replace(pattern, (match, before) => `${before}${toArea}`) : text);
      return {
        timeline: (timeline || []).map((step) => ({ ...step, title: rename(step.title), copy: rename(step.copy) })),
        copy: Object.fromEntries(Object.entries(copy || {}).map(([key, value]) => [key, rename(value)]))
      };
    }

    function buildFlexibleDayTimeline(area) {
      return [
        { time: "10:00 AM", title: `Slow start + coffee in ${area}`, copy: "Leave the morning open for a favorite spot or a place you passed earlier in the trip.", kind: "flexible" },
        { time: "1:00 PM", title: `Lunch in ${area}`, copy: "Pick somewhere nearby instead of crossing the city for a meal.", kind: "flexible" },
        { time: "3:30 PM", title: "Favorite return or open time", copy: "Go back to a place you loved, follow a local tip, or simply rest.", kind: "flexible" }
      ];
    }

    // ---- end itinerary-logic ----

    function buildDayData() {
      const city = getCityName();
      const days = getTripLength();
      const areas = getAreaSet(city);
      const dayHighlights = getDayHighlights(city, areas);
      const dayNotes = getDayNotes(city, areas);
      const timelineTemplates = getTimelineTemplates(city, areas);
      const concreteTemplates = getConcreteTripTemplates(city, areas);
      const vibeContent = getVibeContent(city, areas);
      const flexibleDayCopy = getFlexibleDayCopy(city, areas);

      const dayTemplates = [
        {
          title: `First day in ${areas[0]}`,
          rationale: `This day starts in one strong part of the city so the trip feels underway early without becoming too packed too soon.`,
          highlight: dayHighlights[0],
          timeShape: "Light and flexible",
          weather: dayNotes[0],
          itemTitle: `Morning start + neighborhood stroll`,
          itemBody: `Start the day close to one of the city's best areas, with a clear first stop, a good meal, and an easy walk that gets the trip moving early.`,
          fit: `It gives day one real momentum without making the whole trip feel rushed from the start.`
        },
        {
          title: vibeContent.dayTwoTitle,
          rationale: vibeContent.dayTwoRationale,
          highlight: dayHighlights[1],
          timeShape: vibeContent.dayTwoTimeShape,
          weather: dayNotes[1],
          itemTitle: vibeContent.dayTwoItemTitle,
          itemBody: vibeContent.dayTwoItemBody,
          fit: vibeContent.dayTwoFit
        },
        {
          title: `Essentials day in ${areas[2]}`,
          rationale: `This is where we keep the obvious city-essential visible while still giving you room to enjoy it instead of rushing through it.`,
          highlight: dayHighlights[2],
          timeShape: "Balanced with time for meals",
          weather: dayNotes[2],
          itemTitle: `Signature sight + slower follow-through`,
          itemBody: `Put the main sight in the middle of the plan, then let the rest of the day stay close by so the experience feels complete instead of rushed.`,
          fit: `You still cover the essential everyone comes for, but the day is shaped so the city does not disappear behind the attraction.`
        },
        {
          title: vibeContent.signatureTitle,
          rationale: vibeContent.signatureRationale,
          highlight: dayHighlights[3],
          timeShape: vibeContent.signatureTimeShape,
          weather: dayNotes[3],
          itemTitle: vibeContent.signatureItemTitle,
          itemBody: vibeContent.signatureItemBody,
          fit: vibeContent.signatureFit
        },
        {
          title: `Lighter close in ${areas[1]}`,
          rationale: `The ending stays lighter on purpose so you can enjoy the last stretch of the trip without feeling rushed.`,
          highlight: dayHighlights[4],
          timeShape: "Light, with room to pack",
          weather: dayNotes[4],
          itemTitle: `Low-pressure final stretch`,
          itemBody: vibeContent.finalItemBody,
          fit: vibeContent.finalFit
        },
        {
          ...flexibleDayCopy.open,
          timeline: null
        },
        {
          ...flexibleDayCopy.final,
          timeline: null
        }
      ];

      const count = Math.max(days, 3);
      const buildFlexibleTemplate = (index) => ({
        title: `Flexible day in ${areas[index % areas.length]}`,
        rationale: `Keep this day centered on one area and let the trip respond to energy, weather, and the experiences that still feel worth adding.`,
        highlight: `Local time in ${areas[index % areas.length]}`,
        timeShape: "Flexible and easy to adjust",
        weather: "Keep the day open enough to follow local advice and make changes without breaking the trip.",
        itemTitle: `Local time in ${areas[index % areas.length]}`,
        itemBody: `Build around one worthwhile stop, a good meal, and enough open time to enjoy the area without turning the day into a checklist.`,
        fit: `It keeps a longer trip from becoming repetitive or overpacked.`,
        timeline: null
      });
      const selectedTemplates = orderDaysForOpeningHours(selectDayTemplates({
        ...planDayTemplatePool(concreteTemplates, dayTemplates),
        openTemplate: dayTemplates[5],
        count,
        buildFlexibleTemplate
      }).map((entry) => ({ ...entry, template: applyPaceToTemplate(entry.template, hbState.appState.pace) })), Array.from({ length: count }, (_, index) => getTripDayIsoDate(index)), window.HB_PLACES?.places);
      const builtDays = selectedTemplates.map(({ template: sourceDay, slot }, index) => {
        const isLastDay = index === count - 1;
        // Open and flexible days (slot 5+) get an open-ended timeline; the later generic templates end in packing.
        const sourceTimeline = attachPlaces(sourceDay.timeline || (slot >= 5
          ? buildFlexibleDayTimeline(resolveDayArea(sourceDay, areas, city).label)
          : timelineTemplates[Math.min(slot, timelineTemplates.length - 1)]), window.HB_PLACES?.places, window.HB_PLACES?.routes);
        let areaInfo = resolveDayArea({ ...sourceDay, timeline: sourceTimeline }, areas, city);
        const baseDay = index === 0 ? normalizeFirstDayTemplate(sourceDay, firstDayPlace(sourceDay) || areaInfo.primary || areas[0]) : { ...sourceDay };
        const day = applyVibeContentToDay(baseDay, slot, isLastDay, vibeContent);
        const dayLead = slot === 0 ? "Morning" : slot === 3 ? "Evening" : "Midday";
        const normalizedTimeline = index === 0 ? normalizeFirstDayTimeline(sourceTimeline, firstDayPlace(sourceDay) || areaInfo.primary || areas[0]) : sourceTimeline;
        if (index === 0) areaInfo = resolveDayArea({ ...sourceDay, timeline: normalizedTimeline }, areas, city);
        const area = areaInfo.label;
        const finalTimeline = expandTimelineSteps(normalizedTimeline, city, area, day.highlight);

        const generatedDay = {
          id: `day-${index + 1}`,
          dayLabel: `Day ${index + 1}`,
          date: formatDate(addLocalDays(hbState.appState.startDate, index)),
          area,
          areaConfirmed: areaInfo.confirmed,
          areas: areaInfo.areas,
          templateSlot: slot,
          pace: index === 0 && hbState.appState.pace === "Packed" ? "Balanced" : hbState.appState.pace,
          item: {
            title: `${dayLead} • ${day.itemTitle}`,
            body: day.itemBody,
            fit: day.fit,
            label: slot === 2 ? "Crowd-loved + fit" : "Personalized",
            timeline: finalTimeline,
            removed: false,
            // "Make lighter" on a researched day turns the template's chosen stop into free time.
            lighter: finalTimeline.some((step) => step?.placeId) ? getTemplateLighterVariant(sourceDay) : null,
            // Only checked alternates: a day not built from checked places has none to offer.
            alternatives: finalTimeline.some((step) => step?.placeId) ? getTemplateStopAlternates(sourceDay) : [],
            alternativeIndex: 0
          },
          ...day
        };
        return applyTripQualityToDay(generatedDay, index, count, city);
      });
      const schedule = scheduleMustHaveAnchors(getProtectedMustHaveAnchors(), builtDays);
      builtDays.forEach((day, index) => {
        day.protectedAnchors = schedule.byDay[index];
      });
      return { days: builtDays, unscheduledMustHaves: schedule.unscheduled };
    }

    function buildGeneratedTrip() {
      const city = getCityName();
      const dayData = buildDayData();
      // Rebuilding the open trip (new preferences) keeps its id. A new destination or
      // "Plan a new trip" starts a separate trip, and the previous one stays in the list.
      const previousId = hbState.currentTrip?.tripId;
      const previousEntry = previousId ? readTripCollection().trips.find((item) => item.id === previousId) : null;
      const keepId = Boolean(previousId) && !hbState.startNewTrip
        && (!previousEntry || previousEntry.destination === hbState.appState.destination);
      if (previousId && !keepId) {
        hbState.alternateTrips = [];
        hbState.bookingItems = {};
        window.localStorage.setItem(BOOKING_STORAGE_KEY, JSON.stringify({ savedAt: formatDraftSavedAt(), destination: hbState.appState.destination, items: {} }));
      }
      if (!keepId) loadJournalFrom(null);
      hbState.startNewTrip = false;
      return window.HB_TRIP_FORMAT.ensureIds({
        tripId: keepId ? previousId : window.HB_TRIP_FORMAT.newId("trp"),
        title: buildTripTitle(city),
        summary: buildTripSummary(city),
        reasoning: buildTripReasoning(),
        signature: buildSignatureEvent(city),
        flightCard: buildFlightCard(),
        stayCard: buildStayCard(city),
        days: dayData.days,
        unscheduledMustHaves: dayData.unscheduledMustHaves
      });
    }

    function updateStateFromInputs() {
      const previousDestination = hbState.appState.destination;
      const rawDestination = hbRefs.formBindings.destination.value.trim();
      hbState.appState.destination = rawDestination ? resolveCanonicalDestination(rawDestination) : "";
      hbRefs.formBindings.destination.value = hbState.appState.destination;
      hbState.appState.startDate = hbRefs.formBindings.startDate.value;
      hbState.appState.endDate = hbRefs.formBindings.endDate.value;
      hbState.appState.adults = Math.max(1, Number(hbRefs.formBindings.adults.value) || 1);
      hbState.appState.children = Math.max(0, Number(hbRefs.formBindings.children.value) || 0);
      hbState.appState.pets = hbRefs.formBindings.pets.value;
      hbState.appState.flightMode = hbRefs.formBindings.flightMode.value;
      hbState.appState.flightPreference = hbRefs.formBindings.flightPreference.value;
      hbState.appState.flightAirline = hbRefs.formBindings.flightAirline.value.trim();
      hbState.appState.flightNumber = hbRefs.formBindings.flightNumber.value.trim();
      hbState.appState.arrivalFlight = hbRefs.formBindings.arrivalFlight.value;
      hbState.appState.departureFlight = hbRefs.formBindings.departureFlight.value;
      hbState.appState.hotelName = hbRefs.formBindings.tripHotelName?.value.trim() || hbState.appState.hotelName;
      hbState.appState.hotelArea = hbRefs.formBindings.tripHotelArea?.value.trim() || hbState.appState.hotelArea;
      hbState.appState.hotelCheckIn = hbRefs.formBindings.tripHotelCheckIn?.value || hbState.appState.hotelCheckIn;
      hbState.appState.hotelCheckOut = hbRefs.formBindings.tripHotelCheckOut?.value || hbState.appState.hotelCheckOut;
      hbState.appState.budget = hbRefs.formBindings.budget.value;
      hbState.appState.mustHaves = hbRefs.formBindings.mustHaves.value.trim();
      hbState.appState.nonNegotiables = hbRefs.formBindings.nonNegotiables?.value.trim() || "";
      hbUtils.updateBudgetHelper();
      hbUtils.updateFlightUI();
      hbUtils.updateBuildFormHelpers?.();
      hbUtils.updatePreferenceHelpers?.();
      hbUtils.updateDestinationAutofill();
      hbUtils.updateDestinationHelper();
      syncTripLogisticsInputs();
      hbUtils.renderDestinationHero("build");
      if (previousDestination !== hbState.appState.destination) {
        document.dispatchEvent(new CustomEvent("hb:destination-changed", {
          detail: { destination: hbState.appState.destination }
        }));
      }
    }

    function renderBlueprint() {
      const city = getCityName();
      hbUtils.renderDestinationHero?.("blueprint");
      document.getElementById("blueprint-summary").textContent = buildBlueprintSummary(city);
      document.getElementById("blueprint-reasoning").textContent = buildBlueprintReasoning();
      const readiness = getPlanningReadiness();
      const finalReview = document.getElementById("blueprint-final-review");
      if (finalReview) {
        const missingItems = readiness.generationReady ? readiness.suggestions.slice(0, 3) : readiness.blockers;
        finalReview.classList.toggle("is-ready", readiness.generationReady);
        finalReview.innerHTML = `
          <div class="blueprint-final-review-head">
            <div>
              <p class="text-xs font-semibold uppercase tracking-[0.14em] ${readiness.generationReady ? "text-tertiary" : "text-primary"}">${readiness.generationReady ? "Ready to build" : "One quick fix needed"}</p>
              <h4 class="mt-1 font-display text-lg font-bold text-ink">${readiness.generationReady ? "Your trip details are ready" : "Add the basics before building"}</h4>
              <p class="mt-2 max-w-[44rem] text-sm leading-6 text-muted">${readiness.generationReady ? "You can still adjust the optional details below, but there is enough here to build a useful day-by-day plan." : "Add a valid destination, dates, and travelers before the first draft can be useful."}</p>
            </div>
            <span class="planning-prompt-status ${readiness.generationReady ? "is-ready" : ""}">${readiness.readyCount} of ${readiness.totalCount} ready</span>
          </div>
          <div class="planning-prompt-grid">
            ${(missingItems.length ? missingItems : readiness.all.filter((item) => item.ready).slice(0, 3)).map((item) => `
              <div class="planning-prompt-card ${item.level === "required" && !item.ready ? "is-blocking" : ""}">
                <p class="planning-prompt-label">
                  <span class="material-symbols-outlined" aria-hidden="true">${item.ready ? "check_circle" : (item.level === "required" ? "error" : "tips_and_updates")}</span>
                  <span>${item.ready ? "Ready" : (item.level === "required" ? "Required" : "Helpful")}</span>
                </p>
                <p class="planning-prompt-title">${escapeHtml(item.title)}</p>
                <p class="planning-prompt-copy">${escapeHtml(item.ready ? item.readyCopy : item.missingCopy)}</p>
                ${!item.ready && item.panel && item.target ? `
                  <button class="planning-prompt-button ${item.level === "required" ? "bg-primary text-white" : "bg-surface-soft text-secondary ring-1 ring-line"}" data-action="edit-blueprint-item" data-target-panel="${escapeHtml(item.panel)}" data-focus-target="${escapeHtml(item.target)}" type="button">
                    ${escapeHtml(item.fixLabel)}
                  </button>
                ` : ""}
              </div>
            `).join("")}
          </div>
        `;
      }

      const blueprintGrid = document.getElementById("blueprint-grid");
      const tripLength = getTripLength();
      const dateRange = `${formatDate(hbState.appState.startDate)} - ${formatDate(hbState.appState.endDate)}${hbState.appState.datesFlexible ? " (flexible)" : ""}`;
      const adultsText = `${hbState.appState.adults} adult${hbState.appState.adults === 1 ? "" : "s"}`;
      const childrenText = `${hbState.appState.children} ${hbState.appState.children === 1 ? "child" : "children"}`;
      const petSummary = hbState.appState.pets !== "No pets" ? hbState.appState.pets : "No pets coming";
      const mustHaves = hbState.appState.mustHaves || "Nothing specific yet.";
      const nonNegotiables = hbState.appState.nonNegotiables || "Nothing to avoid yet.";
      const guideDetail = hbState.guidePlanContext?.sourceType
        ? `Based on the ${hbState.guidePlanContext.sourceName} guide.`
        : `Planning for ${city}.`;
      const guideSignals = hbState.guidePlanContext?.signals || {};
      const guideStyleDetail = Array.isArray(guideSignals.styles) && guideSignals.styles.length
        ? ` This guide leans ${guideSignals.styles.join(" and ").toLowerCase()} with a ${String(guideSignals.pace || hbState.appState.pace).toLowerCase()} pace.`
        : "";
      const guideMustHaveDetail = guideSignals.mustHaves
        ? ` The guide also suggests ${guideSignals.mustHaves}.`
        : "";
      const reviewItems = [
        {
          icon: "place",
          label: "Destination",
          value: hbState.appState.destination,
          detail: guideDetail,
          editPanel: "build-panel",
          editTarget: "destination-input"
        },
        {
          icon: "event",
          label: "Dates",
          value: dateRange,
          detail: hbState.appState.datesFlexible
            ? `${tripLength} day${tripLength === 1 ? "" : "s"} planned, with dates treated as adjustable.`
            : `${tripLength} day${tripLength === 1 ? "" : "s"} from arrival to departure.`,
          editPanel: "build-panel",
          editTarget: "start-date-input"
        },
        {
          icon: "groups",
          label: "Travelers",
          value: buildTravelerText(),
          detail: `${adultsText} and ${childrenText}.`,
          editPanel: "build-panel",
          editTarget: "adults-input"
        },
        {
          icon: "luggage",
          label: "Logistics",
          value: `${hbState.appState.budget} budget${hbState.appState.budgetFlexible ? " with wiggle room" : ""}`,
          detail: `${buildFlightSummary()} - ${petSummary}.`,
          editPanel: "build-panel",
          editTarget: "build-logistics-section"
        },
        {
          icon: "tune",
          label: "Preferences",
          value: `${formatTripStyles()} - ${hbState.appState.pace} pace`,
          detail: `The plan leans toward ${shortDestinationMode()}, ${formatFoodPriority()}, ${String(hbState.appState.spontaneity).toLowerCase()}, and ${String(hbState.appState.memory).toLowerCase()}.${guideStyleDetail}`,
          editPanel: "details-panel",
          editTarget: "preference-style-section"
        },
        {
          icon: "star",
          label: "Must-haves",
          value: mustHaves,
          detail: hbState.appState.mustHaves
            ? "These are the moments you most want the trip to include."
            : `We will use your broader preferences.${guideMustHaveDetail}`,
          editPanel: "details-panel",
          editTarget: "must-haves-input"
        },
        {
          icon: "rule",
          label: "Non-negotiables",
          value: nonNegotiables,
          detail: hbState.appState.nonNegotiables
            ? "These are things the plan needs to respect."
            : "Add anything the plan needs to work around, such as accessibility, diet, budget, safety, or timing.",
          alert: true,
          editPanel: "details-panel",
          editTarget: "non-negotiables-input"
        }
      ];

      blueprintGrid.innerHTML = reviewItems.map((item) => `
        <button class="blueprint-review-card ${item.label === "Must-haves" || item.label === "Non-negotiables" ? "is-wide" : ""} ${item.alert ? "is-alert" : ""}" data-action="edit-blueprint-item" data-target-panel="${escapeHtml(item.editPanel)}" data-focus-target="${escapeHtml(item.editTarget)}" type="button">
          <span class="blueprint-review-icon material-symbols-outlined" aria-hidden="true">${escapeHtml(item.icon)}</span>
          <div class="blueprint-review-copy">
            <div class="blueprint-review-top">
              <p class="blueprint-review-label">${escapeHtml(item.label)}</p>
              <span class="blueprint-edit-button">
                <span class="material-symbols-outlined text-sm" aria-hidden="true">edit</span>
                Edit
              </span>
            </div>
            <p class="blueprint-review-value">${escapeHtml(item.value)}</p>
            <p class="blueprint-review-detail">${escapeHtml(item.detail)}</p>
          </div>
        </button>
      `).join("");

      const blueprintTopPlaces = document.getElementById("blueprint-top-places");
      if (blueprintTopPlaces) {
        blueprintTopPlaces.innerHTML = getBlueprintTopPlaces().map((place) => `
          <div class="rounded-2xl bg-surface-soft px-4 py-4">
            <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">${escapeHtml(place.type)}</p>
            <p class="mt-2 text-sm font-semibold text-ink">${escapeHtml(place.name)}</p>
          </div>
        `).join("");
      }

      const blueprintSummary = document.getElementById("blueprint-summary");
      if (blueprintSummary && hbState.guidePlanContext?.sourceType) {
        blueprintSummary.textContent = `${blueprintSummary.textContent} Based on the ${hbState.guidePlanContext.sourceName} guide.`;
      }
    }

    // Researched days are written around registry places. Easygoing uses each day's written lighter
    // variant (applyPaceToTemplate); budget does not reshape them yet.
    function hasResearchedDays(city = getCityName()) {
      const templates = getConcreteTripTemplates(city, getAreaSet(city)) || [];
      return templates.some((template) => (template.timeline || []).some((step) => step?.placeId));
    }

    function renderThinking() {
      const city = getCityName();
      const canonicalCity = hbData.normalizeCityLabel?.(hbState.appState.destination) || hbState.appState.destination;
      const styleLead = (hbState.appState.styles[0] || "relaxed").toLowerCase();
      document.getElementById("thinking-optimization").textContent =
        `Keeping your days local, your ${styleLead} moments clear, and your ${hbState.appState.memory.toLowerCase()} goal visible.`;
      document.getElementById("thinking-support").textContent = hasResearchedDays()
        ? `We are placing researched days around opening hours and matching the must-haves you said actually matter.`
        : `We are shaping the trip around your ${hbState.appState.pace.toLowerCase()} pace, your ${hbState.appState.budget.toLowerCase()} budget, and the must-haves you said actually matter.`;
      document.getElementById("thinking-fact").textContent =
        hbData.destinationFacts[canonicalCity] || hbData.destinationFacts[city] || `${city} tends to feel best when you let a neighborhood breathe instead of trying to cover every corner in one day.`;
    }

    function renderSavedPanel() {
      hydrateSavedDraftStatus();
      hydrateTripProfile();
      const activeTripLabel = getActiveTripLabel();
      const savedDraft = hbState.savedDraft;
      const profile = hbState.tripProfile || {};
      const profileName = profile.displayName || "Traveler";
      const accountLabel = hbState.appState.accountMethod === "local"
        ? "Saved on this browser"
        : "Guest mode";
      const savedTripTitle = hbState.likedTrip?.title || hbState.currentTrip?.title || buildTripTitle(getCityName());
      const savedTripCopy = hbState.likedTrip
        ? "This is the version you liked. Come back to it if later edits start moving too far away."
        : "Save a version you like so you can return to it if later edits take a different direction.";
      const currentTripChanges = getTripChangeItems(hbState.currentTrip);
      const currentTripChangeSummary = getTripChangeSummary(hbState.currentTrip, "No day feedback yet.");
      const activeTripCopy = hbState.currentTrip
        ? `${hbState.currentTrip.summary} ${hbState.activeTripSource?.type === "saved" ? `You are currently viewing the saved trip version "${hbState.activeTripSource.name}".` : "This is the current draft of the trip."}`
        : "Start with Explore or Build, then your active trip will show up here automatically.";
      const activeTripSummaryCards = hbState.currentTrip
        ? [
            {
              label: "Current view",
              value: activeTripLabel,
              copy: hbState.activeTripSource?.type === "saved"
                ? "You are currently viewing a saved trip version rather than the live draft."
                : "This is the version still being shaped most recently."
            },
            {
              label: "Trip shape",
              value: hbState.currentTrip.days?.[0]?.area || getCityName(),
              copy: hbState.currentTrip.days?.length
                ? `${hbState.currentTrip.days.length} day${hbState.currentTrip.days.length === 1 ? "" : "s"} currently mapped in this trip version.`
                : "A trip will appear here once planning starts."
            },
            {
              label: "Trip changes",
              value: currentTripChanges.length
                ? `${currentTripChanges.length} adjustment${currentTripChanges.length === 1 ? "" : "s"}`
                : "No day feedback",
              copy: currentTripChangeSummary
            }
          ]
        : [
            {
              label: "Current view",
              value: "No active trip yet",
              copy: "Start from Build or Explore and this area will begin filling in automatically."
            },
            {
              label: "Trip shape",
              value: "Waiting for a first draft",
              copy: "Once a trip exists, this becomes the calm place to revisit it."
            },
            {
              label: "Trip changes",
              value: "No day feedback",
              copy: "Day feedback will appear here after you start refining the generated plan."
            }
          ];
      const restorePointCards = hbState.likedTrip
        ? [
            {
              label: "Saved shape",
              value: hbState.likedTrip.days?.[0]?.area || getCityName(),
              copy: hbState.likedTrip.days?.length
                ? `${hbState.likedTrip.days.length} day${hbState.likedTrip.days.length === 1 ? "" : "s"} saved in the version you liked.`
                : "This version is ready whenever you want it back."
            },
            {
              label: "Best use",
              value: "Come back if edits drift too far",
              copy: "This gives you a trusted fallback if the good version starts getting lost."
            }
          ]
        : [
            {
              label: "Saved shape",
              value: "No saved version yet",
              copy: "Once you mark a version you like, it will live here as your fallback."
            },
            {
              label: "Best use",
              value: "Protect a version you trust",
              copy: "This is especially useful before testing bigger itinerary changes."
            }
          ];
      const savedDraftCards = savedDraft
        ? [
            {
              label: "Last saved",
              value: savedDraft.savedAt || "Saved recently",
              copy: `${savedDraft.days || "A"} day draft for ${savedDraft.destination || hbState.appState.destination}.`
            },
            {
              label: "Saved changes",
              value: savedDraft.changeCount
                ? `${savedDraft.changeCount} adjustment${savedDraft.changeCount === 1 ? "" : "s"}`
                : "No day feedback",
              copy: savedDraft.changeSummary || "This saved draft has not been adjusted with day feedback yet."
            },
            {
              label: "Best use",
              value: "Pick up where you left off",
              copy: "This restores the draft, trip details, liked version, and saved trip versions on this browser."
            }
          ]
        : [
            {
              label: "Last saved",
              value: "No saved draft yet",
              copy: "Open the trip and save the draft once it starts feeling worth keeping."
            },
            {
              label: "Saved changes",
              value: "No saved changes",
              copy: "When you save after using day feedback, the change summary will live here."
            },
            {
              label: "Best use",
              value: "Come back later",
              copy: "This gives you a local starting point for trip history while the beta stays free."
            }
          ];
      const tripProfileCards = [
        {
          label: "Account status",
          value: accountLabel,
          copy: hbState.appState.accountMethod === "local"
            ? "Trip details and profile fields are saved on this browser."
            : "You are browsing without saving a local profile yet."
        },
        {
          label: "Saved data",
          value: `${savedDraft ? "1 draft" : "No draft"} - ${hbState.alternateTrips.length} version${hbState.alternateTrips.length === 1 ? "" : "s"}`,
          copy: "Drafts, trip versions, notes, and profile details are organized now so account saving can feel natural later."
        }
      ];
      const profileHasData = Boolean(profile.displayName || profile.email || profile.homeAirport);
      const savedAccountStatusCards = [
        {
          label: "Profile",
          value: profileHasData ? "Profile started" : "Add profile",
          copy: profileHasData ? "Basic traveler details are ready for this local planning space." : "Add a name, email, or home airport when you want to recognize this profile."
        },
        {
          label: "Draft",
          value: savedDraft ? "Recoverable" : "Not saved yet",
          copy: savedDraft ? `Last saved ${savedDraft.savedAt}.` : "Save once the itinerary draft feels worth keeping."
        },
        {
          label: "Versions",
          value: `${hbState.alternateTrips.length} saved`,
          copy: hbState.alternateTrips.length ? "Named trip versions are ready to view or compare." : "Try swaps or reorders, then save the versions you may want back."
        }
      ];
      const accountNextAction = savedDraft
        ? {
            action: "restore-saved-draft",
            label: "Restore draft",
            style: "bg-white text-secondary ring-white/20"
          }
        : hbState.currentTrip
          ? {
              action: "save-current-draft",
              label: "Save current draft",
              style: "bg-white text-secondary ring-white/20"
            }
          : {
              action: "open-build",
              label: "Start building",
              style: "bg-white text-secondary ring-white/20"
            };
      const dashboardPrimaryAction = hbState.currentTrip
        ? {
            action: "open-trip",
            label: "Continue planning"
          }
        : {
            action: "open-build",
            label: "Build a trip"
          };
      hydrateBookingItems();
      const bookingSummary = getBookingHubSummary();
      const bookingStatusLabel = bookingSummary.booked
        ? `${bookingSummary.booked} booked`
        : bookingSummary.searching
          ? `${bookingSummary.searching} searching`
          : "Ready";
      const localAccountCards = getLocalAccountSnapshotCards();
      const localAccountFeedback = hbState.localAccountFeedback
        ? `<p class="mt-3 rounded-2xl bg-teal-soft px-4 py-3 text-sm font-semibold text-tertiary" role="status">${escapeHtml(hbState.localAccountFeedback)}</p>`
        : "";
      const hasTripBasics = Boolean(hbState.appState.destination && hbState.appState.startDate && hbState.appState.endDate);
      const hasBookingProgress = Boolean(bookingSummary.booked || bookingSummary.searching);
      const hasBackupExported = Boolean(hbState.localAccountFeedback && hbState.localAccountFeedback.includes("Backup exported"));
      const betaChecklistItems = [
        {
          ready: hasTripBasics,
          title: "Build a realistic trip",
          copy: hasTripBasics
            ? "Destination, dates, and traveler basics are ready for a real planning pass."
            : "Start with a real destination, dates, travelers, budget, flights, and pets.",
          action: "open-build",
          label: hasTripBasics ? "Review basics" : "Add trip basics"
        },
        {
          ready: Boolean(hbState.currentTrip),
          title: "Generate the itinerary",
          copy: hbState.currentTrip
            ? "A working trip exists. Now test whether the first read feels specific enough."
            : "Create the first itinerary so the rest of the beta flow has something to refine.",
          action: "open-trip",
          label: hbState.currentTrip ? "Open trip" : "Generate draft"
        },
        {
          ready: Boolean(currentTripChanges.length),
          title: "Try quick feedback",
          copy: currentTripChanges.length
            ? `${currentTripChanges.length} day adjustment${currentTripChanges.length === 1 ? "" : "s"} tracked.`
            : "Mark a day as too full, too light, wrong area, or keep this.",
          action: "open-trip",
          label: "Refine a day"
        },
        {
          ready: Boolean(savedDraft),
          title: "Save and restore",
          copy: savedDraft
            ? `A recoverable draft is saved from ${savedDraft.savedAt || "this session"}.`
            : "Save the current draft, then restore it to make sure local account behavior feels trustworthy.",
          action: savedDraft ? "restore-saved-draft" : "save-current-draft",
          label: savedDraft ? "Restore draft" : "Save draft"
        },
        {
          ready: hasBookingProgress,
          title: "Test booking handoff",
          copy: hasBookingProgress
            ? `${bookingSummary.booked} booked, ${bookingSummary.searching} searching, ${bookingSummary.open} open.`
            : "Open the free booking hub and mark at least one item as searching or booked.",
          action: "open-booking-hub",
          label: "Open booking hub"
        },
        {
          ready: hasBackupExported,
          title: "Export a backup",
          copy: hasBackupExported
            ? "A backup export was created in this session."
            : "Export a local backup before asking testers to switch devices or clear browser data.",
          action: "export-local-backup",
          label: "Export backup"
        }
      ];
      const betaReadyCount = betaChecklistItems.filter((item) => item.ready).length;
      const betaChecklistBlock = `
        <div class="beta-test-panel">
          <div class="beta-test-head">
            <div>
              <p class="beta-test-kicker">Beta readiness</p>
              <h4 class="beta-test-title">Test the flow like a real traveler</h4>
              <p class="beta-test-copy">Use this checklist before sharing the app with testers. It focuses on the practical path: build, generate, refine, save, booking handoff, and local backup.</p>
            </div>
            <span class="beta-test-score">${betaReadyCount} of ${betaChecklistItems.length} ready</span>
          </div>
          <div class="beta-test-grid">
            ${betaChecklistItems.map((item) => `
              <div class="beta-test-card ${item.ready ? "is-ready" : "is-next"}">
                <div>
                  <span class="beta-test-status">
                    <span class="material-symbols-outlined text-sm" aria-hidden="true">${item.ready ? "check_circle" : "radio_button_unchecked"}</span>
                    ${item.ready ? "Ready" : "Test next"}
                  </span>
                  <p class="beta-test-card-title">${escapeHtml(item.title)}</p>
                  <p class="beta-test-card-copy">${escapeHtml(item.copy)}</p>
                </div>
                <button class="beta-test-action" data-action="${escapeHtml(item.action)}" type="button">${escapeHtml(item.label)}</button>
              </div>
            `).join("")}
          </div>
          <div class="beta-test-footer">
            <p class="beta-test-footer-copy">Ask testers where they felt unsure, what sounded generic, and whether save/restore/export felt clear enough to trust.</p>
            <a class="beta-test-action" href="mailto:hamiltondan20@gmail.com?subject=Horizon%20Bound%20Beta%20Feedback&body=What%20I%20tested%3A%0AWhat%20felt%20smooth%3A%0AWhat%20felt%20confusing%3A%0AWhat%20I%20would%20change%3A">Send beta feedback</a>
          </div>
        </div>
      `;
      const savedTimelineItems = [
        hbState.currentTrip
          ? {
              icon: "route",
              label: "Current draft",
              title: hbState.currentTrip.title,
              copy: `${hbState.currentTrip.days?.length || 0} day${hbState.currentTrip.days?.length === 1 ? "" : "s"} in progress. ${currentTripChangeSummary}`,
              status: hbState.activeTripSource?.type === "saved" ? "Viewing saved version" : "Live"
            }
          : {
              icon: "add_circle",
              label: "Current draft",
              title: "No active trip yet",
              copy: "Start from Build or Explore and the current draft will appear here.",
              status: "Start"
            },
        savedDraft
          ? {
              icon: "cloud_done",
              label: "Saved draft",
              title: savedDraft.title,
              copy: `${savedDraft.days || "A"} day draft saved ${savedDraft.savedAt || "recently"}. ${savedDraft.changeSummary || "No day feedback saved yet."}`,
              status: "Recoverable"
            }
          : {
              icon: "cloud_upload",
              label: "Saved draft",
              title: "Nothing saved yet",
              copy: "Save the working draft once it feels worth keeping.",
              status: "Unsaved"
            },
        {
          icon: "fact_check",
          label: "Bookings",
          title: `${bookingSummary.booked} of ${bookingSummary.total} booking steps done`,
          copy: bookingSummary.searching
            ? `${bookingSummary.searching} item${bookingSummary.searching === 1 ? "" : "s"} marked as being searched. ${bookingSummary.open} still open.`
            : `${bookingSummary.open} still open. Flight, stay, reservation, ticket, and map links stay free and saved locally.`,
          status: bookingStatusLabel
        },
        hbState.alternateTrips.length
          ? {
              icon: "layers",
              label: "Latest version",
              title: hbState.alternateTrips[0].name,
              copy: `Saved ${hbState.alternateTrips[0].savedAt}. ${hbState.alternateTrips[0].changeSummary || getTripChangeSummary(hbState.alternateTrips[0].trip, "No day feedback saved with this version.")}`,
              status: `${hbState.alternateTrips.length} saved`
            }
          : {
              icon: "layers",
              label: "Versions",
              title: "No named versions yet",
              copy: "After edits, save versions you may want to compare or restore later.",
              status: "None"
            },
        profileHasData
          ? {
              icon: "person",
              label: "Profile",
              title: profileName,
              copy: `${profile.homeAirport ? `Home airport ${profile.homeAirport}. ` : ""}Profile details are saved locally for this browser.`,
              status: "Started"
            }
          : {
              icon: "person_add",
              label: "Profile",
              title: "Add traveler details",
              copy: "A name, email, or home airport makes this feel closer to a real saved account.",
              status: "Optional"
            }
      ];
      const reflectionCards = [
        {
          label: "What to capture",
          value: "What felt most like you",
          copy: "The goal is not a long survey. One clear memory or one thing to repeat is enough."
        },
        {
          label: "Why it helps",
          value: "Future trips get more personal",
          copy: "Those notes can quietly influence future recommendations without turning into a long survey."
        }
      ];
      const journalTotals = window.HB_TRIP_JOURNAL.summarize(hbState.appState.journal);
      const tripNote = getJournalEntry("trip")?.note?.trim() || "";
      const journalBlock = journalTotals.visited || journalTotals.notes || journalTotals.photos
        ? `
            <div class="saved-panel-card rounded-[24px] border border-line bg-white px-4 py-4">
              <p class="text-sm font-semibold text-primary">Travel journal</p>
              <p class="mt-2 text-sm text-muted">${[[journalTotals.visited, "stop visited", "stops visited"], [journalTotals.notes, "note", "notes"], [journalTotals.photos, "photo", "photos"]].map(([value, one, many]) => `${value} ${value === 1 ? one : many}`).join(" · ")}</p>
              ${tripNote ? `<p class="journal-note">${escapeHtml(tripNote)}</p>` : ""}
            </div>
          `
        : "";
      const savedTimelineBlock = `
        <div class="saved-panel-card saved-panel-card--history rounded-[24px] border border-line bg-white px-4 py-4">
          <div class="saved-panel-card-head">
            <div class="saved-panel-card-copy">
              <p class="text-sm font-semibold text-primary">Trip history</p>
              <h4 class="mt-1 font-display text-lg font-bold">What this account remembers</h4>
              <p class="mt-2 text-sm text-muted">A short planning trail makes saves feel intentional instead of scattered.</p>
            </div>
            <span class="rounded-full bg-teal-soft px-3 py-1 text-xs font-semibold text-tertiary">${savedTimelineItems.length} notes</span>
          </div>
          <div class="saved-history-list">
            ${savedTimelineItems.map((item) => `
              <div class="saved-history-item">
                <span class="material-symbols-outlined saved-history-icon" aria-hidden="true">${escapeHtml(item.icon)}</span>
                <div class="saved-history-copy">
                  <div class="saved-history-row">
                    <p class="saved-history-label">${escapeHtml(item.label)}</p>
                    <span class="saved-history-status">${escapeHtml(item.status)}</span>
                  </div>
                  <p class="saved-history-title">${escapeHtml(item.title)}</p>
                  <p class="saved-history-detail">${escapeHtml(item.copy)}</p>
                </div>
              </div>
            `).join("")}
          </div>
        </div>
      `;
      const alternateVersionsBlock = hbState.alternateTrips.length
        ? `
            <div class="saved-panel-card rounded-[24px] border border-line bg-white px-4 py-4">
              <div class="saved-panel-card-head">
                <div class="saved-panel-card-copy">
                  <p class="text-sm font-semibold text-primary">Alternate versions</p>
                  <h4 class="mt-1 font-display text-lg font-bold">Saved itinerary versions</h4>
                  <p class="mt-2 text-sm text-muted">These are named versions of the trip you saved after making manual edits.</p>
                </div>
                <span class="rounded-full bg-blue-soft px-3 py-1 text-xs font-semibold text-secondary">${hbState.alternateTrips.length} saved</span>
              </div>
              <div class="mt-4 space-y-3">
                ${hbState.alternateTrips.map((version) => `
                  <div class="version-card ${hbState.compareVersionId === version.id ? "is-compare-active" : ""} ${hbState.alternateVersionFeedback?.id === version.id ? "is-just-saved" : ""}">
                    <div class="flex items-start justify-between gap-3">
                      <div>
                        <div class="flex flex-wrap items-center gap-2">
                          <p class="font-display text-lg font-bold">${version.name}</p>
                          ${hbState.compareVersionId === version.id ? `<span class="version-status-chip is-compare">Compare active</span>` : `<span class="version-status-chip is-soft">Saved trip version</span>`}
                        </div>
                        <p class="version-card-meta mt-1">Saved ${version.savedAt}</p>
                        <p class="mt-2 text-sm leading-6 text-muted">${escapeTripText(getTripArrangementSummary(version.trip))}</p>
                        <p class="mt-2 text-sm leading-6 text-muted"><span class="font-semibold text-ink">Changes:</span> ${escapeHtml(version.changeSummary || getTripChangeSummary(version.trip, "No day feedback saved with this version."))}</p>
                        <p class="version-card-action-help">View opens this saved trip version in the editor. Compare keeps the live draft visible and shows the differences side by side.</p>
                      </div>
                      <div class="version-card-actions-shell">
                        <p class="version-card-actions-label">${hbState.compareVersionId === version.id ? "Compare active" : "Choose an action"}</p>
                        <div class="version-card-actions">
                          <button class="version-action is-neutral rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="open-saved-panel-version" data-version-id="${version.id}" type="button">View version</button>
                          <button class="version-action is-compare rounded-full px-4 py-2 text-sm font-semibold ring-1 ${hbState.compareVersionId === version.id ? "is-active bg-surface-soft text-secondary ring-line" : "bg-surface-soft text-secondary ring-line"}" data-action="compare-saved-panel-version" data-version-id="${version.id}" type="button">${hbState.compareVersionId === version.id ? "Compare active" : "Compare with live draft"}</button>
                        </div>
                      </div>
                    </div>
                  </div>
                `).join("")}
              </div>
            </div>
          `
        : `
            <div class="saved-panel-card rounded-[24px] border border-line bg-white px-4 py-4">
              <div class="saved-panel-card-head">
                <div class="saved-panel-card-copy">
                  <p class="text-sm font-semibold text-primary">Alternate versions</p>
                  <h4 class="mt-1 font-display text-lg font-bold">No saved trip versions yet</h4>
                  <p class="mt-2 text-sm text-muted">Try a lighter day, swap an area, or adjust the order, then save the version you may want back.</p>
                </div>
                <span class="rounded-full bg-surface-soft px-3 py-1 text-xs font-semibold text-secondary ring-1 ring-line">Ready</span>
              </div>
              <div class="saved-panel-note">
                <p class="saved-panel-summary-label">Best next move</p>
                <p class="saved-panel-summary-copy">Open the current trip, use quick feedback on a day, then save a named version to compare later.</p>
              </div>
            </div>
          `;
      const localAccountBackupBlock = `
        <div class="saved-panel-card saved-panel-card--local-backup rounded-[24px] border border-line bg-white px-4 py-4">
          <div class="saved-panel-card-head">
            <div class="saved-panel-card-copy">
              <p class="text-sm font-semibold text-primary">Beta local account</p>
              <h4 class="mt-1 font-display text-lg font-bold">Save here, export when you want a backup</h4>
              <p class="mt-2 text-sm text-muted">${accountSync.client
                ? "Trips are saved in this browser first. Sign in above to keep them on all your devices, or export a backup file before clearing browser data."
                : "For beta, trips stay free and local to this browser. There is no online account sync yet, so export a backup file before switching devices, clearing browser data, or sharing a draft with yourself."}</p>
            </div>
            <span class="rounded-full bg-teal-soft px-3 py-1 text-xs font-semibold text-tertiary">No backend needed</span>
          </div>
          <div class="saved-panel-summary-grid mt-4">
            ${localAccountCards.map((item) => `
              <div class="saved-panel-summary-card">
                <p class="saved-panel-summary-label">${escapeHtml(item.label)}</p>
                <p class="saved-panel-summary-value">${escapeHtml(item.value)}</p>
                <p class="saved-panel-summary-copy">${escapeHtml(item.copy)}</p>
              </div>
            `).join("")}
          </div>
          <div class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p class="text-sm leading-6 text-muted">Export saves every trip on this browser to one file. Restore adds the file's trips to your list; if one is already here, you choose to replace it or keep both.</p>
            <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
              <button class="rounded-full bg-secondary px-4 py-3 text-sm font-semibold text-white" data-action="export-local-backup" type="button">
                Export backup
              </button>
              <label class="inline-flex cursor-pointer items-center justify-center rounded-full bg-surface-soft px-4 py-3 text-sm font-semibold text-secondary ring-1 ring-line">
                Restore backup
                <input class="sr-only" data-action="import-local-backup" type="file" accept="application/json,.json" />
              </label>
            </div>
          </div>
        </div>
      `;

      const tripCollection = readTripCollection();
      const activeListId = hbState.tripAutosaveEnabled ? hbState.currentTrip?.tripId : tripCollection.activeTripId;
      const listedTrips = [...tripCollection.trips].sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
      const travels = window.HB_TRIP_RECAP.lifetimeStats(tripCollection.trips.map((entry) => ({ destination: entry.destination, journal: entry.draft?.appState?.journal })));
      const travelsBlock = travels.visited ? `
        <section class="journal-panel mt-5" aria-label="Your travels so far">
          <p class="text-xs font-semibold uppercase tracking-[0.14em] text-primary">Your travels so far</p>
          <ul class="journal-totals">${[[travels.countries, "country", "countries"], [travels.places, "destination", "destinations"], [travels.visited, "stop visited", "stops visited"]].map(([value, one, many]) => `<li><strong>${value}</strong> ${value === 1 ? one : many}</li>`).join("")}</ul>
          <p class="text-sm text-muted">Counted from check-ins on the trips saved in this browser.</p>
        </section>
      ` : "";
      const tripListBlock = `
        <section class="saved-trip-list mt-5" aria-labelledby="saved-trip-list-title">
          <div class="saved-trip-list-head">
            <div>
              <h4 id="saved-trip-list-title" class="font-display text-lg font-bold">Your trips</h4>
              <p class="mt-1 text-sm text-muted">${listedTrips.length ? `${listedTrips.length} trip${listedTrips.length === 1 ? "" : "s"} saved in this browser.` : "Trips you build are saved here automatically."}</p>
            </div>
            <button class="rounded-full bg-secondary px-4 py-2 text-sm font-semibold text-white" data-trip-list-action="new" type="button">Plan a new trip</button>
          </div>
          ${localAccountFeedback}
          ${listedTrips.length ? `
            <ul class="saved-trip-list-items mt-3">
              ${listedTrips.map((entry) => {
                const isActive = entry.id === activeListId;
                const dates = entry.startDate && entry.endDate ? `${formatDate(entry.startDate)} – ${formatDate(entry.endDate)}` : "Dates not set";
                return `
                  <li class="saved-trip-list-item ${isActive ? "is-active" : ""}">
                    <div class="saved-trip-list-copy">
                      <p class="saved-trip-list-title">${escapeHtml(entry.title)}${isActive ? ` <span class="saved-trip-list-badge">Open now</span>` : ""}</p>
                      <p class="saved-trip-list-meta">${escapeHtml([entry.destination, dates, `${entry.days} day${entry.days === 1 ? "" : "s"}`, entry.versionCount ? `${entry.versionCount} version${entry.versionCount === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · "))}</p>
                    </div>
                    <div class="saved-trip-list-actions" role="group" aria-label="${escapeHtml(`Actions for ${entry.title}`)}">
                      ${isActive ? "" : `<button class="rounded-full bg-secondary px-3 py-1 text-sm font-semibold text-white" data-trip-list-action="open" data-trip-id="${escapeHtml(entry.id)}" type="button">Open</button>`}
                      <button class="rounded-full bg-white px-3 py-1 text-sm font-semibold text-secondary ring-1 ring-line" data-trip-list-action="rename" data-trip-id="${escapeHtml(entry.id)}" type="button" aria-label="${escapeHtml(`Rename ${entry.title}`)}">Rename</button>
                      <button class="rounded-full bg-white px-3 py-1 text-sm font-semibold text-secondary ring-1 ring-line" data-trip-list-action="duplicate" data-trip-id="${escapeHtml(entry.id)}" type="button" aria-label="${escapeHtml(`Duplicate ${entry.title}`)}">Duplicate</button>
                      <button class="rounded-full bg-white px-3 py-1 text-sm font-semibold text-primary ring-1 ring-line" data-trip-list-action="delete" data-trip-id="${escapeHtml(entry.id)}" type="button" aria-label="${escapeHtml(`Delete ${entry.title}`)}">Delete</button>
                    </div>
                  </li>
                `;
              }).join("")}
            </ul>
          ` : ""}
        </section>
      `;

      hbRefs.savedPanel.innerHTML = `
        <div class="saved-panel-shell rounded-[28px] border border-line bg-surface-card p-5 shadow-card">
          <div class="saved-panel-head">
            <div class="saved-panel-head-copy">
              <p class="text-xs font-semibold uppercase tracking-[0.24em] text-primary">Saved trips</p>
              <h3 class="mt-1 font-display text-2xl font-bold">Come back to what worked</h3>
              <p class="mt-2 text-sm leading-6 text-muted">
                Keep your trip versions together. Revisit the ones you liked, and leave a quick note after you travel.
              </p>
            </div>
            <span class="rounded-full bg-teal-soft px-3 py-1 text-xs font-semibold text-tertiary">For later</span>
          </div>

          ${travelsBlock}
          ${tripListBlock}

          ${renderAccountSyncBlock()}

          <div class="saved-account-overview">
            <div class="saved-account-overview-head">
              <div>
                <p class="text-xs font-semibold uppercase tracking-[0.18em] text-white/60">Account-ready workspace</p>
                <h4 class="saved-account-overview-title mt-1">Keep planning without starting over</h4>
                <p class="saved-account-overview-copy">
                  This is a preview of your future account home: profile details, active draft, saved trip versions, and quick trip notes all stay together on this browser.
                </p>
              </div>
              <span class="rounded-full bg-white/12 px-3 py-1 text-xs font-semibold text-white ring-1 ring-white/15">${escapeHtml(accountLabel)}</span>
            </div>
            <div class="saved-account-status-grid">
              ${savedAccountStatusCards.map((item) => `
                <div class="saved-account-status-card">
                  <p class="saved-account-status-label">${escapeHtml(item.label)}</p>
                  <p class="saved-account-status-value">${escapeHtml(item.value)}</p>
                  <p class="saved-account-status-copy">${escapeHtml(item.copy)}</p>
                </div>
              `).join("")}
            </div>
            <div class="saved-account-overview-actions">
              <button class="rounded-full px-4 py-2 text-sm font-semibold ring-1 ${accountNextAction.style}" data-action="${accountNextAction.action}" type="button">
                ${accountNextAction.label}
              </button>
              <button class="rounded-full bg-white/10 px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/15" data-action="open-build" type="button">
                Edit trip basics
              </button>
              ${hbState.currentTrip ? `
                <button class="rounded-full bg-white/10 px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/15" data-action="open-trip" type="button">
                  Open current trip
                </button>
              ` : ""}
            </div>
          </div>

          <div class="saved-dashboard-continue">
            <div class="saved-dashboard-continue-copy">
              <p class="saved-dashboard-kicker">Continue planning</p>
              <h4 class="saved-dashboard-title">${escapeHtml(hbState.currentTrip?.title || savedDraft?.title || "Start a trip draft")}</h4>
              <p class="saved-dashboard-copy">${escapeHtml(hbState.currentTrip?.summary || savedDraft?.changeSummary || "Your current draft, saved version history, and profile details will stay connected here.")}</p>
            </div>
            <div class="saved-dashboard-actions">
              <button class="rounded-full bg-secondary px-4 py-2 text-sm font-semibold text-white" data-action="${dashboardPrimaryAction.action}" type="button">
                ${dashboardPrimaryAction.label}
              </button>
              <button class="rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="${savedDraft ? "restore-saved-draft" : "save-current-draft"}" type="button">
                ${savedDraft ? "Restore saved draft" : "Save current draft"}
              </button>
            </div>
          </div>

          ${betaChecklistBlock}

          <div class="saved-dashboard-layout mt-5">
            <div class="saved-dashboard-main space-y-3">
              <div class="saved-panel-card saved-panel-card--active rounded-[24px] border border-line bg-white px-4 py-4">
                <div class="saved-panel-card-head">
                  <div class="saved-panel-card-copy">
                    <p class="text-sm font-semibold text-primary">Active trip</p>
                    <h4 class="mt-1 font-display text-lg font-bold">${hbState.currentTrip?.title || "Trip draft waiting"}</h4>
                    <p class="mt-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted">${activeTripLabel}</p>
                    <p class="mt-2 text-sm text-muted">${activeTripCopy}</p>
                  </div>
                  <button class="rounded-full bg-surface-soft px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="open-trip" type="button">
                    Open trip
                  </button>
                </div>
                <div class="saved-panel-summary-grid">
                  ${activeTripSummaryCards.map((item) => `
                    <div class="saved-panel-summary-card">
                      <p class="saved-panel-summary-label">${escapeHtml(item.label)}</p>
                      <p class="saved-panel-summary-value">${escapeHtml(item.value)}</p>
                      <p class="saved-panel-summary-copy">${escapeHtml(item.copy)}</p>
                    </div>
                  `).join("")}
                </div>
              </div>

              <div class="saved-panel-card rounded-[24px] border border-line bg-white px-4 py-4">
                <div class="saved-panel-card-head">
                  <div class="saved-panel-card-copy">
                    <p class="text-sm font-semibold text-primary">Saved draft</p>
                    <h4 class="mt-1 font-display text-lg font-bold">${savedDraft ? escapeHtml(savedDraft.title) : "No draft saved yet"}</h4>
                    <p class="mt-2 text-sm text-muted">${savedDraft ? "This is the recoverable working draft stored on this browser." : "Save a draft from the trip screen so you can come back without starting over."}</p>
                  </div>
                  <button class="rounded-full bg-surface-soft px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="${savedDraft ? "restore-saved-draft" : "save-current-draft"}" type="button">
                    ${savedDraft ? "Restore draft" : "Save current draft"}
                  </button>
                </div>
                <div class="saved-panel-summary-grid">
                  ${savedDraftCards.map((item) => `
                    <div class="saved-panel-summary-card">
                      <p class="saved-panel-summary-label">${escapeHtml(item.label)}</p>
                      <p class="saved-panel-summary-value">${escapeHtml(item.value)}</p>
                      <p class="saved-panel-summary-copy">${escapeHtml(item.copy)}</p>
                    </div>
                  `).join("")}
                </div>
              </div>

              ${localAccountBackupBlock}

              ${alternateVersionsBlock}
            </div>

            <div class="saved-dashboard-side space-y-3">
              <div class="saved-panel-card rounded-[24px] border border-line bg-white px-4 py-4">
              <div class="saved-panel-card-head">
                <div class="saved-panel-card-copy">
                  <p class="text-sm font-semibold text-primary">Trip profile</p>
                  <h4 class="mt-1 font-display text-lg font-bold">${escapeHtml(profileName)}</h4>
                  <p class="mt-2 text-sm text-muted">Basic account-ready details for saving trips, restoring drafts, and making future recommendations feel more personal.</p>
                  ${hbState.profileSaveFeedback ? `<p class="mt-2 text-sm font-semibold text-tertiary">${escapeHtml(hbState.profileSaveFeedback)}</p>` : ""}
                </div>
                <span class="rounded-full bg-blue-soft px-3 py-1 text-xs font-semibold text-secondary">${escapeHtml(accountLabel)}</span>
              </div>
              <div class="mt-4 grid gap-3 sm:grid-cols-3">
                <label class="block">
                  <span class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Name</span>
                  <input id="trip-profile-name-input" class="mt-2 w-full rounded-2xl border border-line bg-surface px-4 py-3 text-sm font-medium text-ink focus:border-secondary focus:ring-secondary" placeholder="Your name" type="text" value="${escapeHtml(profile.displayName || "")}" />
                </label>
                <label class="block">
                  <span class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Email</span>
                  <input id="trip-profile-email-input" class="mt-2 w-full rounded-2xl border border-line bg-surface px-4 py-3 text-sm font-medium text-ink focus:border-secondary focus:ring-secondary" placeholder="you@example.com" type="email" value="${escapeHtml(profile.email || "")}" />
                </label>
                <label class="block">
                  <span class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Home airport</span>
                  <input id="trip-profile-airport-input" class="mt-2 w-full rounded-2xl border border-line bg-surface px-4 py-3 text-sm font-medium text-ink focus:border-secondary focus:ring-secondary" placeholder="DEN, JFK, LAX" type="text" value="${escapeHtml(profile.homeAirport || "")}" />
                </label>
              </div>
              <div class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="saved-panel-summary-grid sm:flex-1">
                  ${tripProfileCards.map((item) => `
                    <div class="saved-panel-summary-card">
                      <p class="saved-panel-summary-label">${escapeHtml(item.label)}</p>
                      <p class="saved-panel-summary-value">${escapeHtml(item.value)}</p>
                      <p class="saved-panel-summary-copy">${escapeHtml(item.copy)}</p>
                    </div>
                  `).join("")}
                </div>
                <button class="rounded-full bg-secondary px-4 py-3 text-sm font-semibold text-white sm:self-start" data-action="save-trip-profile" type="button">
                  Save profile
                </button>
              </div>
              </div>

              ${savedTimelineBlock}

              <div class="saved-panel-card rounded-[24px] border border-line bg-white px-4 py-4">
              <div class="saved-panel-card-head">
                <div class="saved-panel-card-copy">
                  <p class="text-sm font-semibold text-primary">Version you liked</p>
                  <h4 class="mt-1 font-display text-lg font-bold">${savedTripTitle}</h4>
                  <p class="mt-2 text-sm text-muted">${savedTripCopy}</p>
                </div>
                <button class="rounded-full bg-surface-soft px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="${hbState.likedTrip ? "restore-liked" : "open-build"}" type="button">
                  ${hbState.likedTrip ? "Restore this version" : "Start building"}
                </button>
              </div>
              <div class="saved-panel-summary-grid">
                ${restorePointCards.map((item) => `
                  <div class="saved-panel-summary-card">
                    <p class="saved-panel-summary-label">${item.label}</p>
                    <p class="saved-panel-summary-value">${item.value}</p>
                    <p class="saved-panel-summary-copy">${item.copy}</p>
                  </div>
                `).join("")}
              </div>
              </div>

              <div class="saved-panel-card rounded-[24px] border border-line bg-white px-4 py-4">
              <div class="saved-panel-card-head">
                <div class="saved-panel-card-copy">
                  <p class="text-sm font-semibold text-primary">After the trip</p>
                  <h4 class="mt-1 font-display text-lg font-bold">Quick reflection</h4>
                  <p class="mt-2 text-sm text-muted">What felt most like you? What would you change next time? Keep this light and never full of popups.</p>
                </div>
                <button class="rounded-full bg-surface-soft px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" type="button">
                  Add reflection
                </button>
              </div>
              <div class="saved-panel-summary-grid">
                ${reflectionCards.map((item) => `
                  <div class="saved-panel-summary-card">
                    <p class="saved-panel-summary-label">${item.label}</p>
                    <p class="saved-panel-summary-value">${item.value}</p>
                    <p class="saved-panel-summary-copy">${item.copy}</p>
                  </div>
                `).join("")}
              </div>
              </div>
              ${journalBlock}
            </div>
          </div>
        </div>
      `;

      hbRefs.savedPanel.querySelectorAll("[data-action='open-trip']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          renderTrip();
          hbUtils.setActivePanel("trip-panel");
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='open-booking-hub']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          hbState.tripSectionVisibility = {
            ...(hbState.tripSectionVisibility || {}),
            booking: true
          };
          renderTrip();
          hbUtils.setActivePanel("trip-panel");
          window.setTimeout(() => {
            document.getElementById("trip-booking-hub")?.scrollIntoView({ block: "start", behavior: "smooth" });
          }, 120);
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='open-build']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          hbUtils.setActivePanel("build-panel");
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='save-trip-profile']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          persistTripProfile({ feedback: "Profile saved" });
          renderSavedPanel();
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='save-current-draft']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!hbState.currentTrip) {
            hbState.currentTrip = buildGeneratedTrip();
            hbState.liveDraftTrip = cloneData(hbState.currentTrip);
          }
          persistTripDraft({ feedback: "Draft saved" });
          renderSavedPanel();
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='restore-saved-draft']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          restoreSavedDraft();
          hbUtils.setActivePanel("trip-panel");
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='export-local-backup']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          exportLocalAccountBackup();
        };
      });

      bindAccountSyncActions(hbRefs.savedPanel);

      // Trip list: open, rename, duplicate, delete, plan a new trip.
      hbRefs.savedPanel.querySelectorAll("[data-trip-list-action]").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          const { tripListAction: action, tripId } = button.dataset;
          const entry = readTripCollection().trips.find((item) => item.id === tripId);
          if (action === "open") {
            if (openTripFromCollection(tripId)) hbUtils.setActivePanel?.("trip-panel");
            return;
          }
          if (action === "rename" && entry) {
            const title = window.prompt("Rename this trip", entry.title);
            if (title !== null && renameTripInCollection(tripId, title)) hbState.localAccountFeedback = `Renamed to "${title.trim().slice(0, 80)}"`;
          }
          if (action === "duplicate" && entry && duplicateTripInCollection(tripId)) {
            hbState.localAccountFeedback = `Duplicated "${entry.title}"`;
          }
          if (action === "delete" && entry) {
            const synced = Boolean(syncUser() && readSyncBase().trips[tripId]);
            const photoCount = window.HB_TRIP_JOURNAL.photoIds(entry.draft?.appState?.journal).length;
            const photoWarning = photoCount ? `\n\nIts ${photoCount} journal photo${photoCount === 1 ? "" : "s"} will be deleted from this device. Backups don't include photos.` : "";
            const confirmed = window.confirm((synced
              ? `Delete "${entry.title}" from this browser and your account?\n\nIt will also disappear from your other signed-in devices, with its named versions, booking notes and journal. This cannot be undone unless you have an exported backup.`
              : `Delete "${entry.title}" from this browser?\n\nIts named versions, booking notes and journal are deleted too. This cannot be undone unless you have an exported backup.`) + photoWarning);
            if (!confirmed) return;
            deleteTripFromCollection(tripId);
            hbState.localAccountFeedback = `Deleted "${entry.title}"`;
          }
          if (action === "new") {
            startNewTrip();
            hbUtils.setActivePanel?.("build-panel");
            return;
          }
          renderSavedPanel();
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='import-local-backup']").forEach((input) => {
        input.onchange = (event) => {
          const file = event.target?.files?.[0];
          importLocalAccountBackup(file);
          if (event.target) event.target.value = "";
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='restore-liked']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!hbState.likedTrip) return;
          hbState.currentTrip = cloneData(hbState.likedTrip);
          hbState.liveDraftTrip = cloneData(hbState.currentTrip);
          hbState.activeTripSource = {
            type: "live",
            versionId: "",
            name: ""
          };
          hbState.compareVersionId = "";
          renderTrip();
          hbUtils.setActivePanel("trip-panel");
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='restore-live-draft']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          restoreLiveDraft();
          hbUtils.setActivePanel("trip-panel");
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='open-saved-panel-version']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          restoreAlternateVersion(button.dataset.versionId);
          hbUtils.setActivePanel("trip-panel");
        };
      });

      hbRefs.savedPanel.querySelectorAll("[data-action='compare-saved-panel-version']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          hbState.compareVersionId = button.dataset.versionId || "";
          renderTrip();
          hbUtils.setActivePanel("trip-panel");
        };
      });
    }

    // Guide text and trips saved before this wording was fixed can still hold a placeholder area.
    function tidyTripWording(value) {
      if (!value || typeof value !== "object") return;
      Object.keys(value).forEach((key) => {
        const item = value[key];
        if (typeof item !== "string") return tidyTripWording(item);
        const tidied = naturalAreaWording(item);
        if (tidied !== item) value[key] = /^(Your main base in|A nearby area|A flexible day-trip area)\b/.test(item) ? startWithCapital(tidied) : tidied;
      });
    }

    // Stops the plan names ("Breakfast at Café Imperial") get their location from the city's guide places.
    function connectGuideStops() {
      const destination = hbState.appState.destination;
      if (!hbState.currentTrip || isResearchedTrip(hbState.currentTrip)) return 0;
      const guide = window.HB_GUIDE_PLACES?.lookup(destination, () => {
        if (hbState.appState.destination !== destination || !hbState.currentTrip) return;
        // The locations arrived while a new trip was still being built: build it again, grouped by location.
        // A trip already on screen or saved is never rearranged.
        if (hbState.activePanelId === "thinking-panel") {
          hbState.currentTrip = buildGeneratedTrip();
          hbState.liveDraftTrip = cloneData(hbState.currentTrip);
          renderTrip();
          return;
        }
        // Redraw the plan only when a stop gained its pin number.
        if (window.HB_GUIDE_PLACES.connect(hbState.currentTrip, window.HB_GUIDE_PLACES.lookup(destination).places)) renderTrip();
        else renderTripMap();
      });
      return guide?.state === "ready" ? window.HB_GUIDE_PLACES.connect(hbState.currentTrip, guide.places) : 0;
    }

    // Distance from the stop just before, for stops with guide locations. Worked out on every draw, so it stays
    // right when stops are added, removed or reordered. Nothing is claimed across a stop with no location.
    function refreshGuideTravel(trip) {
      if (!trip || isResearchedTrip(trip)) return;
      (trip.days || []).forEach((day) => {
        (day.item?.timeline || []).forEach((step, index, timeline) => {
          const [from, to] = [timeline[index - 1]?.place, step.place];
          if (!window.HB_GUIDE_PLACES?.isGuideStop(step)) return;
          if (from?.snapshot && to?.snapshot) {
            step.travelFromPrevious = describeTravel({ id: from.id, coordinates: from.snapshot }, { id: to.id, coordinates: to.snapshot });
          } else delete step.travelFromPrevious;
        });
      });
    }

    function renderTrip() {
      if (!hbState.currentTrip) {
        hbState.currentTrip = buildGeneratedTrip();
      }
      tidyTripWording(hbState.currentTrip);
      connectGuideStops();
      refreshGuideTravel(hbState.currentTrip);
      refreshJournalView();
      // Once a trip has been built or restored here, every edit re-renders, so this keeps the browser copy current.
      if (hbState.tripAutosaveEnabled) {
        persistTripDraft({ silent: true });
      }
      if (!hbState.tripSectionVisibility) {
        hbState.tripSectionVisibility = {
          guide: true,
          versions: false,
          logistics: false,
          flights: false,
          stay: false,
          booking: false
        };
      }

      if (!hbState.activeTripSource?.type) {
        hbState.activeTripSource = {
          type: "live",
          versionId: "",
          name: ""
        };
      }
      if (hbState.activeTripSource.type === "live" && !hbState.liveDraftTrip) {
        hbState.liveDraftTrip = cloneData(hbState.currentTrip);
      }

      document.getElementById("trip-title").textContent = humanizeTripCopy(hbState.currentTrip.title);
      document.getElementById("trip-summary").textContent = humanizeTripCopy(hbState.currentTrip.summary);
      document.getElementById("trip-reasoning").textContent = humanizeTripCopy(hbState.currentTrip.reasoning);
      renderTripTravelAlert();
      const tripQuickFacts = document.getElementById("trip-quick-facts");
      const tripQuickFactsMore = document.getElementById("trip-quick-facts-more");
      const tripQuickFactsToggle = document.getElementById("trip-quick-facts-toggle");
      const tripGuideSource = document.getElementById("trip-guide-source");
      const tripHeroKicker = document.getElementById("trip-hero-kicker");
      if (tripQuickFacts) {
        const quickFacts = buildTripQuickFacts();
        const primaryFacts = quickFacts.filter((item, index) => item.featured || index < 3);
        const secondaryFacts = quickFacts.filter((item, index) => !item.featured && index >= 3);
        const renderFactCard = (item) => `
          <div class="${item.featured ? "sm:col-span-2 xl:col-span-3 rounded-[22px] border border-warm-line bg-warm px-4 py-4 shadow-card" : "rounded-[18px] border border-line bg-surface-soft px-4 py-4"}">
            <div class="flex items-start justify-between gap-3">
              <div>
                <p class="text-xs font-semibold uppercase tracking-[0.14em] ${item.featured ? "text-primary" : "text-muted"}">${escapeTripText(item.label)}</p>
                <p class="mt-2 font-display ${item.featured ? "text-[1.35rem]" : "text-lg"} font-bold leading-tight text-ink">${escapeTripText(item.value)}</p>
                <p class="trip-quick-fact-detail mt-2 text-sm leading-6 text-muted">${escapeTripText(item.detail)}</p>
              </div>
              ${item.badge ? `<span class="rounded-full bg-white px-3 py-1 text-xs font-semibold text-secondary ring-1 ring-line">${escapeTripText(item.badge)}</span>` : ""}
            </div>
            ${item.metaChips?.length ? `
              <div class="mt-3 flex flex-wrap gap-2">
                ${item.metaChips.map((chip) => `<span class="rounded-full bg-white px-3 py-2 text-xs font-semibold text-secondary ring-1 ring-line">${escapeTripText(chip)}</span>`).join("")}
              </div>
            ` : ""}
          </div>
        `;
        tripQuickFacts.innerHTML = primaryFacts.map(renderFactCard).join("");
        if (tripQuickFactsMore) {
          if (secondaryFacts.length) {
            tripQuickFactsMore.innerHTML = secondaryFacts.map(renderFactCard).join("");
            tripQuickFactsMore.hidden = !hbState.tripFactsExpanded;
          } else {
            tripQuickFactsMore.innerHTML = "";
            tripQuickFactsMore.hidden = true;
          }
        }
        if (tripQuickFactsToggle) {
          if (secondaryFacts.length) {
            tripQuickFactsToggle.hidden = false;
            tripQuickFactsToggle.innerHTML = `
              <span>${hbState.tripFactsExpanded ? "Show fewer details" : "More trip details"}</span>
              <span class="material-symbols-outlined" aria-hidden="true">${hbState.tripFactsExpanded ? "remove" : "add"}</span>
            `;
            tripQuickFactsToggle.setAttribute("aria-expanded", hbState.tripFactsExpanded ? "true" : "false");
          } else {
            tripQuickFactsToggle.hidden = true;
            tripQuickFactsToggle.innerHTML = "";
          }
        }
      }
      if (tripGuideSource) {
        const context = hbState.guidePlanContext || {};
        if (context.sourceType) {
          const chips = context.sourceType === "city"
            ? [`Started from ${context.sourceName}`, `Lead area: ${context.suggestedBase}`]
            : [`Started from ${context.sourceName}`, `Likely starting city: ${context.suggestedBase}`];
          tripGuideSource.innerHTML = chips.map((item) => `
            <span class="rounded-full bg-surface-soft px-3 py-2 text-sm font-medium text-ink ring-1 ring-line">${escapeTripText(item)}</span>
          `).join("");
          tripGuideSource.classList.remove("hidden");
        } else if (getDestinationGuideEntry()) {
          const guide = getDestinationGuideEntry();
          const chips = [`Using ${guide.title} city guide`, `Guide priorities: ${guide.highlights.slice(0, 2).join(" + ")}`];
          tripGuideSource.innerHTML = chips.map((item) => `
            <span class="rounded-full bg-surface-soft px-3 py-2 text-sm font-medium text-ink ring-1 ring-line">${escapeTripText(item)}</span>
          `).join("");
          tripGuideSource.classList.remove("hidden");
        } else {
          tripGuideSource.classList.add("hidden");
          tripGuideSource.innerHTML = "";
        }
      }
      renderTripDraftStatus();
      renderTripChangeSummary();
      renderTripHandoffPanel();
      hbUtils.renderDestinationHero("trip");
      if (tripHeroKicker) {
        tripHeroKicker.textContent = hbState.guidePlanContext?.sourceType ? "From the destination guide" : "Destination preview";
      }
      document.getElementById("signature-title").textContent = humanizeTripCopy(hbState.currentTrip.signature?.title || "");
      document.getElementById("signature-reason").textContent = humanizeTripCopy(hbState.currentTrip.signature?.reason || "");
      hbState.currentTrip.flightCard = buildFlightCard();
      hbState.currentTrip.stayCard = buildStayCard(getCityName());
      document.getElementById("flight-title").textContent = humanizeTripCopy(hbState.currentTrip.flightCard.title);
      document.getElementById("flight-copy").textContent = humanizeTripCopy(hbState.currentTrip.flightCard.copy);
      document.getElementById("stay-title").textContent = humanizeTripCopy(hbState.currentTrip.stayCard.title);
      document.getElementById("stay-copy").textContent = humanizeTripCopy(hbState.currentTrip.stayCard.copy);
      const flightMeta = document.getElementById("flight-meta");
      if (flightMeta) {
        flightMeta.innerHTML = (hbState.currentTrip.flightCard.meta || []).map((item) => `
          <div class="trip-support-meta-card">
            <p class="trip-support-meta-label">${escapeTripText(item.label)}</p>
            <p class="trip-support-meta-value">${escapeTripText(item.value)}</p>
            <p class="trip-support-meta-copy">${escapeTripText(item.copy)}</p>
          </div>
        `).join("");
      }
      const flightChips = document.getElementById("flight-chips");
      if (flightChips) {
        flightChips.innerHTML = (hbState.currentTrip.flightCard.chips || []).map((chip) => `
          <span class="rounded-full bg-white px-3 py-2 text-xs font-semibold text-secondary ring-1 ring-line">${escapeTripText(chip)}</span>
        `).join("");
      }
      const stayMeta = document.getElementById("stay-meta");
      if (stayMeta) {
        stayMeta.innerHTML = (hbState.currentTrip.stayCard.meta || []).map((item) => `
          <div class="trip-support-meta-card">
            <p class="trip-support-meta-label">${escapeTripText(item.label)}</p>
            <p class="trip-support-meta-value">${escapeTripText(item.value)}</p>
            <p class="trip-support-meta-copy">${escapeTripText(item.copy)}</p>
          </div>
        `).join("");
      }
      const stayTradeoffs = document.getElementById("stay-tradeoffs");
      if (stayTradeoffs) {
        stayTradeoffs.innerHTML = (hbState.currentTrip.stayCard.tradeoffs || []).map((chip) => `
          <span class="rounded-full bg-white px-3 py-2 text-xs font-semibold text-secondary ring-1 ring-line">${escapeTripText(chip)}</span>
        `).join("");
      }
      const stayRecommendations = document.getElementById("stay-recommendations");
      if (stayRecommendations) {
        stayRecommendations.innerHTML = (hbState.currentTrip.stayCard.recommendations || []).map((item) => `
          <div class="rounded-[18px] border border-line bg-white px-4 py-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <p class="text-xs font-semibold uppercase tracking-[0.14em] text-primary">${escapeTripText(item.label)}</p>
                <p class="mt-2 font-display text-lg font-bold text-ink">${escapeTripText(item.area)}</p>
                <p class="mt-2 text-sm leading-6 text-muted">${escapeTripText(item.copy)}</p>
              </div>
              <span class="rounded-full bg-surface-soft px-3 py-1 text-xs font-semibold text-secondary">Stay fit</span>
            </div>
          </div>
        `).join("");
      }
      hbUtils.renderCountryGuide("trip");
      renderTripDestinationDepth();
      const flightGoogleLink = document.getElementById("flight-google-link");
      const stayGoogleLink = document.getElementById("stay-google-link");
      const stayGoogleFrame = document.getElementById("stay-google-frame");
      if (flightGoogleLink) {
        flightGoogleLink.href = buildGoogleFlightsUrl();
      }
      if (stayGoogleLink) {
        stayGoogleLink.href = buildGoogleHotelsUrl(getCityName(), hbState.appState.hotelArea || hbState.currentTrip.days?.[0]?.area || "");
      }
      if (stayGoogleFrame) {
        const stayQuery = hbState.appState.hotelName
          ? `${hbState.appState.hotelName}, ${hbState.appState.destination}`
          : `${hbState.appState.hotelArea || hbState.currentTrip.days?.[0]?.area || getCityName()} hotels, ${hbState.appState.destination}`;
        stayGoogleFrame.src = buildGoogleMapEmbedUrl(stayQuery);
      }
      renderBookingHub();
      syncTripLogisticsInputs();
      renderTripJournalPanel();
      syncTripSection("guide", { fallback: true });
      syncTripSection("versions");
      syncTripSection("logistics");
      syncTripSection("flights");
      syncTripSection("stay");
      syncTripSection("booking");

      const likedBanner = hbState.likedTrip
        ? `
          <div class="mt-4 rounded-[22px] border border-line bg-surface-soft px-4 py-4">
            <div class="flex items-center justify-between gap-3">
              <div>
                <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Saved version</p>
                <p class="mt-1 text-sm text-ink">You marked a version you liked. You can restore it anytime if this draft drifts too far.</p>
              </div>
              <button class="rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="restore-liked" type="button">
                Restore this version
              </button>
            </div>
          </div>
        `
        : `
          <div class="mt-4 flex justify-end">
            <button class="rounded-full bg-surface-soft px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="save-liked" type="button">
              This looks good
            </button>
          </div>
        `;

      const existingBanner = document.getElementById("liked-banner-slot");
      if (existingBanner) existingBanner.remove();
      document.getElementById("signature-reason").closest(".mt-5").insertAdjacentHTML("afterend", `<div id="liked-banner-slot">${likedBanner}</div>`);

      const alternateVersionsList = document.getElementById("alternate-versions-list");
      const alternateCompareSlot = document.getElementById("alternate-compare-slot");
      const alternateVersionHelper = document.getElementById("alternate-version-helper");
      const alternateVersionSuggestions = document.getElementById("alternate-version-suggestions");
      const alternateVersionFeedback = document.getElementById("alternate-version-feedback");
      const alternateVersionSaveButton = document.getElementById("alternate-version-save-button");
      const unsavedArrangementCue = document.getElementById("unsaved-arrangement-cue");
      const tripViewSourceSlot = document.getElementById("trip-view-source");
      const compareVersion = hbState.alternateTrips.find((item) => item.id === hbState.compareVersionId);
      const compareSubject = hbState.activeTripSource?.type === "saved"
        && hbState.compareVersionId
        && hbState.compareVersionId === hbState.activeTripSource.versionId
        && hbState.liveDraftTrip
        ? {
            id: "live-draft",
            name: "Live draft",
            trip: hbState.liveDraftTrip,
            sourceType: "live"
          }
        : compareVersion
          ? {
              ...compareVersion,
              sourceType: "saved"
            }
          : null;
      const dayMovementDiff = compareSubject ? buildDayMovementDiff(hbState.currentTrip, compareSubject.trip) : [];

      if (tripViewSourceSlot) {
        if (hbState.activeTripSource?.type === "saved") {
          tripViewSourceSlot.classList.remove("hidden");
          tripViewSourceSlot.innerHTML = `
            <div class="version-card is-restore">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <p class="text-xs font-semibold uppercase tracking-[0.14em] text-primary">Viewing saved trip version</p>
                  <div class="mt-2 flex flex-wrap items-center gap-2">
                    <p class="font-display text-lg font-bold">${hbState.activeTripSource.name || "Saved version"}</p>
                    <span class="version-status-chip is-viewing">Viewing saved trip version</span>
                  </div>
                  <p class="mt-2 text-sm leading-6 text-muted">You are looking at a saved trip version right now. Return to the live draft anytime, or compare it with this version before deciding what to keep.</p>
                </div>
                <div class="flex flex-wrap gap-2">
                  <button class="version-action is-viewing rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="restore-live-draft" type="button">Return to live draft</button>
                  <button class="version-action is-compare rounded-full bg-surface-soft px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="compare-active-saved-version" data-version-id="${hbState.activeTripSource.versionId || ""}" type="button">Compare with live draft</button>
                </div>
              </div>
            </div>
          `;
        } else {
          tripViewSourceSlot.classList.add("hidden");
          tripViewSourceSlot.innerHTML = "";
        }
      }

      if (alternateVersionHelper) {
        alternateVersionHelper.textContent = hbState.alternateTrips.length
          ? "Save a new version whenever your edits start heading in a different direction you may want to revisit."
          : "If this version feels worth keeping, give it a clear name so you can compare it with the live draft later.";
      }

      if (alternateVersionSuggestions) {
        alternateVersionSuggestions.innerHTML = buildSuggestedVersionNames().map((suggestion) => `
          <button class="save-version-suggestion" data-action="fill-alternate-version-name" data-version-name="${suggestion}" type="button">
            ${suggestion}
          </button>
        `).join("");
      }

      if (alternateVersionFeedback) {
        const feedback = hbState.alternateVersionFeedback;
        if (feedback?.id) {
          alternateVersionFeedback.classList.remove("hidden");
          alternateVersionFeedback.innerHTML = `
            <div class="save-version-feedback">
              <p class="save-version-feedback-title">Saved as "${feedback.name}"</p>
              <p class="save-version-feedback-copy">This version was saved ${feedback.savedAt}. You can view it now or compare it with the live draft below.</p>
              ${feedback.fromUnsavedEdits ? `<p class="save-version-feedback-copy">Saved from recent edits, so this reordered version is now kept on its own.</p>` : ""}
              <div class="save-version-feedback-actions">
                <button class="version-action is-neutral rounded-full bg-surface-soft px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="open-just-saved-version" data-version-id="${feedback.id}" type="button">
                  View saved version
                </button>
                <button class="version-action is-compare rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="compare-just-saved-version" data-version-id="${feedback.id}" type="button">
                  Compare now
                </button>
              </div>
              <p class="save-version-feedback-hint">Esc to dismiss</p>
            </div>
          `;
        } else {
          alternateVersionFeedback.classList.add("hidden");
          alternateVersionFeedback.innerHTML = "";
        }
      }

      if (alternateVersionSaveButton) {
        alternateVersionSaveButton.textContent = hbState.alternateTrips.length ? "Save another version" : "Save this version";
        alternateVersionSaveButton.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          saveAlternateVersion(hbRefs.formBindings.alternateVersionName?.value || "");
        };
      }

      if (hbRefs.formBindings.alternateVersionName) {
        hbRefs.formBindings.alternateVersionName.onkeydown = (event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          saveAlternateVersion(hbRefs.formBindings.alternateVersionName?.value || "");
        };
      }

      if (unsavedArrangementCue) {
        if (hbState.unsavedArrangement?.dirty) {
          unsavedArrangementCue.classList.remove("hidden");
          unsavedArrangementCue.innerHTML = `
            <div class="unsaved-arrangement-cue">
              <p class="unsaved-arrangement-title">Unsaved trip edits</p>
              <p class="unsaved-arrangement-copy">${hbState.unsavedArrangement.message || "You changed the itinerary order. Save this version if you may want to compare it later."}</p>
            </div>
          `;
        } else {
          unsavedArrangementCue.classList.add("hidden");
          unsavedArrangementCue.innerHTML = "";
        }
      }

      if (alternateCompareSlot) {
        if (compareSubject) {
          alternateCompareSlot.classList.remove("hidden");
          const currentSourceLabel = getActiveTripLabel();
          const currentSourceChip = hbState.activeTripSource?.type === "saved" ? "Viewing saved trip version" : "Live draft";
          const compareContextLine = `Current: ${currentSourceLabel} • Compared: ${compareSubject.name}`;
          const movedCount = dayMovementDiff.filter((item) => item.moved).length;
          const stayedCount = dayMovementDiff.length - movedCount;
          alternateCompareSlot.innerHTML = `
            <div class="compare-shell">
              <div class="compare-shell-header">
                <div>
                  <p class="compare-shell-kicker">Version comparison</p>
                  <h5 class="compare-shell-title">Compare trip versions</h5>
                  <p class="compare-shell-context">${compareContextLine}</p>
                  <p class="compare-shell-intro">Look at both versions side by side, then decide whether the live draft still feels best or whether the saved version fits this trip better.</p>
                </div>
                <div class="compare-shell-actions">
                  ${hbState.activeTripSource?.type === "saved" ? `<button class="version-action is-viewing rounded-full bg-surface-soft px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="restore-live-draft" type="button">Return to live draft</button>` : ""}
                  <button class="version-action is-neutral rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="clear-alternate-compare" type="button">Close</button>
                </div>
              </div>
              <div class="compare-shell-section">
                <div class="compare-shell-section-head">
                  <div>
                    <p class="compare-shell-section-kicker">Sides</p>
                    <p class="compare-shell-section-copy">Start here for a quick read on which version you are editing and which one you are using for comparison.</p>
                  </div>
                </div>
                <div class="compare-shell-summary sm:grid-cols-2">
                  <div class="compare-shell-summary-card">
                    <p class="compare-shell-summary-label">Current trip version</p>
                    <p class="compare-shell-summary-value">${currentSourceLabel}</p>
                    <p class="compare-shell-summary-copy">This is the version you are actively looking at right now.</p>
                  </div>
                  <div class="compare-shell-summary-card">
                    <p class="compare-shell-summary-label">Version to compare</p>
                    <p class="compare-shell-summary-value">${compareSubject.name}</p>
                    <p class="compare-shell-summary-copy">Use this side as the reference point before you decide which direction feels better.</p>
                  </div>
                </div>
              </div>
              <div class="compare-shell-section">
                <div class="compare-shell-section-head">
                  <div>
                    <p class="compare-shell-section-kicker">Trip summaries</p>
                    <p class="compare-shell-section-copy">These summaries give you the overall feel of each version before you get into day-by-day changes.</p>
                  </div>
                </div>
                <div class="grid gap-3 sm:grid-cols-2">
                <div class="compare-column version-card is-current">
                  <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Current trip version</p>
                  <div class="mt-2 flex flex-wrap items-center gap-2">
                    <p class="font-display text-lg font-bold">${hbState.currentTrip.title}</p>
                    <span class="version-status-chip ${hbState.activeTripSource?.type === "saved" ? "is-viewing" : "is-active"}">${currentSourceChip}</span>
                  </div>
                  <p class="mt-2 text-sm leading-6 text-muted">${escapeTripText(getTripArrangementSummary(hbState.currentTrip))}</p>
                  <p class="mt-2 text-sm leading-6 text-muted"><span class="font-semibold text-ink">Changes:</span> ${escapeHtml(getTripChangeSummary(hbState.currentTrip, "No day feedback yet."))}</p>
                </div>
                <div class="compare-column version-card is-compare-active">
                  <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Version to compare</p>
                  <div class="mt-2 flex flex-wrap items-center gap-2">
                    <p class="font-display text-lg font-bold">${compareSubject.trip.title}</p>
                    <span class="version-status-chip ${compareSubject.sourceType === "live" ? "is-active" : "is-soft"}">${compareSubject.sourceType === "live" ? "Live draft" : "Saved version"}</span>
                  </div>
                  <p class="mt-2 text-sm leading-6 text-muted">${escapeTripText(getTripArrangementSummary(compareSubject.trip))}</p>
                  <p class="mt-2 text-sm leading-6 text-muted"><span class="font-semibold text-ink">Changes:</span> ${escapeHtml(getTripChangeSummary(compareSubject.trip, "No day feedback saved with this version."))}</p>
                </div>
              </div>
              </div>
              <div class="compare-shell-section">
                <div class="compare-shell-section-head">
                  <div>
                    <p class="compare-shell-section-kicker">What changed</p>
                    <p class="compare-shell-section-copy">Use this to spot whether the trip stayed mostly intact or whether the day order changed in a more noticeable way.</p>
                  </div>
                  <div class="flex flex-wrap gap-2">
                    <span class="rounded-full bg-warm px-3 py-1 text-xs font-semibold text-primary">Moved</span>
                    <span class="rounded-full bg-teal-soft px-3 py-1 text-xs font-semibold text-tertiary">Stayed</span>
                  </div>
                </div>
                <div class="compare-movement-summary">
                  <span class="compare-movement-pill is-moved">${movedCount} ${movedCount === 1 ? "day moved" : "days moved"}</span>
                  <span class="compare-movement-pill is-stayed">${stayedCount} ${stayedCount === 1 ? "day stayed put" : "days stayed put"}</span>
                </div>
                <div class="movement-card-grid">
                  ${dayMovementDiff.map((item) => `
                    <div class="movement-card ${item.moved ? "is-moved" : "is-stayed"}">
                      <div class="flex items-start justify-between gap-3">
                        <div>
                          <p class="font-display text-lg font-bold text-ink">${item.currentLabel}</p>
                          <p class="mt-1 text-sm leading-6 text-muted">${item.currentArea}</p>
                          <p class="mt-2 text-sm font-semibold ${item.moved ? "text-primary" : "text-tertiary"}">${getMovementSummary(item)}</p>
                        </div>
                        <span class="version-status-chip ${item.moved ? "is-soft" : "is-stable"} ring-1 ring-line">
                          ${item.moved ? "Moved" : "Stayed"}
                        </span>
                      </div>
                      <div class="mt-3 grid gap-2 sm:grid-cols-2">
                        <div class="movement-card-slot">
                          <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Current trip version</p>
                          <p class="mt-2 text-sm font-semibold text-ink">Position ${item.currentIndex + 1}</p>
                          <p class="mt-1 text-sm leading-6 text-muted">${item.currentLabel} • ${item.currentArea}</p>
                        </div>
                        <div class="movement-card-slot">
                          <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">${compareSubject.name}</p>
                          <p class="mt-2 text-sm font-semibold text-ink">${typeof item.compareIndex === "number" ? `Position ${item.compareIndex + 1}` : "Not in saved version"}</p>
                          <p class="mt-1 text-sm leading-6 text-muted">${item.compareLabel} • ${item.compareArea}</p>
                        </div>
                      </div>
                    </div>
                  `).join("")}
                </div>
              </div>
            </div>
          `;
        } else {
          alternateCompareSlot.classList.add("hidden");
          alternateCompareSlot.innerHTML = "";
        }
      }

      if (alternateVersionsList) {
        alternateVersionsList.innerHTML = hbState.alternateTrips.length
          ? hbState.alternateTrips.map((version) => `
              <div class="version-card ${hbState.compareVersionId === version.id ? "is-compare-active" : ""} ${hbState.alternateVersionFeedback?.id === version.id ? "is-just-saved" : ""}">
                <div class="flex items-start justify-between gap-3">
                  <div>
                    <div class="flex flex-wrap items-center gap-2">
                      <p class="font-display text-lg font-bold">${version.name}</p>
                      ${hbState.activeTripSource?.type === "saved" && hbState.activeTripSource.versionId === version.id
                        ? `<span class="version-status-chip is-viewing">Viewing now</span>`
                        : hbState.compareVersionId === version.id
                          ? `<span class="version-status-chip is-compare">Compare active</span>`
                          : `<span class="version-status-chip is-soft">Saved trip version</span>`}
                    </div>
                    <p class="version-card-meta mt-1">Saved ${version.savedAt}</p>
                    <p class="mt-3 text-xs font-semibold uppercase tracking-[0.14em] text-muted">Arrangement summary</p>
                    <p class="mt-2 text-sm leading-6 text-muted">${escapeTripText(getTripArrangementSummary(version.trip))}</p>
                    <p class="mt-2 text-sm leading-6 text-muted"><span class="font-semibold text-ink">Changes:</span> ${escapeHtml(version.changeSummary || getTripChangeSummary(version.trip, "No day feedback saved with this version."))}</p>
                    <p class="version-card-action-help">${hbState.activeTripSource?.type === "saved" && hbState.activeTripSource.versionId === version.id ? "You are viewing this saved trip version right now. Return to the live draft to keep shaping the plan, or compare it before deciding what to keep." : "View opens this saved trip version. Compare keeps your current side visible and shows the differences."}</p>
                  </div>
                  <div class="version-card-actions-shell">
                    <p class="version-card-actions-label">${hbState.activeTripSource?.type === "saved" && hbState.activeTripSource.versionId === version.id ? "Viewing now" : hbState.compareVersionId === version.id ? "Compare active" : "Choose an action"}</p>
                    <div class="version-card-actions">
                      <button class="version-action ${hbState.activeTripSource?.type === "saved" && hbState.activeTripSource.versionId === version.id ? "is-viewing" : "is-neutral"} rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="${hbState.activeTripSource?.type === "saved" && hbState.activeTripSource.versionId === version.id ? "restore-live-draft" : "open-trip-panel-version"}" data-version-id="${version.id}" type="button">${hbState.activeTripSource?.type === "saved" && hbState.activeTripSource.versionId === version.id ? "Return to live draft" : "View version"}</button>
                      <button class="version-action is-compare rounded-full px-4 py-2 text-sm font-semibold ring-1 ${hbState.compareVersionId === version.id ? "is-active bg-surface-soft text-secondary ring-line" : "bg-surface-soft text-secondary ring-line"}" data-action="compare-trip-panel-version" data-version-id="${version.id}" type="button">${hbState.compareVersionId === version.id ? "Compare active" : hbState.activeTripSource?.type === "saved" && hbState.activeTripSource.versionId === version.id ? "Compare with live draft" : "Compare with current trip"}</button>
                    </div>
                  </div>
                </div>
              </div>
            `).join("")
          : `
            <div class="alternate-empty-state">
              <p class="alternate-empty-title">No saved trip versions yet</p>
              <p class="alternate-empty-copy">Save a named version here first, then each card below will let you either <span class="font-semibold text-ink">view it</span> or <span class="font-semibold text-ink">compare it</span> against the live draft.</p>
            </div>
          `;
      }

      document.querySelectorAll("[data-action='open-just-saved-version']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          const versionId = button.dataset.versionId || hbState.alternateVersionFeedback?.id || "";
          if (!versionId) return;
          clearAlternateVersionFeedback();
          restoreAlternateVersion(versionId);
        };
      });

      document.querySelectorAll("[data-action='compare-just-saved-version']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          clearAlternateVersionFeedback();
          compareAlternateVersion(button.dataset.versionId || hbState.alternateVersionFeedback?.id || "", { preferLiveDraft: true });
        };
      });

      document.querySelectorAll("[data-action='open-trip-panel-version']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          restoreAlternateVersion(button.dataset.versionId);
        };
      });

      document.querySelectorAll("[data-action='compare-trip-panel-version']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          compareAlternateVersion(button.dataset.versionId || "");
        };
      });

      document.querySelectorAll("[data-action='compare-active-saved-version']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (hbState.activeTripSource?.versionId) {
            compareAlternateVersion(hbState.activeTripSource.versionId, { preferLiveDraft: true });
          }
        };
      });

      document.querySelectorAll("[data-action='restore-live-draft']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          restoreLiveDraft();
        };
      });

      document.querySelectorAll("[data-action='clear-alternate-compare']").forEach((button) => {
        button.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          hbState.compareVersionId = "";
          renderTrip();
        };
      });

      hbState.currentTrip.days.forEach((day, index) => {
        if (typeof day.expanded !== "boolean") {
          day.expanded = index === 0;
        }
      });

      const pinByStep = new Map((window.HB_TRIP_MAP?.collectStops(hbState.currentTrip) || []).map((stop) => [`${stop.dayId}|${stop.stepIndex}`, stop]));
      const renderPinNumber = (dayId, stepIndex) => {
        const stop = pinByStep.get(`${dayId}|${stepIndex}`);
        return stop ? `<span class="route-pin-number" style="--pin-color: ${stop.color}" title="Stop ${stop.number} on the map">${stop.number}</span>` : "";
      };
      document.getElementById("trip-days").innerHTML = hbState.currentTrip.days.map((day, index) => `
        <article class="trip-day-card trip-day-shell rounded-[26px] border p-4 shadow-card border-line" data-day-id="${day.id}" draggable="true" tabindex="0" role="button" aria-label="Focus ${day.dayLabel} on the trip map">
          <div class="trip-day-header">
            <div class="trip-day-header-copy">
              <p class="trip-day-kicker">${day.dayLabel} • ${day.date}</p>
              <h4 class="trip-day-title mt-1 font-display text-xl font-bold">${escapeTripText(day.title)}</h4>
              <div class="trip-day-stats mt-3">
                <div class="trip-day-stat-pill">
                  <span class="trip-day-stat-label">Starts</span>
                  <span class="trip-day-stat-value">${day.item.timeline?.[0]?.time || "Flexible"}</span>
                </div>
                <div class="trip-day-stat-pill">
                  <span class="trip-day-stat-label">Ends</span>
                  <span class="trip-day-stat-value">${day.item.timeline?.[day.item.timeline.length - 1]?.time || "Open"}</span>
                </div>
                <div class="trip-day-stat-pill">
                  <span class="trip-day-stat-label">Stops</span>
                  <span class="trip-day-stat-value">${day.item.timeline?.length || 0}</span>
                </div>
              </div>
            </div>
            <div class="trip-day-header-actions">
              <span class="trip-day-chip trip-day-chip--ghost">Move day</span>
              <span class="trip-day-chip trip-day-chip--pace ${index === 2 ? "is-warm" : "is-cool"}">${day.pace}</span>
              <button class="trip-day-open-button rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="toggle-day" data-day-id="${day.id}" type="button">
                ${day.expanded ? "Close day" : "Open day"}
              </button>
            </div>
          </div>

          <div class="trip-day-facts mt-4 grid grid-cols-2 gap-3 text-sm lg:grid-cols-2">
            <div class="trip-day-fact-card trip-day-fact-card--area rounded-2xl bg-surface-soft px-3 py-3">
              <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Area</p>
              <p class="mt-2 font-medium">${escapeTripText(startWithCapital(day.area))}</p>
            </div>
            <div class="trip-day-fact-card trip-day-fact-card--highlight rounded-2xl bg-surface-soft px-3 py-3">
              <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Main highlight</p>
              <p class="mt-2 font-medium">${escapeTripText(day.highlight)}</p>
            </div>
          </div>

          ${buildDayConfidenceSignals(day).length ? `
          <div class="trip-day-confidence mt-3">
            <p class="trip-day-confidence-label">At a glance</p>
            <div class="trip-day-confidence-list">
              ${buildDayConfidenceSignals(day).map((signal) => `
                <span>${escapeHtml(signal)}</span>
              `).join("")}
            </div>
          </div>
          ` : ""}

          <div class="trip-day-section trip-day-section--summary mt-4">
            ${day.item.removed ? `
              <div class="flex items-center justify-between gap-3">
                <div>
                  <p class="trip-day-section-label">Summary</p>
                  <p class="text-sm font-semibold text-ink">This stop was removed</p>
                  <p class="mt-2 text-sm leading-6 text-muted">You can keep the day lighter, or restore it if you want it back.</p>
                </div>
                <button class="rounded-full bg-surface-soft px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="undo-item" data-day-id="${day.id}" type="button">
                  Undo
                </button>
              </div>
            ` : `
              <div class="trip-day-route-note">
                <span class="material-symbols-outlined" aria-hidden="true">route</span>
                <p>${escapeTripText(buildDayOrderNote(day, index, hbState.currentTrip.days.length))}</p>
              </div>
              ${renderDayProtectedAnchorStrip(day, index, hbState.currentTrip.days.length)}
              ${!day.expanded ? `
                <div class="trip-day-preview-strip mt-4">
                  ${day.item.timeline.slice(0, 2).map((step) => `
                    <div class="trip-day-preview-item">
                      <span class="trip-day-preview-time">${step.time}</span>
                      <span class="trip-day-preview-title">${escapeTripText(step.title)}</span>
                    </div>
                  `).join("")}
                  ${day.item.timeline.length > 2 ? `
                    <div class="trip-day-preview-more">
                      +${day.item.timeline.length - 2} more stop${day.item.timeline.length - 2 === 1 ? "" : "s"}
                    </div>
                  ` : ""}
                </div>
              ` : ""}
              ${day.expanded ? `
                <div class="trip-day-section trip-day-section--schedule mt-4">
                  <div class="trip-day-schedule-head">
                    <div>
                      <p class="trip-day-section-label">Schedule</p>
                      <p class="trip-day-schedule-copy mt-1 text-sm leading-6 text-muted">Here is the day's flow, with timing you can still adjust.</p>
                    </div>
                    <span class="rounded-full bg-white px-3 py-1 text-xs font-semibold text-secondary ring-1 ring-line">Editable</span>
                  </div>
                  <div class="mt-4 space-y-4">
                    ${day.item.timeline.map((step, stepIndex) => `
                      <div class="timeline-step grid grid-cols-1 gap-3 rounded-[18px] px-2 py-2 transition sm:grid-cols-[118px_1fr] lg:grid-cols-[128px_1fr] sm:gap-4 hover:bg-white/70" data-day-id="${day.id}" data-step-index="${stepIndex}" draggable="true" tabindex="0" role="button" aria-label="Focus ${escapeHtml(step.title)} on the trip map">
                        <div class="timeline-step-rail">
                          <div class="timeline-time-chip">
                            <div class="timeline-time">${step.time}</div>
                          </div>
                          <div class="timeline-step-kind ${getTimelineStepVisual(step).accent}">
                            <span class="material-symbols-outlined text-[1rem]" aria-hidden="true">${getTimelineStepVisual(step).icon}</span>
                            <span>${getTimelineStepVisual(step).label}</span>
                          </div>
                        </div>
                        <div class="timeline-step-shell">
                          <div class="trip-day-step-head">
                            <div class="timeline-step-copy-block">
                              <p class="timeline-title">${renderPinNumber(day.id, stepIndex)}${escapeTripText(step.title)}</p>
                              <p class="timeline-copy timeline-step-copy mt-2">${escapeTripText(step.copy)}</p>
                              ${renderStepPlaceFacts(step, getTripDayIsoDate(index))}
                              ${renderTimelineAnchorBadges(step, day, index, hbState.currentTrip.days.length, stepIndex)}
                              ${renderStopJournal(day, stepIndex)}
                            </div>
                            <div class="trip-day-step-actions">
                              <button class="timeline-map-button rounded-full bg-white px-3 py-1 text-xs font-semibold text-secondary ring-1 ring-line" data-action="focus-trip-step" data-day-id="${day.id}" data-step-index="${stepIndex}" type="button">
                                Show on map
                              </button>
                              <div class="timeline-step-order-toggle" role="group" aria-label="Adjust timing order">
                                <button class="timeline-step-order-button" data-action="move-timeline-step" data-day-id="${day.id}" data-step-index="${stepIndex}" data-direction="-1" ${stepIndex === 0 ? "disabled" : ""} type="button">
                                  Earlier
                                </button>
                                <button class="timeline-step-order-button" data-action="move-timeline-step" data-day-id="${day.id}" data-step-index="${stepIndex}" data-direction="1" ${stepIndex === day.item.timeline.length - 1 ? "disabled" : ""} type="button">
                                  Later
                                </button>
                              </div>
                              ${window.HB_GUIDE_PLACES?.isGuideStop(step) ? `
                                <button class="timeline-remove-stop" data-action="remove-guide-stop" data-day-id="${day.id}" data-step-index="${stepIndex}" aria-label="Remove ${escapeHtml(step.title)} from ${day.dayLabel}" type="button">Remove</button>
                              ` : ""}
                            </div>
                          </div>
                        </div>
                      </div>
                    `).join("")}
                  </div>
                </div>
              ` : ""}
              ${renderDayJournal(day)}
              <details class="trip-day-more mt-4" data-day-id="${day.id}" ${hbState.openDayDetails?.has(day.id) ? "open" : ""}>
                <summary class="trip-day-more-summary">More about this day</summary>
                <div class="trip-day-more-body">
                  <div class="trip-day-summary-grid">
                    <div class="trip-day-summary-card trip-day-summary-card--plan">
                      <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Plan</p>
                      <p class="trip-day-overview-copy mt-2">${escapeTripText(day.item.body)}</p>
                    </div>
                    <div class="trip-day-summary-card trip-day-summary-card--fit">
                      <p class="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Why it fits</p>
                      <p class="trip-day-overview-copy mt-2">${escapeTripText(day.rationale)} ${escapeTripText(day.item.fit)}</p>
                    </div>
                  </div>
                  ${renderDayGuideMustHaveCards(day, index, hbState.currentTrip.days.length)}
                  <div class="trip-day-planner-notes mt-3">
                    ${buildDayPlanningNotes(day, index, hbState.currentTrip.days.length)
                      .filter((note) => note.icon !== "route" && note.icon !== "push_pin")
                      .concat([{ icon: "info", label: "Good to know", copy: day.weather }])
                      .filter((note) => note.copy)
                      .map((note) => `
                      <div class="trip-day-note-card">
                        <span class="material-symbols-outlined" aria-hidden="true">${note.icon}</span>
                        <div>
                          <p class="trip-day-note-label">${escapeHtml(note.label)}</p>
                          <p class="trip-day-note-copy">${escapeTripText(note.copy)}</p>
                        </div>
                      </div>
                    `).join("")}
                  </div>
                  ${renderDayQualityControls(day, index, hbState.currentTrip.days.length)}
                </div>
              </details>
              <div class="trip-day-section trip-day-section--actions mt-4">
                <div class="trip-day-actions">
                  <div class="trip-day-actions-copy">
                    <p class="trip-day-section-label">Edit this day</p>
                    <p class="mt-2 text-sm leading-6 text-muted">${escapeTripText(describeDayEditOptions(day, index))}</p>
                  </div>
                  <div class="trip-day-actions-buttons">
                    <button class="trip-day-map-button trip-day-map-button--footer rounded-full bg-white px-4 py-2 text-sm font-semibold text-secondary ring-1 ring-line" data-action="focus-trip-map" data-day-id="${day.id}" type="button">
                      Show day on map
                    </button>
                    ${renderSwapButton(day, index) || renderLighterButton(day, index) ? `
                    <div class="trip-day-edit-toggle" role="group" aria-label="Edit this day">
                      ${renderSwapButton(day, index)}
                      ${renderLighterButton(day, index)}
                    </div>` : ""}
                  </div>
                </div>
              </div>
            `}
          </div>
        </article>
      `).join("");

      // Keep "More about this day" open across re-renders (e.g. after quick feedback inside it).
      document.querySelectorAll("#trip-days details.trip-day-more").forEach((details) => {
        details.addEventListener("toggle", () => {
          hbState.openDayDetails = hbState.openDayDetails || new Set();
          hbState.openDayDetails[details.open ? "add" : "delete"](details.dataset.dayId);
        });
      });

      applyTripView();
      hydrateJournalPhotos();
      renderTripMap();
      renderSavedPanel();
      document.dispatchEvent(new CustomEvent("hb:trip-rendered", {
        detail: { destination: hbState.appState.destination }
      }));
    }

    function findDay(dayId) {
      return hbState.currentTrip?.days.find((day) => day.id === dayId);
    }

    function findDayIndex(dayId) {
      return hbState.currentTrip?.days?.findIndex((day) => day.id === dayId) ?? -1;
    }

    function stepMatchesProtectedAnchor(step, day, dayIndex) {
      const totalDays = hbState.currentTrip?.days?.length || 1;
      return getTimelineProtectedAnchors(step, day, getDayProtectedAnchors(day, dayIndex, totalDays), 0).length > 0;
    }

    // A stop the traveler asked for by name ("Musée Rodin") can't be swapped out. A guide pick, or a
    // must-have the stop only fills by kind ("one memorable dinner"), can: the swap moves it to the new stop.
    function stepIsTravelerMustHave(step, day, dayIndex) {
      const totalDays = hbState.currentTrip?.days?.length || 1;
      const names = [step?.title, ...(Array.isArray(step?.covers) ? step.covers : [])].map((label) => getPlanningAnchorKey(label));
      return getTimelineProtectedAnchors(step, day, getDayProtectedAnchors(day, dayIndex, totalDays), 0)
        .some((anchor) => anchor.source !== "guide" && anchor.key && names.some((name) => name.includes(anchor.key)));
    }

    function setDayQualityAdjustment(day, feedback, title, copy, icon = "auto_fix_high") {
      day.qualityAdjustment = {
        feedback,
        title,
        copy,
        icon,
        updatedAt: Date.now()
      };
    }

    function addFlexibleFollowThrough(day) {
      const timeline = day.item?.timeline || [];
      if (timeline.length >= 6) return null;
      const exists = timeline.some((step) => /flexible follow-through|open local time/i.test(`${step.title || ""} ${step.copy || ""}`));
      if (exists) return null;

      const step = {
        time: "4:30 PM",
        // Free time, not a venue: it shows as such on researched days.
        kind: "flexible",
        title: `Flexible follow-through in ${day.area}`,
        copy: `Add one nearby stop, cafe, view, or short walk that fits ${day.highlight || day.area} without pulling the day away from its main plans.`
      };
      const insertAt = Math.max(1, timeline.length - 1);
      timeline.splice(insertAt, 0, step);
      return step;
    }

    // Trips saved before October 16 could hold reworded day summaries ("Nearby alternative",
    // "Lighter option", "Area adjusted") that never changed a stop. Put the original wording back
    // (it was kept among the day's alternatives) and drop the rewording options.
    const REWORD_LABELS = new Set(["Alternative", "Lighter", "Area adjusted"]);

    function restoreRewordedDays(trip) {
      (trip?.days || []).forEach((day) => {
        const item = day?.item;
        if (!item || !Array.isArray(item.alternatives)) return;
        const rewordings = item.alternatives.filter((alternate) => alternate?.kind !== "stop");
        if (!rewordings.length) return;
        if (REWORD_LABELS.has(item.label)) {
          const original = rewordings.find((alternate) => !REWORD_LABELS.has(alternate?.label) && !/ • (Nearby alternative|Lighter option)$/.test(alternate?.title || ""));
          if (original) Object.assign(item, { title: original.title, body: original.body, fit: original.fit, label: original.label });
        }
        item.alternatives = item.alternatives.filter((alternate) => alternate?.kind === "stop");
      });
      return trip;
    }

    function adjustDayQuality(dayId, feedback) {
      const day = findDay(dayId);
      const dayIndex = findDayIndex(dayId);
      if (!day || dayIndex < 0) return;

      const protectedSummary = getProtectedAnchorSummary(day, dayIndex, hbState.currentTrip?.days?.length || 1);
      let message = "";

      if (feedback === "too-full") {
        const option = getLighterOption(day, dayIndex);
        const removed = option.state === "available" && makeResearchedDayLighter(day, dayIndex);
        const reasons = {
          undo: `${option.title} is already free time on this day.`,
          blocked: `${option.title} holds one of your must-haves, so nothing was dropped.`,
          none: day.item.lighter ? "Go back to the original stop first, then make the day lighter." : `${describeNoLighterVersion(day)} Nothing was dropped.`
        };
        setDayQualityAdjustment(
          day,
          feedback,
          removed ? "Made this day lighter" : "Kept the main plan intact",
          removed ? `${removed} is now free time; the rest of the day is unchanged.` : reasons[option.state] || reasons.none,
          "remove_circle"
        );
        message = removed ? `You made ${day.dayLabel} lighter.` : `${day.dayLabel} stays as it is.`;
      }

      if (feedback === "too-light") {
        const added = addFlexibleFollowThrough(day);
        setDayQualityAdjustment(
          day,
          feedback,
          added ? "Added one flexible stop" : "Kept this day flexible",
          added
            ? `Added ${added.title} as an optional extra while keeping ${protectedSummary} as the main reason for the day.`
            : `This day already has enough stops, so ${protectedSummary} stays in the plan without adding filler.`,
          "add_circle"
        );
        message = `You added more variety to ${day.dayLabel} without crowding the main moments.`;
      }

      if (feedback === "wrong-area" && isOpenDay(day)) {
        const fromArea = day.areas?.[0] || day.area;
        const move = moveOpenDay(day);
        setDayQualityAdjustment(
          day,
          feedback,
          move ? `Moved to ${move.to}` : "Kept this area",
          move
            ? `This open day's free time is now around ${move.to} instead of ${fromArea}.`
            : "Every other area in this guide already has a day, so the free time stays where it is.",
          "near_me"
        );
        message = move ? `You moved ${day.dayLabel} to ${move.to}.` : `${day.dayLabel} stays in ${fromArea}.`;
      } else if (feedback === "wrong-area") {
        // Rewording the summary would not move any stop, so the day is flagged for review instead.
        setDayQualityAdjustment(
          day,
          feedback,
          "Marked area for review",
          `Keep ${protectedSummary}, then review the map and nearby stops before saving this day.`,
          "near_me"
        );
        message = `You asked to rethink ${day.dayLabel}'s area while keeping your must-haves in view.`;
      }

      if (feedback === "keep-this") {
        setDayQualityAdjustment(
          day,
          feedback,
          "Marked as a keeper",
          `This day is marked to keep because ${protectedSummary} fits the route and should not be changed without a reason.`,
          "check_circle"
        );
        message = `You marked ${day.dayLabel} as a keeper.`;
      }

      if (!message) return;
      day.expanded = true;
      markUnsavedArrangement(`${message} Save this version if it feels better.`);
      renderTrip();
    }

    function describeDayEditOptions(day, dayIndex) {
      if (isOpenDay(day)) {
        const move = getOpenDayMove(day);
        const lead = "This open day has no booked stops.";
        if (!move) return `${lead} Every other area in this guide already has a day, so there's nowhere new to move its free time. You can also reorder its blocks.`;
        return move.back
          ? `${lead} You can move its free time back to ${move.to}.`
          : `${lead} Try another area to spend its free time around ${move.to}, which no other day of the trip centers on.`;
      }
      if (!isResearchedDay(day)) {
        // Stops from the city's guide are checked places; they just have no written swap.
        const lead = (day.item?.timeline || []).some((step) => window.HB_GUIDE_PLACES?.isGuideStop(step))
          ? "There's no ready-made swap for this day, but you can add a place from the map."
          : "This day isn't built from checked places yet, so there's no checked alternative to swap in.";
        return `${lead} ${describeLighterOption(day, dayIndex)} You can also reorder stops or focus the day on the map.`;
      }
      return [describeAlternateOption(day, dayIndex), describeLighterOption(day, dayIndex), "You can also reorder stops or use quick feedback."].join(" ");
    }

    // Say why a day's checked alternate isn't offered, rather than implying there is none.
    function describeAlternateOption(day, dayIndex) {
      const choice = getAvailableStopAlternates(day, dayIndex)[0];
      if (choice) return `${choice.alternate.note || `Swap in ${choice.alternate.step.title}.`}${choice.alternate.restores ? "" : " Times and travel update to match."}`;
      const held = (day.item.alternatives || []).find((alternate) => alternate?.kind === "stop");
      const place = held && window.HB_PLACES?.places?.[held.step?.placeId];
      const replaced = held && day.item.timeline.find((step) => step?.placeId === held.replaces);
      if (place && !replaced && day.item.lighterUndo) return `Put the dropped stop back to see this day's checked alternative, ${place.name}.`;
      if (place && replaced) {
        if (stepIsTravelerMustHave(replaced, day, dayIndex)) return `${place.name} could replace ${replaced.title}, but that is one of your must-haves, so it stays.`;
        return `The checked alternative for this day, ${place.name}, is closed on this date.`;
      }
      return "Every named stop on this day is a checked place, and there's no checked alternative for it yet.";
    }

    function describeLighterOption(day, dayIndex) {
      const option = getLighterOption(day, dayIndex);
      if (option.state === "available") return `Make lighter turns ${option.title} into free time.`;
      if (option.state === "undo") return `${option.title} is free time now; you can put it back.`;
      if (option.state === "blocked") return `${option.title} holds one of your must-haves, so it isn't dropped.`;
      if (day.item.lighter) return "Go back to the original stop to make this day lighter.";
      return describeNoLighterVersion(day);
    }

    function describeNoLighterVersion(day) {
      return day.item.timeline.some((step) => step?.kind === "flexible" && !step.placeId)
        ? "This day already keeps time free, so there's no stop to drop."
        : isResearchedDay(day)
          ? "There's no checked lighter version of this day yet."
          : "This day already has fewer than three main stops, so there's no stop to drop.";
    }

    function renderLighterButton(day, dayIndex) {
      // An open day is already all free time.
      if (isOpenDay(day)) return "";
      const option = getLighterOption(day, dayIndex);
      if (option.state === "available") return `<button class="trip-day-edit-button is-muted" data-action="remove-item" data-day-id="${day.id}" type="button">Make lighter</button>`;
      if (option.state === "undo") {
        return `<button class="trip-day-edit-button trip-day-edit-button--swap is-muted" data-action="undo-item" data-day-id="${day.id}" type="button">Put back ${escapeHtml(option.title.replace(/^(Lunch|Dinner|Drinks|Coffee|Breakfast|Brunch) at /, ""))}</button>`;
      }
      return "";
    }

    function renderSwapButton(day, dayIndex) {
      if (isOpenDay(day)) {
        const move = getOpenDayMove(day);
        return move ? `<button class="trip-day-edit-button trip-day-edit-button--swap" data-action="swap-item" data-day-id="${day.id}" type="button">${move.back ? "Back to" : "Move to"} ${escapeHtml(move.to)}</button>` : "";
      }
      if (!isResearchedDay(day)) return "";
      const choice = getAvailableStopAlternates(day, dayIndex)[0];
      if (!choice) return "";
      // The branch in brackets stays in the note above; the button keeps to the place's name.
      const name = String(window.HB_PLACES?.places?.[choice.alternate.step.placeId]?.name || choice.alternate.step.title).replace(/\s*\(.*\)$/, "");
      return `<button class="trip-day-edit-button trip-day-edit-button--swap" data-action="swap-item" data-day-id="${day.id}" type="button">${choice.alternate.restores ? "Back to" : "Swap in"} ${escapeHtml(name)}</button>`;
    }

    // A day that is all free time in one area (an open or flexible day).
    function isOpenDay(day) {
      const timeline = day?.item?.timeline || [];
      return timeline.length > 0 && timeline.every((step) => step?.kind === "flexible" && !step.placeId);
    }

    function getOpenDayMove(day) {
      const from = day.areas?.[0] || day.area;
      const used = (hbState.currentTrip?.days || [])
        .filter((other) => other.id !== day.id)
        .flatMap((other) => (other.areas?.length ? other.areas : String(other.area || "").split(" + ")));
      const original = day.item.openAreaOriginal || from;
      const to = chooseOpenDayArea(getAreaSet(getCityName()), from, used, original);
      return to ? { from, to, back: to === original } : null;
    }

    function moveOpenDay(day) {
      const move = getOpenDayMove(day);
      if (!move) return null;
      const result = moveOpenDayArea({ timeline: day.item.timeline, copy: getResearchedDayCopy(day) }, move.from, move.to);
      const shown = moveOpenDayArea({ timeline: [], copy: { title: day.item.title, body: day.item.body, fit: day.item.fit } }, move.from, move.to);
      if (!result || !shown) return null;
      Object.assign(day, result.copy, { area: move.to, areas: [move.to], areaConfirmed: true });
      Object.assign(day.item, shown.copy, { timeline: result.timeline });
      if (move.back) delete day.item.openAreaOriginal;
      else day.item.openAreaOriginal = day.item.openAreaOriginal || move.from;
      markUnsavedArrangement(`${day.dayLabel}'s free time is now around ${move.to}. Save this version if it feels better.`);
      return move;
    }

    // A day built from checked places: its text names real stops, so generic reframing doesn't apply.
    function isResearchedDay(day) {
      return (day?.item?.timeline || []).some((step) => step?.placeId);
    }

    // Checked alternates this day can offer now: the stop it replaces is still there and isn't a
    // must-have, and the new place isn't published as closed on the day's date. Older saved trips
    // carry generic alternatives on researched days; those are never offered.
    function getAvailableStopAlternates(day, dayIndex) {
      const registry = window.HB_PLACES?.places;
      const isoDate = getTripDayIsoDate(dayIndex);
      return (day?.item?.alternatives || [])
        .map((alternate, index) => ({ alternate, index }))
        .filter(({ alternate }) => {
          if (alternate?.kind !== "stop") return false;
          const step = day.item.timeline.find((item) => item?.placeId === alternate.replaces);
          const place = registry?.[alternate.step?.placeId];
          if (!step || !place || stepIsTravelerMustHave(step, day, dayIndex)) return false;
          return checkStopHours({ time: alternate.step.time || step.time }, isoDate, place.hours).state !== "closed";
        });
    }

    // Put a researched day's new stops and copy in place: the summary line and card text follow the
    // copy fields, and the area follows the stops.
    function setResearchedDayContent(day, timeline, copy) {
      // Text the trip-quality pass appended to the template copy stays appended.
      const suffix = (text, base) => (base && String(text || "").startsWith(base) ? String(text).slice(base.length) : "");
      const bodySuffix = suffix(day.item.body, day.itemBody);
      const lead = String(day.item.title || "").includes(" • ") ? `${day.item.title.split(" • ")[0]} • ` : "";
      Object.assign(day, copy);
      day.item.timeline = timeline;
      day.item.title = `${lead}${day.itemTitle}`;
      day.item.body = `${day.itemBody}${bodySuffix}`;
      day.item.fit = day.fit;
      const areaInfo = resolveDayArea({ timeline }, [], getCityName());
      if (areaInfo.confirmed) Object.assign(day, { area: areaInfo.label, areaConfirmed: true, areas: areaInfo.areas });
    }

    function getResearchedDayCopy(day) {
      return Object.fromEntries(STOP_ALTERNATE_COPY_FIELDS.map((key) => [key, day[key]]));
    }

    // "Make lighter" on a researched day: what it would do, or why it can't.
    function getLighterOption(day, dayIndex) {
      if (day.item.lighterUndo) return { state: "undo", title: day.item.lighterUndo.step.title };
      // Dropping a stop that carries one of the traveler's must-haves would unschedule it.
      const carriesMustHave = (step) => stepIsTravelerMustHave(step, day, dayIndex)
        || (day.protectedAnchors || []).some((anchor) => anchor.source !== "guide" && anchor.stepTitle === step.title);
      if (!isResearchedDay(day)) {
        const choice = chooseRegularLighterStop(day.item.timeline, carriesMustHave);
        if (!choice) return { state: "none" };
        if (choice.blocked) return { state: "blocked", title: choice.blocked };
        return { state: "available", title: choice.title, index: choice.index };
      }
      const variant = day.item.lighter;
      const step = variant && day.item.timeline.find((item) => item?.placeId === variant.drop);
      if (!step) return { state: "none" };
      if (carriesMustHave(step)) return { state: "blocked", title: step.title };
      return { state: "available", title: step.title, variant };
    }

    function makeResearchedDayLighter(day, dayIndex) {
      const option = getLighterOption(day, dayIndex);
      if (option.state !== "available") return false;
      const copy = getResearchedDayCopy(day);
      const result = option.variant
        ? applyLighterVariant({ timeline: day.item.timeline, copy }, option.variant, window.HB_PLACES?.places, window.HB_PLACES?.routes)
        : applyRegularLighter({ timeline: day.item.timeline, copy }, option.index);
      if (!result) return false;
      setResearchedDayContent(day, result.timeline, result.copy);
      // Guide picks on the dropped stop leave the day with it, and come back on undo.
      const anchors = day.protectedAnchors || [];
      const dropped = anchors.filter((anchor) => anchor.stepTitle === result.removedTitle);
      day.protectedAnchors = anchors.filter((anchor) => anchor.stepTitle !== result.removedTitle);
      day.item.lighterUndo = { ...result.undo, anchors: dropped };
      markUnsavedArrangement(`${day.dayLabel} is lighter: ${result.removedTitle} became free time. Save this version if it feels better.`);
      return result.removedTitle;
    }

    function undoResearchedDayLighter(day) {
      const undo = day.item.lighterUndo;
      const result = undo && undoLighterVariant({ timeline: day.item.timeline, copy: getResearchedDayCopy(day) }, undo, window.HB_PLACES?.places, window.HB_PLACES?.routes);
      if (!result) return false;
      setResearchedDayContent(day, result.timeline, result.copy);
      day.protectedAnchors = [...(day.protectedAnchors || []), ...(undo.anchors || [])];
      delete day.item.lighterUndo;
      markUnsavedArrangement(`${undo.step.title} is back in ${day.dayLabel}. Save this version if it feels right.`);
      return true;
    }

    function swapStopAlternate(day, dayIndex) {
      const choice = getAvailableStopAlternates(day, dayIndex)[0];
      if (!choice) return false;
      const copy = Object.fromEntries(STOP_ALTERNATE_COPY_FIELDS.map((key) => [key, day[key]]));
      const result = applyStopAlternate({ timeline: day.item.timeline, copy }, choice.alternate, window.HB_PLACES?.places, window.HB_PLACES?.routes);
      if (!result) return false;
      setResearchedDayContent(day, result.timeline, result.copy);
      day.item.alternatives[choice.index] = result.undo;
      // Must-haves the old stop filled by kind now point at the new one.
      (day.protectedAnchors || []).forEach((anchor) => {
        if (anchor.stepTitle === result.removedTitle) anchor.stepTitle = choice.alternate.step.title;
      });
      const added = choice.alternate.step.title;
      markUnsavedArrangement(`${day.dayLabel}: ${added} instead of ${result.removedTitle}. Save this version if it feels better.`);
      return true;
    }

    function swapDayItem(dayId) {
      const day = findDay(dayId);
      if (!day || day.item.removed) return;
      if (isOpenDay(day)) {
        if (moveOpenDay(day)) renderTrip();
        return;
      }
      // Days not built from checked places have no alternate to offer (the button isn't shown).
      if (isResearchedDay(day) && swapStopAlternate(day, findDayIndex(dayId))) renderTrip();
    }

    function removeDayItem(dayId) {
      const day = findDay(dayId);
      if (!day) return;
      // One chosen stop becomes free time instead of the whole day being hidden.
      if (!day.item.removed) {
        if (makeResearchedDayLighter(day, findDayIndex(dayId))) renderTrip();
        return;
      }
      day.item.removed = true;
      markUnsavedArrangement(`You made ${day.dayLabel} lighter. Save this version if the easier option feels right.`);
      renderTrip();
    }

    function undoDayItem(dayId) {
      const day = findDay(dayId);
      if (!day) return;
      if (day.item.lighterUndo && !day.item.removed) {
        if (undoResearchedDayLighter(day)) renderTrip();
        return;
      }
      day.item.removed = false;
      markUnsavedArrangement(`You restored the original plan for ${day.dayLabel}. Save this version if it feels right.`);
      renderTrip();
    }

    function moveTimelineStep(dayId, stepIndex, direction) {
      const day = findDay(dayId);
      const timeline = day?.item?.timeline;
      if (!timeline || timeline.length < 2) return;

      const currentIndex = Number(stepIndex);
      const nextIndex = currentIndex + direction;
      if (currentIndex < 0 || nextIndex < 0 || currentIndex >= timeline.length || nextIndex >= timeline.length) return;

      reorderTimelineStep(dayId, currentIndex, nextIndex);
    }

    function reorderTimelineStep(dayId, fromIndex, toIndex) {
      const day = findDay(dayId);
      const timeline = day?.item?.timeline;
      if (!timeline || timeline.length < 2) return;
      if (fromIndex === toIndex) return;
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= timeline.length || toIndex >= timeline.length) return;

      const [step] = timeline.splice(fromIndex, 1);
      timeline.splice(toIndex, 0, step);

      if (hbState.currentTripMapQuery === dayId && typeof hbState.currentTripMapStepIndex === "number") {
        if (hbState.currentTripMapStepIndex === fromIndex) {
          hbState.currentTripMapStepIndex = toIndex;
        } else if (fromIndex < hbState.currentTripMapStepIndex && toIndex >= hbState.currentTripMapStepIndex) {
          hbState.currentTripMapStepIndex -= 1;
        } else if (fromIndex > hbState.currentTripMapStepIndex && toIndex <= hbState.currentTripMapStepIndex) {
          hbState.currentTripMapStepIndex += 1;
        }
      } else {
        hbState.currentTripMapQuery = dayId;
        hbState.currentTripMapStepIndex = toIndex;
      }

      markUnsavedArrangement(`You reordered a stop in ${day.dayLabel}. Save this version if it feels better.`);
      renderTrip();
    }

    function toggleDayExpanded(dayId) {
      const day = findDay(dayId);
      if (!day) return;
      day.expanded = !day.expanded;
      renderTrip();
    }

    function setAllDayExpansion(expanded) {
      if (!hbState.currentTrip?.days?.length) return;
      hbState.currentTrip.days.forEach((day) => {
        day.expanded = expanded;
      });
      renderTrip();
    }

    function normalizeTripDays() {
      if (!hbState.currentTrip?.days?.length) return;
      hbState.currentTrip.days.forEach((day, index) => {
        day.dayLabel = `Day ${index + 1}`;
        const date = addLocalDays(hbState.appState.startDate, index);
        if (!Number.isNaN(date.getTime())) {
          day.date = formatDate(date);
        }
      });
    }

    function reorderTripDay(fromDayId, toDayId) {
      if (!hbState.currentTrip?.days?.length || fromDayId === toDayId) return;
      const fromIndex = hbState.currentTrip.days.findIndex((day) => day.id === fromDayId);
      const toIndex = hbState.currentTrip.days.findIndex((day) => day.id === toDayId);
      if (fromIndex < 0 || toIndex < 0) return;

      const [day] = hbState.currentTrip.days.splice(fromIndex, 1);
      hbState.currentTrip.days.splice(toIndex, 0, day);
      normalizeTripDays();
      hbState.currentTripMapQuery = day.id;
      hbState.currentTripMapStepIndex = null;
      markUnsavedArrangement(`You moved ${day.dayLabel} to a new place in the trip. Save this version if you want to keep it handy.`);
      renderTrip();
    }

try {
  migrateToTripCollection();
} catch (error) {
  // Storage unavailable (private mode, quota): the single working draft keeps working as before.
}

Object.assign(hbUtils, {
  readTripCollection,
  openActiveTripOnLoad,
  openSharedTripOnLoad,
  startAccountSyncOnLoad,
  openTripFromCollection,
  startNewTrip,
  getFlightPlanStatus,
  buildFlightCard,
  buildStayCard,
  renderDestinationStoryBands,
  updateStateFromInputs,
  updateStateFromTripLogistics,
  openJournal,
  toggleCheckIn,
  setTripView,
  viewPhoto,
  printTripBook,
  cloneData,
  hydrateTripProfile,
  persistTripProfile,
  hydrateSavedDraftStatus,
  persistTripDraft,
  restoreSavedDraft,
  getLocalAccountPayload,
  buildBackupEnvelope,
  applyTripBackup,
  exportLocalAccountBackup,
  importLocalAccountBackup,
  applyLocalAccountBackup,
  saveAlternateVersion,
  clearAlternateVersionFeedback,
  pauseAlternateVersionFeedbackDismiss,
  resumeAlternateVersionFeedbackDismiss,
  restoreAlternateVersion,
  restoreLiveDraft,
  compareAlternateVersion,
  renderExploreMap,
  renderTripMap,
  buildGeneratedTrip,
  renderBlueprint,
  renderThinking,
  renderSavedPanel,
  renderTrip,
  swapDayItem,
  removeDayItem,
  undoDayItem,
  adjustDayQuality,
  hydrateBookingItems,
  persistBookingItems,
  updateBookingItemStatus,
  updateBookingItemNote,
  moveTimelineStep,
  removeGuideStop,
  reorderTimelineStep,
  toggleDayExpanded,
  setAllDayExpansion,
  reorderTripDay,
  buildDayMovementDiff,
  getTripArrangementSummary,
  buildGoogleHotelsUrl,
  buildGoogleFlightsUrl,
  getPlanningReadiness
});
})();
