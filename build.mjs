import { cp, mkdir } from "node:fs/promises";
await mkdir("public", { recursive: true });
for (const name of [
  "index.html",
  "style.css",
  "mark.svg",
  "orbit.svg",
  "main.js",
  "motion.js",
  "loader.js",
  "torus.js",
  "format.js",
  "studio.js",
  "studio.css",
  "comms.js",
  "community.js",
  "community.css",
  "forum.js",
  "forum.css",
  "profile.js",
  "profile.css",
]) {
  await cp("ui/" + name, "public/" + name);
}
