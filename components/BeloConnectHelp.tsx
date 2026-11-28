"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function BeloConnectHelp() {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-expanded={open}
        aria-label="Ayuda sobre la conexión con Belo"
        onClick={() => setOpen((v) => !v)}
      >
        ?
      </Button>
      {open ? (
        <div
          role="dialog"
          aria-label="Qué vas a ver en Belo"
          className="absolute right-0 z-20 mt-2 w-[min(100vw-2rem,22rem)] rounded-[12px] border border-primary-line bg-white p-4 text-sm text-ink shadow-sm"
        >
          <p className="font-display text-base font-semibold text-primary-ink">
            Qué vas a ver en Belo
          </p>
          <p className="mt-2 text-muted-foreground">
            Aparecerá &quot;belo no verificó esta app&quot;. Es normal mientras la
            app está en prueba.
          </p>
          <p className="mt-3 font-medium">Qué marcar:</p>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
            <li>
              <strong className="text-ink">Consultar</strong> (viene marcado):
              ver saldos, movimientos y contactos. <em>Necesario.</em>
            </li>
            <li>
              <strong className="text-ink">Transferir:</strong> pagar a tu
              equipo. <em>Necesario para pagar.</em>
            </li>
            <li>
              <strong className="text-ink">Convertir monedas:</strong> cambiar a
              la moneda que necesita cada pago. <em>Recomendado.</em>
            </li>
            <li>
              <strong className="text-ink">Retirar por Pix:</strong> solo si
              pagas a alguien en Brasil.
            </li>
          </ul>
          <p className="mt-3 text-muted-foreground">
            Marcar estas casillas no mueve dinero. Cada pago te lo mostramos
            primero y lo confirmas tú en Belo.
          </p>
          <p className="mt-2 text-muted-foreground">
            Si te olvidas de algo, la app funciona en modo lectura y te ofrece
            reconectar.
          </p>
        </div>
      ) : null}
    </div>
  );
}
