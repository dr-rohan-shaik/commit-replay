/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: [
    "@commit-replay/shared",
    "@commit-replay/config",
    "@commit-replay/analysis",
    "@commit-replay/git",
    "@commit-replay/ai",
  ],
  // The database package (Prisma driver adapter + generated client) and Redis
  // are server-only: require them at runtime instead of bundling.
  serverExternalPackages: ["@commit-replay/database", "ioredis"],
  images: {
    // GitHub OAuth avatars are served from these hosts.
    remotePatterns: [
      { protocol: "https", hostname: "avatars.githubusercontent.com" },
    ],
  },
};

export default nextConfig;
