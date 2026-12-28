// Retakes the homepage's product screenshots (assets/home/*.webp) from the real planner, so they can be
// refreshed whenever the trip screen changes. Drives an installed Chrome or Edge; no packages needed.
//
//   node scripts/capture-home-screenshots.mjs --browser="C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" [--base=http://localhost:4173]
//
// The site must be served at --base. The trip, its notes and its photos are sample content, made in a
// throwaway browser profile; the homepage labels them as a sample trip. Photos: Unsplash License.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback = "") => process.argv.find((item) => item.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const browserPath = arg("browser");
const base = arg("base", "http://localhost:4173");
const outDir = path.join(root, "assets/home");
if (!browserPath) throw new Error("Pass --browser=<path to Chrome or Edge>.");

const photo = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fit=max&w=1600&q=80`;
// Matched to stops by title, so a changed itinerary fails loudly instead of captioning the wrong place.
const ENTRIES = [
  { stop: /Poil/, note: "Still warm from the oven. We went back twice." },
  { stop: /Orsay/, note: "Go straight up to the clock window first, then work down." },
  { stop: /Eiffel/, note: "Stayed until the lights came on. Worth the cold hands.", photos: [photo("1502602898657-3e91760cbb34"), photo("1499856871958-5b9627545d1a")] }
];
const COVER = photo("1502602898657-3e91760cbb34");
// A bakery window that isn't one of the trip's named stops, so it goes with the day, not a place.
const DAY_ONE = { note: "Pastry for breakfast, and no regrets.", photos: [photo("1546237769-6f84ec1a512a")] };

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "fa-home-shots-"));
const browser = spawn(browserPath, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "--enable-unsafe-swiftshader", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  const endpoint = await new Promise((resolve, reject) => {
    let log = "";
    browser.stderr.on("data", (chunk) => {
      log += chunk;
      const match = log.match(/DevTools listening on (ws:\S+)/);
      if (match) resolve(match[1]);
    });
    browser.on("exit", () => reject(new Error("The browser closed before it was ready.")));
    setTimeout(() => reject(new Error("The browser didn't start in time.")), 20000);
  });
  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error("Couldn't connect to the browser.")); });
  let nextId = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const entry = waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  };
  let sessionId;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    nextId += 1;
    waiting.set(nextId, { resolve, reject });
    socket.send(JSON.stringify({ id: nextId, method, params, sessionId }));
  });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }));
  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `(async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms)); ${expression} })()`, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const size = (width, height, scale, mobile = false) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile });
  const shoot = async (name, quality = 80) => {
    await run("document.activeElement?.blur(); await wait(150);");
    const { data } = await send("Page.captureScreenshot", { format: "webp", quality });
    const file = path.join(outDir, `${name}.webp`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    console.log(`${name}.webp ${Math.round(fs.statSync(file).size / 1024)} KB`);
  };

  fs.mkdirSync(outDir, { recursive: true });
  await send("Page.enable");
  await size(1280, 800, 1.5);
  await send("Page.navigate", { url: `${base}/plan/` });
  await wait(5000);
  const title = await run(`
    document.querySelector('.nav-tab[data-target="build-panel"]').click();
    await wait(500);
    const button = document.getElementById("generate-btn");
    for (let i = 0; i < 6 && document.body.dataset.surface !== "trip-panel"; i += 1) { button.click(); await wait(1400); }
    await wait(4000);
    document.querySelector('[data-action="expand-all-days"]').click();
    await wait(800);
    return document.getElementById("trip-title").textContent;`);
  if (!/Paris/.test(title)) throw new Error(`Expected the default Paris trip, got "${title}".`);

  await run(`
    const addPhotos = async (urls) => {
      const transfer = new DataTransfer();
      for (const [index, url] of urls.entries()) {
        const blob = await (await fetch(url)).blob();
        transfer.items.add(new File([blob], "photo" + index + ".jpg", { type: blob.type }));
      }
      const input = document.querySelector("[data-journal-files]");
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      for (let i = 0; i < 40 && document.querySelectorAll(".journal-dialog-photo img[src]").length < urls.length; i += 1) await wait(250);
    };
    const write = (note) => {
      const field = document.getElementById("journal-note-field");
      field.value = note;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const close = async () => { document.querySelector("#journal-dialog [data-dialog-close]").click(); await wait(600); };
    const entries = [${ENTRIES.map((entry) => `{ stop: ${entry.stop}, note: ${JSON.stringify(entry.note)}, photos: ${JSON.stringify(entry.photos || [])} }`).join(", ")}];
    for (const entry of entries) {
      const step = [...document.querySelectorAll(".timeline-step")].find((item) => entry.stop.test(item.querySelector(".timeline-title").textContent));
      if (!step) throw new Error("No stop matches " + entry.stop);
      step.querySelector('[data-action="journal-open"]').click();
      await wait(300);
      document.querySelector("[data-journal-visited]").click();
      write(entry.note);
      if (entry.photos.length) await addPhotos(entry.photos);
      await close();
    }
    document.querySelector('.trip-workspace-plan [data-action="journal-open"][data-day-id="day-1"]:not([data-step-index])').click();
    await wait(300);
    write(${JSON.stringify(DAY_ONE.note)});
    await addPhotos(${JSON.stringify(DAY_ONE.photos)});
    await close();
    document.querySelector('#trip-journal-panel [data-journal-key="trip"]').click();
    await wait(300);
    await addPhotos([${JSON.stringify(COVER)}]);
    await close();
    // The floating navigation bar would cover part of every picture.
    const style = document.createElement("style");
    style.textContent = "#app-bottom-bar { display: none !important; } html { scroll-behavior: auto !important; }";
    document.head.append(style);
    document.querySelector('[data-action="collapse-all-days"]').click();
    await wait(500);`);

  const show = (view, selector, offset = 16) => run(`
    document.querySelector('.trip-view-tabs [data-view="${view}"]').click();
    await wait(1200);
    window.scrollTo(0, document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().top + window.scrollY - ${offset});
    await wait(5000);`);

  await run(`document.querySelector('[data-action="toggle-day"]').click(); await wait(600);`);
  await show("plan", ".trip-view-tabs");
  await shoot("plan-desktop");
  await show("recap", ".trip-view-tabs");
  await shoot("recap-desktop");

  await size(390, 720, 2, true);
  await show("plan", ".trip-view-tabs");
  await shoot("plan-phone");
  await show("recap", ".recap-cover");
  await shoot("recap-phone");
  // The editor for the first stop that has photos.
  await run(`
    document.querySelector(".recap-stop .journal-photo").closest(".recap-stop").querySelector('[data-action="journal-open"]').click();
    await wait(1500);`);
  await shoot("journal-phone");
  await send("Browser.close").catch(() => {});
  socket.close();
} finally {
  browser.kill();
  await wait(800);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
