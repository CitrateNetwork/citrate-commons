// SPDX-License-Identifier: Apache-2.0
// The Citrate loading-screen sequence, drawn from the same paths as the Commons mark.
// Only the facets currently peeling off or returning need interpolated contours.
const tau = 2 * Math.PI;
const ease = (value) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * t * (10 + t * (6 * t - 15));
};
const count = 40;
// Center the ring on the triangle's circumcenter, below the bounding-box midpoint.
// The stroked outline fits inside r=41. The head has radius 6 on a 52-unit
// orbit. Both flanks stay outside x=45, leaving at least four units of air.
export const center = [52.8245, 60.75];
const [cx, cy] = center;
const boxY = 50.6225;
export const drop = "M50 -14 Q57 -3 57 10 A6 6 0 0 1 45 10 Q45 -2 50 -14Z";

function contour(d, x = 0, y = 0) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", "path");
  el.setAttribute("d", d);
  const step = el.getTotalLength() / count;
  const points = Array.from({ length: count }, (_, i) => {
    const p = el.getPointAtLength(i * step);
    return [p.x - x, p.y - y];
  });
  const area = points.reduce((sum, [a, b], i) => {
    const [c, d] = points[(i + 1) % count];
    return sum + a * d - b * c;
  }, 0);
  return area < 0 ? points.reverse() : points;
}

// Pair contours once in the facet's radial frame. Keeping these correspondences
// fixed prevents the liquid strokes from snapping as they pass the top of the ring.
function prepare(d, arc) {
  const points = contour(d, cx, cy);
  const x = points.reduce((sum, p) => sum + p[0], 0);
  const y = points.reduce((sum, p) => sum + p[1], 0);
  const angle = Math.atan2(y, x);
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const home = points.map(([a, b]) => [a * c + b * s, b * c - a * s]);
  let min = Infinity,
    first = 0;
  for (let j = 0; j < count; j++) {
    let error = 0;
    for (let i = 0; i < count; i += 2) {
      const [u, v] = arc[(i + j) % count];
      error += (u - home[i][0]) ** 2 + (v - home[i][1]) ** 2;
    }
    if (error < min) {
      first = j;
      min = error;
    }
  }
  return {
    angle,
    outline: new Path2D(d),
    morph: home.map(([a, b], i) => {
      const [u, v] = arc[(i + first) % count];
      return [a, b, u - a, v - b];
    }),
  };
}

function solid(ctx, path, originY = cy) {
  ctx.translate(-cx, -originY);
  ctx.fill(path);
  ctx.stroke(path);
}

export function createLoader(svg) {
  const paths = Array.from(svg.matchAll(/<path d="([^"]+)"/g), (m) => m[1]);
  if (paths.length !== 9) throw new Error("Missing Citrate facets");
  const arc = contour(drop);
  const glyph = new Path2D(paths.join(" "));
  const liquid = new Path2D(drop);
  const pieces = [3, 4, 5, 6, 2, 1, 0, 8, 7].map((i) => prepare(paths[i], arc));
  const corners = [
    [78, 34],
    [37, 105],
    [119, 105],
  ];
  const lime = "#8ecc09";
  const green = "#123d2a";
  return (ctx, seconds) => {
    const t = seconds % 7.4;
    const side = Math.min(t, 7.4 - t);
    const merge = ease((side - 0.38) / 0.72);
    const shrink = 1 - ease((side - 0.38) / 0.48);
    ctx.save();
    // A square canvas extends beyond the original artwork, without moving the text.
    ctx.translate(9, 18);
    ctx.lineWidth = 0.75;
    ctx.lineJoin = "round";
    if (shrink > 0) {
      ctx.strokeStyle = ctx.fillStyle = green;
      for (const [x, y] of corners) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(shrink, shrink);
        solid(ctx, glyph, boxY);
        ctx.restore();
      }
    }
    ctx.strokeStyle = ctx.fillStyle = lime;
    const startY = 100.5 - (cy - boxY);
    ctx.translate(78, startY + (69 - startY) * merge);
    ctx.rotate(Math.PI * (1 - merge));
    const zoom = 1 + 0.43 * merge;
    ctx.scale(zoom, zoom);
    if (merge < 1) solid(ctx, glyph);
    else {
      const phase = (t - 1.1) / 5.2;
      for (let i = 0; i < pieces.length; i++) {
        const piece = pieces[i];
        // Keep the fully opened ring turning for about two thirds of a second.
        const start = 0.044 + i * 0.036,
          end = start + 0.52;
        const amount = ease((phase - start) / 0.105) * ease((end + 0.105 - phase) / 0.105);
        ctx.save();
        if (!amount) solid(ctx, piece.outline);
        else {
          const slot = tau * (i / 9 - 0.25);
          // Unwrap at the midpoint of each peel so crossing +/- pi is continuous.
          const mid = phase < 0.5 ? start + 0.0525 : end + 0.0525;
          const turns = Math.round((slot + tau * mid - piece.angle) / tau);
          const travel = slot + tau * (phase - turns) - piece.angle;
          ctx.rotate(piece.angle + amount * travel);
          if (amount === 1) ctx.fill(liquid);
          else {
            ctx.beginPath();
            for (const [x, y, dx, dy] of piece.morph) ctx.lineTo(x + dx * amount, y + dy * amount);
            ctx.closePath();
            ctx.fill();
            ctx.lineWidth = 0.75 * (1 - amount);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }
    ctx.restore();
  };
}
