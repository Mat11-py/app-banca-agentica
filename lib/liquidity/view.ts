/** Todo lo que necesita la pestaña Liquidez, ya calculado en el servidor. */
import { isDemoUser } from "@/lib/db/queries";
import { getLiquiditySettings } from "@/lib/liquidity/queries";
import type { FxRules, LiquidityRules } from "@/lib/liquidity/rules";
import {
  loadFxOverview,
  loadLiquidityOverview,
  monitorFx,
  type FxOverview,
  type LiquidityOverview,
} from "@/lib/liquidity/service";

export type LiquidityPage = {
  demo: boolean;
  fx: FxOverview;
  liquidity: LiquidityOverview;
  rules: { fx: FxRules; liquidity: LiquidityRules; version: number };
};

export async function loadLiquidityPage(userId: string, now = new Date()): Promise<LiquidityPage> {
  // El agente vigila por su cuenta: si una factura cumple tus condiciones, pide la cotización.
  await monitorFx(userId, now).catch(() => undefined);
  const [settings, demo] = await Promise.all([getLiquiditySettings(userId), isDemoUser(userId)]);
  const fx = await loadFxOverview(userId, { fxRules: settings.fxRules, now });
  const liquidity = await loadLiquidityOverview(userId, {
    liquidityRules: settings.liquidityRules,
    fx,
    now,
  });
  return {
    demo,
    fx,
    liquidity,
    rules: { fx: settings.fxRules, liquidity: settings.liquidityRules, version: settings.version },
  };
}