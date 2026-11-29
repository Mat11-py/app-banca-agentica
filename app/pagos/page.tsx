import { AppFrame } from "@/components/AppFrame";
import { PagosClient } from "@/components/pagos/PagosClient";
import { requireContext } from "@/lib/app-context";
import { listCollaborators } from "@/lib/db/queries";
import { loadRunViews } from "@/lib/engine/views";

export const dynamic = "force-dynamic";

export default async function PagosPage() {
  const ctx = await requireContext();
  const [payments, team] = await Promise.all([
    loadRunViews(ctx.userId),
    listCollaborators(ctx.userId),
  ]);
  return (
    <AppFrame ctx={ctx}>
      <PagosClient
        initialPayments={payments}
        team={team}
        demo={ctx.demo}
        canPay={ctx.canPay}
      />
    </AppFrame>
  );
}