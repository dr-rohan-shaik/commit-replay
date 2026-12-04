# Task Roadmap

Legend: `[x]` done, `[~]` in progress, `[ ]` todo. Status details live in
IMPLEMENTATION_STATUS.md.

## Phase 0 — Foundation
- [x] 0.1 Inspect environment; provision real Redis; init repo; write planning docs
- [~] 0.2 Monorepo scaffold: pnpm workspaces, turbo, tsconfig, eslint, scripts,
      .env.example, docker-compose, CI workflow
- [ ] 0.3 `packages/database`: full Prisma schema (30 models), migrate, seed
- [ ] 0.4 `packages/shared` + `packages/config`: zod env loader, logger, types
- [ ] 0.5 `packages/git`: git CLI engine + unit tests on real fixture repos
- [ ] 0.6 `packages/analysis` + `packages/replay`: classification, impact signals,
      deterministic chapter generation + unit tests

## Phase 1 — Core replay engine
- [ ] 1.1 `apps/worker`: BullMQ pipeline (clone→refs→commits→files→diffs→chapters)
      with checkpoints, cancel, resume, progress, repo locks
- [ ] 1.2 Web: Next.js app shell, design system, landing + marketing pages
- [ ] 1.3 Web: Auth.js GitHub OAuth (env-gated), dashboard, repo import
- [ ] 1.4 Web: REST route handlers (repos, timeline, commits, chapters, jobs, health)
- [ ] 1.5 Web: replay player (timeline, chapters, diff viewer, controls, keyboard)
- [ ] 1.6 Demo experience: seeded local fixture repository, clearly labeled

## Phase 2 — GitHub App + private repositories
- [ ] 2.1 `packages/github`: App auth, installation tokens, REST wrappers
- [ ] 2.2 Webhook endpoint: signature verify, idempotency, push/PR/installation events
- [ ] 2.3 Incremental indexing on push; installation lifecycle handling
- [ ] 2.4 Security hardening pass (rate limit, SSRF guards, audit)

## Phase 3 — Editor and publishing
- [ ] 3.1 Replay editor (chapter edit/reorder/annotations, autosave, versions)
- [ ] 3.2 Publishing (public/unlisted/password/org), share URLs, embeds
- [ ] 3.3 Export: static HTML + JSON (real), PDF/MP4 documented as future

## Phase 4 — AI and intelligence
- [ ] 4.1 Provider abstraction + consent + redaction (env-gated, off by default)
- [ ] 4.2 Commit/chapter summaries with deterministic fallback
- [ ] 4.3 Architecture visualization from import evidence

## Phase 5 — Commercial SaaS
- [ ] 5.1 Orgs, workspaces, roles, invitations, tenant isolation tests
- [ ] 5.2 Stripe billing boundary + plan enforcement + usage metering
- [ ] 5.3 Analytics, notifications, admin dashboard

## Phase 6 — Production hardening
- [ ] 6.1 Integration/E2E tests, CI green, security review, docs complete
- [ ] 6.2 Deployment config (Dockerfile(s), compose prod), observability
