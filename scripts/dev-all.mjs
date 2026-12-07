#!/usr/bin/env node
/**
 * One-command dev startup — everything in a single terminal:
 *
 *   pnpm run dev:all
 *
 * What it does, in order:
 *   1. Frees port 3000 if a stale node dev server from a previous run holds it
 *   2. Builds packages/analysis and packages/git to dist/ (required entry
 *      points for both the worker and the web app)
 *   3. Starts embedded Postgres (:5433) + Redis (:6379) if not already up
 *   4. Starts the worker (tsx watch) and the web app (next dev) in parallel
 *
 * Reliability rules:
 *   - Processes are spawned directly (node → tsx/next), no pnpm/cmd.exe middle
 *     layer, so the process tree is simple and fully killable.
 *   - If any long-running process dies, ALL processes are stopped (no
 *     half-alive stacks where the worker keeps running without the web app).
 *   - Ctrl+C (or closing the terminal) stops the whole tree — no orphaned
 *     servers left listening on port 3000.
 */

import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = join(ROOT, 'apps', 'web');
const WORKER_DIR = join(ROOT, 'apps', 'worker');
const WEB_PORT = 3000;

const SERVICES_SENTINEL = /all services up/;
const SERVICES_TIMEOUT_MS = 180_000; // first run: postgres initdb can be slow

let shuttingDown = false;
const longRunning = [];

/** Spawn a child and prefix its output lines with [name]. */
function prefixed(name, cmd, args, opts = {}) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    ...opts,
  });

  if (child.stdout) {
    let buffer = '';
    const ondata = (chunk) => {
      buffer += chunk.toString();
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (line) console.log(`[${name}] ${line}`);
      }
    };
    child.stdout.on('data', ondata);
    if (child.stderr) child.stderr.on('data', ondata);
    child.on('exit', () => {
      if (buffer.trim()) console.log(`[${name}] ${buffer.trim()}`);
    });
  }

  return child;
}

/** Kill a child's whole process tree (Windows: taskkill /T /F). */
function killTree(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
    stdio: 'ignore',
    windowsHide: true,
  });
}

/** Stop everything and exit. Safe to call multiple times. */
function shutdown(reason, code) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (reason) console.log(`\n[dev] ${reason} — stopping everything ...`);
  for (const child of longRunning) killTree(child);
  // Give taskkill a moment to take down the trees, then leave.
  setTimeout(() => process.exit(code), 1500);
}

process.on('SIGINT', () => shutdown('Ctrl+C received', 0));
process.on('SIGTERM', () => shutdown('terminated', 0));
process.on('exit', () => {
  for (const child of longRunning) killTree(child);
});

/**
 * Remove stale node.exe servers from a port. Refuses (exit 1) if a
 * non-node process holds the port — that needs a human decision.
 */
async function freePortOfStaleNodeServers(port) {
  const script =
    `$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue; ` +
    `foreach ($x in $c) { ` +
    `$p = Get-Process -Id $x.OwningProcess -ErrorAction SilentlyContinue; ` +
    `if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id $p.Id -Force; Write-Output "stale $($p.Id)" } ` +
    `elseif ($p) { Write-Output "foreign $($p.ProcessName) $($p.Id)" } }`;

  const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const out = await new Promise((resolve) => {
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.stderr.on('data', () => {});
    child.on('exit', () => resolve(text));
    child.on('error', () => resolve(text));
  });

  for (const line of out.split(/\r?\n/).filter(Boolean)) {
    if (line.startsWith('stale ')) {
      console.log(`[dev] killed stale node server on :${port} (pid ${line.split(' ')[1]})`);
    } else if (line.startsWith('foreign ')) {
      const [, procName, pid] = line.split(' ');
      console.error(`[dev] port ${port} is held by ${procName} (pid ${pid}) — not killing a non-dev process.`);
      console.error(`[dev] close it yourself or change WEB_PORT, then run dev:all again.`);
      process.exit(1);
    }
  }
}

/** Resolve a promise when the child's stdout matches `sentinel`, or timeout. */
function waitForSentinel(child, sentinel, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, timeoutMs);
    const ondata = (chunk) => {
      if (sentinel.test(chunk.toString())) {
        clearTimeout(timer);
        cleanup();
        resolve(true);
      }
    };
    function cleanup() {
      clearTimeout(timer);
      child.stdout.off('data', ondata);
    }
    child.stdout.on('data', ondata);
  });
}

