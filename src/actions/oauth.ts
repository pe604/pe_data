"use server";

import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { requestIdZ } from "@/lib/domain/oauth";
import { run, UserError } from "@/lib/server/action";
import { bindNonce } from "@/lib/oauth/origin";
import { approveRequest, denyRequest, OAuthError } from "@/lib/oauth/server";

// The connector's sign-in (SPEC §18.4.1): allow or refuse Claude on the consent page, and see or end people's connector
// sign-ins from the PE team list. Every action needs a signed-in person (requireRole); never logs a token or an address.

const userIdZ = z.string().min(1).max(40);

/** The signed-in person allows the request: returns the client's redirect URL with a one-time code. */
export async function allowConnector(requestId: string) {
  return run<{ url: string }>(async () => {
    const me = await requireRole();
    const id = requestIdZ.parse(requestId);
    try {
      return { url: await approveRequest(id, me.id, await bindNonce(id)) };
    } catch (e) {
      if (e instanceof OAuthError) throw new UserError(e.message);
      throw e;
    }
  });
}

/** The signed-in person refuses: returns the client's redirect URL with access_denied. */
export async function refuseConnector(requestId: string) {
  return run<{ url: string }>(async () => {
    await requireRole();
    const id = requestIdZ.parse(requestId);
    try {
      return { url: await denyRequest(id, await bindNonce(id)) };
    } catch (e) {
      if (e instanceof OAuthError) throw new UserError(e.message);
      throw e;
    }
  });
}

export interface ConnectorAccess {
  userId: string;
  name: string;
  since: string;
  lastUsed: string;
  ends: string;
}

/** People signed in to the connector now (a live grant), one row each, most recently used first. */
export async function connectorAccess() {
  return run<ConnectorAccess[]>(async () => {
    await requireRole();
    const grants = await db.oAuthGrant.findMany({
      where: { revokedAt: null, refreshExpiresAt: { gt: new Date() }, user: { canLogin: true } },
      include: { user: { select: { id: true, name: true } } },
      orderBy: { lastUsedAt: "desc" },
    });
    const byUser = new Map<string, ConnectorAccess>();
    for (const g of grants) {
      const had = byUser.get(g.userId);
      if (!had) {
        byUser.set(g.userId, { userId: g.userId, name: g.user.name, since: g.createdAt.toISOString(), lastUsed: g.lastUsedAt.toISOString(), ends: g.refreshExpiresAt.toISOString() });
      } else {
        if (g.createdAt.toISOString() < had.since) had.since = g.createdAt.toISOString();
        if (g.refreshExpiresAt.toISOString() > had.ends) had.ends = g.refreshExpiresAt.toISOString();
      }
    }
    return [...byUser.values()];
  });
}

/** Ends every connector sign-in of one person: their tokens stop working at once; they can sign in again. */
export async function revokeConnector(userId: string) {
  return run<{ revoked: number }>(async () => {
    const me = await requireRole();
    const uid = userIdZ.parse(userId);
    const r = await db.oAuthGrant.updateMany({ where: { userId: uid, revokedAt: null }, data: { revokedAt: new Date(), revokedById: me.id } });
    console.info("[oauth] revoked", r.count, "grant(s)");
    return { revoked: r.count };
  });
}
