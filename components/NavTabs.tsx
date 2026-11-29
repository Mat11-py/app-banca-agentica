"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/caja", label: "Caja" },
  { href: "/pagos", label: "Pagos" },
  { href: "/actividad", label: "Actividad" },
  { href: "/liquidez", label: "Liquidez" },
] as const;

export function NavTabs() {
  const pathname = usePathname() || "";
  return (
    <nav
      aria-label="Principal"
      className="order-last flex w-full items-center justify-center gap-1 sm:order-none sm:w-auto"
    >
      {TABS.map((tab) => {
        const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className="tab-link"
            aria-current={active ? "page" : undefined}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}