async function main() {
  console.log('Starting everything in one terminal (Postgres, Redis, worker, web) ...');
  console.log('Press Ctrl+C to stop all\n');

  await freePortOfStaleNodeServers(WEB_PORT);

  // Phase 0 — build workspace packages that ship compiled output. The web app
  // and the worker resolve @commit-replay/ai, @commit-replay/analysis and
  // @commit-replay/git via their dist/ entry points, so dist must exist and be
  // current before either starts. Incremental tsc keeps this fast; tsx watch
  // restarts on dist changes, so edits to those packages need this script
  // re-run (or a manual `pnpm --filter @commit-replay/<pkg> build`).
  for (const pkg of ['analysis', 'git', 'ai']) {
    const dir = join(ROOT, 'packages', pkg);
    console.log(`[dev] building packages/${pkg} ...`);
    const tsc = spawn(process.execPath, [join(dir, 'node_modules', 'typescript', 'bin', 'tsc')], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    tsc.stdout.on('data', (d) => (out += d));
    tsc.stderr.on('data', (d) => (out += d));
    const code = await new Promise((resolve) => tsc.on('exit', resolve));
    if (code !== 0) {
      process.stdout.write(out);
      console.error(`[dev] packages/${pkg} failed to build (exit ${code}) — fix the TypeScript errors above.`);
      process.exit(1);
    }
  }

  // Phase 1 — services. One-shot when everything is already listening;
  // stays alive holding embedded Postgres when it started it.
  console.log('[dev] checking services (Postgres :5433, Redis :6379) ...');
  const services = prefixed('services', process.execPath, [join(ROOT, 'scripts', 'dev-services.mjs')]);
  let sentinelSeen = false;
  const up = waitForSentinel(services, SERVICES_SENTINEL, SERVICES_TIMEOUT_MS).then((ok) => {
    sentinelSeen = true;
    return ok;
  });
  services.on('exit', (code) => {
    if (sentinelSeen || shuttingDown) return;
    shutdown(`services failed to start (exit code ${code})`, 1);
  });
  const servicesUp = await up;
  if (!servicesUp) {
    console.error(`[dev] services did not report ready within ${SERVICES_TIMEOUT_MS / 1000}s`);
    killTree(services);
    process.exit(1);
  }

  // Phase 2 — worker + web, in parallel.
  console.log('[dev] starting worker and web ...\n');
  const worker = prefixed(
    'worker',
    process.execPath,
    [join(WORKER_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'watch', 'src/index.ts'],
    { cwd: WORKER_DIR },
  );
  // On Windows, running next/bin/next directly can fail due to ESM/CJS interop.
  // Use npx.cmd (Windows command wrapper) for cross-platform compatibility.
  const npmBinDir = dirname(process.execPath);
  const npxCmd = join(npmBinDir, 'npx.cmd');
  // Use cmd.exe /c wrapper to invoke npx.cmd properly on Windows.
  const web = prefixed(
    'web',
    'cmd.exe',
    ['/c', npxCmd, 'next', 'dev', '--port', String(WEB_PORT)],
    { cwd: WEB_DIR, stdio: ['ignore', 'inherit', 'inherit'] },
  );
  longRunning.push(worker, web);

  for (const [child, name] of [
    [worker, 'worker'],
    [web, 'web'],
  ]) {
    child.on('exit', (code) => {
      if (shuttingDown) return;
      shutdown(`${name} exited unexpectedly (code ${code ?? '?'})`, code ?? 1);
    });
  }

  console.log(`[dev] ready: web http://localhost:${WEB_PORT} · worker on queue · services up`);
  console.log('[dev] Ctrl+C stops everything (no orphans left behind)\n');

  // Wait for the first long-running child to exit (or signal), then shutdown.
  await Promise.race(
    longRunning.map((child) =>
      new Promise((resolve) => child.on('exit', resolve)),
    ),
  );
  if (!shuttingDown) shutdown('a child process exited', 1);
}

main().catch((err) => {
  console.error('[dev] fatal:', err);
  shutdown('fatal error', 1);
});
