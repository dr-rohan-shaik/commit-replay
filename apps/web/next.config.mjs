/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@commit-replay/shared", "@commit-replay/config"],
};

export default nextConfig;
