export type DepositAddressRow = {
  currency: string;
  network: string;
  value: string;
};

export function depositAddressRows(raw: unknown): DepositAddressRow[] {
  const list = Array.isArray(raw)
    ? raw
    : raw &&
        typeof raw === "object" &&
        Array.isArray((raw as { data?: unknown }).data)
      ? (raw as { data: unknown[] }).data
      : [];

  return list.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as {
      value?: unknown;
      address?: unknown;
      currencyCode?: unknown;
      currency?: unknown;
      network?: unknown;
    };
    const value =
      typeof row.value === "string"
        ? row.value
        : typeof row.address === "string"
          ? row.address
          : "";
    if (!value) return [];
    const currency =
      typeof row.currencyCode === "string"
        ? row.currencyCode
        : typeof row.currency === "string"
          ? row.currency
          : "";
    const network = typeof row.network === "string" ? row.network : "";
    return [{ currency, network, value }];
  });
}
