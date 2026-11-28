"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogoSlot } from "@/components/LogoSlot";

const NAV = [
  { href: "/inicio", label: "Inicio" },
  { href: "/pagos", label: "Pagos al equipo" },
  { href: "/agente", label: "Agente" },
  { href: "/movimientos", label: "Movimientos" },
  { href: "/cambio", label: "Cambio" },
  { href: "/configuracion/reglas", label: "Reglas" },
  { href: "/configuracion/perfil", label: "Perfil" },
  { href: "/configuracion/conexion", label: "Conexión" },
] as const;

function isActive(pathname: string, href: string) {
  if (href === "/inicio") return pathname === "/inicio";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Sidebar({
  agencyName,
  scopesOk,
  logoSrc,
}: {
  agencyName?: string | null;
  scopesOk?: boolean;
  logoSrc?: string | null;
}) {
  const pathname = usePathname() || "";

  return (
    <aside className="sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur-sm md:flex md:h-dvh md:w-64 md:shrink-0 md:flex-col md:border-b-0 md:border-r md:bg-white">
      <div className="flex items-center gap-3 px-4 py-4 md:px-5">
        <div className="w-full max-w-[11rem]">
          <LogoSlot logoSrc={logoSrc} size="nav" />
        </div>
      </div>

      <nav
        aria-label="Principal"
        className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-visible md:px-3 md:pb-0"
      >
        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={[
                "whitespace-nowrap rounded-[12px] px-3 py-2.5 text-sm transition-colors",
                active
                  ? "bg-primary-soft font-medium text-primary-ink"
                  : "text-ink/80 hover:bg-primary-tint hover:text-primary-ink",
              ].join(" ")}
            >
              {item.label}
            </Link>
          );
        })}
        <span className="whitespace-nowrap rounded-[12px] px-3 py-2.5 text-sm text-muted-foreground md:mt-1">
          Tarjetas{" "}
          <span className="text-xs text-primary">Próximamente</span>
        </span>
      </nav>

      <div className="hidden border-t border-line p-4 md:block">
        <div className="rounded-[14px] border border-primary-line bg-primary-tint px-3.5 py-3">
          <p className="text-sm font-medium text-primary-ink">Conectado a Belo</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {agencyName ?? "Tu cuenta"}
          </p>
          <p className="mt-2 text-xs leading-snug text-muted-foreground">
            {scopesOk === false
              ? "Permisos de lectura · reconectá para pagar"
              : "Permisos activos"}
          </p>
        </div>
      </div>
    </aside>
  );
}
