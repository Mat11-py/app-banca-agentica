import { NextRequest, NextResponse } from "next/server";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { BeloOAuthProvider } from "@/lib/belo/oauth-provider";

export const runtime = "nodejs";

function mcpUrl() {
  return process.env.BELO_MCP_URL ?? "https://b2b.belo.app/mcp";
}

function appBase(req: NextRequest) {
  const fromEnv = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (fromEnv) return fromEnv;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || "http";
  if (host) return `${proto}://${host}`.replace(/\/$/, "");
  return "http://localhost:3000";
}

export async function GET(req: NextRequest) {
  const base = appBase(req);

  try {
    const provider = new BeloOAuthProvider({ deferTokenPersist: true });
    const result = await auth(provider, { serverUrl: mcpUrl() });

    if (provider.authorizationUrl) {
      return NextResponse.redirect(provider.authorizationUrl.toString());
    }

    if (result === "AUTHORIZED") {
      return NextResponse.redirect(new URL("/inicio", base));
    }

    return NextResponse.redirect(`${base}/?error=belo_login`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "error";
    console.error("[belo/login]", msg);
    const code = /Redirect URIs/i.test(msg)
      ? "belo_redirect_host"
      : "belo_login";
    return NextResponse.redirect(`${base}/?error=${code}`);
  }
}
