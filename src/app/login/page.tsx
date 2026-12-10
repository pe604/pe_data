import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login/LoginForm";
import { currentUser } from "@/lib/auth/session";
import { safeNext } from "@/lib/domain/login";
import { fundingOnly, mailConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in · Niveshaay PE Desk" };

// Sign in by emailed code (SPEC §3.1). Already signed in: straight on (the dashboard, or a news short link, §15.10).
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = safeNext((await searchParams).next);
  if (fundingOnly) redirect("/");
  if (await currentUser()) redirect(next);
  return (
    <main className="login">
      <div className="login-card">
        <div className="login-brand">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small static logo from /public */}
          <img className="login-logo" src="/logo.png" alt="" width={44} height={44} />
          <span className="wm">Niveshaay</span>
          <span className="app">PE Desk</span>
        </div>
        <LoginForm mailReady={mailConfigured} next={next} />
      </div>
    </main>
  );
}
