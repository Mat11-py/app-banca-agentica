/**
 * Adaptador SIMULADO de Belo para el modo demo.
 *
 * Reglas de seguridad (probadas en tests/demo-isolation.test.ts):
 *  - Este archivo no importa el cliente MCP real ni `lib/belo/tools`.
 *  - Todo el estado vive en `demo_state` del usuario demo (tabla propia).
 *  - Ninguna respuesta de este adaptador se hace pasar por una aprobación real:
 *    toda respuesta lleva `simulated: true`.
 */
import { randomUUID } from "node:crypto";
import { getDemoState, saveDemoState } from "@/lib/db/queries";
import { add, d, sub } from "@/lib/money";

export const DEMO_FEE = "0.25";
/** Comisiones sintéticas por red; las que no figuran usan DEMO_FEE. */
export const DEMO_FEE_BY_TYPE: Record<string, string> = { TRON: "1.00" };
const QUOTE_SECONDS = 300;

type Money = { amount: string; currency: string };

export type DemoQuote = {
  id: string;
  address: string;
  addressType: string;
  amount: string;
  currency: string;
  fee: string;
  expiresAt: string;
};

export type DemoTx = {
  id: string;
  type: "deposit" | "transfer" | "swap";
  status: "awaiting_approval" | "pending" | "success" | "failed";
  approval: { status: "awaiting" | "approved" | "rejected" } | null;
  amount: string;
  currency: string;
  counterparty?: string;
  debits?: Money[];
  credits?: Money[];
  fee?: Money;
  createdAt: string;
  confirmCalls: number;
};

export type DemoSwapQuote = {
  id: string;
  pairCode: string;
  debit: Money;
  credit: Money;
  fee: Money;
  price: string;
  expiresAt: string;
};

export type DemoState = {
  version: 1;
  balances: Money[];
  quotes: Record<string, DemoQuote>;
  txs: Record<string, DemoTx>;
  order: string[];
  /** Cotizaciones de referencia SINTÉTICAS (no son precios de Belo). */
  fxRates?: Record<string, { bid: string; ask: string }>;
  swapQuotes?: Record<string, DemoSwapQuote>;
  /** Fondos simulados en productos de rendimiento, por producto. */
  yieldPositions?: Record<string, string>;
};

/** Valores sintéticos, solo para la demo. */
export const DEMO_FX_RATES: Record<string, { bid: string; ask: string }> = {
  "USDT/PERt": { bid: "3.72", ask: "3.80" },
  "USDC/PERt": { bid: "3.71", ask: "3.80" },
  "USDT/ARGt": { bid: "1733.00", ask: "1751.00" },
  "USDC/ARGt": { bid: "1731.00", ask: "1755.00" },
  "USDT/BRAt": { bid: "5.63", ask: "5.71" },
  "USDC/BRAt": { bid: "5.62", ask: "5.72" },
};

/** Comisión sintética de la demo sobre el monto convertido. */
export const DEMO_SWAP_FEE_PCT = "0.20";

export type DemoYieldProduct = {
  id: string;
  name: string;
  currency: string;
  rate: string;
  risk: string;
  maxRedemptionHours: number;
};

export const DEMO_YIELD_PRODUCTS: DemoYieldProduct[] = [
  {
    id: "demo-usdt-flex",
    name: "Rendimiento flexible USDT (ilustrativo)",
    currency: "USDT",
    rate: "4.00",
    risk: "Producto ilustrativo. En un producto real la tasa puede cambiar y el dinero depende del proveedor que lo custodia.",
    maxRedemptionHours: 24,
  },
];

export function initialDemoState(): DemoState {
  const incomeId = randomUUID();
  const now = new Date().toISOString();
  return {
    version: 1,
    balances: [{ currency: "USDT", amount: "5000.00" }],
    quotes: {},
    txs: {
      [incomeId]: {
        id: incomeId,
        type: "deposit",
        status: "success",
        approval: null,
        amount: "5000.00",
        currency: "USDT",
        counterparty: "Acme Studio (cliente demo)",
        createdAt: now,
        confirmCalls: 0,
      },
    },
    order: [incomeId],
    fxRates: { ...DEMO_FX_RATES },
    swapQuotes: {},
    yieldPositions: {},
  };
}

async function load(userId: string): Promise<DemoState> {
  const state = await getDemoState<DemoState>(userId);
  if (!state) throw new Error("El escenario demo no está cargado.");
  return state;
}

