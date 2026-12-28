import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const origin = "http://localhost:3000";
const env = {
  ...process.env,
  APP_URL: origin,
  NEXT_PUBLIC_APP_URL: origin,
  BETTER_AUTH_URL: origin,
  BETTER_AUTH_SECRET: randomUUID(),
  GOOGLE_AUTH_ENABLED: "false",
  NEXT_PUBLIC_GOOGLE_AUTH_ENABLED: "false",
  AUTH_DATABASE_LAYOUT: "private",
  VERCEL_ENV: "development",
};

function verify(scenario, databaseUrl) {
  execFileSync(process.execPath, [
    "--conditions=react-server", "--import", "tsx",
    "scripts/database/verify-talvy.mjs", scenario,
  ], { env: { ...env, DATABASE_URL: databaseUrl, TALVY_TEST_DATABASE: databaseUrl }, encoding: "utf8" });
}

test("anonymous Talvy callers have catalog access only and cannot write via MCP or RPC", () => {
  verify("anonymous", "postgresql://unused@127.0.0.1:1/unused");
});

const pgBin = spawnSync("pg_config", ["--bindir"], { encoding: "utf8" }).stdout?.trim();
const bin = (name) => pgBin ? join(pgBin, name) : name;
const hasPostgres = spawnSync(bin("initdb"), ["--version"]).status === 0;

test("Talvy isolates shoppers and requires a single admin decision for fulfillment replay", {
  skip: !hasPostgres && "PostgreSQL server binaries are unavailable",
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "talvy-"));
  const data = join(dir, "pg");
  let started = false;
  t.after(() => {
    if (started) execFileSync(bin("pg_ctl"), ["-D", data, "-m", "fast", "stop"]);
    rmSync(dir, { recursive: true, force: true });
  });
  const password = randomUUID();
  const passwordFile = join(dir, "password");
  writeFileSync(passwordFile, password, { mode: 0o600 });
  execFileSync(bin("initdb"), [
    "-D", data, "-U", "postgres", "--auth=scram-sha-256",
    "--pwfile", passwordFile, "--locale=C", "-E", "UTF8",
  ]);

  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  execFileSync(bin("pg_ctl"), [
    "-D", data, "-l", join(dir, "postgres.log"),
    "-o", `-h 127.0.0.1 -p ${port} -k ''`, "start",
  ]);
  started = true;

  const url = (role) => `postgresql://${role}:${password}@127.0.0.1:${port}/postgres`;
  execFileSync(bin("psql"), [
    "-X", "-v", "ON_ERROR_STOP=1", "-f", "scripts/database/bootstrap-roles.sql",
    "-c", `alter role app_runtime password '${password}'; alter role app_migrator password '${password}'`,
    url("postgres"),
  ]);
  execFileSync(process.execPath, ["--import", "tsx", "scripts/database/migrate.ts"], {
    env: { ...env, MIGRATION_DATABASE_URL: url("app_migrator") },
  });
  execFileSync(bin("psql"), [
    "-X", "-v", "ON_ERROR_STOP=1", "-f", "scripts/database/fixtures/talvy.sql", url("postgres"),
  ]);
  verify("store", url("app_runtime"));
  const audit = execFileSync(bin("psql"), [
    "-XAt", "-c",
    "select operator_user_id, target_id, reason from app_private.fulfillment_replay_audit",
    url("postgres"),
  ], { encoding: "utf8" });
  assert.equal(audit.trim(), "bob|cs_private|Retry after recovery");
});
