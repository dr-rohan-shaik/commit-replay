# 🎬 Commit Replay

**Re-live your repository's history with AI-powered narratives and interactive timelines.**

Commit Replay transforms boring Git logs into an engaging, story-driven experience. Perfect for onboarding new developers, showcasing project milestones, or just exploring how a codebase evolved.

---

## ✨ Features

- **📖 Interactive Storytelling**: Automatically groups commits into logical "Chapters" (e.g., "Project Foundation", "Feature: Auth").
- **🤖 AI Narration**: Uses OpenAI, NVIDIA NIM, or Hermes models to write a 2-3 sentence story for every chapter.
- **📂 Deep Diffs**: Explore file changes with a beautiful, side-by-side or unified diff viewer.
- **⚡ Real-time Indexing**: High-performance background worker that clones and analyzes repositories in seconds.
- **📈 Visual Timeline**: See the project's velocity and milestones at a glance.
- **🛡️ Secure & Private**: Built with Next.js 15, Prisma, and HTTP-only sessions.

---

## 🚀 Quick Setup (Local Dev)

Get everything running on your machine in under 2 minutes.

### 1. Requirements
- **Node.js 20+** and **pnpm**
- **PostgreSQL** running on port `5433` (or update `.env`)
- **Redis** running on port `6379`

### 2. Install & Init
```bash
# Clone and install
git clone https://github.com/your-username/commit-replay.git
cd commit-replay
pnpm install

# Setup environment
cp .env.example .env

# Setup Database
pnpm --filter @commit-replay/database db:push
```

### 3. Start the Engines
Open two terminal windows:

**Terminal 1 (Web & API):**
```bash
pnpm --filter web dev
```

**Terminal 2 (Background Worker):**
```bash
pnpm --filter worker dev
```

Visit **`http://localhost:3000`** and you're ready!

---

## 🛠️ How to Use

1. **Add a Repo**: Paste a GitHub URL (e.g., `facebook/react`) or a local path.
2. **Wait for Indexing**: The background worker clones the repo and generates your chapters.
3. **Replay the Story**: Browse the timeline, read the AI narratives, and click commits to see the code changes.
4. **Custom AI (Optional)**: Want to use a specific model? Just add `AI_API_ENDPOINT` and `AI_MODEL` to your `.env` file.

---

## 💎 Why Commit Replay?

- **Zero-Config Onboarding**: New engineers can "watch" the project being built from scratch.
- **Deterministic & AI Mixed**: High reliability with a smart fallback if AI tokens run out.
- **SaaS Ready**: Built-in Stripe billing and repo quotas.
- **Enterprise Grade**: Clean monorepo architecture using Turbo, TypeScript, and Prisma.

---

## 📄 License
MIT © 2026 Commit Replay Authors
