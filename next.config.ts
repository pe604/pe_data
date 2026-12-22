import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  // Open-access portal (no login yet): keep it out of search engines.
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Other sites can't embed or fetch our files/images.
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  // Production is served over HTTPS only (behind the reverse proxy). Not sent in dev (plain http://localhost).
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
    : []),
];
// The Content-Security-Policy (with a per-request nonce) is set in src/proxy.ts.

// A new id for every build, written into both the page code and the server code (2026-12-22): an open page compares
// its own with the server's (/api/version) and asks for a reload when a newer version is live. Not a secret.
const peDeskBuild = Date.now().toString(36);

const nextConfig: NextConfig = {
  output: "standalone",
  env: { PE_DESK_BUILD: peDeskBuild },
  // The E2E server runs alongside the normal dev server, so it builds into its own folder.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // The dev-only route badge sits bottom-left, on top of the phone tab bar: the E2E server hides it (errors still show).
  ...(process.env.E2E_NO_DEV_BADGE === "1" ? { devIndicators: false as const } : {}),
  // exceljs, archiver and the Prisma pg adapter are Node-only.
  serverExternalPackages: ["exceljs", "archiver", "@prisma/adapter-pg", "pg", "unpdf", "@react-pdf/renderer", "sharp"],
  // The connector's OAuth metadata (SPEC §18.4.1) at the well-known paths Claude looks for.
  async rewrites() {
    return [
      { source: "/.well-known/oauth-protected-resource", destination: "/api/oauth/metadata/resource" },
      { source: "/.well-known/oauth-protected-resource/api/mcp", destination: "/api/oauth/metadata/resource" },
      { source: "/.well-known/oauth-authorization-server", destination: "/api/oauth/metadata/server" },
    ];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
