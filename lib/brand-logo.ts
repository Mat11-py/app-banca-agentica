import fs from "node:fs";
import path from "node:path";

/** Solo servidor: busca logo en public/brand. */
export function resolveLogoSrc(): string | null {
  const brandDir = path.join(process.cwd(), "public", "brand");
  for (const file of ["logo.svg", "logo.png"]) {
    if (fs.existsSync(path.join(brandDir, file))) {
      return `/brand/${file}`;
    }
  }
  return null;
}
