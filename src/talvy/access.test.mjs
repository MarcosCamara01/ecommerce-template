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
  CRON_SECRET: randomUUID(),
};

function verify(scenario, databaseUrl, state = "") {
  return execFileSync(process.execPath, [
    "--conditions=react-server", "--import", "tsx",
    "scripts/database/verify-talvy.mjs", scenario,
  ], { env: { ...env, DATABASE_URL: databaseUrl, TALVY_TEST_DATABASE: databaseUrl, TALVY_TEST_STATE: state }, encoding: "utf8" });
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
    // PostgreSQL on macOS refuses to start without a locale.
  ], { env: { ...process.env, LC_ALL: "C" } });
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
  const psql = (...args) => execFileSync(bin("psql"), [
    "-XAt", "-v", "ON_ERROR_STOP=1", ...args, url("postgres"),
  ], { encoding: "utf8" }).trim();
  psql("-f", "scripts/database/fixtures/talvy.sql");
  const state = verify("store", url("app_runtime"));
  verify("resume", url("app_runtime"), state);
  assert.equal(
    psql("-c", "select operator_user_id, target_id, reason from app_private.fulfillment_replay_audit"),
    "bob|cs_private|Retry after recovery",
  );

  assert.match(
    psql("-c", "select string_agg(token_hash, ',') from app_private.mcp_grants"),
    /^[0-9a-f]{64}$/,
  );

  const live = "select count(*) from app_private.talvy_confirmations";
  verify("sweep", url("app_runtime"));
  assert.equal(psql("-c", live), "2");
  psql("-c", `
    set search_path = app_private;
    insert into talvy_ui_state select tenant_id, user_id, session_id, 'k', '1', 1 from talvy_sessions;
    update talvy_confirmations set expires_at = 1;
    update talvy_refs set expires_at = 1;
    update talvy_ledger_entries set created_at = 1;
    update talvy_ui_events set created_at = 1;
    update talvy_sessions set updated_at = 1;
    update mcp_grants set expires_at = to_timestamp(1);
  `);
  verify("sweep", url("app_runtime"));
  // One scrubbed ref per session stays, so an old ref name is never reused.
  assert.equal(psql("-c", `
    set search_path = app_private;
    select (select count(*) from talvy_confirmations), (select count(*) from talvy_ledger_entries),
      (select count(*) from talvy_ui_events), (select count(*) from talvy_ui_state),
      (select count(*) from talvy_sessions), (select count(*) from talvy_refs where entity <> ''),
      (select count(*) from mcp_grants)
  `).split("\n").at(-1), "0|0|0|0|0|0|0");

  // Every app_runtime grant still matches the exact allowlist.
  execFileSync(process.execPath, ["--import", "tsx", "scripts/database/verify.ts"], {
    env: { ...env, VERIFY_DATABASE_URL: url("app_runtime") },
  });
});
