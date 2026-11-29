/**
 * Flujo financiero completo sobre el adaptador demo y la base en memoria.
 * Ejercita executor, motor de reglas, presupuesto y estados con datos reales de la app
 * (no mocks de la lógica). Ninguna prueba toca Belo.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  activateRules,
  claimPaymentState,
  getOrCreatePayrollRun,
  listAuditForEntity,
  listCollaborators,
  upsertCollaborator,
  updatePayment,
} from "@/lib/db/queries";
import { getSupabase } from "@/lib/db/supabase";
import { demoDecideApproval, demoRead, demoWrite } from "@/lib/demo/adapter";
import { DEMO_RULES } from "@/lib/demo/seed";
import {
  PaymentError,
  approvePayment,
  confirmPayment,
  quoteOf,
  refreshPaymentStatus,
  rejectPayment,
} from "@/lib/engine/executor";
import { preparePayrollRun, resolveException } from "@/lib/engine/payroll";
import { proposePayment } from "@/lib/engine/propose";
import { loadCash } from "@/lib/engine/context";
import {
  authorize,
  authorizeAndSend,
  confirmCallsOf,
  newDemo,
  paymentOf,
  runPayments,
} from "./helpers";

let userId: string;

beforeEach(async () => {
  userId = await newDemo();
});

async function payrollByName(name: string) {
  const { payments } = await preparePayrollRun(userId);
  const team = await listCollaborators(userId);
  const col = team.find((c) => c.name.startsWith(name))!;
  return payments.find((p) => p.collaborator_id === col.id)!;
}

describe("Caja", () => {
  it("disponible = saldo - reservas - compromisos (5000 - 1500 - 1000 = 2500)", async () => {
    const { cash } = await loadCash(userId);
    expect(cash).toMatchObject({
      saldo: "5000.00",
      reservas: "1500.00",
      compromisos: "1000.00",
      disponible: "2500.00",
    });
  });
});

describe("Ciclo completo: preparar → autorizar → Belo → resultado", () => {
  it("prepara 3 pagos cotizados, uno por persona, todos dentro de las reglas", async () => {
    const { payments } = await preparePayrollRun(userId);
    expect(payments.map((p) => p.state)).toEqual(["QUOTED", "QUOTED", "QUOTED"]);
    for (const p of payments) {
      expect(p.rule_decision).toBe("ALLOW");
      expect(quoteOf(p)?.hash).toHaveLength(64);
    }
  });

  it("autorizar envía a Belo (simulado), espera la aprobación y termina en SUCCESS con explicación", async () => {
    const ana = await payrollByName("Ana");
    const sent = await authorizeAndSend(userId, String(ana.id));
    expect(sent?.state).toBe("AWAITING_BELO_APPROVAL");
    expect(await confirmCallsOf(userId, String(ana.id))).toBe(1);

    await demoDecideApproval(userId, String(ana.belo_transaction_id), "approve");
    const done = await refreshPaymentStatus(userId, String(ana.id));
    expect(done?.state).toBe("SUCCESS");
    expect(done?.explanation).toContain("Enviaste 700,00 USDT a Ana Torres");
    expect(done?.explanation).toContain("cumple tus reglas y está dentro del presupuesto");
    expect(done?.explanation).not.toMatch(/ALLOW|BLOCK|\bvos\b/);
    expect(done?.explanation).toContain("simulada");

    const actions = (await listAuditForEntity(userId, String(ana.id))).map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "payment.evaluated",
        "payment.quoted",
        "payment.approved",
        "payment.submitted",
        "payment.succeeded",
      ]),
    );
  });

  it("el usuario rechaza en la app de Belo → FAILED y se audita el rechazo", async () => {
    const bruno = await payrollByName("Bruno");
    await authorizeAndSend(userId, String(bruno.id));
    await demoDecideApproval(userId, String(bruno.belo_transaction_id), "reject");
    const row = await refreshPaymentStatus(userId, String(bruno.id));
    expect(row?.state).toBe("FAILED");
    const actions = (await listAuditForEntity(userId, String(bruno.id))).map((e) => e.action);
    expect(actions).toContain("payment.rejected_in_belo");
  });
});

describe("H1: re-preparar nunca pisa pagos enviados, pendientes o exitosos", () => {
  it("SUCCESS, AWAITING y QUOTED: el estado y la cotización quedan intactos", async () => {
    const { payments } = await preparePayrollRun(userId);
    const [ana, bruno, carla] = payments;
    await authorizeAndSend(userId, String(ana.id));
    await demoDecideApproval(userId, String(ana.belo_transaction_id), "approve");
    await refreshPaymentStatus(userId, String(ana.id));
    await authorizeAndSend(userId, String(bruno.id));

    const before = await runPayments(userId);
    const beforeStates = before.map((p) => [p.id, p.state, p.belo_transaction_id]);

    // Se vuelve a preparar varias veces.
    await preparePayrollRun(userId);
    await preparePayrollRun(userId);

    const after = await runPayments(userId);
    const byId = new Map(after.map((p) => [p.id, p]));
    expect(byId.get(ana.id)?.state).toBe("SUCCESS");
    expect(byId.get(bruno.id)?.state).toBe("AWAITING_BELO_APPROVAL");
    // Carla seguía solo cotizada: se puede volver a preparar y queda cotizada otra vez.
    expect(byId.get(carla.id)?.state).toBe("QUOTED");
    for (const [id, state, tx] of beforeStates) {
      if (state === "SUCCESS" || state === "AWAITING_BELO_APPROVAL") {
        expect(byId.get(id)?.state).toBe(state);
        expect(byId.get(id)?.belo_transaction_id).toBe(tx);
      }
    }
    expect(after).toHaveLength(3);
    expect(await confirmCallsOf(userId, String(ana.id))).toBe(1);
  });
});

describe("H6: confirmaciones simultáneas", () => {
  it("solo una de dos solicitudes simultáneas ejecuta; Belo recibe una sola confirmación", async () => {
    const ana = await payrollByName("Ana");
    await authorize(userId, String(ana.id));
    const results = await Promise.allSettled([
      confirmPayment({ userId, paymentId: String(ana.id) }),
      confirmPayment({ userId, paymentId: String(ana.id) }),
      confirmPayment({ userId, paymentId: String(ana.id) }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await confirmCallsOf(userId, String(ana.id))).toBe(1);
  });

  it("dos autorizaciones simultáneas del mismo pago: solo una prospera", async () => {
    const ana = await payrollByName("Ana");
    const quote = quoteOf(await paymentOf(userId, String(ana.id)))!;
    const results = await Promise.allSettled([
      approvePayment({ userId, paymentId: String(ana.id), quoteHashSeen: quote.hash }),
      approvePayment({ userId, paymentId: String(ana.id), quoteHashSeen: quote.hash }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("dos propuestas iguales: la segunda autorización se rechaza como duplicado", async () => {
    const a = await proposePayment(userId, { collaborator: "Ana", amount: "300" });
    const b = await proposePayment(userId, { collaborator: "Ana", amount: "300" });
    const idA = (a as { payment: { id: string } }).payment.id;
    const idB = (b as { payment: { id: string } }).payment.id;
    await authorize(userId, idA);
    await expect(authorize(userId, idB)).rejects.toMatchObject({
      userMessage: expect.stringContaining("pago igual"),
    });
    await confirmPayment({ userId, paymentId: idA });
    expect(await confirmCallsOf(userId, idA)).toBe(1);
    expect(await confirmCallsOf(userId, idB)).toBe(0);
  });

  it("dos propuestas iguales autorizadas y confirmadas a la vez: Belo recibe una sola", async () => {
    const a = await proposePayment(userId, { collaborator: "Ana", amount: "300" });
    const b = await proposePayment(userId, { collaborator: "Ana", amount: "300" });
    const ids = [
      (a as { payment: { id: string } }).payment.id,
      (b as { payment: { id: string } }).payment.id,
    ];
    await Promise.allSettled(ids.map((id) => authorize(userId, id)));
    await Promise.allSettled(ids.map((id) => confirmPayment({ userId, paymentId: id })));
    const calls = (await confirmCallsOf(userId, ids[0])) + (await confirmCallsOf(userId, ids[1]));
    expect(calls).toBeLessThanOrEqual(1);
  });
});

describe("H2: el presupuesto mensual se aplica en el flujo real", () => {
  async function setBalance(amount: string) {
    const { getDemoState, saveDemoState } = await import("@/lib/db/queries");
    const state = (await getDemoState<{ balances: Array<{ currency: string; amount: string }> }>(userId))!;
    state.balances = [{ currency: "USDT", amount }];
    await saveDemoState(userId, state);
  }

  it("presupuesto de 10.000 USDT: bloquea el pago que lo excedería y considera lo ya comprometido", async () => {
    await setBalance("50000.00");
    for (const c of await listCollaborators(userId)) {
      await upsertCollaborator(userId, {
        id: c.id,
        name: c.name,
        agreedAmount: "4000.00",
        currency: "USDT",
        addressType: c.address_type,
        address: c.address,
      });
    }
    await activateRules({
      userId,
      rawText: "tope 10000",
      rules: {
        ...DEMO_RULES,
        limits: {
          ...DEMO_RULES.limits,
          monthlyOutflowCap: { amount: "10000.00", currency: "USDT" },
        },
      },
    });
    const { payments } = await preparePayrollRun(userId);
    const states = payments.map((p) => p.state);
    expect(states.filter((s) => s === "QUOTED")).toHaveLength(2);
    expect(states.filter((s) => s === "BLOCKED")).toHaveLength(1);
    const blocked = payments.find((p) => p.state === "BLOCKED")!;
    expect(String((blocked.rule_reasons as string[])[0])).toMatch(/presupuesto mensual de 10\.000,00 USDT/);
  });

  it("los pagos enviados y pendientes ya cuentan: no se compromete el mismo dinero dos veces", async () => {
    const { payments } = await preparePayrollRun(userId); // 700 + 600 + 500 = 1800 reservados
    await authorizeAndSend(userId, String(payments[0].id)); // en curso
    // Presupuesto demo 2.000 − 1.800 comprometidos = 200: 250 no entra, 150 sí.
    const big = await proposePayment(userId, { collaborator: "Carla", amount: "250" });
    expect(big.status).toBe("blocked");
    const ok = await proposePayment(userId, { collaborator: "Carla", amount: "150" });
    expect(ok.status).toBe("proposed");
  });

  it("sin poder verificar el presupuesto no se paga (falla cerrada)", async () => {
    const ana = await payrollByName("Ana");
    // Se simula una lectura de saldo imposible: balances null → bloqueo.
    const { evaluatePayment } = await import("@/lib/engine/rules");
    const result = evaluatePayment(
      {
        amount: "700.00",
        currency: "USDT",
        address: String(ana.address),
        addressType: "BELOTAG",
        kind: "payroll",
        collaboratorId: String(ana.collaborator_id),
      },
      DEMO_RULES,
      {
        collaborator: {
          id: String(ana.collaborator_id),
          active: true,
          agreedAmount: "700.00",
          currency: "USDT",
          address: String(ana.address),
          addressType: "BELOTAG",
        },
        balances: [{ currency: "USDT", amount: "5000.00" }],
        networks: [{ addressType: "BELOTAG", available: true, minAmount: "1.00", maxAmount: "50000.00" }],
        periodPayments: [],
        monthlyOutflowSoFar: undefined,
        availableToDistribute: "2500.00",
      },
    );
    expect(result.decision).toBe("BLOCK");
    expect(result.reasons.join(" ")).toMatch(/presupuesto mensual/);
  });
});

describe("Bloqueos por reglas", () => {
  it("destinatario desconocido: no se crea, no se prepara y queda registrado", async () => {
    const before = (await listCollaborators(userId)).length;
    const result = await proposePayment(userId, { collaborator: "@hacker", amount: "2000" });
    expect(result.status).toBe("blocked");
    expect((await listCollaborators(userId)).length).toBe(before);
    expect(await runPayments(userId)).toHaveLength(0);
    const audit = (await getSupabase().from("audit_log").select("*").eq("user_id", userId)) as unknown as {
      data: Array<{ action: string }>;
    };
    expect(audit.data.map((e) => e.action)).toContain("agent.proposal_blocked");
  });

  it("monto que excede lo pactado necesita permiso; excede el presupuesto se bloquea", async () => {
    const over = await proposePayment(userId, { collaborator: "Ana", amount: "900" });
    expect(over.status).toBe("proposed");
    expect((over as { payment: { state: string } }).payment.state).toBe("NEEDS_EXCEPTION");
    const huge = await proposePayment(userId, { collaborator: "Bruno", amount: "2600" });
    expect(huge.status).toBe("blocked");
  });

  it("dirección distinta a la registrada: se bloquea al autorizar", async () => {
    const ana = await payrollByName("Ana");
    const team = await listCollaborators(userId);
    const col = team.find((c) => c.id === ana.collaborator_id)!;
    await upsertCollaborator(userId, {
      id: col.id,
      name: col.name,
      agreedAmount: "700.00",
      currency: "USDT",
      addressType: "BELOTAG",
      address: "@otra.cuenta",
    });
    const quote = quoteOf(await paymentOf(userId, String(ana.id)))!;
    await expect(
      approvePayment({ userId, paymentId: String(ana.id), quoteHashSeen: quote.hash }),
    ).rejects.toBeInstanceOf(PaymentError);
    expect((await paymentOf(userId, String(ana.id))).state).toBe("BLOCKED");
    expect(await confirmCallsOf(userId, String(ana.id))).toBe(0);
  });

  it("una persona dada de baja ya no se puede pagar", async () => {
    const team = await listCollaborators(userId);
    const { setCollaboratorActive } = await import("@/lib/db/queries");
    await setCollaboratorActive(userId, team[0].id, false);
    const result = await proposePayment(userId, { collaborator: team[0].name });
    expect(result.status).toBe("blocked");
  });
});

describe("Cotización", () => {
  it("vencida: no se puede autorizar ni confirmar y Belo no recibe nada", async () => {
    const ana = await payrollByName("Ana");
    const quote = quoteOf(await paymentOf(userId, String(ana.id)))!;
    await updatePayment(userId, String(ana.id), {
      quote_expires_at: new Date(Date.now() - 1000).toISOString(),
    });
    await expect(
      approvePayment({ userId, paymentId: String(ana.id), quoteHashSeen: quote.hash }),
    ).rejects.toMatchObject({ userMessage: expect.stringContaining("venció") });
    await expect(confirmPayment({ userId, paymentId: String(ana.id) })).rejects.toBeDefined();
    expect(await confirmCallsOf(userId, String(ana.id))).toBe(0);
  });

  it("modificada tras ver la pantalla: la aprobación exige una nueva cotización", async () => {
    const ana = await payrollByName("Ana");
    const quote = quoteOf(await paymentOf(userId, String(ana.id)))!;
    // Cambia el importe cotizado (alguien/algo alteró el pago).
    await updatePayment(userId, String(ana.id), { amount: "650.00" });
    await expect(
      approvePayment({ userId, paymentId: String(ana.id), quoteHashSeen: quote.hash }),
    ).rejects.toMatchObject({ userMessage: expect.stringContaining("cambió") });
    expect((await paymentOf(userId, String(ana.id))).state).toBe("QUOTED");
  });

  it("un hash que no es el de la cotización vigente no autoriza nada", async () => {
    const ana = await payrollByName("Ana");
    await expect(
      approvePayment({ userId, paymentId: String(ana.id), quoteHashSeen: "0".repeat(64) }),
    ).rejects.toBeInstanceOf(PaymentError);
    expect((await paymentOf(userId, String(ana.id))).state).toBe("QUOTED");
  });

  it("cambia el pago DESPUÉS de autorizar: la confirmación se invalida y no ejecuta", async () => {
    const ana = await payrollByName("Ana");
    await authorize(userId, String(ana.id));
    await updatePayment(userId, String(ana.id), { amount: "699.00" });
    await expect(confirmPayment({ userId, paymentId: String(ana.id) })).rejects.toMatchObject({
      userMessage: expect.stringContaining("cambiaron"),
    });
    const row = await paymentOf(userId, String(ana.id));
    expect(row.state).toBe("QUOTED");
    expect(row.approval_hash).toBeNull();
    expect(await confirmCallsOf(userId, String(ana.id))).toBe(0);
  });

  it("el usuario rechaza: no se ejecuta y no se puede confirmar", async () => {
    const ana = await payrollByName("Ana");
    await rejectPayment({ userId, paymentId: String(ana.id) });
    expect((await paymentOf(userId, String(ana.id))).state).toBe("CANCELLED");
    await expect(confirmPayment({ userId, paymentId: String(ana.id) })).rejects.toBeDefined();
    expect(await confirmCallsOf(userId, String(ana.id))).toBe(0);
    const actions = (await listAuditForEntity(userId, String(ana.id))).map((e) => e.action);
    expect(actions).toContain("payment.rejected_by_user");
  });

  it("confirmar sin autorización humana no llama a Belo", async () => {
    const ana = await payrollByName("Ana");
    await expect(confirmPayment({ userId, paymentId: String(ana.id) })).rejects.toBeDefined();
    expect(await confirmCallsOf(userId, String(ana.id))).toBe(0);
  });
});

describe("H5: excepciones sin saltarse controles", () => {
  it("'pagar solo lo pactado' toma el importe de la ficha, no del cliente", async () => {
    const over = await proposePayment(userId, { collaborator: "Ana", amount: "900" });
    const id = (over as { payment: { id: string } }).payment.id;
    const row = await resolveException({ userId, paymentId: id, action: "pay_agreed" });
    expect(row.state).toBe("QUOTED");
    expect(String(row.amount)).toBe("700");
    expect(row.rule_decision).toBe("ALLOW");
  });

  it("aprobar la excepción lleva a un pago autorizable y deja la excepción registrada", async () => {
    const over = await proposePayment(userId, { collaborator: "Ana", amount: "900" });
    const id = (over as { payment: { id: string } }).payment.id;
    const row = await resolveException({ userId, paymentId: id, action: "approve" });
    expect(row.state).toBe("QUOTED");
    expect(row.exception_approved_at).toBeTruthy();
    const sent = await authorizeAndSend(userId, id);
    expect(sent?.state).toBe("AWAITING_BELO_APPROVAL");
  });

  it("una excepción no salta el presupuesto: si lo excede, se bloquea", async () => {
    const over = await proposePayment(userId, { collaborator: "Ana", amount: "900" });
    const id = (over as { payment: { id: string } }).payment.id;
    // Se agota el presupuesto con otros pagos antes de decidir la excepción.
    await preparePayrollRun(userId); // 1800 comprometidos; 1800 + 900 > 2500
    const { payments } = await preparePayrollRun(userId);
    expect(payments).toHaveLength(3);
    await expect(
      resolveException({ userId, paymentId: id, action: "approve" }),
    ).rejects.toMatchObject({ userMessage: expect.stringMatching(/presupuesto|disponible/) });
    expect((await paymentOf(userId, id)).state).toBe("BLOCKED");
  });

  it("un pago que no está pidiendo excepción no admite resolverla", async () => {
    const ana = await payrollByName("Ana");
    await expect(
      resolveException({ userId, paymentId: String(ana.id), action: "approve" }),
    ).rejects.toBeInstanceOf(PaymentError);
  });
});

describe("H7: auditoría de solo inserción", () => {
  it("no se puede modificar ni borrar un evento de auditoría", async () => {
    const ana = await payrollByName("Ana");
    await authorizeAndSend(userId, String(ana.id));
    const db = getSupabase();
    const upd = (await db.from("audit_log").update({ action: "x" }).eq("user_id", userId)) as unknown as {
      error: unknown;
    };
    const del = (await db.from("audit_log").delete().eq("user_id", userId)) as unknown as {
      error: unknown;
    };
    expect(upd.error).toBeTruthy();
    expect(del.error).toBeTruthy();
    const events = await listAuditForEntity(userId, String(ana.id));
    expect(events.length).toBeGreaterThanOrEqual(4);
  });
});

describe("Estados y transiciones atómicas", () => {
  it("claimPaymentState solo cambia si el estado esperado sigue vigente", async () => {
    const ana = await payrollByName("Ana");
    const first = await claimPaymentState(userId, String(ana.id), "QUOTED", { state: "CANCELLED" });
    const second = await claimPaymentState(userId, String(ana.id), "QUOTED", { state: "CANCELLED" });
    expect(first).not.toBeNull();
    expect(second).toBeNull();
  });

  it("la corrida es única por mes", async () => {
    const a = await getOrCreatePayrollRun(userId, "2031-01");
    const b = await getOrCreatePayrollRun(userId, "2031-01");
    expect(a.id).toBe(b.id);
  });
});

describe("Adaptador demo", () => {
  it("confirmar la misma cotización dos veces es idempotente (replica la respuesta)", async () => {
    const quote = (await demoWrite.previewTransfer(userId, {
      address: "@ana.torres",
      addressType: "BELOTAG",
      quoteAmount: "10.00",
      currency: "USDT",
    })) as { id: string };
    const one = (await demoWrite.confirmTransfer(userId, { transactionId: quote.id })) as { status: string };
    const two = (await demoWrite.confirmTransfer(userId, { transactionId: quote.id })) as { replayed?: boolean };
    expect(one.status).toBe("awaiting_approval");
    expect(two.replayed).toBe(true);
    const tx = (await demoRead.getTransaction(userId, { transactionId: quote.id })) as { simulated: boolean };
    expect(tx.simulated).toBe(true);
  });
});

