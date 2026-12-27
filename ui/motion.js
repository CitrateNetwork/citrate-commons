// SPDX-License-Identifier: Apache-2.0
import { createLoader } from "./loader.js";

// One clock for the header and the hero. Resume from the last visible pose.
export function frameClock(draw) {
  let frame = null,
    previous = null,
    next = 0,
    step = 1000 / 30;
  function tick(now) {
    if (now >= next - 0.5) {
      const start = performance.now();
      draw(previous === null ? 0 : Math.min(now - previous, 80) / 1000);
      previous = now;
      if (performance.now() - start > 10) step = 1000 / 20;
      next = (next > 0 && now - next < step ? next : now) + step;
    }
    if (frame !== null) frame = requestAnimationFrame(tick);
  }
  return (running) => {
    if (running && frame === null) {
      previous = null;
      next = 0;
      frame = requestAnimationFrame(tick);
    } else if (!running && frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  };
}

function surface(host, width, height, ratio, paint) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  let time = 0;
  return {
    host,
    canvas,
    visible: false,
    draw(elapsed) {
      time += elapsed;
      ctx.clearRect(0, 0, width, height);
      paint(ctx, time);
      if (!canvas.isConnected) {
        host.prepend(canvas);
        host.classList.add("moving");
      }
    },
    reset() {
      host.classList.remove("moving");
      canvas.remove();
      time = 0;
    },
  };
}

export function animate(reduced) {
  const root = document.getElementById("main");
  const emblem = document.getElementById("emblem");
  const toggle = document.getElementById("motion");
  const storageKey = "commons.pause";
  let paused = false,
    hero,
    scene,
    button;
  try {
    paused = localStorage.getItem(storageKey) === "1";
  } catch {}
  const layers = new Set();
  const running = () => !paused && !reduced.matches && !document.hidden;
  const clock = frameClock((dt) => {
    for (const layer of layers) {
      if (!layer.visible) continue;
      try {
        layer.draw(dt);
      } catch {
        release(layer);
      }
    }
    if (!layers.size) update();
  });
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries)
      for (const layer of layers) {
        if (layer.host === entry.target) layer.visible = entry.isIntersecting;
      }
    update();
  });
  function update() {
    if (reduced.matches) for (const layer of layers) layer.reset();
    const label = paused ? "Play animations" : "Pause animations";
    toggle.hidden = !!hero || reduced.matches || !layers.size;
    toggle.textContent = label;
    if (button) {
      button.hidden = reduced.matches || !layers.size;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.classList.toggle("paused", paused);
    }
    clock(running() && [...layers].some((layer) => layer.visible));
  }
  function flip() {
    paused = !paused;
    try {
      localStorage.setItem(storageKey, paused ? "1" : "0");
    } catch {}
    update();
  }
  function attach(layer) {
    if (!layer) return;
    layers.add(layer);
    observer.observe(layer.host);
    update();
  }
  function release(layer) {
    observer.unobserve(layer.host);
    layer.reset();
    layers.delete(layer);
  }
  function route() {
    const current = root.querySelector(".hero");
    if (current === hero) return;
    if (scene) release(scene);
    scene = null;
    hero = current;
    button = null;
    if (hero) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "motion";
      button.onclick = flip;
      hero.append(button);
      import("./torus.js")
        .then(({ paintOrbit }) => {
          if (current !== hero || !current.isConnected) return;
          const scale = window.innerWidth <= 650 ? 1 : Math.min(2, devicePixelRatio || 1);
          scene = surface(hero, 580, 280, scale, paintOrbit);
          attach(scene);
        })
        .catch(() => {}); // A failed enhancement leaves the static orbit in place.
    }
    update();
  }
  toggle.onclick = flip;
  reduced.addEventListener("change", update);
  document.addEventListener("visibilitychange", update);
  new MutationObserver(route).observe(root, { childList: true });
  route();
  // Read the cached logo as data. Never insert fetched markup into the document.
  fetch("/mark.svg", { cache: "force-cache", redirect: "error" })
    .then((response) => {
      if (!response.ok) throw new Error("Static logo only");
      return response.text();
    })
    .then((svg) => attach(surface(emblem, 174, 174, 1, createLoader(svg))))
    .catch(() => {});
}
