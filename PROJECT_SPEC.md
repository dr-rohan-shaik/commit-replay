# Commit Replay — Project Specification

> "Every repository has a story. Replay it."

Commit Replay transforms GitHub repository history into interactive, narrated software
development experiences. Git data is the source of truth; AI is an optional enhancement.

## Product principles

1. **Real data only.** Timelines, diffs, chapters and statistics are computed from actual
   Git objects and GitHub APIs. Nothing is simulated. External integrations that lack
   credentials are clearly labeled as requiring configuration — never faked.
2. **Deterministic core, optional AI.** Chapter generation and analysis are deterministic
   algorithms over the commit graph. AI providers add narration/summaries only with
   explicit per-repository consent for private source.
3. **Security first.** Repository content is untrusted input. Webhooks are verified,
   tokens encrypted at rest, tenant isolation enforced in every query.
4. **Honest status.** Incomplete features are labeled in `IMPLEMENTATION_STATUS.md`.

## Core user journeys

| Journey | Flow |
| --- | --- |
| Import public repo | Sign in with GitHub → paste `owner/repo` → indexing job → replay |
| Install GitHub App | OAuth → installation selection → repo permissions → private repos indexed |
| Replay | Open replay → chapter sidebar → play/pause timeline → inspect diffs |
| Edit & publish | Editor: rename/reorder chapters, annotations, narration → publish public/unlisted/password link |
| Demo | Pre-indexed fixture repository, labeled "Demo mode", no credentials required |

## Functional scope

- **Ingestion:** mirror clone/fetch of GitHub repos (public via HTTPS, private via GitHub
  App installation tokens), commit graph extraction, numstat/rename/binary-aware changed
  file extraction, diff capture, incremental indexing with checkpoints.
- **Analysis:** deterministic path/diff classification (frontend, backend, api, database,
  auth, infra, deps, tests, docs, ci, security) and evidence-based impact signals.
- **Chapters:** deterministic clustering (PR boundaries, file overlap, directory
  affinity, time windows, message keywords) into titled chapters; every chapter cites
  its commits. Manual editor overrides stored separately from source data.
- **Replay player:** timeline scrubbing, chapter navigation, playback speeds 0.5–2x,
  keyboard shortcuts, diff viewer (unified/side-by-side), file tree, stats.
- **Publishing:** public / unlisted / password-protected / private replays, versioned
  publications, share URLs, embeds.
- **Export:** static HTML + JSON metadata export (real artifacts). PDF/MP4 documented as
  future work until implemented — never stubbed as "done".
- **SaaS:** organizations, workspaces, roles (owner/admin/editor/viewer), Stripe plans
  (FREE/PRO/TEAM/ENTERPRISE) with env-gated real Stripe integration, usage metering,
  admin dashboard, audit logs, notifications.
- **AI (opt-in):** provider-agnostic adapter (OpenAI/Anthropic/Google/custom), consent
  gates, secret redaction, structured Zod-validated output, deterministic fallback.

## Non-goals (v1)

- Running repository code during indexing.
- Full-text code search across repositories.
- Video rendering pipeline (documented boundary only).

## Success criteria

`pnpm dev` boots web + worker + real Postgres/Redis; a real public GitHub repository can
be imported end-to-end into real Postgres rows; the replay player renders actual commits
and diffs; webhook signatures verify; the test suite runs against real local Git fixture
repositories; `pnpm build` and `pnpm typecheck` pass.
