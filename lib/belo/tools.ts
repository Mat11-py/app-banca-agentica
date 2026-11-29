import { createHash } from "node:crypto";
import { z } from "zod";
import {
  callBeloTool,
  openBeloSession,
  type BeloSession,
} from "@/lib/belo/client";
import { isDemoUser } from "@/lib/db/queries";

/** Esquemas de input derivados de docs/belo-tools.json (F0). */

const DecimalString = z.string().regex(/^\d+(\.\d+)?$/);

const AddressTypeEnum = z.enum([
  "BELOTAG",
  "CBU",
  "CVU",
  "ALIAS",
  "CBU_USD",
  "ALIAS_USD",
  "BANK_ACCOUNT",
  "PIX",
  "BREB",
  "ACH",
  "SEPA",
  "INTERNATIONAL_ACCOUNT",
  "BITCOIN",
  "BITCOIN_P2PKH",
  "BITCOIN_P2SH",
  "BITCOIN_BECH32",
  "BITCOIN_LIGHTNING",
  "ETHEREUM",
  "ETHEREUM_ENS",
  "TRON",
  "POLYGON",
  "OPTIMISM",
  "ARBITRUM_ONE",
  "BSC",
  "STELLAR",
  "SOLANA",
  "BASE",
  "AVALANCHE",
  "PLASMA",
]);

const TransferAddressTypeEnum = z.enum([
  "BITCOIN",
  "BITCOIN_LIGHTNING",
  "ETHEREUM",
  "TRON",
  "POLYGON",
  "OPTIMISM",
  "ARBITRUM_ONE",
  "BSC",
  "SOLANA",
  "PLASMA",
  "BASE",
  "STELLAR",
  "AVALANCHE",
  "CVU",
  "CBU",
  "ALIAS",
  "QR",
  "BELOTAG",
  "EMAIL",
  "USER",
  "DEPAY_QR",
]);

const UuidSchema = z.string().uuid();

export const GetBalancesInput = z.object({});
export const GetDepositAddressesInput = z.object({
  currency: z.string().min(1).optional(),
});
export const ListTransactionsInput = z.object({
  page: z.number().int().min(1).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  type: z
    .enum(["deposit", "withdrawal", "swap", "transfer", "pix_payout"])
    .optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  currency: z.string().min(2).max(16).optional(),
});
export const GetTransactionInput = z.object({
  transactionId: UuidSchema,
});
export const ListContactsInput = z.object({
  addressType: AddressTypeEnum.optional(),
  search: z.string().min(1).max(100).optional(),
});
export const GetContactInput = z.object({
  contactId: z.string().regex(/^[0-9a-fA-F]{24}$/),
});
export const GetTransferNetworksInput = z.object({
  currency: z.string().min(1),
});
export const ListVaultsInput = z.object({
  currencyCode: z.string().min(1).max(20).optional(),
});
export const GetVaultInput = z.object({
  vaultId: z.string().regex(/^[1-9]\d{0,18}$/),
});
export const GetPixPayoutPriceInput = z.object({
  brlAmount: DecimalString.optional(),
});
export const FindPixRecipientInput = z.object({
  address: z.string().min(1),
});

export const PreviewTransferInput = z.object({
  address: z.string().min(1),
  addressType: TransferAddressTypeEnum,
  quoteAmount: DecimalString,
  currency: z.string().min(1),
  quoteCurrency: z.string().min(1).optional(),
});
export const ConfirmTransferInput = z.object({
  transactionId: UuidSchema,
  waitForApproval: z.boolean().optional(),
});
export const PreviewSwapInput = z.object({
  pairCode: z.string().regex(/^[^/]+\/[^/]+$/),
  quoteAmount: DecimalString,
  quoteCurrency: z.string().min(1),
  type: z.enum(["BUY", "SELL"]),
});
export const ConfirmSwapInput = z.object({
  transactionId: UuidSchema,
  waitForApproval: z.boolean().optional(),
});
export const PreviewPixPayoutInput = z.object({
  address: z.string().min(1),
  amount: DecimalString,
});
export const ConfirmPixPayoutInput = z.object({
  transactionId: UuidSchema,
  waitForApproval: z.boolean().optional(),
});
export const AcceptPixPayoutTermsInput = z.object({
  acceptedTerms: z.literal(true),
  requestId: z
    .string()
    .regex(/^[A-Za-z0-9._:-]{1,128}$/)
    .optional(),
  waitForApproval: z.boolean().optional(),
});

