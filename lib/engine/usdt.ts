/** Reescribe monedas `USD` de reglas y datos a la moneda base `USDT`. */
export function replaceUsdCurrency(value: unknown): {
  value: unknown;
  changed: boolean;
} {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const result = replaceUsdCurrency(item);
      if (result.changed) changed = true;
      return result.value;
    });
    return { value: next, changed };
  }
  if (value && typeof value === "object") {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (
        (key === "currency" || key === "freeCurrencyPreference") &&
        item === "USD"
      ) {
        next[key] = "USDT";
        changed = true;
        continue;
      }
      const result = replaceUsdCurrency(item);
      next[key] = result.value;
      if (result.changed) changed = true;
    }
    return { value: next, changed };
  }
  return { value, changed: false };
}
