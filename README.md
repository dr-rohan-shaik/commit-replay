# 🎬 Commit Replay - Re-live Your Repository's History

## 🎯 What is Commit Replay?

Commit Replay is a SaaS platform that transforms Git repository history into an engaging, story-driven experience. Instead of scrolling through boring commit logs, you can **re-live your repository's history** with:

- **Interactive chapter-based storytelling** that groups commits into logical narratives
- **AI-powered narration** via FreeLLMAPI gateway (`kilo-auto` model - free, no keys required)
- **Beautiful timeline visualization** showing your project's evolution
- **Detailed commit diffs** with side-by-side and unified views
- **Real-time indexing** with AI-enhanced analysis

Perfect for onboarding new developers, showcasing project milestones, or simply exploring how a codebase evolved over time.

---

## ✨ Key Features

### 📖 Narrative-Driven Storytelling
- Automatically groups commits into **Chapters** (e.g., "Project Foundation", "Authentication Module")
- Each chapter has a **story narrative** explaining what was built and why it matters
- AI-generated narratives explain the "why" behind code changes

### 🤖 AI-Powered Narration Engine
- **FreeLLMAPI Gateway**: Uses `kilo-auto` model via gateway client (`packages/ai/src/engine.ts`)
- **Server-side key resolution**: `FREELLMAPI_API_KEY` from env → `~/.local/share/opencode/auth.json`
- **6 AI features**: commit-summary, file-explanation, pr-summary, release-story, ask, consent
- **Caching**: By `(repositoryId, analysisType, promptHash)` with `PROMPT_VERSION='v1'`
- **Consent gate**: Per-repository opt-out via `AIConsent.consent: false`
- **Rate limiting**: 30 calls/min per repo, 60s timeout, 3 retries with exponential backoff
- **FTS retrieval**: PostgreSQL `to_tsvector`/`plainto_tsquery`/`ts_rank` for Q&A context
- **Deterministic fallback**: Git analysis independent of AI; graceful degradation

### 🖥️ Beautiful UI Components
- **TimelineView**: Chapter-based timeline with interactive navigation
- **CommitDiff**: Side-by-side and unified diff views with file tree navigation
- **CommitList**: Filterable, searchable commit list with diff expansion
- **CommitRow/CommitTimeline**: Detailed commit displays with author stats and diffs

### 📊 Real-Time Analytics
- **Progress snapshots** with SSE events showing indexing progress
- **Usage tracking** for quota enforcement
- **Detailed commit statistics** (additions, deletions, files changed)

### 🔒 Secure & Production-Ready
- **GitHub OAuth** with encrypted token storage (AES-256-GCM)
- **Stripe billing** with webhook signature verification
- **PostgreSQL + Redis** for persistent storage and real-time events
- **HTTP-only sessions** with secure cookie handling (30-day persistence)
- **Server-side entitlement checks** — never trusts frontend-only subscription checks
- **Repository access authorization**: `requireRepoAccess`/`requireRepoAccessByName` on all repo-scoped routes
- **AES-256-GCM encryption at rest** for OAuth access tokens
- **Idempotent job enqueue** with deduplication via Redis idempotency keys
- **Resumable indexing** with checkpoint-based resume
- **Atomic derived-data swap** (single transaction, zero-downtime re-index)
- **Dead-letter queue** for poison messages (max 3 retries)

---

## 🚀 Quick Setup (Local Development)

### 1. Prerequisites
- Node.js 20+ and pnpm installed
- PostgreSQL running on port `5433`
- Redis running on port `6379`

### 2. Installation
```bash
# Clone and install dependencies
git clone https://github.com/dr-rohan-shaik/commit-replay.git
cd commit-replay
pnpm install

# Setup environment variables
cp .env.example .env
```

### 3. Database Setup
```bash
# Push database schema
pnpm --filter @commit-replay/database db:push
```

### 4. Start Development Servers
Open two terminal windows:

**Terminal 1 (Web & API):**
```bash
pnpm --filter @commit-replay/web dev
```

**Terminal 2 (Background Worker):**
```bash
pnpm --filter @commit-replay/worker dev
```

### 5. Build, Typecheck, Lint & Test
```bash
pnpm build      # Build all 8 workspace packages + Next.js app + worker
pnpm typecheck  # Typecheck all packages
pnpm lint       # Lint web and shared packages
pnpm test       # Run all unit & integration test suites
```

Visit **`http://localhost:3000`** in your browser to see the app running locally.

---

## 🛠️ How to Use

### 1. Add a Repository
- Click "GitHub repository" or "Local path (dev)"
- Enter repository name (e.g., `dr-rohan-shaik/jellyfish-world`) or local path
- Select branch (defaults to main)

