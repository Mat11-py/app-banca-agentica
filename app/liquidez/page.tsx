import { AppFrame } from "@/components/AppFrame";
import { LiquidezClient } from "@/components/liquidez/LiquidezClient";
import { requireContext } from "@/lib/app-context";
import { loadLiquidityPage } from "@/lib/liquidity/view";

export const dynamic = "force-dynamic";

export default async function LiquidezPage() {
  const ctx = await requireContext();
  const data = await loadLiquidityPage(ctx.userId);
  return (
    <AppFrame ctx={ctx} demoLabel="DEMO — DATOS SIMULADOS">
      <LiquidezClient data={data} canPay={ctx.canPay} />
    </AppFrame>
  );
}
