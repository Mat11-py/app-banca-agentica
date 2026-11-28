import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { BRAND } from "@/lib/brand";
import { markConnectionStatus } from "@/lib/db/queries";
import { BeloOAuthProvider } from "./oauth-provider";

function mcpUrl() {
  const url = process.env.BELO_MCP_URL ?? "https://b2b.belo.app/mcp";
  return new URL(url);
}

export type BeloSession = {
  client: Client;
  transport: StreamableHTTPClientTransport;
  provider: BeloOAuthProvider;
  close: () => Promise<void>;
};

/** Abre una conexión MCP autenticada para un usuario ya vinculado. */
export async function openBeloSession(userId: string): Promise<BeloSession> {
  const provider = new BeloOAuthProvider({ userId });
  const transport = new StreamableHTTPClientTransport(mcpUrl(), {
    authProvider: provider,
  });
  const client = new Client({
    name: BRAND.name,
    version: "0.1.0",
  });

  try {
    await client.connect(transport);
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      await markConnectionStatus(userId, "needs_reconnect", false);
    }
    await transport.close().catch(() => undefined);
    throw err;
  }

  return {
    client,
    transport,
    provider,
    close: async () => {
      await transport.close().catch(() => undefined);
    },
  };
}

export async function callBeloTool<T = unknown>(
  session: BeloSession,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const result = await session.client.callTool({ name, arguments: args });
  if (result.isError) {
    const text = Array.isArray(result.content)
      ? result.content
          .map((c) => ("text" in c ? String(c.text) : ""))
          .join("\n")
      : "Error en tool de Belo";
    throw Object.assign(new Error(text), { beloTool: name, raw: result });
  }

  // La mayoría de tools MCP Belo devuelven JSON en content[0].text
  const first = Array.isArray(result.content) ? result.content[0] : null;
  if (first && "text" in first && typeof first.text === "string") {
    try {
      return JSON.parse(first.text) as T;
    } catch {
      return first.text as T;
    }
  }
  if (result.structuredContent) {
    return result.structuredContent as T;
  }
  return result as T;
}
