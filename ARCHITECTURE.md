# Architecture

## System overview

```
                    ┌────────────────────────────────────────────┐
                    │                 apps/web                   │
                    │  Next.js App Router (UI + REST route       │
                    │  handlers) — server components + client    │
                    └──────────────┬─────────────────────────────┘
                     Auth.js v5    │ Prisma           │ enqueue
                    (GitHub OAuth) │                  ▼
                    ┌──────────────┴───────┐   ┌──────────────────┐
                    │  PostgreSQL (Prisma) │◄──│   apps/worker    │
                    │  system of record    │   │  BullMQ consumer │
                    └──────────────────────┘   │  git engine      │
                              ▲                └───────┬──────────┘
        ┌─────────┐   signed   │                        │ git CLI (isolated spawn)
        │  Redis  │◄───────────┘                        ▼
        │ BullMQ  │                            clone cache (bare mirrors)
        └─────────┘
             ▲                                ┌─────────────────────┐
             │ webhooks / REST / GraphQL      │  GitHub (Octokit)   │
             └────────────────────────────────┘  App + OAuth tokens   │
                                                └─────────────────────┘
```

## Packages

| Package | Responsibility |
| --- | --- |
| `@commit-replay/shared` | Zod schemas, domain types, logger, result helpers |
| `@commit-replay/config` | Shared tsconfig/eslint, typed env loader (Zod-validated) |
| `@commit-replay/database` | Prisma schema, client singleton, migrations, seed |
| `@commit-replay/git` | Git CLI engine: spawn wrapper, clone/fetch, log/numstat/diff parsing, trees, blame. **Blobless clone with `http.extraheader` auth (no tokens in URLs).** |
| `@commit-replay/github` | Octokit REST/App clients, installation token cache, webhook signature verification |
| `@commit-replay/analysis` | Change classification + evidence-based impact signals |
| `@commit-replay/replay` | Deterministic chapter generation, timeline assembly, publication visibility rules |
| `@commit-replay/storage` | Storage adapter: local FS (dev) / S3-compatible (prod) |
| `@commit-replay/billing` | Stripe boundary: checkout, portal, webhooks, plan enforcement (env-gated) |
| `@commit-replay/ai` | Provider-agnostic AI adapter, consent gates, redaction, Zod-validated outputs (env-gated) |
| `@commit-replay/ui` | Design system: tokens + components consumed by web |
| `@commit-replay/notifications` | Notification dispatch boundary (in-app now; email/webhook documented) |

## Key design decisions

- **API layer:** REST route handlers inside `apps/web` (App Router). A separate API
  service is justified only when job submission decouples from the web runtime; the
  BullMQ queue already provides that decoupling. See DECISIONS.md.
- **Git access:** always `spawn`ed git CLI with argument arrays (never shell), working
  only inside a managed clone cache directory. Every ref/path argument is validated.
- **Data flow:** worker writes canonical Git-derived rows (Commit/ChangedFile/chapters);
  web reads exclusively through server-side authorization checks; the browser never
  receives GitHub tokens.
- **Idempotency:** webhook deliveries deduped by `x-github-delivery` unique key;
  indexing is resumable via checkpoints and SHA-based upserts.
- **Untrusted data:** repository text rendered as React text nodes / escaped tokens,
  never `dangerouslySetInnerHTML`.

## Security hardening (audit fixes)

### Authorization
- Shared helper `apps/web/lib/session.ts`:
  - `getCurrentUser(headers)` — validates the `cr_session` cookie against the DB and
    returns **null for anonymous or expired sessions** (no demo fallback, no impersonation)
  - `requireRepoAccess(repoId, user)` / `requireRepoAccessByName(owner, name, user)` —
    user's organization membership must match the repository's organization
- Applied on every repo-scoped surface:
  - `POST /api/repos` — 401 anonymous, 403 without org membership, org-scoped upsert
  - `/api/repos/[id]/share` — org-membership check
  - `/api/repos/[id]/narration` (PATCH) — org-membership check
  - `/api/repos/[id]/narration/regenerate` — org-membership + SSRF validation
  - `/api/repos/[id]/compare` — org-membership check
  - `/api/events/[jobId]` — job→repo→org authorization
  - Repo page server component — anonymous visitors redirect to `/`; forbidden → 404
  - Landing page "Recent Replays" — scoped to the signed-in user's organization

### Demo mode
- `/api/auth/github` without `GITHUB_CLIENT_ID/SECRET` signs in as the demo user via a
  real 30-day DB session — the same session path as OAuth, no separate bypass
- `getDemoWorkspace` idempotently ensures the demo user's OWNER membership in the demo
  org plus an active PRO subscription (quota enforcement stays uniform for demo users)

### Encryption at rest
- `apps/web/lib/crypto.ts` — AES-256-GCM encrypt/decrypt/decryptOrPlaintext
- `apps/web/lib/auth.ts` — encrypt on upsert to `Account.access_token`
- `apps/web/app/api/github/repos/route.ts` — decrypt on use for GitHub API

### Queue resilience
- `apps/worker/src/queue.ts`:
  - Max 3 retries, dead-letter queue (`cr:queue:index:dead-letter`)
  - Idempotency set (`cr:idempotency:index`) on enqueue
  - `recoverOrphans` increments attempt count
  - `requeue` method for worker to call on failure
- `apps/worker/src/index.ts` — worker loop calls `requeue` on error
- `apps/web/app/api/repos/route.ts` — enqueue with `attempt: 1` + idempotency key

### Indexing pipeline (`apps/worker/src/pipeline.ts`)
- **Atomic derived-data swap** in single transaction (no pre-deletes)
- **Resumable checkpoint**: reads `job.checkpoint`, skips already-persisted commits
- **Pagination** via `Git.log` with `skip`/`maxCount` (no 10k commit cap)
- **No token in clone URL** — uses `git -c http.extraheader` via `Git.exec`

### Git package (`packages/git/src/index.ts`)
- `setGitAuthToken` global + `buildExecArgs` injects `-c http.extraheader=Authorization: Bearer <token>` on all commands
- Blobless clone lazy fetches now authenticated

### SSRF protection
- `/api/repos/[id]/narration/regenerate` — `validateEndpoint`:
  - Allowlisted endpoints for known providers
  - HTTPS only
  - Private IP ranges blocked (RFC1918, loopback, link-local, 169.254.x.x)

### Stripe webhook verification
- `/api/webhooks/stripe/route.ts` — `stripe.webhooks.constructEvent` with `STRIPE_WEBHOOK_SECRET`

### Schema integrity
- `Commit` — composite unique `@@unique([repositoryId, sha])` (fork-safe)
- `Account.access_token` — encrypted at rest (AES-256-GCM)
- `GitHubInstallation.accessToken` — marked for future encryption

### Local indexing gate
- `apps/web/lib/workspace.ts` — `resolveLocalGitPath` requires `ALLOW_LOCAL_INDEXING=true`