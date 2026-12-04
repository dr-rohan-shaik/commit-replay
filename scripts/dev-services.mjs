#!/usr/bin/env node
/**
 * Start local development services: PostgreSQL (embedded) + Redis (portable).
 *
 * - PostgreSQL 19 via embedded-postgres, listening on 127.0.0.1:5433
 *   Data directory: .services/pg-data (persistent across restarts)
 * - Redis on 127.0.0.1:6379 using .services/redis/redis-server.exe
 *
 * The script stays in the foreground; Ctrl+C stops the services it started.
 * Already-running services are detected and left untouched.
 *
 * Usage: pnpm --filter root dev:services   (or: node scripts/dev-services.mjs)
 */

import EmbeddedPostgres from "embedded-postgres";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const PG_PORT = 5433;
export const PG_USER = "postgres";
export const PG_PASSWORD = "commitreplay";
export const PG_DB = "commit_replay";
export const REDIS_PORT = 6379;

export const DATABASE_URL = `postgresql://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${PG_PORT}/${PG_DB}?schema=public`;
export const REDIS_URL = `redis://127.0.0.1:${REDIS_PORT}`;

/** Check whether something is listening on the given TCP port. */
function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.setTimeout(1000);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

/**
 * The machine lacks the standard VC++ runtime DLLs (only the .NET variants are
 * installed), so postgres.exe fails with STATUS_DLL_NOT_FOUND unless they are
 * placed next to it. We vendor them in .services/vc-redist and copy them into
 * the package's bin dir on every run (node_modules is ephemeral).
 */
function ensureVcRuntime(binDir) {
  const srcDir = join(ROOT, ".services", "vc-redist", "x64");
  if (!existsSync(srcDir)) return;
  for (const dll of [
    "msvcp140.dll",
    "msvcp140_codecvt_ids.dll",
    "vcruntime140.dll",
    "vcruntime140_1.dll",
    "concrt140.dll",
  ]) {
    const target = join(binDir, dll);
    const source = join(srcDir, dll);
    if (existsSync(source) && !existsSync(target)) copyFileSync(source, target);
  }
}

async function startRedis() {
  if (await isPortOpen(REDIS_PORT)) {
    console.log(`[redis] already listening on :${REDIS_PORT} — leaving it alone`);
    return null;
  }
  const exe = join(ROOT, ".services", "redis", "redis-server.exe");
  if (!existsSync(exe)) {
    throw new Error(`redis-server.exe not found at ${exe}`);
  }
  const conf = join(ROOT, ".services", "dev-redis.conf");
  const child = spawn(exe, existsSync(conf) ? [conf] : [], {
    cwd: ROOT,
    stdio: ["ignore", "inherit", "inherit"],
    windowsHide: true,
  });
  child.unref();
  // Wait for the port to accept connections.
  for (let i = 0; i < 30; i++) {
    if (await isPortOpen(REDIS_PORT)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!(await isPortOpen(REDIS_PORT))) throw new Error("redis did not come up in time");
  console.log(`[redis] started (pid ${child.pid}) on :${REDIS_PORT}`);
  return child;
}

async function startPostgres() {
  if (await isPortOpen(PG_PORT)) {
    console.log(`[postgres] already listening on :${PG_PORT} — leaving it alone`);
    return null;
  }

  // Resolve the @embedded-postgres/windows-x64 package's native bin directory.
  const pnpmDir = join(ROOT, "node_modules", ".pnpm");
  let pkgDir = "";
  if (existsSync(pnpmDir)) {
    const entries = readdirSync(pnpmDir);
    const match = entries.find((e) => e.startsWith("@embedded-postgres+windows-x64"));
    if (match) {
      pkgDir = join(pnpmDir, match, "node_modules", "@embedded-postgres", "windows-x64");
    }
  }
  if (!pkgDir || !existsSync(pkgDir)) {
    pkgDir = join(ROOT, "node_modules", "@embedded-postgres", "windows-x64");
  }
  ensureVcRuntime(join(pkgDir, "native", "bin"));

  const dataDir = join(ROOT, ".services", "pg-data");
  const firstRun = !existsSync(join(dataDir, "PG_VERSION"));

  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: PG_USER,
    password: PG_PASSWORD,
    port: PG_PORT,
    persistent: true,
    // Force UTF-8 + C locale: the machine's default WIN1252 encoding cannot
    // store arbitrary Unicode (emoji, arrows, non-Latin commit messages).
    initdbFlags: ["--encoding=UTF8", "--no-locale"],
    onLog: (msg) => process.stdout.write(`[postgres] ${msg}`),
    onError: (msg) => process.stderr.write(`[postgres] ${msg}\n`),
  });

  if (firstRun) {
    console.log("[postgres] initialising cluster in .services/pg-data ...");
    await pg.initialise();
  }
  console.log(`[postgres] starting on 127.0.0.1:${PG_PORT} ...`);
  await pg.start();

  const client = pg.getPgClient();
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [PG_DB]);
    if (exists.rowCount === 0) {
      console.log(`[postgres] creating database "${PG_DB}" ...`);
      await pg.createDatabase(PG_DB);
    }
  } finally {
    await client.end();
  }

  console.log("[postgres] ready");
  console.log(`[postgres] DATABASE_URL=${DATABASE_URL}`);
  return pg;
}

async function main() {
  console.log("[services] starting development services ...");

  const redis = await startRedis();
  const pg = await startPostgres();

  console.log("[services] all services up. Press Ctrl+C to stop.");

  let stopping = false;
  async function shutdown(code) {
    if (stopping) return;
    stopping = true;
    console.log("[services] shutting down ...");
    try {
      if (pg) await pg.stop();
    } catch (err) {
      console.error("[services] error while stopping postgres:", err);
    }
    process.exit(code);
  }

  process.on("SIGINT", () => void shutdown(0));
  process.on("SIGTERM", () => void shutdown(0));
  process.on("uncaughtException", (err) => {
    console.error("[services] uncaught exception:", err);
    void shutdown(1);
  });
  process.on("unhandledRejection", (err) => {
    console.error("[services] unhandled rejection:", err);
    void shutdown(1);
  });
}

main().catch((err) => {
  console.error("[services] failed:", err);
  process.exit(1);
});