### 2. Watch the Indexing Process
- Background worker clones and analyzes the repository
- Indexing progress shows in real-time via SSE events
- Once complete, you can explore the full replay

### 3. Explore the Timeline
- **Timeline view**: See chapters over time
- **Chapter cards**: Click on chapters to see detailed narratives
- **Commit details**: Click individual commits to see diffs and author info

### 4. AI Narration
- AI-generated narratives via FreeLLMAPI gateway (`kilo-auto` model)
- Requires `FREELLMAPI_API_KEY` configured
- **Consent required**: Opt-in per repository via AI consent gate
- **6 AI features**: commit-summary, file-explanation, pr-summary, release-story, ask, consent
- Rate limited: 30 calls/min per repo, 60s timeout, 3 retries with exponential backoff

### 5. Billing & Quotas
- **FREE ($0/month)**: 3 public repos max, deterministic chapterization, no AI narration, no private repos
- **PRO ($12/month)**: 25 repos max (public + private), 500 AI analyses/day, shareable replay links, exports, API access
- **MAX ($29/month)**: 200 repos max (public + private), 5,000 AI analyses/day, priority indexing queue, up to 10 team members
- Stripe Checkout at `/api/billing/checkout` with webhook handling (`/api/webhooks/stripe`)
- Billing Portal at `/api/billing/portal` for subscription management

---

## 🛠️ Technical Architecture

### Frontend (Next.js 15 App Router)
- **App Router**: File-based routing with `app/` directory
- **Server Components**: Server-side data fetching and rendering
- **Tailwind CSS**: Utility-first styling with responsive design
- **TypeScript**: Full type safety across all components

### Backend (Node.js + Worker)
- **Worker Architecture**: Redis list queue (`LPUSH`/`BRPOPLPUSH` + pub/sub) — custom implementation
- **Indexing Pipeline**:
  - Git clone → commit extraction → chapter grouping → narration
  - Uses GitCLI for repository analysis
  - **Blobless clone with authenticated lazy fetches** (no tokens in URLs)
  - **Paginated commit log** with `skip`/`maxCount` (no 10k cap)
  - Stores intermediate results in PostgreSQL

### Database (PostgreSQL + Redis)
- **PostgreSQL**: Stores repositories, commits, chapters, users
  - **Composite unique on Commit (repositoryId, sha)** for fork safety
  - **AES-256-GCM encrypted** `access_token` in Account table
- **Redis**: Used for:
  - Real-time indexing progress (SSE events)
  - Background job queue management
  - Session storage and rate limiting
  - Idempotency keys (`cr:idempotency:index`)

### AI Integration
- **Narration & Q&A Engine**: `packages/ai/src/engine.ts` + `packages/ai/src/features.ts` + `apps/web/app/api/repos/[id]/narration/regenerate/route.ts`
- **Flexible API**: FreeLLMAPI gateway (`kilo-auto`) plus BYOK OpenAI-compatible/Anthropic/Ollama endpoints
- **Deterministic Fallback**: Template-based narration and FTS fallback when the AI gateway is unavailable
- **Prompt Engineering**: Optimized prompts for clear, engaging narratives

### Security Features
- **GitHub OAuth**: Proper OAuth flow with state parameter verification
- **Session Management**: HttpOnly cookies with SameSite=Lax; anonymous requests are never
  impersonated (no silent demo fallback — `getCurrentUser` returns null)
- **Rate Limiting**: API rate limiting for security
- **Input Validation**: All user inputs validated before processing
- **Authorization**: Organization-membership checks (`requireRepoAccess`) on all repo-scoped
  routes; landing-page repo list scoped to the signed-in user's org
- **Encryption**: AES-256-GCM for secrets at rest (`apps/web/lib/crypto.ts`)
- **SSRF Protection**: Custom AI endpoints validated (allowlisted hosts, HTTPS-only, RFC1918 block)

---

## 🚀 Deployment Options

### 1. Vercel (Recommended for Frontend)
- Deploy Next.js app directly
- Automatic SSL and CDN
- Serverless functions for API routes

### 2. Railway/Render (Recommended for Worker)
- Deploy worker as a persistent service
- Connect to managed Postgres and Redis instances

### 3. Docker (Full Stack)
- Containerize both web and worker services
- Use Docker Compose for local development

---

## 💡 Why Use Commit Replay?

- **Onboarding Made Easy**: New engineers can "watch" the project's evolution
- **Project Showcase**: Showcase your team's work in an engaging way
- **Educational Tool**: Help students understand codebase evolution
- **Professional Portfolio**: Showcase your team's work in an engaging format

---

## 📄 License

MIT © 2026 Commit Replay Authors

---

## 📞 Support & Feedback

For questions or feature requests, contact the maintainers through GitHub Issues.