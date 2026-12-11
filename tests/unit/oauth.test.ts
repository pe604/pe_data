import { describe, expect, it } from "vitest";
import {
  authorizationServerMetadata,
  bearerChallenge,
  cimdUrlAllowed,
  grantedScope,
  originFrom,
  protectedResourceMetadata,
  redirectAllowed,
  redirectMatches,
  resourceOk,
  s256,
} from "@/lib/domain/oauth";
import { nextZ } from "@/lib/domain/login";

// The connector's sign-in rules (SPEC §18.4.1).

const O = "https://pe.example.com";
const H = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });

describe("redirect URIs", () => {
  it("accepts only Claude's callback and loopback /callback", () => {
    expect(redirectAllowed("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(redirectAllowed("https://claude.com/api/mcp/auth_callback")).toBe(true);
    expect(redirectAllowed("http://localhost:3118/callback")).toBe(true);
    expect(redirectAllowed("http://127.0.0.1/callback")).toBe(true);
    for (const bad of ["https://evil.example/api/mcp/auth_callback", "https://claude.ai.evil.example/api/mcp/auth_callback", "http://claude.ai/api/mcp/auth_callback", "http://localhost:3118/other", "https://localhost/callback", "javascript:alert(1)"]) {
      expect(redirectAllowed(bad)).toBe(false);
    }
  });
  it("matches exactly, except a loopback's port", () => {
    expect(redirectMatches(["https://claude.ai/api/mcp/auth_callback"], "https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(redirectMatches(["http://localhost/callback"], "http://localhost:51234/callback")).toBe(true);
    expect(redirectMatches(["http://localhost/callback"], "http://127.0.0.1:51234/callback")).toBe(false);
    expect(redirectMatches(["https://claude.ai/api/mcp/auth_callback"], "https://claude.com/api/mcp/auth_callback")).toBe(false);
  });
});

describe("client metadata documents", () => {
  it("are fetched only from Claude's hosts over https", () => {
    expect(cimdUrlAllowed("https://claude.ai/oauth/claude-code-client-metadata")).toBe(true);
    for (const bad of ["https://evil.example/doc", "http://claude.ai/doc", "https://claude.ai/", "https://claude.ai:8443/doc", "https://user@claude.ai/doc", "https://claude.ai/doc#x", "dcr_abc", "https://169.254.169.254/latest"]) {
      expect(cimdUrlAllowed(bad)).toBe(false);
    }
  });
});

describe("PKCE, scope and resource", () => {
  it("computes the RFC 7636 S256 example", async () => {
    expect(await s256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
  it("grants pe, accepts offline_access, refuses anything else", () => {
    expect(grantedScope(undefined)).toBe("pe");
    expect(grantedScope("pe offline_access")).toBe("pe");
    expect(grantedScope("pe admin")).toBeNull();
  });
  it("checks the resource", () => {
    expect(resourceOk(undefined, `${O}/api/mcp`)).toBe(true);
    expect(resourceOk(`${O}/api/mcp/`, `${O}/api/mcp`)).toBe(true);
    expect(resourceOk("https://other.example/api/mcp", `${O}/api/mcp`)).toBe(false);
  });
});

describe("metadata", () => {
  it("names the MCP URL as the resource and this origin as the issuer, with what Claude needs for CIMD", () => {
    expect(protectedResourceMetadata(O)).toMatchObject({ resource: `${O}/api/mcp`, authorization_servers: [O] });
    const m = authorizationServerMetadata(O);
    expect(m.issuer).toBe(O);
    expect(m.code_challenge_methods_supported).toEqual(["S256"]);
    expect(m.token_endpoint_auth_methods_supported).toEqual(["none"]);
    expect(m.client_id_metadata_document_supported).toBe(true);
    expect(m.scopes_supported).not.toContain("offline_access");
  });
  it("challenges with the metadata URL and scope", () => {
    expect(bearerChallenge(O)).toBe(`Bearer resource_metadata="${O}/.well-known/oauth-protected-resource/api/mcp", scope="pe"`);
    expect(bearerChallenge(O, "invalid_token")).toContain('error="invalid_token"');
  });
  it("takes the origin from APP_URL, else the forwarded host", () => {
    expect(originFrom(H({ host: "x" }), O, "http://fallback")).toBe(O);
    expect(originFrom(H({ "x-forwarded-host": "pe.example.com", "x-forwarded-proto": "https", host: "10.0.0.2:3000" }), null, "http://fallback")).toBe(O);
    expect(originFrom(H({ host: "bad host/../" }), null, "http://fallback")).toBe("http://fallback");
  });
});

describe("sign-in next link", () => {
  it("allows the consent page and nothing like it", () => {
    expect(nextZ.safeParse("/oauth/consent/abcdefghijklmnopqrstuvwxyz012345").success).toBe(true);
    expect(nextZ.safeParse("/oauth/consent/short").success).toBe(false);
    expect(nextZ.safeParse("//evil.example/oauth/consent/abcdefghijklmnopqrstuvwxyz012345").success).toBe(false);
  });
});
