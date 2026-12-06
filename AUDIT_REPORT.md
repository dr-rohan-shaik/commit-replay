# Commit Replay — Deep Engineering Audit Report

**Date**: 2026-12-06  
**Repository**: dr-rohan-shaik/commit-replay  
**Scope**: Full monorepo (apps/web, apps/worker, 7 packages)

---

## Executive Summary

The codebase has a working end-to-end flow (sign-in → submit repo → worker indexes → UI updates) but **multiple critical security and data-integrity defects** prevent it from being production-ready. Key claims in README/ARCHITECTURE.md (BullMQ, role-based access, production-ready) do not match implementation.

**Risk Level**: 🔴 **HIGH** — Cross-tenant data access, token leakage, silent data corruption on failure.

---

## CRITICAL (P0) — Must Fix Before Any Production Use

### 0. Silent Demo Fallback Defeats All Authorization (P0-SEC — found post-fix, fixed)
| Location | Issue |
|---|---|
| `apps/web/lib/session.ts` `getCurrentUser` | Any request without a valid session was **silently impersonated as the demo user** (full org privileges) — every "protected" route was effectively public. |
| `apps/web/lib/session.ts` `requireRepoAccess*` | `user.email === 'demo@commitreplay.local'` returned early with **access to every repository**, bypassing org checks. |
| Route-level checks | Ad-hoc conditions like `user.email === 'demo…' && !user.id.startsWith('demo')` were **inverted** — they 401'd real demo sessions while the anonymous fallback id (`demo_user_fallback`) sailed through. |
| `apps/web/app/page.tsx` `recentRepos` | Landing page listed the 6 most recent repos **across all organizations** to any visitor (cross-tenant metadata leak). |
| `apps/web/lib/workspace.ts` | Demo org was created without an `OrganizationMember` row for the demo user — the structural reason the dangerous bypass existed. |

**Impact**: Anonymous unauthenticated requests could enumerate, view, share, modify narrations, compare diffs, and index repositories. Complete authentication bypass.

**Fix (verified)**: `getCurrentUser` returns null for anonymous requests (routes → 401, repo page → redirect); demo bypass removed — the demo user now passes the same org-membership check as everyone; `getDemoWorkspace` idempotently ensures demo membership + PRO subscription; landing page repo list org-scoped. Evidence: anonymous repo page 307, all repo-scoped APIs 401, demo session 200, org-scoped landing list.

---

### 0b. Indexing Pipeline & Queue Integrity Defects (P0-DATA/RELIABILITY — found during E2E verification, fixed)

Surfaced by live re-index runs after the schema push (composite unique + FK on `Commit.chapterId`); the first index had run against the pre-FK schema, so the corruption was invisible until a second run.

