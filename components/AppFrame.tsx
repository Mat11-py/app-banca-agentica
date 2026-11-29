import { LogoSlot } from "@/components/LogoSlot";
import { LogoutButton } from "@/components/LogoutButton";
import { NavTabs } from "@/components/NavTabs";
import { Onboarding } from "@/components/onboarding/Onboarding";
import { resolveLogoSrc } from "@/lib/brand-logo";
import { SyncBeacon } from "@/components/SyncBeacon";
import { BRAND } from "@/lib/brand";
import type { AppContext } from "@/lib/app-context";

/** Marco común: los espacios principales, un indicador de demo permanente y nada más. */
export function AppFrame({
  ctx,
  children,
  demoLabel = "DEMO — DATOS Y OPERACIONES SIMULADOS",
}: {
  ctx: AppContext;
  children: React.ReactNode;
  demoLabel?: string;
}) {
  return (
    <div className="flex min-h-full flex-col">
      {ctx.demo ? (
        <div className="demo-banner" role="status">
          {demoLabel}
        </div>
      ) : null}
      <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-6">
          <span className="block w-[6.5rem] sm:w-[7.5rem]">
            <LogoSlot logoSrc={resolveLogoSrc()} size="header" />
            <span className="sr-only">{BRAND.name}</span>
          </span>
          <NavTabs />
          <LogoutButton label={ctx.demo ? "Salir de la demo" : "Salir"} />
        </div>
      </header>
      <SyncBeacon />
      {ctx.onboarding ? <Onboarding context={ctx.onboarding} logoSrc={resolveLogoSrc()} /> : null}
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-24 pt-8 sm:px-6 sm:pt-10">
        {children}
      </main>
    </div>
  );
}