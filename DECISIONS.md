# Architecture Decision Records (condensed)

## ADR-001 — pnpm workspaces + Turborepo
pnpm 9.x for fast strict installs; turbo 2 for task graph caching. Node >= 20.

## ADR-002 — API surface inside Next.js route handlers
REST handlers live in `apps/web/app/api/**`. A dedicated `apps/api` service is not
warranted while the web runtime already owns auth + DB access and BullMQ decouples
long-running work. Revisit if worker-side job submission must scale independently.

## ADR-003 — Git via CLI subprocess, not libgit2/isomorphic-git
Real git semantics matter (rename detection, merge commits, shallow/fetch behavior).
`packages/git` spawns the git binary with argument arrays only (never a shell),
validates refs/paths (reject leading `-`, path traversal), enforces timeouts and
output caps, and confines all work to a managed clone-cache directory. Windows dev
workstations and Linux CI/prod both ship git.

## ADR-004 — Local dev databases without Docker
This Windows environment has no Docker. PostgreSQL 17 runs via the `embedded-postgres`
npm package (zonky binaries) started by `scripts/services.mjs`; Redis 5.0.14.1
(tporadowski build) runs from `.services/redis`. `docker-compose.yml` is still provided
for Docker-capable environments and CI. Ports: PG 5433, Redis 6379.

## ADR-005 — Auth.js v5 (next-auth beta) with GitHub provider + Prisma adapter
Established, maintained OAuth/session library; database sessions; GitHub tokens stored
on the Account row, encrypted at rest before persist (see ADR-006).

## ADR-006 — Token encryption at rest
GitHub access/refresh tokens and App private keys are encrypted with AES-256-GCM using
`ENCRYPTION_KEY` (32-byte base64) before touching the database (`packages/shared/crypto`).
Plaintext tokens never reach logs or the browser.

## ADR-007 — Deterministic chapter engine before AI
Chapters come from deterministic clustering (PR merge boundaries, file-overlap Jaccard,
directory affinity, time windows, message keywords) so replay works with zero AI
credentials. AI narration is additive, consent-gated, and clearly labeled.

## ADR-008 — Queue: BullMQ + Redis
BullMQ 5 with a dedicated `indexing` queue (and later `export`/`ai` queues).
Progress/checkpoints persist in Postgres; Redis holds only transient job state.
Redis 5.x (Windows dev build) satisfies BullMQ's stream-based internals.

## ADR-009 — Zod 3 (not v4) across the workspace
next-auth@5 beta and several ecosystem libs still target zod v3 peer ranges; we pin
zod ^3.25 to avoid dual-version hazards. Re-evaluate after beta stabilizes.

## ADR-010 — React 19 + Next 15 App Router, Tailwind v4
Server components by default; client components only for the player, editor, and
interactive forms. Tailwind v4 via `@tailwindcss/postcss`.

## ADR-011 — pnpm 9 (not 10) for now
pnpm 9 runs dependency build scripts (needed by @prisma/engines, embedded-postgres)
without per-package approval friction. Documented upgrade path in docs/DEPLOYMENT.md.

## ADR-012 — Repository content is untrusted
Never `eval`/`innerHTML` repository text; escape by construction (React text nodes,
highlight escaping). Worker never executes repo-controlled scripts; git commands take
argument arrays; webhook payloads are validated with Zod before persistence.
