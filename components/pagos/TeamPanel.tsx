"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatMoney } from "@/lib/money";

export type TeamMember = {
  id: string;
  name: string;
  country: string | null;
  agreed_amount: string | number;
  currency: string;
  address_type: string;
  address: string;
  active: boolean;
};

const EMPTY = {
  name: "",
  country: "",
  agreedAmount: "",
  currency: "USDT",
  addressType: "BELOTAG",
  address: "",
};

export function TeamPanel({ team }: { team: TeamMember[] }) {
  const router = useRouter();
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(method: "POST" | "PATCH", payload: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/collaborators", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No pude guardar.");
      router.refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pude guardar.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-7">
      <p className="text-sm text-muted-foreground">
        Solo se puede pagar a personas de esta lista. Si alguien no está aquí, el agente no
        lo crea ni le paga.
      </p>
      <ul className="divide-y divide-line text-sm">
        {team.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 py-3">
            <span className="min-w-0">
              <span className={`font-medium ${m.active ? "text-ink" : "text-muted-foreground line-through"}`}>
                {m.name}
              </span>
              {m.country ? <span className="text-muted-foreground"> · {m.country}</span> : null}
              <span className="block truncate text-xs text-muted-foreground">
                {m.address_type} · {m.address}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-3">
              <span className="money font-medium">
                {formatMoney(String(m.agreed_amount), m.currency)}
              </span>
              <button
                type="button"
                className="link-quiet"
                disabled={busy}
                onClick={() => void send("PATCH", { id: m.id, active: !m.active })}
              >
                {m.active ? "Dar de baja" : "Reactivar"}
              </button>
            </span>
          </li>
        ))}
        {team.length === 0 ? (
          <li className="py-3 text-muted-foreground">Todavía no hay nadie en el equipo.</li>
        ) : null}
      </ul>

      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await send("POST", { ...form, country: form.country || undefined })) setForm(EMPTY);
        }}
      >
        <p className="section-title sm:col-span-2">Agregar persona</p>
        <label className="field">
          <span className="font-medium">Nombre</span>
          <input className="field-input" required value={form.name} maxLength={80}
            onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="field">
          <span className="font-medium">País <span className="field-hint">(opcional)</span></span>
          <input className="field-input" value={form.country} maxLength={60}
            onChange={(e) => setForm({ ...form, country: e.target.value })} />
        </label>
        <label className="field">
          <span className="font-medium">Monto pactado</span>
          <input className="field-input" required inputMode="decimal" value={form.agreedAmount}
            onChange={(e) => setForm({ ...form, agreedAmount: e.target.value })} />
        </label>
        <label className="field">
          <span className="font-medium">Moneda</span>
          <input className="field-input" required value={form.currency} maxLength={10}
            onChange={(e) => setForm({ ...form, currency: e.target.value })} />
        </label>
        <label className="field">
          <span className="font-medium">Canal</span>
          <select className="field-input" value={form.addressType}
            onChange={(e) => setForm({ ...form, addressType: e.target.value })}>
            {["BELOTAG", "CVU", "CBU", "ALIAS", "EMAIL"].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="font-medium">Belotag o dirección</span>
          <input className="field-input" required value={form.address} maxLength={120}
            onChange={(e) => setForm({ ...form, address: e.target.value })} />
        </label>
        <div className="sm:col-span-2">
          <button type="submit" className="btn-primary" disabled={busy} aria-busy={busy}>
            {busy ? "Guardando…" : "Guardar persona"}
          </button>
        </div>
      </form>
      {error ? <p role="alert" className="notice" data-tone="danger">{error}</p> : null}
    </div>
  );
}