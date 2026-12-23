import { NextResponse, type NextRequest } from "next/server";

// Content-Security-Policy with a per-request nonce (Next 16 guide: content-security-policy.md).
// Scripts must carry the nonce, so injected <script> tags (XSS) won't run.

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Inline style attributes (style={{…}}) are used throughout the UI.
    "style-src 'self' 'unsafe-inline'",
    // Company logos in the funding letters (SPEC §15.16.3): Google's favicon service, which redirects to gstatic.
    "img-src 'self' blob: data: https://www.google.com https://*.gstatic.com",
    "font-src 'self'",
    "connect-src 'self'",
    // The file viewer shows PDFs from our own /api/files route in an iframe.
    "frame-src 'self'",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // Pages only: API routes return files/JSON and set their own headers.
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|robots.txt).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
