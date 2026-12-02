import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login/LoginForm";
import { currentUser } from "@/lib/auth/session";
import { fundingOnly, mailConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in · Niveshaay PE Desk" };

// Sign in by emailed code (SPEC §3.1). Already signed in: straight to the dashboard.
export default async function LoginPage() {
  if (fundingOnly) redirect("/");
  if (await currentUser()) redirect("/");
  return (
    <main className="login">
      <div className="login-card">
        <div className="login-brand">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small static logo from /public */}
          <img className="login-logo" src="/logo.png" alt="" width={44} height={44} />
          <span className="wm">Niveshaay</span>
          <span className="app">PE Desk</span>
        </div>
        <LoginForm mailReady={mailConfigured} />
      </div>
    </main>
  );
}