export const BalanceSchema = z
  .object({
    currencyCode: z.string(),
    /** Alias de `currencyCode`, para el resto de la app. */
    currency: z.string(),
    /** Saldo gastable. Belo lo llama `available`. */
    available: z.string(),
    /** Alias de `available`. */
    amount: z.string(),
    name: z.string().optional(),
    decimals: z.number().optional(),
    earned: z
      .object({
        total: z.string(),
        today: z.string(),
        month: z.string(),
      })
      .passthrough()
      .optional(),
    yield: z
      .object({
        rate: z.string(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

function stringField(
  item: Record<string, unknown>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = item[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

/**
 * Belo manda `currencyCode` y `available`, no `currency` y `amount`.
 * Se copian a esos alias para el motor de reglas y la UI.
 */
export function normalizeBalances(
  raw: unknown,
): Array<z.infer<typeof BalanceSchema>> {
  return unwrapList<Record<string, unknown>>(raw).flatMap((item) => {
    const currency = stringField(item, "currency", "currencyCode");
    const amount = stringField(item, "amount", "available");
    if (!currency || !amount) return [];
    return [{ ...item, currency, currencyCode: currency, available: amount, amount }];
  });
}

/**
 * Belo devuelve cada dirección en `value` (no en `address`), dentro de `data`.
 * Se elige la menor por moneda + red para que el fingerprint no cambie si
 * el orden de la lista cambia.
 */
export function pickDepositAddress(raw: unknown): string | null {
  const ranked = unwrapList<Record<string, unknown>>(raw)
    .flatMap((item) => {
      const value =
        typeof item.value === "string"
          ? item.value
          : typeof item.address === "string"
            ? item.address
            : null;
      if (!value) return [];
      const currency =
        typeof item.currencyCode === "string"
          ? item.currencyCode
          : typeof item.currency === "string"
            ? item.currency
            : "";
      const network = typeof item.network === "string" ? item.network : "";
      return [{ value, sort: `${currency}\u0000${network}` }];
    })
    .sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0));
  return ranked[0]?.value ?? null;
}

function asArgs(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") return {};
  return value as Record<string, unknown>;
}

function unwrapList<T>(raw: unknown, key = "data"): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === "object" && key in raw) {
    const inner = (raw as Record<string, unknown>)[key];
    if (Array.isArray(inner)) return inner as T[];
  }
  return [];
}

/**
 * Defensa en profundidad: un usuario demo jamás abre una sesión MCP real,
 * aunque algún código lo intentara por error.
 */
export class DemoBlockedError extends Error {
  constructor() {
    super("El modo demo no puede usar la conexión real con Belo.");
    this.name = "DemoBlockedError";
  }
}

async function withUserSession<T>(
  userId: string,
  fn: (session: BeloSession) => Promise<T>,
): Promise<T> {
  if (await isDemoUser(userId)) throw new DemoBlockedError();
  const session = await openBeloSession(userId);
  try {
    return await fn(session);
  } finally {
    await session.close();
  }
}

export const beloRead = {
  async getBalances(userId: string) {
    GetBalancesInput.parse({});
    return withUserSession(userId, async (session) => {
      const raw = await callBeloTool(session, "belo_get_balances", {});
      return normalizeBalances(raw);
    });
  },

  async getDepositAddresses(
    userId: string,
    input: z.infer<typeof GetDepositAddressesInput> = {},
  ) {
    const args = GetDepositAddressesInput.parse(input);
    return withUserSession(userId, async (session) => {
      const raw = await callBeloTool(
        session,
        "belo_get_deposit_addresses",
        asArgs(args),
      );
      return unwrapList<Record<string, unknown>>(raw);
    });
  },

  async listTransactions(
    userId: string,
    input: z.infer<typeof ListTransactionsInput> = {},
  ) {
    const args = ListTransactionsInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_list_transactions", asArgs(args));
    });
  },

  async getTransaction(
    userId: string,
    input: z.infer<typeof GetTransactionInput>,
  ) {
    const args = GetTransactionInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_get_transaction", asArgs(args));
    });
  },

  async listContacts(
    userId: string,
    input: z.infer<typeof ListContactsInput> = {},
  ) {
    const args = ListContactsInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_list_contacts", asArgs(args));
    });
  },

  async getContact(userId: string, input: z.infer<typeof GetContactInput>) {
    const args = GetContactInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_get_contact", asArgs(args));
    });
  },

  async getTransferNetworks(
    userId: string,
    input: z.infer<typeof GetTransferNetworksInput>,
  ) {
    const args = GetTransferNetworksInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_get_transfer_networks", asArgs(args));
    });
  },

  async listVaults(userId: string, input: z.infer<typeof ListVaultsInput> = {}) {
    const args = ListVaultsInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_list_vaults", asArgs(args));
    });
  },

  async getVault(userId: string, input: z.infer<typeof GetVaultInput>) {
    const args = GetVaultInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_get_vault", asArgs(args));
    });
  },

  async getPixPayoutPrice(
    userId: string,
    input: z.infer<typeof GetPixPayoutPriceInput> = {},
  ) {
    const args = GetPixPayoutPriceInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_get_pix_payout_price", asArgs(args));
    });
  },

  async findPixRecipient(
    userId: string,
    input: z.infer<typeof FindPixRecipientInput>,
  ) {
    const args = FindPixRecipientInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_find_pix_recipient", asArgs(args));
    });
  },

  /** Fingerprint estable: sha256 de una dirección de depósito canónica. */
  async accountFingerprint(userIdOrSession: string | BeloSession) {
    const run = async (session: BeloSession) => {
      const raw = await callBeloTool(session, "belo_get_deposit_addresses", {});
      const address = pickDepositAddress(raw);
      if (!address) {
        throw new Error("No hay direcciones de depósito para identificar la cuenta");
      }
      return createHash("sha256").update(address).digest("hex");
    };

    if (typeof userIdOrSession === "string") {
      return withUserSession(userIdOrSession, run);
    }
    return run(userIdOrSession);
  },
};

