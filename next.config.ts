import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Docker image uses the standalone server; Netlify/Vercel use their own Next.js adapters
  output: process.env.BUILD_STANDALONE ? "standalone" : undefined,
  serverExternalPackages: ["pg", "@googleapis/drive", "@googleapis/sheets", "@googleapis/oauth2", "google-auth-library", "docxtemplater", "pizzip", "jszip"],
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
