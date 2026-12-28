import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("every picture on the home page has a description, a size and, if it's ours, a file", () => {
  const images = [...html.matchAll(/<img\b[^>]*>/g)].map(([tag]) => tag);
  assert.ok(images.length >= 3);
  for (const tag of images) {
    assert.match(tag, /\balt="[^"]{8,}"/, tag);
    assert.match(tag, /\bwidth="\d+" height="\d+"/, tag);
  }
  const files = [...html.matchAll(/(?:src|srcset)="\/fun-app\/(assets\/[^"]+)"/g)].map(([, file]) => file);
  assert.ok(files.some((file) => file.startsWith("assets/home/")));
  for (const file of new Set(files)) {
    const size = fs.statSync(path.join(root, file)).size;
    assert.ok(size < 250000, `${file} is ${Math.round(size / 1024)} KB`);
  }
});

test("the planner form works without scripts and passes the field the planner reads", () => {
  const forms = [...html.matchAll(/<form class="hb-start"[\s\S]*?<\/form>/g)].map(([form]) => form);
  assert.equal(forms.length, 2);
  for (const form of forms) {
    assert.match(form, /action="\/fun-app\/plan\/" method="get"/);
    const id = form.match(/<input id="([^"]+)" name="destination"/)?.[1];
    assert.ok(id && form.includes(`<label for="${id}">`));
  }
  assert.match(fs.readFileSync(path.join(root, "scripts/app-ui.js"), "utf8"), /get\("destination"\)/);
});

test("the promise not to receive trips is made only while account sync is off", () => {
  const syncOn = /url:\s*"https:\/\/[^"]+"/.test(fs.readFileSync(path.join(root, "scripts/site-config.js"), "utf8"));
  assert.equal(text.includes("We don't receive them.") || text.includes("We don&#39;t receive them."), !syncOn);
});

test("sample screens are labeled, and the mapped cities named are the ones with mapped places", () => {
  assert.match(text, /Screens show a sample trip/);
  const places = fs.readFileSync(path.join(root, "data/places.js"), "utf8");
  const mapped = new Set([...places.matchAll(/"city": "([a-z]+)"/g)].map(([, city]) => city));
  const named = text.match(/Mapped stops in ([^;]+);/)[1].split(/, | and /).map((name) => name.toLowerCase().replace(/\s/g, ""));
  assert.deepEqual([...mapped].sort(), named.sort());
});
