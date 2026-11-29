"use client";

import { useEffect, useState } from "react";
import { LogoLoader } from "@/components/LogoLoader";
import { Sheet } from "@/components/ui/Sheet";
import { paymentStateTone } from "@/lib/engine/payment-labels";
import type { Proof } from "@/lib/engine/proof";
import { formatWhen } from "@/lib/llm/explain";
import { formatMoney } from "@/lib/money";
import type { ActivityItem } from "@/components/actividad/ActividadClient";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right text-ink">{children}</dd>
    </div>
  );
}

export function ProofSheet({
  item,
  demo,
  onClose,
}: {
  item: ActivityItem;
  demo: boolean;
  onClose: () => void;
}) {
  const [proof, setProof] = useState<Proof | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (item.kind !== "payment") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/payments/${item.id}/proof`);
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error ?? "No pude cargar el comprobante.");
        setProof(data.proof as Proof);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "No pude cargar el comprobante.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [item.id, item.kind]);

  return (
    <Sheet open onClose={onClose} title="Comprobante" description={demo ? "Operación simulada" : undefined}>
      {item.kind === "request" ? (
        <div className="flex flex-col gap-4">
          <span className="status-pill w-fit" data-tone="danger">Bloqueada</span>
          <p className="text-base text-ink">{item.message}</p>
          <p className="text-sm text-muted-foreground">Solicitud: {item.concept}</p>
          <p className="text-sm text-muted-foreground">
            No se creó ningún pago ni se movió dinero. Quedó registrado el {formatWhen(item.at)}.
          </p>
        </div>
      ) : error ? (
        <p role="alert" className="notice" data-tone="danger">{error}</p>
      ) : !proof ? (
        <div className="flex justify-center py-10">
          <LogoLoader size="sm" label="Cargando comprobante" />
        </div>
      ) : (
        <div className="flex flex-col gap-7">
          <section>
            <span className="status-pill" data-tone={paymentStateTone(proof.result.state)}>
              {proof.result.label}
            </span>
            <p className="mt-3 text-base leading-snug text-ink">
              {proof.explanation ?? proof.rules.decisionText}
            </p>
          </section>

          <dl className="divide-y divide-line border-y border-line">
            <Row label="Destinatario">
              {proof.recipient}
              <span className="block text-xs text-muted-foreground">{proof.address}</span>
            </Row>
            <Row label="Concepto">{proof.concept}</Row>
            <Row label="Importe">
              <span className="money font-semibold">{formatMoney(proof.amount, proof.currency)}</span>
            </Row>
            <Row label="Comisión">
              <span className="money">{proof.fee ? formatMoney(proof.fee, proof.currency) : "—"}</span>
            </Row>
            <Row label="Total debitado">
              <span className="money font-semibold">
                {proof.totalDebit ? formatMoney(proof.totalDebit, proof.currency) : "—"}
              </span>
            </Row>
            <Row label="Fecha">{formatWhen(proof.updatedAt)}</Row>
          </dl>

          <section>
            <p className="section-title">Reglas aplicadas</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
              {proof.rules.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              {proof.rules.version ? `Versión ${proof.rules.version} de tus reglas.` : "Reglas por defecto."}
              {proof.rules.exceptionApprovedAt
                ? ` Excepción autorizada el ${formatWhen(proof.rules.exceptionApprovedAt)}.`
                : ""}
            </p>
          </section>

          <section>
            <p className="section-title">Autorización humana</p>
            <p className="mt-1 text-sm text-ink">
              {proof.authorization.approvedAt
                ? `Autorizado por ti el ${formatWhen(proof.authorization.approvedAt)}, con estos datos exactos.`
                : "Todavía no autorizaste este pago."}
            </p>
          </section>

          <section>
            <p className="section-title">Línea de tiempo</p>
            <ol className="mt-2 divide-y divide-line text-sm">
              {proof.timeline.map((t, i) => (
                <li key={i} className="flex justify-between gap-3 py-2">
                  <span>{t.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{t.at}</span>
                </li>
              ))}
            </ol>
          </section>

          <details className="rounded-[12px] border border-line px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium text-ink">Detalles técnicos</summary>
            <dl className="mt-3 grid gap-2 break-all text-xs text-muted-foreground">
              <div><dt className="font-medium text-ink">Identificador</dt><dd>{proof.id}</dd></div>
              <div><dt className="font-medium text-ink">Transacción de Belo{proof.simulated ? " (simulada)" : ""}</dt><dd>{proof.beloTransactionId ?? "—"}</dd></div>
              <div><dt className="font-medium text-ink">Cotización</dt><dd>{proof.quote ? `${proof.quote.previewId} · vence ${formatWhen(proof.quote.expiresAt)}` : "—"}</dd></div>
              <div><dt className="font-medium text-ink">Huella de la aprobación</dt><dd>{proof.authorization.approvalHash ?? "—"}</dd></div>
              <div><dt className="font-medium text-ink">Estado de Belo</dt><dd>{proof.result.beloStatus ?? "—"}{proof.result.beloApproval ? ` · aprobación ${proof.result.beloApproval}` : ""}</dd></div>
            </dl>
          </details>
        </div>
      )}
    </Sheet>
  );
}