# Task Roadmap

Legend: `[x]` done, `[~]` in progress, `[ ]` todo. Status details live in
IMPLEMENTATION_STATUS.md.

## Phase 0 — Foundation
- [x] 0.1 Inspect environment; provision real Redis; init repo; write planning docs
- [x] 0.2 Monorepo scaffold: pnpm workspaces, turbo, tsconfig, eslint, scripts, .env.example, CI workflow
- [x] 0.3 `packages/database`: full Prisma schema (31 models), migrate, seed
- [x] 0.4 `packages/shared` + `packages/config`: zod env loader, logger, types
- [x] 0.5 `packages/git`: git CLI engine + unit tests on real fixture repos
- [x] 0.6 `packages/analysis`: deterministic chapter generation + narration + unit tests

## Phase 1 — Core replay engine
- [x] 1.1 `apps/worker`: indexing pipeline (clone→refs→commits→files→chapters) with checkpoints, resume, progress
- [x] 1.2 Web: Next.js app shell, design system, landing + marketing pages
- [x] 1.3 Web: Auth.js GitHub OAuth (env-gated), demo mode, dashboard, repo import
- [x] 1.4 Web: REST route handlers (repos, timeline, commits, chapters, jobs, health)
- [x] 1.5 Web: replay player (timeline, chapters, diff viewer, controls)
- [x] 1.6 Demo experience: seeded local fixture repository, clearly labeled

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
- [x] 4.1 Provider abstraction + consent + redaction (env-gated, off by default) — implemented in regenerate endpoint
- [x] 4.2 Commit/chapter summaries with deterministic fallback — template narration in `packages/analysis/narrate.ts`
- [ ] 4.3 Architecture visualization from import evidence

## Phase 5 — Commercial SaaS
- [ ] 5.1 Orgs, workspaces, roles, invitations, tenant isolation tests
- [ ] 5.2 Stripe billing boundary + plan enforcement + usage metering
- [ ] 5.3 Analytics, notifications, admin dashboard

## Phase 6 — Production hardening
- [x] 6.1 Integration tests (pipeline.test.mts), typecheck/lint/build green
- [x] 6.2 Security review: authz, encryption, SSRF, queue DLQ, atomic swaps, schema integrity
- [x] 6.3 Docs complete: README, ARCHITECTURE, IMPLEMENTATION_STATUS
- [ ] 6.4 Deployment config (Dockerfile(s), compose prod), observability
- [ ] 6.5 Vercel + Railway/Render deployment verification

## Security Audit Fixes (Post-Milestone 0.7)
- [x] Authorization helper (`apps/web/lib/session.ts`) + org-membership checks on all repo routes
- [x] Removed silent demo fallback in `getCurrentUser` — anonymous requests are 401/redirect, never impersonated
- [x] Removed demo-see-everything bypass in `requireRepoAccess*` — demo user goes through normal org check
- [x] Demo workspace self-heals: OWNER `OrganizationMember` row + PRO subscription (`getDemoWorkspace`)
- [x] Landing page repo list scoped to the signed-in user's organization (was: global leak)
- [x] AES-256-GCM encryption at rest for OAuth tokens (`apps/web/lib/crypto.ts`, `auth.ts`)
- [x] Composite unique on Commit (repositoryId, sha) for fork safety
- [x] Queue: max 3 retries, dead-letter, idempotency set, requeue, recoverOrphans
- [x] Pipeline: atomic swap, checkpoint resume, paginated log, no token in URL
- [x] Git: http.extraheader auth injection for all commands (blobless lazy fetches too)
- [x] SSRF validation for custom AI endpoints (allowlist, HTTPS-only, private IP block)
- [x] Stripe webhook signature verification
- [x] Local indexing gate (`ALLOW_LOCAL_INDEXING`)
- [x] Typecheck/lint/build all pass post-fixes