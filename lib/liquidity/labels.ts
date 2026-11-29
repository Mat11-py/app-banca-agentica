/** Textos de Liquidez para la interfaz. Sin módulos de servidor: se usa en el cliente. */
import type { StatusTone } from "@/lib/engine/payment-labels";

export function fxStatusLabel(status: string): { label: string; tone: StatusTone } {
  switch (status) {
    case "covered":
      return { label: "Cubierta", tone: "ok" };
    case "ready":
      return { label: "Cumple tus condiciones", tone: "ok" };
    case "priority":
      return { label: "Vence pronto", tone: "warn" };
    case "waiting_rate":
      return { label: "Esperando tu tipo de cambio", tone: "primary" };
    case "monitoring":
      return { label: "En vigilancia", tone: "neutral" };
    case "spread_too_high":
      return { label: "Spread alto", tone: "warn" };
    case "no_reference":
      return { label: "Sin cotización", tone: "warn" };
    case "no_rule":
      return { label: "Sin regla FX", tone: "warn" };
    case "unsupported":
      return { label: "No disponible en Belo", tone: "danger" };
    case "overdue":
      return { label: "Vencida", tone: "danger" };
    default:
      return { label: status, tone: "neutral" };
  }
}

export function conversionStateLabel(state: string, simulated: boolean): { label: string; tone: StatusTone } {
  const sim = simulated ? " (simulada)" : "";
  switch (state) {
    case "QUOTED":
      return { label: "Esperando tu aprobación", tone: "primary" };
    case "READY":
      return { label: "Cotizando", tone: "neutral" };
    case "USER_APPROVED":
      return { label: "Aprobada, falta enviar", tone: "primary" };
    case "CONFIRMING":
    case "SUBMITTED":
      return { label: "Enviando a Belo", tone: "neutral" };
    case "AWAITING_BELO_APPROVAL":
    case "PENDING":
      return { label: `Esperando aprobación en Belo${sim}`, tone: "neutral" };
    case "UNKNOWN":
      return { label: "Verificando con Belo", tone: "warn" };
    case "SUCCESS":
      return { label: `Convertida${sim}`, tone: "ok" };
    case "FAILED":
      return { label: "Rechazada o fallida", tone: "danger" };
    case "CANCELLED":
      return { label: "Rechazada por ti", tone: "neutral" };
    case "QUOTE_EXPIRED":
      return { label: "Cotización vencida", tone: "warn" };
    case "BLOCKED":
      return { label: "Bloqueada por tus reglas", tone: "danger" };
    case "FAILED_PREVIEW":
      return { label: "No se pudo cotizar", tone: "danger" };
    default:
      return { label: state, tone: "neutral" };
  }
}

export function yieldMoveLabel(direction: string, state: string): string {
  const what = direction === "redeem" ? "Rescate" : "Asignación";
  switch (state) {
    case "PROPOSED":
      return `${what} propuesta`;
    case "APPROVED":
    case "PROCESSING":
    case "SETTLING":
      return `${what} en proceso`;
    case "SUCCESS":
      return `${what} completada (simulada)`;
    case "CANCELLED":
      return `${what} rechazada`;
    case "EXPIRED":
      return `${what} vencida`;
    case "BLOCKED":
      return `${what} bloqueada`;
    default:
      return what;
  }
}

/** "3.712504" → "3,7125". */
export function formatRate(rate: string | null | undefined, decimals = 4): string {
  if (!rate) return "—";
  const [int, frac = ""] = rate.split(".");
  const cut = frac.slice(0, decimals).replace(/0+$/, "");
  return cut ? `${int},${cut}` : int;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00-05:00` : iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "short", timeZone: "America/Lima" }).format(date);
}

export function inDays(days: number): string {
  if (days < 0) return days === -1 ? "venció ayer" : `venció hace ${-days} días`;
  if (days === 0) return "vence hoy";
  if (days === 1) return "vence mañana";
  return `en ${days} días`;
}

export function minutesLeft(expiresAt: string | null, now: number): string {
  if (!expiresAt) return "—";
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return "vencida";
  const sec = Math.ceil(ms / 1000);
  if (sec < 90) return `${sec} s`;
  return `${Math.ceil(sec / 60)} min`;
}
