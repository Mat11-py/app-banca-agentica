"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Cada minuto, con la pestaña visible, busca ingresos nuevos para que el agente
 * prepare una propuesta de distribución. No mueve dinero ni cambia reglas.
 */
export function SyncBeacon() {
  const router = useRouter();
  useEffect(() => {
    let cancelled = false;
    async function sync() {
      if (document.visibilityState !== "visible" || cancelled) return;
      try {
        const res = await fetch("/api/sync");
        if (res.ok && !cancelled) router.refresh();
      } catch {
        // Sin conexión: se reintenta en el siguiente ciclo.
      }
    }
    const timer = setInterval(() => void sync(), 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void sync();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);
  return null;
}
