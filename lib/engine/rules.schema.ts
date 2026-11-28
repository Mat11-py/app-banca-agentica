import { z } from "zod";

const Percent = z
  .string()
  .regex(/^\d+(\.\d+)?$/, "Porcentaje inválido")
  .refine((v) => {
    const n = Number(v);
    return n >= 0 && n <= 100;
  }, "Porcentaje fuera de rango");

const Money = z.object({
  amount: z.string().regex(/^\d+(\.\d+)?$/),
  currency: z.string().min(1),
});

export const RulesSchema = z
  .object({
    allocation: z
      .object({
        payroll: Percent,
        taxes: Percent,
        operations: Percent,
        freeCurrencyPreference: z.string().optional(),
      })
      .superRefine((a, ctx) => {
        const sum =
          Number(a.payroll) + Number(a.taxes) + Number(a.operations);
        if (sum > 100) {
          ctx.addIssue({
            code: "custom",
            message: "La suma de sobres no puede superar 100",
            path: ["payroll"],
          });
        }
      }),
    payroll: z.object({
      payday: z.discriminatedUnion("type", [
        z.object({ type: z.literal("last_day") }),
        z.object({
          type: z.literal("day_of_month"),
          day: z.number().int().min(1).max(28),
        }),
      ]),
      payAgreedAmountOnly: z.boolean(),
      maxOverAgreedPct: Percent.optional(),
    }),
    destinations: z.object({
      onlyRegisteredCollaborators: z.boolean(),
    }),
    limits: z.object({
      outsidePayrollRequiresApprovalAbove: Money,
      monthlyOutflowCap: Money.optional(),
    }),
    conversions: z
      .object({
        convertTaxesToLocalBeforePayment: z
          .object({ localCurrency: z.string().min(1) })
          .optional(),
      })
      .optional(),
  })
  .strict();

export type Rules = z.infer<typeof RulesSchema>;
export type MoneyAmount = z.infer<typeof Money>;
