/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: [
    "@electric-sql/pglite",
    "pdfjs-dist",
    "@napi-rs/canvas",
  ],
  outputFileTracingExcludes: {
    "/**": [
      "./.pgdata-neon-local/**/*",
      "./.env*",
      "./backups/**/*",
      "./uploads/**/*",
      "./private/**/*",
      "./ml_pipeline/**/*",
    ],
  },
  outputFileTracingIncludes: {
    "/api/(drafts|scan)": [
      "./src/lib/referenceWorker.mjs",
      "./src/lib/pdfValidation.mjs",
      "./node_modules/pdfjs-dist/legacy/build/*.mjs",
      "./node_modules/pdfjs-dist/standard_fonts/*",
      "./node_modules/pdfjs-dist/package.json",
      "./node_modules/@napi-rs/canvas*/**/*",
      "./node_modules/pdf-lib/**",
      "./node_modules/@pdf-lib/**/*",
      "./node_modules/pako/**/*",
      "./node_modules/tslib/**/*",
    ],
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
