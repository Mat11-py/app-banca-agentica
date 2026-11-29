/**
 * Reglas de Liquidez. Solo las cambia la persona (formulario validado con zod);
 * la IA no tiene ninguna herramienta para modificarlas.
 */
import { z } from "zod";
import { FUNDING_CURRENCIES, LOCAL_CODES } from "@/lib/liquidity/currencies";
import { d } from "@/lib/money";

const Dec = z.string().regex(/^\d{1,12}(\.\d{1,8})?$/, "Importe inválido");
const Pct = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, "Porcentaje inválido")
  .refine((v) => d(v).lte(100), "Porcentaje fuera de rango");

export const FxRuleSchema = z
  .object({
    /** Moneda de la obligación (ISO). */
    currency: z.enum(LOCAL_CODES as [string, ...string[]]),
    /** Con qué se paga la conversión (preferencia USDT o USDC). */
    fundingCurrency: z.enum(FUNDING_CURRENCIES),
    /** Máximo de USDT/USDC a convertir por obligación. */
    maxCoverage: Dec,
    /** Unidades de moneda local que debe dar 1 USDT/USDC como mínimo. */
    targetRate: Dec,
    /** Spread máximo según la referencia pública de Belo. Vacío = sin límite. */
    maxSpreadPct: Pct.optional(),
    /** Desde cuántos días antes del vencimiento se vigila la cotización. */
    startDaysBefore: z.number().int().min(0).max(90),
    /** Desde cuántos días antes se prioriza cubrir aunque no llegue al objetivo. */
    deadlineDaysBefore: z.number().int().min(0).max(30),
  })
  .strict()
  .refine((r) => r.deadlineDaysBefore <= r.startDaysBefore, {
    message: "La fecha límite debe estar dentro de la ventana de vigilancia",
    path: ["deadlineDaysBefore"],
  });

export const FxRulesSchema = z
  .object({ rules: z.array(FxRuleSchema).max(10) })
  .strict()
  .refine((v) => new Set(v.rules.map((r) => r.currency)).size === v.rules.length, {
    message: "Una sola regla por moneda",
  });

export const LiquidityRulesSchema = z
  .object({
    currency: z.enum(FUNDING_CURRENCIES),
    /** Saldo que nunca se considera excedente. */
    minBalance: Dec,
    /** Colchón adicional para imprevistos. */
    emergencyReserve: Dec,
    /** Días hacia adelante que se miran los compromisos. */
    horizonDays: z.number().int().min(1).max(30),
    /** Margen extra, en horas, sobre el plazo máximo de rescate del proveedor. */
    rescueMarginHours: z.number().int().min(0).max(240),
    /** Tope de lo que puede destinarse a rendimiento. */
    maxEligible: Dec,
    /** Productos que la persona eligió y entiende. Vacío = ninguno. */
    enabledProducts: z.array(z.string().min(1).max(80)).max(20),
  })
  .strict();

export type FxRule = z.infer<typeof FxRuleSchema>;
export type FxRules = z.infer<typeof FxRulesSchema>;
export type LiquidityRules = z.infer<typeof LiquidityRulesSchema>;

export const DEFAULT_FX_RULES: FxRules = { rules: [] };

export const DEFAULT_LIQUIDITY_RULES: LiquidityRules = {
  currency: "USDT",
  minBalance: "500.00",
  emergencyReserve: "500.00",
  horizonDays: 7,
  rescueMarginHours: 24,
  maxEligible: "10000.00",
  enabledProducts: [],
};
