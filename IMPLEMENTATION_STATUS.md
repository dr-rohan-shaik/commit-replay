# Implementation Status

Last updated: Milestone 0.3 (Phase 0) — services + database + git engine verified

## Completed

- Environment inspected: Node 26.13.1, git 2.56.1, pnpm 9.15.9. Docker unavailable on
  this Windows machine; real services provisioned locally instead.
- Local real services on Windows (no Docker):
  - **Redis 5.0.14.1** (tporadowski portable build) in `.services/redis`,
    running on 127.0.0.1:6379 — verified `PING`→`PONG`.
  - **PostgreSQL 19.0** via `embedded-postgres` (windows-x64 binaries) in
    `.services/pg-data`, listening on 127.0.0.1:5433, database `commit_replay`
    created; managed by `scripts/dev-services.mjs`.
  - Machine lacked the standard VC++ runtime DLLs (only .NET variants installed),
    which made postgres.exe fail with STATUS_DLL_NOT_FOUND. Solved by vendoring
    `msvcp140.dll`/`vcruntime140*.dll`/`concrt140.dll` into `.services/vc-redist`
    and copying them next to postgres.exe at service start (see
    `ensureVcRuntime()` in `scripts/dev-services.mjs`).
- Monorepo scaffold: pnpm workspaces + turbo, root `tsconfig.base.json`,
  per-package tsconfigs, shared eslint 9 config.
- **Prisma 7.10.1** with 31-model schema, all relations validated and fixed
  (`packages/database/prisma/schema.prisma`):
  - Initial migration `20261204222738_init` applied to `commit_replay`.
  - Prisma 7 style: URL moved to `prisma.config.ts`, client uses the
    `@prisma/adapter-pg` driver adapter (no datasource url in schema).
  - Client generated to `packages/database/src/generated/prisma` (gitignored).
  - Round-trip smoke test passes (`packages/database/scripts/smoke.mts`):
    User → Organization → Repository → Commit insert + relation query + cleanup.
- **Git engine** (`packages/git`): hardened CLI wrapper (arg array, no shell,
  timeouts, 256 MiB output cap, `GIT_TERMINAL_PROMPT=0`), blob-less clone
  (`--filter=blob:none`), record-separator log parsing (`%x1e`/`%x1f` + numstat
  with rename support), for-each-ref branch/tag listing, unified diffs.
  Runtime-verified against `fixtures/sandbox`: 6 commits incl. merge, 2 branches,
  1 tag, dates/authors/numstat all correct.
- Fixture repository `fixtures/sandbox` with realistic history.
- `apps/web`: Next.js 15 App Router + Tailwind 4 + landing page + `/api/health`.
- `apps/worker`: package scaffold (queue consumer to be implemented next).

## In progress

- Milestone 0.4: chapter-generation engine (`packages/analysis`) + indexing worker
  pipeline (clone → log → persist commits/files → chapterize).

## Blocked / credentials required

- GitHub OAuth app credentials (`GITHUB_CLIENT_ID/SECRET`) — needed for real sign-in.
  Boundary implemented regardless; app runs in demo mode without them.
- GitHub App credentials — needed for private repos + webhooks.
- Stripe keys — billing boundary env-gated.
- AI provider keys — AI layer env-gated, disabled by default for private source.

## Next exact task

1. `pnpm analysis` package: deterministic chapterization from commit list
   (time-gap + topic heuristics, no AI required).
2. Worker indexing pipeline: clone (fixture path or GitHub URL) → `Git.log` →
   upsert Repository/Branch/Tag/Commit/ChangedFile rows → build chapters.
3. Web: repo input page + indexing progress + replay viewer skeleton.
