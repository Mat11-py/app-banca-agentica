import { NextResponse } from "next/server";
import { openBeloSession } from "@/lib/belo/client";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  if (process.env.NODE_ENV !== "development") {
    return new NextResponse(null, { status: 404 });
  }

  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }

  const belo = await openBeloSession(session.userId);
  try {
    const tools = await belo.client.listTools();
    return NextResponse.json(tools);
  } finally {
    await belo.close();
  }
}