/**
 * Tools que mueven dinero o aceptan términos. Solo importar desde
 * `lib/engine/executor.ts` (ESLint no-restricted-imports).
 */
export const beloWrite = {
  async previewTransfer(
    userId: string,
    input: z.infer<typeof PreviewTransferInput>,
  ) {
    const args = PreviewTransferInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_preview_transfer", asArgs(args));
    });
  },
  async confirmTransfer(
    userId: string,
    input: z.infer<typeof ConfirmTransferInput>,
  ) {
    const args = ConfirmTransferInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_confirm_transfer", asArgs(args));
    });
  },
  async previewSwap(userId: string, input: z.infer<typeof PreviewSwapInput>) {
    const args = PreviewSwapInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_preview_swap", asArgs(args));
    });
  },
  async confirmSwap(userId: string, input: z.infer<typeof ConfirmSwapInput>) {
    const args = ConfirmSwapInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_confirm_swap", asArgs(args));
    });
  },
  async previewPixPayout(
    userId: string,
    input: z.infer<typeof PreviewPixPayoutInput>,
  ) {
    const args = PreviewPixPayoutInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_preview_pix_payout", asArgs(args));
    });
  },
  async confirmPixPayout(
    userId: string,
    input: z.infer<typeof ConfirmPixPayoutInput>,
  ) {
    const args = ConfirmPixPayoutInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(session, "belo_confirm_pix_payout", asArgs(args));
    });
  },
  async acceptPixPayoutTerms(
    userId: string,
    input: z.infer<typeof AcceptPixPayoutTermsInput>,
  ) {
    const args = AcceptPixPayoutTermsInput.parse(input);
    return withUserSession(userId, async (session) => {
      return callBeloTool(
        session,
        "belo_accept_pix_payout_terms",
        asArgs(args),
      );
    });
  },
};

/** Stub del executor para que exista el único import permitido de beloWrite. */
export type BeloWrite = typeof beloWrite;