function balanceOf(state: DemoState, currency: string): string {
  return state.balances.find((b) => b.currency === currency)?.amount ?? "0.00";
}

function setBalance(state: DemoState, currency: string, amount: string) {
  const row = state.balances.find((b) => b.currency === currency);
  if (row) row.amount = amount;
  else state.balances.push({ currency, amount });
}

function txView(tx: DemoTx) {
  return {
    id: tx.id,
    type: tx.type,
    status: tx.status,
    approval: tx.approval,
    amount: tx.amount,
    currency: tx.currency,
    createdAt: tx.createdAt,
    simulated: true,
    receipt: {
      counterparty: tx.counterparty ? { name: tx.counterparty } : null,
      debits: tx.debits ?? [],
      credits: tx.credits ?? [],
      fee: tx.fee ?? null,
    },
  };
}

const ADDRESS_TYPES = new Set(["BELOTAG", "CVU", "CBU", "ALIAS", "EMAIL", "USER", "TRON"]);

export const demoRead = {
  async getBalances(userId: string) {
    const state = await load(userId);
    return state.balances.map((b) => ({
      currency: b.currency,
      currencyCode: b.currency,
      amount: b.amount,
      available: b.amount,
    }));
  },
  async listTransactions(userId: string) {
    const state = await load(userId);
    return {
      data: [...state.order].reverse().map((id) => txView(state.txs[id])),
      simulated: true,
    };
  },
  async getTransaction(userId: string, input: { transactionId: string }) {
    const state = await load(userId);
    const tx = state.txs[input.transactionId];
    if (!tx) throw new Error("Transacción simulada no encontrada");
    return txView(tx);
  },
  async getTransferNetworks(userId: string, input: { currency: string }) {
    await load(userId);
    return {
      data: [
        {
          addressType: "BELOTAG",
          available: true,
          minAmount: "1.00",
          maxAmount: "50000.00",
          fee: DEMO_FEE,
          currency: input.currency,
        },
        {
          // Billetera externa (destinatario sin BeloTag). Comisión sintética de red.
          addressType: "TRON",
          available: true,
          minAmount: "5.00",
          maxAmount: "50000.00",
          fee: DEMO_FEE_BY_TYPE.TRON,
          currency: input.currency,
        },
      ],
      simulated: true,
    };
  },
  async getDepositAddresses() {
    return { data: [], simulated: true };
  },
  /** Referencias sintéticas con la misma forma que la API pública de precios. */
  async getReferencePrices(userId: string) {
    const state = await load(userId);
    const rates = state.fxRates ?? DEMO_FX_RATES;
    return Object.entries(rates).map(([pair, r]) => ({
      pair,
      bid: r.bid,
      ask: r.ask,
      mid: d(r.bid).plus(d(r.ask)).div(2).toFixed(6),
      spread: d(r.ask).minus(d(r.bid)).div(d(r.bid)).mul(100).toFixed(6),
    }));
  },
  async getYieldPositions(userId: string) {
    const state = await load(userId);
    return { ...(state.yieldPositions ?? {}) };
  },
};

function ceil2(value: string): string {
  return d(value).toDecimalPlaces(2, 2).toFixed(2); // 2 = ROUND_CEIL
}

