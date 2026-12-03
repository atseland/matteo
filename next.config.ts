import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Loaded from node_modules at runtime instead of bundled: pi-ai lazy-loads provider SDKs with dynamic imports, and
  // heic-decode carries libheif as WebAssembly.
  serverExternalPackages: ["@earendil-works/pi-ai", "heic-decode"],
  // Don't let `next dev` write AGENTS.md; the project's agent rules live in CLAUDE.md.
  agentRules: false,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
