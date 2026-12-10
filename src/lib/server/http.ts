import "server-only";
import { ZodError } from "zod";
import { AuthError } from "@/lib/auth/session";
import { UserError } from "./action";

/** Error → JSON response for route handlers. */
export function errorResponse(e: unknown): Response {
  if (e instanceof AuthError) return Response.json({ error: e.message }, { status: e.status });
  if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
  if (e instanceof ZodError) return Response.json({ error: "That request is not valid." }, { status: 400 });
  if ((e as { code?: string })?.code === "P2025") return Response.json({ error: "Not found." }, { status: 404 });
  console.error("[route] failed", (e as { code?: string })?.code ?? (e as Error)?.name);
  return Response.json({ error: "Something went wrong. Try again." }, { status: 500 });
}

/** The Origin must be this app's own: the host the request came to (directly or through the proxy). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const own = [req.headers.get("host"), req.headers.get("x-forwarded-host")?.split(",")[0]]
    .map((h) => h?.trim().toLowerCase())
    .filter((h): h is string => !!h);
  return own.includes(host);
}
