import { Sidebar } from "@/components/Sidebar";
import { SyncBeacon } from "@/components/SyncBeacon";
import { resolveLogoSrc } from "@/lib/brand-logo";

export function AppShell({
  children,
  agencyName,
  scopesOk,
}: {
  children: React.ReactNode;
  agencyName?: string | null;
  scopesOk?: boolean;
}) {
  const logoSrc = resolveLogoSrc();
  return (
    <div className="relative flex min-h-full flex-col md:flex-row">
      <SyncBeacon />
      <Sidebar
        agencyName={agencyName}
        scopesOk={scopesOk}
        logoSrc={logoSrc}
      />
      <div className="min-w-0 flex-1">
        <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 md:px-8 md:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
