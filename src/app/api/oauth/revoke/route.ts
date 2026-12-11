import { z } from "zod";
import { fundingOnly } from "@/lib/env";
import { clientAddress, limited, revokeToken } from "@/lib/oauth/server";
import { json, notFound, oauthError, tooMany } from "../http";

// Token revocation (RFC 7009, SPEC §18.4.1): ends the grant of the token given. Always 200, known token or not.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const revokeZ = z.object({ token: z.string().min(1).max(200), token_type_hint: z.string().max(40).optional(), client_id: z.string().max(300).optional() });

export async function POST(req: Request) {
  if (fundingOnly) return notFound();
  if (limited(`rev:${clientAddress(req)}`, 30)) return tooMany();
  const p = revokeZ.safeParse(Object.fromEntries(new URLSearchParams(await req.text())));
  if (!p.success) return json({ error: "invalid_request", error_description: "token is required." }, 400);
  try {
    await revokeToken(p.data.token);
    return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return oauthError(e, "revoke");
  }
}
