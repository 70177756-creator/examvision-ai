/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["@electric-sql/pglite"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
