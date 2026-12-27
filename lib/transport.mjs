// SPDX-License-Identifier: Apache-2.0
import { Agent } from "undici";

// Match the controlled-service policy on both HTTPS and PostgreSQL. One named
// group means an incompatible peer fails before it receives credentials.
export const hybridTLS = Object.freeze({
  minVersion: "TLSv1.3",
  maxVersion: "TLSv1.3",
  ecdhCurve: "X25519MLKEM768",
  ciphers: "TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256",
  rejectUnauthorized: true,
});

const privateDispatcher = new Agent({ connect: hybridTLS });
const destinations = new Set([
  "https://auth.citrate.ai",
  "https://rpc.citrate.ai",
  "https://ethereum-magicians.org",
  "https://citrate-commons.vercel.app",
]);
export function hybridFetch(url, init) {
  const target = new URL(url);
  if (!destinations.has(target.origin) || target.username || target.password) {
    throw new Error("Unsupported service");
  }
  return fetch(url, {
    ...init,
    dispatcher: privateDispatcher,
    redirect: "error",
    credentials: "omit",
  });
}
