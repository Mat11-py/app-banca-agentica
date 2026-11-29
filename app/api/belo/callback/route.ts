import { NextRequest, NextResponse } from "next/server";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { BRAND } from "@/lib/brand";
import { BeloOAuthProvider } from "@/lib/belo/oauth-provider";
import { callBeloTool } from "@/lib/belo/client";
import { beloRead } from "@/lib/belo/tools";
import {
  createUser,
  findUserByFingerprint,
  writeAudit,
} from "@/lib/db/queries";
import { SESSION_COOKIE, createSessionToken } from "@/lib/session";

export const runtime = "nodejs";

function mcpUrl() {
  return process.env.BELO_MCP_URL ?? "https://b2b.belo.app/mcp";
}

function appBase() {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(
    /\/$/,
    "",
  );
}

const callbackFlights: Map<string, Promise<NextResponse>> =
  ((globalThis as { __beloCallbackFlights?: Map<string, Promise<NextResponse>> })
    .__beloCallbackFlights ??= new Map());

export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  // Next dispara el callback dos veces (navegación + prefetch). El código de
  // Belo es de un solo uso: la segunda llamada lo quema. Comparten el mismo resultado.
  if (code && state && !oauthError) {
    const key = `${state}:${code}`;
    let flight = callbackFlights.get(key);
    if (!flight) {
      flight = finishCallback(code, state).finally(() => {
        setTimeout(() => callbackFlights.delete(key), 20_000);
      });
      callbackFlights.set(key, flight);
    }
    return (await flight).clone();
  }

  return finishCallback(code, state, oauthError);
}

async function finishCallback(
  code: string | null,
  state: string | null,
  oauthError?: string | null,
) {

  if (oauthError) {
    return NextResponse.redirect(`${appBase()}/?error=belo_denied`);
  }

  if (!code || !state) {
    return NextResponse.redirect(`${appBase()}/?error=belo_missing_code`);
  }

  const provider = new BeloOAuthProvider({
    pendingState: state,
    deferTokenPersist: true,
  });

  let transport: StreamableHTTPClientTransport | null = null;

  try {
    await auth(provider, {
      serverUrl: mcpUrl(),
      authorizationCode: code,
    });

    transport = new StreamableHTTPClientTransport(new URL(mcpUrl()), {
      authProvider: provider,
    });
    const client = new Client({ name: BRAND.name, version: "0.1.0" });
    await client.connect(transport);

    const session = {
      client,
      transport,
      provider,
      close: async () => {
        await transport?.close().catch(() => undefined);
      },
    };

    const fingerprint = await beloRead.accountFingerprint(session);

    let scopesOk = true;
    try {
      await callBeloTool(session, "belo_get_balances", {});
    } catch {
      scopesOk = false;
    }

    const existing = await findUserByFingerprint(fingerprint);
    const userId = existing?.id ?? (await createUser(fingerprint)).id;

    await provider.persistCapturedTokens(userId, scopesOk);
    await writeAudit({
      userId,
      actor: "user",
      action: "belo.connected",
      payload: { scopesOk },
    });

    await session.close();

    const token = await createSessionToken({ userId });
    const res = NextResponse.redirect(`${appBase()}/inicio`);
    res.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 12 * 60 * 60,
    });
    return res;
  } catch (err) {
    console.error(
      "[belo/callback]",
      err instanceof Error ? err.message : "error",
    );
    await transport?.close().catch(() => undefined);
    return NextResponse.redirect(`${appBase()}/?error=belo_callback`);
  }
}