export const demoWrite = {
  async previewTransfer(
    userId: string,
    input: {
      address: string;
      addressType: string;
      quoteAmount: string;
      currency: string;
    },
  ) {
    if (!input.address || !ADDRESS_TYPES.has(input.addressType)) {
      throw new Error("Destino no válido");
    }
    if (!/^\d+(\.\d+)?$/.test(input.quoteAmount) || d(input.quoteAmount).lte(0)) {
      throw new Error("Importe no válido");
    }
    const state = await load(userId);
    const id = randomUUID();
    const quote: DemoQuote = {
      id,
      address: input.address,
      addressType: input.addressType,
      amount: input.quoteAmount,
      currency: input.currency,
      fee: DEMO_FEE_BY_TYPE[input.addressType] ?? DEMO_FEE,
      expiresAt: new Date(Date.now() + QUOTE_SECONDS * 1000).toISOString(),
    };
    state.quotes[id] = quote;
    await saveDemoState(userId, state);
    return {
      id,
      amount: { amount: quote.amount, currency: quote.currency },
      fee: { amount: quote.fee, currency: quote.currency },
      exchangeRate: null,
      expiresAt: quote.expiresAt,
      debits: [
        { currency: quote.currency, amount: add(quote.amount, quote.fee) },
      ],
      address: quote.address,
      addressType: quote.addressType,
      simulated: true,
    };
  },

  /**
   * Cotiza una conversión SIMULADA con el mismo contrato que belo_preview_swap.
   * Solo vende la moneda base (USDT/USDC) por moneda local, que es lo que usa Liquidez.
   */
  async previewSwap(
    userId: string,
    input: { pairCode: string; quoteAmount: string; quoteCurrency: string; type: "BUY" | "SELL" },
  ) {
    const state = await load(userId);
    const rate = (state.fxRates ?? DEMO_FX_RATES)[input.pairCode];
    const [base, local] = input.pairCode.split("/");
    if (!rate) throw new Error("Par no disponible en la demo");
    if (input.type !== "SELL" || input.quoteCurrency !== local) {
      throw new Error("La demo solo cotiza la venta de USDT/USDC por moneda local");
    }
    if (!/^\d+(\.\d+)?$/.test(input.quoteAmount) || d(input.quoteAmount).lte(0)) {
      throw new Error("Importe no válido");
    }
    const funding = ceil2(d(input.quoteAmount).div(d(rate.bid)).toString());
    const fee = ceil2(d(funding).mul(d(DEMO_SWAP_FEE_PCT)).div(100).toString());
    const id = randomUUID();
    const quote: DemoSwapQuote = {
      id,
      pairCode: input.pairCode,
      debit: { currency: base, amount: add(funding, fee) },
      credit: { currency: local, amount: d(input.quoteAmount).toFixed(2) },
      fee: { currency: base, amount: fee },
      price: rate.bid,
      expiresAt: new Date(Date.now() + QUOTE_SECONDS * 1000).toISOString(),
    };
    state.swapQuotes = { ...(state.swapQuotes ?? {}), [id]: quote };
    await saveDemoState(userId, state);
    return {
      id,
      pairCode: quote.pairCode,
      price: quote.price,
      expiresAt: quote.expiresAt,
      debits: [quote.debit],
      credits: [quote.credit],
      fee: quote.fee,
      simulated: true,
    };
  },

  async confirmSwap(userId: string, input: { transactionId: string }) {
    const state = await load(userId);
    const existing = state.txs[input.transactionId];
    if (existing) {
      existing.confirmCalls += 1;
      await saveDemoState(userId, state);
      return { ...txView(existing), replayed: true };
    }
    const quote = state.swapQuotes?.[input.transactionId];
    if (!quote) throw new Error("La cotización simulada no existe.");
    if (new Date(quote.expiresAt) <= new Date()) {
      throw new Error("La cotización venció (quote expired).");
    }
    const tx: DemoTx = {
      id: quote.id,
      type: "swap",
      status: "awaiting_approval",
      approval: { status: "awaiting" },
      amount: quote.credit.amount,
      currency: quote.credit.currency,
      counterparty: quote.pairCode,
      debits: [quote.debit],
      credits: [quote.credit],
      fee: quote.fee,
      createdAt: new Date().toISOString(),
      confirmCalls: 1,
    };
    state.txs[tx.id] = tx;
    state.order.push(tx.id);
    await saveDemoState(userId, state);
    return txView(tx);
  },

  /** Confirmar deja la operación esperando una aprobación SIMULADA. Idempotente. */
  async confirmTransfer(userId: string, input: { transactionId: string }) {
    const state = await load(userId);
    const existing = state.txs[input.transactionId];
    if (existing) {
      existing.confirmCalls += 1;
      await saveDemoState(userId, state);
      return { ...txView(existing), replayed: true };
    }
    const quote = state.quotes[input.transactionId];
    if (!quote) throw new Error("La cotización simulada no existe.");
    if (new Date(quote.expiresAt) <= new Date()) {
      throw new Error("La cotización venció (quote expired).");
    }
    const tx: DemoTx = {
      id: quote.id,
      type: "transfer",
      status: "awaiting_approval",
      approval: { status: "awaiting" },
      amount: quote.amount,
      currency: quote.currency,
      counterparty: quote.address,
      debits: [
        { currency: quote.currency, amount: add(quote.amount, quote.fee) },
      ],
      fee: { amount: quote.fee, currency: quote.currency },
      createdAt: new Date().toISOString(),
      confirmCalls: 1,
    };
    state.txs[tx.id] = tx;
    state.order.push(tx.id);
    await saveDemoState(userId, state);
    return txView(tx);
  },
};

