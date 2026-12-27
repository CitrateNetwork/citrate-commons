// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { frameClock } from "../ui/motion.js";

test("motion, Comms and Studio stay outside the startup graph and size budget", () => {
  const asset = (name) => readFileSync(new URL("../ui/" + name, import.meta.url), "utf8");
  const weight = (files) => files.reduce((bytes, name) => bytes + gzipSync(asset(name)).length, 0);
  const initial = ["main.js", "index.html", "style.css", "studio.css", "orbit.svg", "mark.svg"];
  const motion = ["motion.js", "torus.js", "loader.js"];
  assert.doesNotMatch(asset("main.js"), /^\s*import\s/m);
  assert.doesNotMatch(asset("index.html"), /(motion|loader|torus|studio|format|comms)\.js/);
  assert.ok(weight(initial) <= 21000);
  assert.ok(weight(motion) <= 6000);
  // The previous homepage fetched 27,527 gzip bytes before any animation.
  assert.ok(weight([...initial, ...motion]) < 27527);
});

test("one animation clock limits redraws, cancels completely and skips hidden time", (t) => {
  let callbacks = new Map(),
    id = 0;
  const times = [];
  globalThis.requestAnimationFrame = (fn) => {
    callbacks.set(++id, fn);
    return id;
  };
  globalThis.cancelAnimationFrame = (key) => callbacks.delete(key);
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  function frame(time) {
    assert.equal(callbacks.size, 1);
    const next = callbacks;
    callbacks = new Map();
    for (const fn of next.values()) fn(time);
  }
  const run = frameClock((dt) => times.push(dt));
  run(true);
  run(true);
  for (let k = 0; k < 120; k++) frame(1000 + (k * 1000) / 120);
  assert.equal(times.length, 30);
  assert.equal(times[0], 0);
  run(false);
  run(false);
  assert.equal(callbacks.size, 0);
  run(true);
  frame(120000);
  assert.equal(times.at(-1), 0);
  frame(120500);
  assert.ok(times.at(-1) <= 0.08);
  run(false);
  assert.equal(callbacks.size, 0);
});
