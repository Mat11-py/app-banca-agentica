"use client";

import { useEffect } from "react";

/** Dispara /api/sync al montar y cada 60s si la pestaña está visible. */
export function SyncBeacon() {
  useEffect(() => {
    let cancelled = false;

    async function sync() {
      if (document.visibilityState !== "visible" || cancelled) return;
      try {
        await fetch("/api/sync");
      } catch {
        // best-effort
      }
    }

    void sync();
    const timer = setInterval(() => void sync(), 60_000);
    const onVis = () => {
      if (document.visibilityState === "visible") void sync();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return null;
}