/** Decisión simulada del usuario "en la app de Belo". Solo la invoca la ruta demo. */
export async function demoDecideApproval(
  userId: string,
  transactionId: string,
  decision: "approve" | "reject",
) {
  const state = await load(userId);
  const tx = state.txs[transactionId];
  if (!tx || (tx.type !== "transfer" && tx.type !== "swap")) {
    throw new Error("Operación simulada no encontrada");
  }
  if (tx.status !== "awaiting_approval") return txView(tx);
  if (decision === "approve" && tx.type === "swap") {
    const debit = tx.debits?.[0];
    const credit = tx.credits?.[0];
    if (!debit || !credit) throw new Error("Conversión simulada incompleta");
    if (d(balanceOf(state, debit.currency)).lt(d(debit.amount))) {
      // Sin saldo suficiente la conversión simulada falla y no mueve nada.
      tx.status = "failed";
      tx.approval = { status: "approved" };
    } else {
      tx.status = "success";
      tx.approval = { status: "approved" };
      setBalance(state, debit.currency, sub(balanceOf(state, debit.currency), debit.amount));
      setBalance(state, credit.currency, add(balanceOf(state, credit.currency), credit.amount));
    }
  } else if (decision === "approve") {
    tx.status = "success";
    tx.approval = { status: "approved" };
    const total = tx.debits?.[0]?.amount ?? tx.amount;
    const next = sub(balanceOf(state, tx.currency), total);
    setBalance(state, tx.currency, d(next).isNegative() ? "0.00" : next);
  } else {
    tx.status = "failed";
    tx.approval = { status: "rejected" };
  }
  await saveDemoState(userId, state);
  return txView(tx);
}

/** Ingreso sintético nuevo (para mostrar la distribución proactiva). */
export async function demoAddIncome(
  userId: string,
  input: { amount: string; currency: string; counterparty: string },
) {
  const state = await load(userId);
  const id = randomUUID();
  state.txs[id] = {
    id,
    type: "deposit",
    status: "success",
    approval: null,
    amount: input.amount,
    currency: input.currency,
    counterparty: input.counterparty,
    createdAt: new Date().toISOString(),
    confirmCalls: 0,
  };
  state.order.push(id);
  setBalance(
    state,
    input.currency,
    add(balanceOf(state, input.currency), input.amount),
  );
  await saveDemoState(userId, state);
  return id;
}

export async function demoConfirmCalls(userId: string, transactionId: string) {
  const state = await load(userId);
  return state.txs[transactionId]?.confirmCalls ?? 0;
}

// --- Rendimiento simulado (Belo no expone esta capacidad a Reparto) --------

/** Mueve saldo simulado a un producto de rendimiento ilustrativo. */
export async function demoYieldAllocate(userId: string, productId: string, amount: string) {
  const product = DEMO_YIELD_PRODUCTS.find((p) => p.id === productId);
  if (!product) throw new Error("Producto simulado inexistente");
  const state = await load(userId);
  if (d(balanceOf(state, product.currency)).lt(d(amount))) {
    throw new Error("Saldo simulado insuficiente");
  }
  setBalance(state, product.currency, sub(balanceOf(state, product.currency), amount));
  const positions = { ...(state.yieldPositions ?? {}) };
  positions[productId] = add(positions[productId] ?? "0.00", amount);
  state.yieldPositions = positions;
  await saveDemoState(userId, state);
}

/** Devuelve al saldo simulado lo rescatado (cuando termina el plazo simulado). */
export async function demoYieldSettleRedemption(userId: string, productId: string, amount: string) {
  const product = DEMO_YIELD_PRODUCTS.find((p) => p.id === productId);
  if (!product) throw new Error("Producto simulado inexistente");
  const state = await load(userId);
  const positions = { ...(state.yieldPositions ?? {}) };
  const held = positions[productId] ?? "0.00";
  if (d(held).lt(d(amount))) throw new Error("La posición simulada no alcanza");
  positions[productId] = sub(held, amount);
  state.yieldPositions = positions;
  setBalance(state, product.currency, add(balanceOf(state, product.currency), amount));
  await saveDemoState(userId, state);
}

/** Para pruebas y la herramienta demo: cambia la cotización sintética. */
export async function demoSetFxRate(userId: string, pair: string, bid: string, ask: string) {
  const state = await load(userId);
  state.fxRates = { ...(state.fxRates ?? DEMO_FX_RATES), [pair]: { bid, ask } };
  await saveDemoState(userId, state);
}
