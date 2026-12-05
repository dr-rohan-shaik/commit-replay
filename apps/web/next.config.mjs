/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@commit-replay/shared", "@commit-replay/config"],
  // The database package (Prisma driver adapter + generated client) and Redis
  // are server-only: require them at runtime instead of bundling.
  serverExternalPackages: ["@commit-replay/database", "ioredis"],
};

export default nextConfig;
