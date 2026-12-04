export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6">
      <div className="max-w-3xl text-center">
        <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
          Commit<span className="text-sky-400">Replay</span>
        </h1>
        <p className="mt-6 text-lg leading-8 text-zinc-400">
          Turn any GitHub repository&apos;s commit history into an interactive,
          replayable story. Watch codebases evolve commit by commit — chapters,
          author stats, and diffs, all deterministic from real git history.
        </p>
        <div className="mt-10 flex items-center justify-center gap-4">
          <a
            href="/api/health"
            className="rounded-md bg-sky-500 px-6 py-3 text-sm font-semibold text-white hover:bg-sky-400"
          >
            Check API health
          </a>
          <a
            href="/login"
            className="rounded-md border border-zinc-700 px-6 py-3 text-sm font-semibold text-zinc-200 hover:border-zinc-500"
          >
            Sign in with GitHub
          </a>
        </div>
      </div>
    </main>
  );
}
