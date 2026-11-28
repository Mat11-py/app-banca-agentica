"use client";

import { useEffect, useRef, useState } from "react";
import { CircleQuestionMark } from "lucide-react";
import { Button } from "@/components/ui/button";

export function BeloConnectHelp() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    function onPointer(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <Button
        ref={triggerRef}
        type="button"
        variant="outline"
        size="icon"
        aria-expanded={open}
        aria-controls="belo-help"
        aria-label="Ayuda sobre la conexión con Belo"
        onClick={() => setOpen((v) => !v)}
      >
        <CircleQuestionMark aria-hidden className="size-4" strokeWidth={1.75} />
      </Button>
      {open ? (
        <div
          id="belo-help"
          role="dialog"
          aria-labelledby="belo-help-title"
          className="absolute right-0 z-20 mt-2 w-[min(100vw-2rem,22rem)] rounded-[14px] border border-line bg-white p-4 text-sm text-ink shadow-[var(--elevate)]"
        >
          <p id="belo-help-title" className="text-base font-semibold">
            Qué vas a ver en Belo
          </p>
          <p className="mt-2 text-muted-foreground">
            Aparecerá &quot;belo no verificó esta app&quot;. Es normal mientras la
            app está en prueba.
          </p>
          <p className="mt-3 font-medium">Qué marcar</p>
          <ul className="mt-1.5 space-y-2 text-muted-foreground">
            <li>
              <strong className="font-medium text-ink">Consultar</strong> (viene
              marcado): ver saldos, movimientos y contactos. Necesario.
            </li>
            <li>
              <strong className="font-medium text-ink">Transferir</strong>:
              pagar a tu equipo. Necesario para pagar.
            </li>
            <li>
              <strong className="font-medium text-ink">Convertir monedas</strong>:
              cambiar a la moneda que necesita cada pago. Recomendado.
            </li>
            <li>
              <strong className="font-medium text-ink">Retirar por Pix</strong>:
              solo si pagas a alguien en Brasil.
            </li>
          </ul>
          <p className="mt-3 border-t border-line pt-3 text-muted-foreground">
            Marcar estas casillas no mueve dinero. Cada pago te lo mostramos
            primero y lo confirmas tú en Belo. Si te olvidas de algo, la app
            funciona en modo lectura y te ofrece reconectar.
          </p>
        </div>
      ) : null}
    </div>
  );
}