| # | Location | Defect | Fix |
|---|---|---|---|
| a | `apps/worker/src/pipeline.ts` (chapter linking) | Step 5 wrote `chapter.startSha` (a **git sha**) into the `Commit.chapterId` FK column as a "temporary" value, then "fixed up" only the one commit whose sha equals `chapter.startSha`. Against the enforced FK the whole swap transaction aborted (`Commit_chapterId_fkey`); without it, most commits silently pointed at sha strings. | Chapters are created and their commits linked in one pass with the real created chapter id (`tx.changeChapter.create` → `tx.commit.updateMany({ where: { sha: { in: cd.commitShas } }, data: { chapterId: created.id } })`). Verified: 41/41 commits linked, 0 orphaned references. |
| b | `pipeline.ts` swap transaction | `tx.changedFile.deleteMany({ repositoryId })` wiped **all** changed-file rows, but rows are only inserted by the checkpointed commits stage — a resumed (checkpoint > 0) run never re-inserts them. One checkpoint-resumed run destroyed 128,286 rows. | Removed the file wipe from the swap; added `@@unique([commitId, path])` to `ChangedFile` (pushed after verifying zero duplicate rows via `scripts/dedupe-changed-files.mjs`) so batch inserts are idempotent (`skipDuplicates` now actually dedupes). |
| c | `apps/worker/src/queue.ts` `recoverOrphans()` | `rpoplpush` already moves the payload into the jobs list, then an explicit `lpush` re-added it — **every recovery duplicated the job**, producing concurrent duplicate runs with out-of-order DB writes. | Exactly-once recovery: `lrem` the moved copy, re-push once with incremented attempt. Verified: queue drained to 0/0 after runs, no duplicate entries. |
| d | `queue.ts` `recoverOrphans()` | Recovery had **no retry cap** — a job that crashes the worker loops forever across restarts (finding #8's crash loop). | Recovered payloads exceeding `MAX_RETRIES` go to the dead-letter list, same as `requeue()`. |
| e | `pipeline.ts` finalize | Job completion wrote `status: COMPLETED` (awaited), then the `progress(100, 'finalize')` fire-and-forget write set `status: 'RUNNING'` back — **every completed job appeared in-flight forever** (observed live: `RUNNING` at `progress: 100`). Stale `error` text also survived across retries. | `progress()` now uses a guarded `updateMany` (`status notIn [COMPLETED, FAILED]`) so out-of-order writes can't resurrect terminal states; an explicit run-start claim resets `FAILED → RUNNING` for legitimate retries and clears `error`. |

**Verification evidence**: FK failure mid-swap rolled back cleanly (previous replay intact: `indexedAt` unchanged, 41 commits / 15 chapters / 128,286 files); completed job `cmxb2cm9m00033outk4kppn72` shows `COMPLETED/100` after repair; fresh full re-index accepted through the API on the demo PRO path (previously 403 via FREE cap).

**Residuals (open)**: derived chapters/branches/tags are still deleted-and-recreated on every re-index (now atomic, so safe); `progress` remains fire-and-forget (finding #9); silent 10k-commit cap (finding #6) and fork SHA collision (finding #7) unchanged.

---

### 1. Cross-User / Cross-Organization Repository Access (P0-SEC)
| Location | Issue |
|---|---|
| `apps/web/app/api/repos/route.ts:103-117` | `POST /api/repos` returns **any existing repo's ID** by `owner/name` — no ownership check. User A submits `owner/repo`, User B submits same → gets User A's data. |
| `apps/web/app/repos/[id]/page.tsx:15-22` | Repo page loads repository **without any authorization check**. Any session can view any repo by ID. |
| `apps/web/app/api/repos/[id]/share/route.ts` | Share endpoint checks session exists but **never verifies repo ownership**. |
| `apps/web/app/api/repos/[id]/narration/route.ts` | PATCH narration checks session but **no repo ownership validation**. |
| `apps/web/app/api/repos/[id]/narration/regenerate/route.ts` | Regenerate narration same — **no ownership check**. |
| `apps/web/app/api/repos/[id]/compare/route.ts` | Compare diffs **no ownership check**; uses `clonePath` directly. |
| `apps/web/app/api/events/[jobId]/route.ts` | SSE stream reads job by `jobId` only — **no check that user owns the repo** linked to job. |

**Impact**: Any authenticated user can enumerate, view, share, modify narrations, and compare diffs of **any repository** in the database.

---

### 2. GitHub OAuth Tokens Stored in Plaintext (P0-SEC)
| Location | Issue |
|---|---|
| `apps/web/lib/auth.ts:156,161` | `Account.access_token` column stores raw GitHub PAT/OAuth token. `prisma.account.upsert` writes `access_token: accessToken` directly. |
| Schema: `packages/database/prisma/schema.prisma:52` | `access_token String?` — no encryption. |

**Impact**: Database leak (backup, logs, SQL injection) = full GitHub account access for all users. Violates OAuth security best practices.

---

### 3. SSRF in Narration Regeneration Endpoint (P0-SEC)
| Location | Issue |
|---|---|
| `apps/web/app/api/repos/[id]/narration/regenerate/route.ts:313` | `customEndpoint` from user input passed directly to HTTP client: `const endpoint = customEndpoint \|\| PROVIDER_CONFIGS[provider]?.endpoint \|\| '';` |
| Same file: `callAIProvider` | No validation of URL scheme, host, or IP ranges. |

**Impact**: Attacker can set `customEndpoint=http://169.254.169.254/latest/meta-data/` (AWS metadata), `http://localhost:3000/api/internal`, `http://10.0.0.1:8080`, etc. → server-side request forgery, cloud metadata theft, internal service enumeration.

---

### 4. Destructive Re-Indexing Corrupts Last Successful Replay (P0-DATA)
| Location | Issue |
|---|---|
| `apps/worker/src/pipeline.ts:84` | `await prisma.changedFile.deleteMany({ where: { repositoryId } });` — **deletes all file diffs before new ones written** |
| `pipeline.ts:132` | `await prisma.branch.deleteMany({ where: { repositoryId } });` — deletes branches |
| `pipeline.ts:171` | `await prisma.changeChapter.deleteMany({ where: { repositoryId } });` — deletes chapters & narrations |
| `pipeline.ts:200` | `await prisma.tag.deleteMany({ where: { repositoryId } });` — deletes tags |

**Scenario**: Job fails at "chapters" stage (e.g. AI API timeout). Result: **commits exist but chapters/tags/branches are gone** → user sees empty timeline, broken replay. No rollback possible.

**Post-fix status (partially addressed, see 0b)**: the delete+recreate of chapters/branches/tags is now one atomic transaction — a failed swap leaves the last good replay intact (verified live). The changed-file wipe that destroyed 128k rows on resumed runs is fixed (0b-b). Remaining: derived data is still fully rebuilt on every run (safe but wasteful).

---

### 5. No Genuine Resumable Checkpoints (P0-DATA)
| Location | Issue |
|---|---|
| `pipeline.ts:50,56-58` | `checkpoint` written to DB but **never read on job start**. Every retry re-clones and re-processes from commit 0. |
| `shared/index.ts:33` | `checkpoint?: number` in `IndexJobPayload` but unused. |

**Impact**: Large repos (35s+ `git log`) must restart fully on any transient failure. Wasted compute, flaky UX.

**Post-fix status (partially addressed, see 0b)**: `job.checkpoint` is now read at job start and DB persistence resumes from it (verified live — resumed runs skip already-persisted commits). Note `git log` is still re-fetched in full on resume; only DB writes are skipped.

---

### 6. Silent 10,000-Commit Truncation (P0-DATA)
| Location | Issue |
|---|---|
| `pipeline.ts:38` | `const MAX_COMMITS = 10_000;` |
| `pipeline.ts:72` | `Git.log(dir, { ref, maxCount: MAX_COMMITS })` — silently caps. No warning, no job metadata. |

**Impact**: Repos with >10k commits index incomplete history with **zero indication to user**.

---

### 7. Fork SHA Collision — Silent Data Loss (P0-DATA)
| Location | Issue |
|---|---|
| `schema.prisma:227` | `sha String @unique` — global unique on commit SHA. |
| `pipeline.ts:92` | `id: c.sha` — Commit.id = SHA. |

**Scenario**: User indexes `facebook/react` (SHA `abc123`). Then indexes their fork `myuser/react` with same commit `abc123`. `createMany(skipDuplicates: true)` silently skips → **fork misses all commits already in upstream**. Cross-user fork scenario also possible.

---

### 8. Queue: No Retry Limits → Poison Job Crash Loop (P0-RELIABILITY)
| Location | Issue |
|---|---|
| `apps/worker/src/queue.ts:64-72` | `recoverOrphans()` moves jobs from `processing` → `pending` **unconditionally**, no attempt count. |
| `index.ts:41-42` | Called on every worker startup. |

**Impact**: A job that crashes the worker (OOM, segfault, unhandled exception before `ack`) is recovered → processed → crashes → recovered → **infinite crash loop**. Worker never progresses.

**Post-fix status (fixed, see 0b-c/0b-d)**: recovery now re-enqueues each orphan exactly once and dead-letters payloads exceeding `MAX_RETRIES`, matching `requeue()`'s cap.

---

### 9. Progress Events Can Silently Disappear (P1-RELIABILITY)
| Location | Issue |
|---|---|
| `pipeline.ts:52-61` | `fireAndForget` wraps progress publish — **errors swallowed**, no guarantee DB update or pub/sub succeeds. |
| `queue.ts:56-57` | `publish` returns Promise but caller uses `fireAndForget`. |

**Impact**: Under load, progress updates dropped → UI shows stale/frozen progress.

---

## HIGH (P1) — Significant Architecture/Feature Gaps

### 10. Private Repo Support Incomplete / Insecure (P1-FEATURE)
| Location | Issue |
|---|---|
| `pipeline.ts:269-274` | Private clone injects token into URL: `source.cloneUrl.replace('https://', \`https://${token}@\`)` — token appears in process args, git output, logs. |
| `schema.prisma:114-125` | `GitHubInstallation` model exists but **no code uses it**. No GitHub App auth flow. |

---

### 11. ARCHITECTURE.md Misrepresents Implementation (P1-DOCS)
| Claimed | Actual |
|---|---|
| "BullMQ consumer" (line 15) | Raw Redis list (LPUSH/BRPOPLPUSH) + pub/sub |
| "packages/storage", "packages/ai", "packages/notifications", "packages/replay", "packages/billing", "packages/github" (lines 39-43) | Only 7 packages exist: `shared`, `config`, `database`, `git`, `analysis`, `web`, `worker` |
| "Role-based access" (README line 46) | No RBAC enforcement on any route |

---

### 12. README Makes Unsupported Production Claims (P1-DOCS)
| Claim (README) | Reality |
|---|---|
| "Production-ready" (line 41) | Critical auth/data bugs; no tests; no observability |
| "Stripe billing with plan quotas" (line 43) | Env-gated, webhook signature **not verified** |
| "HTTP-only sessions with secure cookie handling" (line 45) | Cookie flags OK, but no CSRF on mutating routes beyond OAuth state |
| "Role-based access for multi-user repositories" (line 46) | **Zero** authorization checks on repo data access |

---

### 13. Local Path Indexing Unrestricted (P1-SEC)
| Location | Issue |
|---|---|
| `apps/web/lib/workspace.ts:136-145` | `resolveLocalGitPath` accepts **any absolute path** containing `.git` — no allowlist, no base directory restriction. |

**Impact**: Authenticated user can index any git repo on the server filesystem (e.g. `/home/user/.ssh`, `/var/www`, `C:\Users\admin\.gitconfig` if `.git` exists). Data exfiltration via commit contents in replay UI.

---

### 14. Stripe Webhook Signature Not Verified (P1-SEC)
| Location | Issue |
|---|---|
| `apps/web/app/api/webhooks/stripe/route.ts:13-23` | Comment acknowledges: "In a real production app, we would verify the signature... For the MVP, we'll process the body directly." |

---

## MEDIUM (P2) — Documentation & Testing Debt

### 15. Zero Tests Exist
| Scope | Status |
|---|---|
| Unit tests | **0 files** matching `*.test.ts` or `*.spec.ts` |
| Integration tests | None |
| E2E tests | None |
| `test` script | All packages delegate to `turbo run test` but no package implements it |

---

### 16. Documentation Drift
| Document | Issues |
|---|---|
| `README.md` | Claims features not implemented (BullMQ, RBAC, production-ready) |
| `ARCHITECTURE.md` | Describes 14 packages; 7 exist. BullMQ vs raw Redis mismatch. |
| `IMPLEMENTATION_STATUS.md` | Says "Milestone 0.3" but Phase 1 items (1.1-1.6) partially done without tests |
| `TASKS.md` | Checkboxes don't match actual completion state |

---

## Recommended Fix Priority

| # | Fix | Category | Effort |
|---|---|---|---|
| 1 | Add shared `requireAuth()` + `requireRepoAccess()` helper; apply to all routes | Security | Medium |
| 2 | Encrypt `Account.access_token` at rest (AES-256-GCM) | Security | Medium |
| 3 | Validate `customEndpoint` in narration regenerate (allowlist + HTTPS + private IP block) | Security | Small |
| 4 | Make pipeline atomic: compute→transaction-swap (no pre-deletes) | Data Integrity | Medium |
| 5 | Implement checkpoint resume (Git.log pagination + skip) | Data Integrity | Medium |
| 6 | Raise commit cap + pagination + truncation warning | Data Integrity | Medium |
| 7 | Fix fork SHA collision: composite unique `(repositoryId, sha)` + id format | Data Integrity | Medium (migration) |
| 8 | Add attempt count to queue payload; max 3 retries + dead-letter | Reliability | Small |
| 9 | Await progress updates (remove fireAndForget for critical progress) | Reliability | Small |
| 10 | Replace clone URL token injection with `http.extraheader` via Git config env | Private Repos | Small |
| 11 | Add `ALLOW_LOCAL_INDEXING` gate + path allowlist | Security | Small |
| 12 | Verify Stripe webhook signature | Security | Small |
| 13 | Reconcile all docs with reality | Docs | Medium |
| 14 | Add test scaffolding (vitest) + critical path tests | Testing | Large |

---

## Verification Plan

After fixes:
1. `pnpm typecheck` — zero errors
2. `pnpm lint` — zero errors  
3. `pnpm build` — all packages build
4. Manual E2E: sign in → submit `dr-rohan-shaik/jellyfish-world` → worker completes → repo page renders chapters/narrations
5. Auth isolation test: User A creates repo, User B cannot access via API or UI
6. Failure injection: kill worker mid-indexing → verify last good replay intact
7. Large repo test: >10k commits (simulated) → verify pagination + warning
8. Queue poison test: submit job that crashes worker → verify dead-letter after 3 retries

---

## Appendix: Files Requiring Changes

### Security
- `apps/web/lib/auth.ts` — token encryption helpers
- `apps/web/lib/workspace.ts` — local path gating
- `apps/web/app/api/repos/route.ts` — ownership check on upsert
- `apps/web/app/repos/[id]/page.tsx` — add auth check
- `apps/web/app/api/repos/[id]/share/route.ts` — ownership
- `apps/web/app/api/repos/[id]/narration/route.ts` — ownership
- `apps/web/app/api/repos/[id]/narration/regenerate/route.ts` — ownership + SSRF fix
- `apps/web/app/api/repos/[id]/compare/route.ts` — ownership
- `apps/web/app/api/events/[jobId]/route.ts` — ownership via job→repo
- `apps/web/app/api/webhooks/stripe/route.ts` — signature verify

### Data Integrity / Pipeline
- `apps/worker/src/pipeline.ts` — atomic swap, checkpoint resume, pagination, no pre-deletes
- `apps/worker/src/queue.ts` — attempt count, dead-letter
- `packages/git/src/index.ts` — `log` pagination, `clone` with `http.extraheader`
- `packages/database/prisma/schema.prisma` — composite unique on Commit, encrypted token column

### Docs
- `README.md`, `ARCHITECTURE.md`, `IMPLEMENTATION_STATUS.md`, `TASKS.md`

---

*End of Audit Report*