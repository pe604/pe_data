import "server-only";
import { cookies, headers } from "next/headers";
import { bindCookie } from "./server";
import { originFrom } from "@/lib/domain/oauth";
import { appUrl } from "@/lib/env";

// The connector's public origin (SPEC §18.4.1): APP_URL when set, else the forwarded host the proxy passes on. The
// issuer, the resource and every metadata URL are built from it, so they always match the address Claude was given.

/** The origin of a route handler's request. */
export const requestOrigin = (req: Request) => originFrom(req.headers, appUrl, new URL(req.url).origin);

/** The origin of the page or action being served. */
export async function pageOrigin(): Promise<string> {
  const h = await headers();
  return originFrom(h, appUrl, "http://localhost:3000");
}

/**
 * The nonce cookie that ties authorize request `id` to this browser (SPEC §18.4.1), if this browser has it. On https
 * only the `__Host-` name counts (a plain name could be planted from a sibling subdomain).
 */
export async function bindNonce(id: string): Promise<string | undefined> {
  const https = (await pageOrigin()).startsWith("https:");
  return (await cookies()).get(bindCookie(id, https))?.value;
}
