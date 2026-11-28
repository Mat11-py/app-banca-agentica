import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/db/supabase";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401 });
  }
  const period =
    req.nextUrl.searchParams.get("period") ||
    `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, "0")}`;

  const { data: payments } = await getSupabase()
    .from("payments")
    .select("*, collaborators(name)")
    .eq("user_id", session.userId);

  const header =
    "fecha,tipo,contraparte,canal,monto,moneda,comision,moneda_comision,par_conversion,precio_conversion,monto_destino,cliente_o_proyecto,regla_aplicada,aprobado_por,id_operacion_belo,estado";

  const lines = (payments ?? [])
    .filter((p) => String(p.updated_at || "").startsWith(period))
    .map((p) => {
      const name =
        p.collaborators && typeof p.collaborators === "object"
          ? String((p.collaborators as { name?: string }).name ?? "")
          : "";
      return [
        p.updated_at,
        "pago_equipo",
        name,
        p.address_type,
        p.amount,
        p.currency,
        "",
        "",
        "",
        "",
        "",
        p.client_tag ?? "",
        p.rule_decision ?? "",
        p.user_approved_at ? "usuario" : "",
        p.belo_transaction_id ?? "",
        p.state,
      ]
        .map((v) => `"${String(v ?? "").replaceAll('"', '""')}"`)
        .join(",");
    });

  const bom = "\uFEFF";
  const csv = bom + [header, ...lines].join("\n");
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="conciliacion-${period}.csv"`,
    },
  });
}
