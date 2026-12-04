#!/usr/bin/env node
/**
 * Recreate the `fixtures/sandbox` git repository deterministically.
 *
 * The sandbox fixture is a small repo with a realistic workflow: linear
 * foundation work, a feature branch, and a merge — used by the git engine
 * tests and the chapter-generation engine.
 *
 * Running this script wipes and recreates `fixtures/sandbox` (including its
 * .git directory) with fixed author/date data, so tests are reproducible.
 *
 * Usage: node scripts/make-fixture.mjs
 */

import { spawnSync } from "node:child_process";
import { rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = join(ROOT, "fixtures", "sandbox");

// Fixed identity + base date so history is deterministic.
const AUTHOR_NAME = "Commit Replay Demo";
const AUTHOR_EMAIL = "demo@commitreplay.dev";
// Start at 2024-01-15T10:00:00Z, +2h per commit.
function commitDate(i) {
  return new Date(Date.UTC(2024, 0, 15, 10 + 2 * i, 0, 0)).toISOString();
}

function git(args, opts = {}) {
  const res = spawnSync("git", args, {
    cwd: FIXTURE,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: AUTHOR_NAME,
      GIT_AUTHOR_EMAIL: AUTHOR_EMAIL,
      GIT_COMMITTER_NAME: AUTHOR_NAME,
      GIT_COMMITTER_EMAIL: AUTHOR_EMAIL,
      GIT_AUTHOR_DATE: opts.date,
      GIT_COMMITTER_DATE: opts.date,
    },
  });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed:\n${res.stderr}`);
  }
  return res.stdout.trim();
}

function commit(message, date, i) {
  git(["add", "-A"]);
  git(["commit", "-m", message, "--no-gpg-sign"], { date });
  return git(["rev-parse", "HEAD"]);
}

function write(relPath, content) {
  const p = join(FIXTURE, relPath);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
}

// --- recreate from scratch ---
rmSync(FIXTURE, { recursive: true, force: true });
mkdirSync(FIXTURE, { recursive: true });
git(["init", "--initial-branch=master"]);
git(["config", "user.name", AUTHOR_NAME]);
git(["config", "user.email", AUTHOR_EMAIL]);

let i = 0;
// 1. foundation
write("package.json", JSON.stringify({ name: "sandbox", version: "0.1.0", type: "module" }, null, 2) + "\n");
write("index.ts", "import { greet } from './src/index.js';\n\nconsole.log(greet('world'));\n");
write("src/index.ts", "export function greet(name: string): string {\n  return `Hello, ${name}!`;\n}\n");
commit("feat: project foundation", commitDate(i++));

// 2. auth module
write("src/auth.ts", "export interface User { id: string; name: string }\n\nexport function authenticate(token: string): User | null {\n  if (!token) return null;\n  return { id: 'u_1', name: 'Demo' };\n}\n");
commit("feat: add authentication module", commitDate(i++));

// 3. use auth in entry point
write("index.ts", "import { greet } from './src/index.js';\nimport { authenticate } from './src/auth.js';\n\nconst user = authenticate(process.env.TOKEN ?? '');\nconsole.log(greet(user?.name ?? 'world'));\n");
commit("chore: add entry point using greet", commitDate(i++));

// --- feature branch: new UI ---
git(["checkout", "-b", "feature/new-ui"]);
write("src/ui.ts", "export function renderButton(label: string): string {\n  return `<button>${label}</button>`;\n}\n");
commit("feat: add UI component", commitDate(i++));
write("styles.css", ".button { padding: 8px 16px; border-radius: 4px; }\n");
commit("feat: add UI styling and button renderer", commitDate(i++));

// --- merge feature branch into master ---
git(["checkout", "master"]);
git(["merge", "--no-ff", "--no-edit", "feature/new-ui"], { date: commitDate(i++) });

// 6. follow-up on master
write("src/format.ts", "export function formatCurrency(cents: number): string {\n  return `$${(cents / 100).toFixed(2)}`;\n}\n");
commit("feat: utility to format strings", commitDate(i++));

// 7. tag the release point
git(["tag", "-a", "v1.0.0", "-m", "First usable version"]);

const head = git(["rev-parse", "HEAD"]);
console.log(`[fixture] recreated ${FIXTURE}`);
console.log(`[fixture] HEAD = ${head}`);
console.log(`[fixture] commits: ${i}, branches: master + feature/new-ui, tag: v1.0.0`);
