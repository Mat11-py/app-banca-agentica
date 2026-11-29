"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function LogoutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function onClick() {
    setPending(true);
    try {
      await fetch("/api/belo/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      router.replace("/");
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      aria-busy={pending}
      className="btn-secondary"
    >
      {pending ? "Desconectando…" : "Desconectar"}
    </button>
  );
}
