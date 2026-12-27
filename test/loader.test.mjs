// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { center, createLoader, drop } from "../ui/loader.js";

const svg = readFileSync(new URL("../ui/mark.svg", import.meta.url), "utf8");
const paths = [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
const zoom = 1.43;
const canvasRadius = 87;
const mobileWidth = 38;
const midpoint = ([x, y], [u, v]) => [(x + u) / 2, (y + v) / 2];

// A Bézier lies inside the convex hull of its controls. Split it at the
// midpoint to tighten both bounds without relying on sampled extrema.
function bounds(path, [cx, cy]) {
  let inner = Infinity,
    outer = 0,
    left = Infinity;
  function curve(points, depth = 6) {
    if (points.length > 2 && depth > 0) {
      const first = [],
        last = [];
      for (let row = points; row.length; row = row.slice(1).map((p, i) => midpoint(row[i], p))) {
        first.push(row[0]);
        last.unshift(row.at(-1));
      }
      curve(first, depth - 1);
      curve(last, depth - 1);
      return;
    }
    // Minimum distance to the bounding box, maximum distance to any control.
    const near = (axis) => Math.max(0, Math.min(...axis), -Math.max(...axis));
    const xs = points.map(([x]) => x - cx);
    const ys = points.map(([, y]) => y - cy);
    left = Math.min(left, ...xs);
    inner = Math.min(inner, Math.hypot(near(xs), near(ys)));
    outer = Math.max(outer, ...xs.map((x, i) => Math.hypot(x, ys[i])));
  }

  // Parse only these assets' commands. Reject unfamiliar syntax, including
  // implicit repeated commands we cannot bound, rather than dropping geometry.
  const tokens = path.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)/g);
  assert.equal(tokens.join(""), path.replace(/[\s,]/g, ""));
  let i = 0,
    start,
    current,
    previous,
    op;
  const number = () => {
    const n = Number(tokens[i++]);
    assert.ok(Number.isFinite(n));
    return n;
  };
  const point = ([x, y] = [0, 0]) => [x + number(), y + number()];
  assert.equal(tokens[i++], "M");
  start = current = point();
  while (i < tokens.length) {
    if (/^[a-z]$/i.test(tokens[i])) op = tokens[i++];
    const from = current;
    if (op === "c" || op === "s") {
      const a = op === "c" ? point(from) : from.map((v, j) => 2 * v - (previous ?? from)[j]);
      previous = point(from);
      current = point(from);
      curve([from, a, previous, current]);
      continue;
    }
    previous = undefined;
    if (op === "Q") {
      const control = point();
      current = point();
      curve([from, control, current]);
    } else if (op === "A") {
      // This is a circular half-head. Its entire disk is a conservative bound.
      const r = number();
      assert.deepEqual([number(), number(), number(), number()], [r, 0, 0, 1]);
      current = point();
      assert.deepEqual(current, [from[0] - 2 * r, from[1]]);
      const [x, y] = midpoint(from, current);
      const distance = Math.hypot(x - cx, y - cy);
      inner = Math.min(inner, distance - r);
      outer = Math.max(outer, distance + r);
      left = Math.min(left, x - cx - r);
    } else {
      if (op === "h") current = [from[0] + number(), from[1]];
      else if (op === "l") current = point(from);
      else if (op === "Z") {
        assert.equal(i, tokens.length);
        current = start;
      } else assert.fail("Unexpected SVG command " + op);
      curve([from, current]);
    }
  }
  assert.equal(op, "Z");
  return { inner, outer, left };
}

test("the swept ring clears all nine stroked facets and fits the mobile loader", (t) => {
  assert.deepEqual(center, [52.8245, 60.75]);
  assert.equal(paths.length, 9);
  const stroke = Number(svg.match(/stroke-width="([^"]+)"/)[1]);
  assert.match(svg, /stroke-linejoin="round"/);
  const triangle = Math.max(...paths.map((d) => bounds(d, center).outer)) + stroke / 2;
  const ring = bounds(drop, [0, 0]);
  // The origin is outside the filled drop. Its closest point lies on the
  // boundary, and rotating by ANY angle preserves every radial distance.
  assert.ok(ring.left > 0);
  const gap = ring.inner - triangle;
  const px = (gap * zoom * mobileWidth) / (2 * canvasRadius);
  const margin = canvasRadius - ring.outer * zoom;
  t.diagnostic(
    "Minimum gap " +
      gap.toFixed(3) +
      " units / " +
      px.toFixed(3) +
      " CSS px at 38px. Minimum canvas margin " +
      margin.toFixed(3) +
      " units.",
  );
  assert.ok(gap >= 4);
  assert.ok(px >= 1.35);
  assert.ok(margin > 0);
});

test("full-ring frames rotate all nine drops at the measured scale about the glyph center", (t) => {
  // Endpoint frames draw the actual outlines directly. The length API only
  // supplies initial angles here, so no browser interpolation is needed.
  class Outline {
    constructor(path) {
      this.path = path;
    }
    setAttribute(_, path) {
      this.path = path;
    }
    getTotalLength() {
      return 1;
    }
    getPointAtLength() {
      const [, x, y] = /^M([.\d-]+)[, ]([.\d-]+)/.exec(this.path);
      return { x: Number(x), y: Number(y) };
    }
  }
  const document = { createElementNS: () => new Outline() };
  for (const [key, value] of Object.entries({ document, Path2D: Outline })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  const draw = createLoader(svg);
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + " != " + b);
  function frame(phase) {
    const stack = [],
      angles = [];
    let state = { x: 0, y: 0, scale: 1, angle: 0 };
    let strokes = 0;
    draw(
      {
        save() {
          stack.push({ ...state });
        },
        restore() {
          state = stack.pop();
        },
        scale(x, y) {
          close(x, y);
          state.scale *= x;
        },
        rotate(angle) {
          state.angle += angle;
        },
        translate(x, y) {
          const c = Math.cos(state.angle),
            s = Math.sin(state.angle);
          state.x += state.scale * (x * c - y * s);
          state.y += state.scale * (x * s + y * c);
        },
        fill(path) {
          close(state.scale, zoom);
          if (path.path !== drop) return;
          close(state.x, canvasRadius);
          close(state.y, canvasRadius);
          angles.push(state.angle);
        },
        stroke(path) {
          assert.ok(paths.includes(path.path));
          close(this.lineWidth, 0.75);
          assert.equal(this.lineJoin, "round");
          close(state.x + zoom * center[0], canvasRadius);
          close(state.y + zoom * center[1], canvasRadius);
          strokes++;
        },
      },
      1.1 + 5.2 * phase,
    );
    assert.equal(stack.length, 0);
    assert.equal(strokes + angles.length, 9);
    return angles;
  }
  assert.equal(frame(0.01).length, 0);
  for (const phase of [0.438, 0.487, 0.495, 0.5, 0.562]) {
    const angles = frame(phase);
    assert.equal(angles.length, 9);
    angles.forEach((angle, i) => {
      const expected = 2 * Math.PI * (i / 9 - 0.25 + phase);
      close(Math.cos(angle), Math.cos(expected));
      close(Math.sin(angle), Math.sin(expected));
    });
  }
});
