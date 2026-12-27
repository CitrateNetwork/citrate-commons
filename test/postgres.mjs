// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { connect } from "../lib/store.mjs";

// Shared by the integration suite and the optional offline browser exercise.
// Always provision a separate, minimally privileged login on a disposable cluster.
export async function provision(target) {
  // Check both the requested destination and the actual database before DDL.
  // A local tunnel, the app database or an existing test DB must not be touched.
  assert.ok(
    /^postgresql:\/\/(?:[a-z0-9_]+(?::[a-zA-Z0-9_-]+)?@)?127\.0\.0\.1:[1-9][0-9]{3,4}\/commons_test_[a-f0-9]{16}$/u.test(
      target,
    ),
    "Expected a dedicated PostgreSQL test database on IPv4 loopback",
  );
  const sql = connect(target);
  try {
    const [check] = await sql`SELECT current_database() AS name, host(inet_server_addr()) AS ip,
      current_setting('commons.test_cluster',true) AS isolated, current_schema() AS namespace,
      EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace) AS occupied`;
    assert.equal(check.name, new URL(target).pathname.slice(1));
    assert.equal(check.ip, "127.0.0.1");
    assert.equal(check.isolated, "isolated");
    assert.equal(check.namespace, "public");
    assert.equal(check.occupied, false);
    const url = new URL(target);
    url.username = "commons_web";
    url.password = randomUUID();
    const ddl = await sql.reserve();
    try {
      await ddl.file(fileURLToPath(new URL("../schema.sql", import.meta.url)));
      await ddl.unsafe("CREATE ROLE commons_web LOGIN PASSWORD '" + url.password + "'");
      for (const name of ["profile", "forum", "participation", "runtime"]) {
        const migration = fileURLToPath(new URL("../migrations/" + name + ".sql", import.meta.url));
        await ddl.file(migration);
        await ddl.file(migration);
      }
    } finally {
      ddl.release();
    }
    return { sql, url };
  } catch (error) {
    await sql.end({ timeout: 3 });
    throw error;
  }
}
