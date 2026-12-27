// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { paintOrbit } from "../ui/torus.js";

function frame(seconds) {
  const rings = [],
    circles = [],
    colors = [];
  let depth = 0,
    strokes = 0;
  paintOrbit(
    {
      save() {
        depth++;
      },
      restore() {
        depth--;
      },
      beginPath() {},
      moveTo() {},
      fill() {},
      arc(x, y, r) {
        circles.push([x, y, r]);
      },
      ellipse(x, y, rx, ry, angle, start, end) {
        assert.equal(start, 0);
        assert.equal(end, 2 * Math.PI);
        rings.push([x, y, rx, ry, angle]);
      },
      stroke() {
        assert.equal(this.lineWidth, 0.95);
        assert.equal(this.globalAlpha, 0.71);
        colors.push(this.strokeStyle);
        strokes++;
      },
    },
    seconds,
  );
  assert.equal(depth, 0);
  assert.equal(strokes, 155);
  return { rings, circles, colors };
}

test("first frame matches the existing 580 x 280 artwork to SVG rounding precision", () => {
  const svg = readFileSync(new URL("../ui/orbit.svg", import.meta.url), "utf8");
  const ellipses = [
    ...svg.matchAll(
      /<ellipse cx="([\d.]+)" cy="([\d.]+)" rx="([\d.]+)" ry="([\d.]+)" transform="rotate\(([\d.]+) [^"]+" stroke="#([a-f0-9]{6})"/g,
    ),
  ];
  const { rings, colors, circles } = frame(0);
  assert.equal(ellipses.length, 155);
  assert.equal(rings.length, ellipses.length);
  rings.forEach((ring, i) => {
    const expected = ellipses[i];
    ring.forEach((v, k) => {
      const observed = k === 4 ? (v * 180) / Math.PI : v;
      assert.ok(Math.abs(observed - Number(expected[k + 1])) < ([2, 3].includes(k) ? 0.051 : 0.0051));
    });
    assert.equal(
      colors[i],
      "rgb(" +
        expected[6]
          .match(/../g)
          .map((c) => parseInt(c, 16))
          .join(",") +
        ")",
    );
  });
  assert.deepEqual(circles.slice(-3), [
    [48, 86, 3],
    [326, 36, 3],
    [504, 236, 3],
  ]);
});

test("the spine moves between a figure eight, elliptical ring and lobed flower", () => {
  const [eight, ring, flower] = [0, 11, 22].map(frame);
  // At a quarter turn, opposite branches of the eight coincide. The ring is open.
  const height = ({ rings }) => Math.abs(rings[39][1] - rings[116][1]);
  assert.ok(height(eight) < 5);
  assert.ok(height(ring) > 165);
  // Radial modulation makes the flower distinct from the plain ring.
  const spread = ({ rings }) => {
    const radii = rings.map(([x, y]) => Math.hypot(x - 292, 2 * (y - 136)));
    return Math.max(...radii) - Math.min(...radii);
  };
  assert.ok(spread(ring) < 5 && spread(flower) > 80);
  assert.ok(new Set(flower.colors).size > 50);
  assert.deepEqual(frame(33), eight);
});

test("one loop at 24 fps stays bounded and continuous including the seam", () => {
  let prev = frame(0);
  for (let n = 1; n <= 33 * 24; n++) {
    const next = frame(n / 24);
    for (let i = 0; i < 155; i++) {
      const [x, y, a, b, r] = next.rings[i];
      const [px, py, pa, pb, pr] = prev.rings[i];
      assert.ok(x > 80 && x < 505 && y > 15 && y < 255 && a >= 40 && a <= 95 && b >= 15 && b <= 71);
      assert.ok(Math.hypot(x - px, y - py, a - pa, b - pb, 70 * (r - pr)) < 1.6);
    }
    prev = next;
  }
  assert.ok(gzipSync(readFileSync(new URL("../ui/torus.js", import.meta.url))).length < 1800);
});

test("the native path caches all 465 background dots over subsequent renders", () => {
  const prior = globalThis.Path2D;
  let dots = 0,
    paths = 0;
  globalThis.Path2D = class {
    constructor() {
      paths++;
    }
    moveTo() {}
    arc() {
      dots++;
    }
  };
  try {
    assert.equal(frame(0.5).circles.length, 3);
    assert.equal(frame(2).circles.length, 3);
    assert.equal(paths, 1);
    assert.equal(dots, 465);
  } finally {
    if (prior === undefined) delete globalThis.Path2D;
    else globalThis.Path2D = prior;
  }
});
