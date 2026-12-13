import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ConsentForm } from "@/components/oauth/ConsentForm";
import { currentUser } from "@/lib/auth/session";
import { requestIdZ } from "@/lib/domain/oauth";
import { fundingOnly } from "@/lib/env";
import { bindNonce } from "@/lib/oauth/origin";
import { pendingRequest } from "@/lib/oauth/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Allow Claude · Niveshaay PE Desk" };

// The connector's consent page (SPEC §18.4.1): signed out, the dashboard's email-code sign-in first, then back here.
// Only people on the sign-in list can be signed in, so only they can allow it.
export default async function ConsentPage({ params }: { params: Promise<{ id: string }> }) {
  if (fundingOnly) redirect("/");
  const { id } = await params;
  const ok = requestIdZ.safeParse(id);
  const me = await currentUser();
  if (!me) redirect(ok.success ? `/login?next=/oauth/consent/${id}` : "/login");
  if (me.role === "RESEARCH") redirect("/"); // no connector for Research logins (SPEC §3.2)
  const req = ok.success ? await pendingRequest(id, await bindNonce(id)) : null;
  return (
    <main className="login">
      <div className="login-card">
        <div className="login-brand">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small static logo from /public */}
          <img className="login-logo" src="/logo.png" alt="" width={44} height={44} />
          <span className="wm">Niveshaay</span>
          <span className="app">PE Desk</span>
        </div>
        {req ? (
          <ConsentForm id={id} client={req.client.name} returnHost={new URL(req.redirectUri).host} name={me.name} />
        ) : (
          <>
            <h1 className="login-title">Request expired</h1>
            <p className="hint">This sign-in request has expired, was already answered, or was started in another browser. Start again from Claude.</p>
          </>
        )}
      </div>
    </main>
  );
}
