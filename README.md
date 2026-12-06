# 🎬 Commit Replay - Re-live Your Repository's History

## 🎯 What is Commit Replay?

Commit Replay is a SaaS platform that transforms Git repository history into an engaging, story-driven experience. Instead of scrolling through boring commit logs, you can **re-live your repository's history** with:

- **Interactive chapter-based storytelling** that groups commits into logical narratives
- **AI-powered narration** (using OpenAI, NVIDIA NIM, Hermes, or any OpenAI-compatible endpoint)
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
- **Multi-provider support**: Works with OpenAI, NVIDIA NIM, Hermes, OpenRouter, or any OpenAI-compatible endpoint
- **Graceful fallback**: If API fails, uses deterministic template-based narration
- **Customizable models**: Choose from `gpt-4o-mini`, `gpt-4o`, `meta/llama-3.1-70b`, or any compatible model
- **Flexible endpoints**: Set `AI_API_ENDPOINT` for local LLMs, NVIDIA NIM, or any custom endpoint
- **SSRF protection**: Custom endpoints validated against allowlist, HTTPS-only, private IP block

### 🖥️ Beautiful UI Components
- **TimelineView**: Chapter-based timeline with interactive navigation
- **CommitDiff**: Side-by-side and unified diff views with file tree navigation
- **CommitList**: Filterable, searchable commit list with diff expansion
- **CommitRow/CommitTimeline**: Detailed commit displays with author stats and diffs

### 📊 Real-Time Analytics
- **Progress snapshots** with SSE events showing indexing progress
- **Usage tracking** for quota enforcement
- **Detailed commit statistics** (additions, deletions, files changed)

### 🔒 Secure & Production-Ready (Hardened)
- **GitHub OAuth** with proper CSRF protection
- **Stripe billing** with **webhook signature verification**
- **PostgreSQL + Redis** for persistent storage and real-time events
- **HTTP-only sessions** with secure cookie handling
- **Role-based access** for multi-user repositories (organization-scoped)
- **Ownership checks** on all API routes (`requireRepoAccess` helper)
- **AES-256-GCM encryption at rest** for OAuth access tokens
- **Idempotent job enqueue** with deduplication
- **Resumable indexing** with checkpoint-based resume
- **Atomic derived-data swap** (no pre-deletes — zero-downtime re-index)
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
pnpm --filter web dev
```

**Terminal 2 (Background Worker):**
```bash
pnpm --filter worker dev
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
- AI-generated narratives appear in each chapter
- If `OPENAI_API_KEY` is set, uses AI narration
- If not, uses deterministic template-based narration (always works)
- **Regenerate with AI**: Click "Re-generate" on any chapter to try a different provider/model

### 5. Billing & Quotas
- Free tier available (limited repos/chapters)
- Paid plans with Stripe integration for higher quotas
- Real-time usage tracking in `/api/repos/route.ts`

---

## 🛠️ Technical Architecture

### Frontend (Next.js 15 App Router)
- **App Router**: File-based routing with `app/` directory
- **Server Components**: Server-side data fetching and rendering
- **Tailwind CSS**: Utility-first styling with responsive design
- **TypeScript**: Full type safety across all components

### Backend (Node.js + Worker)
- **Worker Architecture**: BullMQ-style Redis queue (custom implementation)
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
- **Narration Engine**: `apps/worker/src/ai.ts` + `apps/web/app/api/repos/[id]/narration/regenerate/route.ts`
- **Flexible API**: Supports any OpenAI-compatible endpoint
- **Deterministic Fallback**: Template-based narration when API unavailable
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