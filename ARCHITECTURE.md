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
| `@commit-replay/git` | Git CLI engine: spawn wrapper, clone/fetch, log/numstat/diff parsing, trees, blame. No network dependencies. |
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
