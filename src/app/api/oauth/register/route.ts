import { registerZ } from "@/lib/domain/oauth";
import { fundingOnly } from "@/lib/env";
import { clientAddress, limited, registerClient } from "@/lib/oauth/server";
import { json, notFound, oauthError, tooMany } from "../http";

// Dynamic client registration (RFC 7591, SPEC §18.4.1): public clients only, redirect URIs only Claude's callback or a
// loopback /callback. Registering grants nothing: a person still has to sign in and allow it.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (fundingOnly) return notFound();
  if (limited(`reg:${clientAddress(req)}`, 10)) return tooMany();
  if (Number(req.headers.get("content-length")) > 8 * 1024) return json({ error: "invalid_client_metadata", error_description: "Too large." }, 400);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_client_metadata", error_description: "The body must be JSON." }, 400);
  }
  const p = registerZ.safeParse(body);
  if (!p.success) return json({ error: "invalid_client_metadata", error_description: "redirect_uris is required." }, 400);
  try {
    return json(await registerClient(p.data), 201);
  } catch (e) {
    return oauthError(e, "register");
  }
}
