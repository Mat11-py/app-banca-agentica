import { describe, expect, it } from "vitest";
import { keepIfOutputNumbersAreInTemplate } from "@/lib/llm/explain";

const template =
  "Pagaste USD 500.00 a Ana. La comisión fue 1.25. Se aplicó la regla del 40%.";

describe("keepIfOutputNumbersAreInTemplate", () => {
  it("devuelve la plantilla si la salida inventa un número", () => {
    const output = "El pago fue de USD 500.00, con comisión 1.25 y un extra de 80.";
    expect(keepIfOutputNumbersAreInTemplate(template, output)).toBe(template);
  });

  it("acepta la salida cuando cada número ya está en la plantilla", () => {
    const output = "Se aplicó el 40% sobre USD 500.00. Comisión: 1.25.";
    expect(keepIfOutputNumbersAreInTemplate(template, output)).toBe(output);
  });

  it("permite omitir cifras de la plantilla", () => {
    const output = "Pagaste USD 500.00 a Ana.";
    expect(keepIfOutputNumbersAreInTemplate(template, output)).toBe(output);
  });
});
