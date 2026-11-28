import { Sidebar } from "@/components/Sidebar";
import { SyncBeacon } from "@/components/SyncBeacon";
import { resolveLogoSrc } from "@/lib/brand-logo";
import { migrateStoredUsd } from "@/lib/db/migrate-usdt";
import {
  getAgencyProfile,
  getPayrollRun,
  listPaymentsForRun,
} from "@/lib/db/queries";
import { summarizePayroll } from "@/lib/engine/payroll-summary";
import { getSession } from "@/lib/session";
import { limaPeriod } from "@/lib/time";

async function shellContext(agencyName?: string | null, pendingCount?: number) {
  let name = agencyName;
  let pending = pendingCount ?? 0;
  if (agencyName !== undefined && pendingCount !== undefined) {
    return { name, pending };
  }
  const session = await getSession();
  if (!session) return { name: name ?? null, pending };
  await migrateStoredUsd(session.userId).catch(() => undefined);
  if (name === undefined) {
    const profile = await getAgencyProfile(session.userId).catch(() => null);
    name =
      profile && typeof profile.agency_name === "string"
        ? profile.agency_name
        : null;
  }
  if (pendingCount === undefined) {
    const run = await getPayrollRun(session.userId, limaPeriod()).catch(
      () => null,
    );
    const payments = run?.id
      ? await listPaymentsForRun(session.userId, String(run.id)).catch(() => [])
      : [];
    pending = summarizePayroll(payments).pendingApproval;
  }
  return { name: name ?? null, pending };
}

export async function AppShell({
  children,
  agencyName,
  scopesOk,
  pendingCount,
}: {
  children: React.ReactNode;
  agencyName?: string | null;
  scopesOk?: boolean;
  pendingCount?: number;
}) {
  const logoSrc = resolveLogoSrc();
  const context = await shellContext(agencyName, pendingCount);
  return (
    <div className="relative flex min-h-full flex-col md:flex-row">
      <SyncBeacon />
      <Sidebar
        agencyName={context.name}
        scopesOk={scopesOk}
        logoSrc={logoSrc}
        pendingCount={context.pending}
      />
      <div className="min-w-0 flex-1">
        <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 md:px-8 md:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
