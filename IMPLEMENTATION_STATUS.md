# Implementation Status

Last updated: Milestone 0.7 — Security audit fixes + production hardening complete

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
- **Git auth via http.extraheader** — no tokens in clone URLs; `Git.exec`
  injects `-c http.extraheader=Authorization: Bearer <token>` globally.
- Fixture repository `fixtures/sandbox` with realistic history.
- **Analysis package** (`packages/analysis`): deterministic chapterization
  (time-gap, topic, merge/tag boundaries) + template narration (`narrate.ts`).
- **Worker indexing pipeline** (`apps/worker/src/pipeline.ts`):
  - Clone (fixture path or GitHub URL) → `Git.log` (paginated, resumable) →
    upsert Repository/Branch/Tag/Commit/ChangedFile → build chapters → narration
  - **Atomic derived-data swap**: chapters/branches/tags deleted + rebuilt in a
    single transaction; a failed swap leaves the last good replay untouched
    (verified live — FK failure mid-swap rolled back cleanly)
  - **Changed files are checkpoint-safe**: inserted incrementally per batch and
    deduped by `ChangedFile @@unique([commitId, path])`; the swap never wipes them
  - **Chapter linking in one pass**: commits attach to the created `ChangeChapter.id`
    (never a git sha) — verified 0 orphaned FK references
  - **Resumable checkpoint**: reads `job.checkpoint`, skips already-persisted commits
  - **Pagination** via `Git.log` with `skip`/`maxCount` (no 10k commit cap)
  - **Blobless clone with authenticated lazy fetches**
- **Queue** (`apps/worker/src/queue.ts`): Redis-backed with
  - Max 3 retries, dead-letter queue (`cr:queue:index:dead-letter`) — enforced in
    both `requeue` and `recoverOrphans` (no crash loops across worker restarts)
  - `recoverOrphans` re-enqueues each orphan **exactly once** (no duplicate runs)
  - Idempotency set (`cr:idempotency:index`) on enqueue
  - `requeue` method for worker to call on failure
- **Worker entry** (`apps/worker/src/index.ts`) — calls `requeue` on error
- **Web** (`apps/web`): Next.js 15 App Router + Tailwind 4
  - Landing page + `/api/health`
  - Repository input page (GitHub URL or local path gated by `ALLOW_LOCAL_INDEXING`)
  - Real-time SSE progress (`/api/events/[jobId]`)
  - Replay viewer: timeline, chapter cards, commit diffs, narration
  - AI narration regenerate endpoint with SSRF protection
- **Authorization** (`apps/web/lib/session.ts`):
  - `getCurrentUser` returns **null for anonymous requests** — no silent demo impersonation
  - `requireRepoAccess(repoId, user)` / `requireRepoAccessByName(owner, name, user)`
    enforce **organization membership**: user org must match repo org (demo user included)
  - 401 guards on all repo-scoped routes: repos CRUD, share, narration PATCH/regenerate,
    compare, events SSE; repo page redirects anonymous visitors to `/`
  - Landing page "Recent Replays" scoped to the signed-in user's organization
- **Demo mode** (`apps/web/lib/workspace.ts`):
  - `/api/auth/github` without OAuth credentials signs in as the demo user via a **real
    DB session** (30-day, httpOnly cookie) — no anonymous fallback anywhere
  - `getDemoWorkspace` idempotently ensures: demo user → OWNER `OrganizationMember` row
    in the demo org → active PRO subscription (so quota enforcement doesn't block demos)
- **Encryption at rest** (`apps/web/lib/crypto.ts`):
  - AES-256-GCM encrypt/decrypt/decryptOrPlaintext
  - OAuth tokens encrypted on upsert (`apps/web/lib/auth.ts`)
  - Decrypted on GitHub API use (`/api/github/repos`)
- **Stripe webhook signature verification** (`/api/webhooks/stripe/route.ts`)
- **Schema integrity**:
  - `Commit` composite unique `@@unique([repositoryId, sha])` (fork-safe)
  - `ChangedFile` composite unique `@@unique([commitId, path])` (idempotent re-index,
    no duplicate diff rows)
  - `Account.access_token` encrypted at rest
- **Local indexing gate**: `resolveLocalGitPath` requires `ALLOW_LOCAL_INDEXING=true`
- **Typecheck / Lint / Build** all pass

## Verified End-to-End (latest run)

```
pnpm run dev:all                    # Postgres 5433, Redis 6379, Web 3000
# Browser: http://localhost:3000
# 1. Sign in (demo mode) — real session, demo org membership
# 2. Add repository: dr-rohan-shaik/jellyfish-world (branch main)
# 3. Worker indexes → 41 commits, 15 chapters, 64,143 changed-file rows, COMPLETED
#    (re-index idempotent under ChangedFile (commitId, path) unique constraint)
# 4. UI renders chapters with narrations (deterministic fallback)
# 5. Regenerate narration with custom endpoint (SSRF validated)
# 6. Auth isolation (verified): anonymous requests → 307/401 on every
#    repo-scoped route; demo session → 200; org-scoped landing page
# 7. Failure/resume drills (verified): mid-swap FK failure rolled back with the
#    previous replay intact; worker restarts mid-run recovered the orphaned job
#    exactly once and completed it; no jobs stuck RUNNING after finalize
```

## In progress

- None — all core features implemented and hardened.

## Blocked / credentials required

- GitHub OAuth app credentials (`GITHUB_CLIENT_ID/SECRET`) — needed for real sign-in.
  Boundary implemented regardless; app runs in demo mode without them.
- GitHub App credentials — needed for private repos + webhooks.
- Stripe keys — billing boundary env-gated.
- AI provider keys — AI layer env-gated, disabled by default for private source.
- `ENCRYPTION_KEY` — required for production deployment (32-byte hex).

## Next exact task

1. Manual E2E verification: User A creates repo, User B cannot access via API or UI
2. Failure injection: kill worker mid-indexing → verify last good replay intact (atomic swap)
3. Large repo test: verify pagination + checkpoint resume works
4. Queue poison test: submit job that crashes worker → verify dead-letter after 3 retries
5. Deploy preview to Vercel + worker to Railway/Render