"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight,
  Bot,
  Building,
  CreditCard,
  House,
  Link2,
  ReceiptText,
  SlidersHorizontal,
  Users,
  type LucideIcon,
} from "lucide-react";
import { LogoSlot } from "@/components/LogoSlot";

type NavItem = { href: string; label: string; icon: LucideIcon };

const MAIN_NAV: NavItem[] = [
  { href: "/inicio", label: "Inicio", icon: House },
  { href: "/pagos", label: "Pagos al equipo", icon: Users },
  { href: "/agente", label: "Agente", icon: Bot },
  { href: "/movimientos", label: "Movimientos", icon: ReceiptText },
  { href: "/cambio", label: "Cambio", icon: ArrowLeftRight },
];

const SETTINGS_NAV: NavItem[] = [
  { href: "/configuracion/reglas", label: "Reglas", icon: SlidersHorizontal },
  { href: "/configuracion/perfil", label: "Perfil", icon: Building },
  { href: "/configuracion/conexion", label: "Conexión", icon: Link2 },
];

function isActive(pathname: string, href: string) {
  if (href === "/inicio") return pathname === "/inicio";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavLink({
  item,
  pathname,
  badge,
}: {
  item: NavItem;
  pathname: string;
  badge?: number;
}) {
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={[
        "flex items-center gap-2.5 whitespace-nowrap rounded-[10px] px-3 py-2 text-sm transition-colors",
        active
          ? "bg-primary-soft font-medium text-primary-ink"
          : "text-ink/75 hover:bg-primary-tint hover:text-primary-ink",
      ].join(" ")}
    >
      <Icon
        aria-hidden
        className={[
          "size-4 shrink-0",
          active ? "text-primary" : "text-muted-foreground",
        ].join(" ")}
        strokeWidth={1.75}
      />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {badge ? (
        <span
          className="rounded-full bg-primary px-1.5 py-px text-[0.6875rem] font-medium text-primary-foreground"
          aria-label={`${badge} pendientes de aprobación`}
        >
          {badge}
        </span>
      ) : null}
    </Link>
  );
}

export function Sidebar({
  agencyName,
  scopesOk,
  logoSrc,
  pendingCount = 0,
}: {
  agencyName?: string | null;
  scopesOk?: boolean;
  logoSrc?: string | null;
  pendingCount?: number;
}) {
  const pathname = usePathname() || "";
  const readOnly = scopesOk === false;

  return (
    <aside className="sticky top-0 z-20 border-b border-line bg-white md:flex md:h-dvh md:w-60 md:shrink-0 md:flex-col md:border-b-0 md:border-r">
      <div className="px-4 pb-2 pt-4 md:px-4 md:pb-4 md:pt-5">
        <div className="w-full max-w-[10rem]">
          <LogoSlot logoSrc={logoSrc} size="nav" />
        </div>
      </div>

      <nav
        aria-label="Principal"
        className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:gap-0.5 md:overflow-y-auto md:pb-4"
      >
        {MAIN_NAV.map((item) => (
          <NavLink
            key={item.href}
            item={item}
            pathname={pathname}
            badge={
              pendingCount > 0 &&
              (item.href === "/inicio" || item.href === "/pagos")
                ? pendingCount
                : undefined
            }
          />
        ))}

        <p className="hidden px-3 pb-1.5 pt-5 text-xs font-medium text-muted-foreground md:block">
          Configuración
        </p>
        {SETTINGS_NAV.map((item) => (
          <NavLink key={item.href} item={item} pathname={pathname} />
        ))}

        <span
          aria-disabled="true"
          className="flex cursor-not-allowed items-center gap-2.5 whitespace-nowrap rounded-[10px] px-3 py-2 text-sm text-muted-foreground/80 md:mt-1"
        >
          <CreditCard aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
          Tarjetas
          <span className="rounded-full bg-muted px-1.5 py-px text-[0.6875rem] font-medium text-muted-foreground">
            Próximamente
          </span>
        </span>
      </nav>

      <div className="hidden border-t border-line p-3 md:block">
        <Link
          href="/configuracion/conexion"
          className="block rounded-[12px] px-3 py-2.5 transition-colors hover:bg-primary-tint"
        >
          <p className="flex items-center gap-2 text-sm font-medium text-ink">
            <span
              aria-hidden
              className={[
                "size-2 rounded-full",
                readOnly ? "bg-warn" : "bg-ok",
              ].join(" ")}
            />
            Conectado a Belo
          </p>
          <p className="mt-0.5 truncate pl-4 text-xs text-muted-foreground">
            {agencyName ?? "Tu cuenta"} ·{" "}
            {readOnly ? "solo lectura, reconecta para pagar" : "permisos activos"}
          </p>
        </Link>
      </div>
    </aside>
  );
}
