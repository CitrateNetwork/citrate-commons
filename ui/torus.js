// SPDX-License-Identifier: Apache-2.0
const { PI, sin, cos } = Math;
const tau = 2 * PI;
const stars = [
  [48, 86],
  [326, 36],
  [504, 236],
];
// Build the color wheel once. The starting colors match the two SVG layers.
const stops = [
  [186, 245, 128],
  [255, 219, 144],
  [192, 163, 255],
  [122, 206, 255],
  [126, 230, 188],
  [132, 255, 230],
  [186, 245, 128],
];
const colors = Array.from({ length: 384 }, (_, i) => {
  const a = i >> 6,
    f = (i % 64) / 64;
  return "rgb(" + stops[a].map((v, c) => Math.round(v + (stops[a + 1][c] - v) * f)).join(",") + ")";
});

let grid;
function dots(path) {
  for (let y = 2; y < 280; y += 19)
    for (let x = 2; x < 580; x += 19) {
      path.moveTo(x + 0.9, y);
      path.arc(x, y, 0.9, 0, tau);
    }
}

// Three overlapping weights sum to one and each peaks at a distinct third of the loop.
const weight = (t) => (1 + 2 * cos(t)) ** 2 / 9;
export function paintOrbit(ctx, seconds) {
  const t = (tau * (seconds % 33)) / 33;
  const weave = weight(t),
    ring = weight(t - tau / 3),
    bloom = weight(t + tau / 3);
  ctx.save();
  ctx.fillStyle = "#a2f9ac";
  ctx.globalAlpha = 0.33;
  if (typeof Path2D === "function") {
    if (!grid) {
      grid = new Path2D();
      dots(grid);
    }
    ctx.fill(grid);
  } else {
    ctx.beginPath();
    dots(ctx);
    ctx.fill();
  }
  ctx.globalAlpha = 0.71;
  ctx.lineWidth = 0.95;
  const drift = sin(t);
  const phase = 0.7 * cos(t) + 0.66 * drift;
  for (let i = 0; i < 155; i++) {
    const u = (i * tau) / 155;
    const petal = 4 * u + 2 * t;
    const x = 292 + (168 * weave + 175 * ring + 138 * bloom) * cos(u) + 51 * bloom * cos(petal);
    const y =
      136 +
      80 * weave * sin(2 * u + phase) +
      (89 * ring + 68 * bloom) * sin(u) +
      38 * bloom * sin(petal);
    const rx = 77 - 16 * sin(u + 2 * t) - 13 * ring - 18 * bloom;
    const ry = 50 + 20 * sin(3 * u - 3 * t) - 8 * ring - 13 * bloom;
    const angle = ((17 + 57 * u) * PI) / 180 + drift + 0.84 * (1 - weave) * sin(3 * u + t);
    const tint = 128 * (1 - cos(t)) * (0.58 + 0.42 * sin(u - 2 * t));
    ctx.strokeStyle = colors[((i < 78 ? 0 : 256) + Math.round(tint)) % 384];
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, tau);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#ccff89";
  ctx.beginPath();
  for (let j = 0; j < stars.length; j++) {
    const x = stars[j][0] + 6 * sin((j + 1) * t),
      y = stars[j][1] + 5 * drift;
    const r = 3 + 0.65 * sin(3 * t + j) * drift;
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, tau);
  }
  ctx.fill();
  ctx.restore();
}
