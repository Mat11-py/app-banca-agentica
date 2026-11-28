import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Auth + saldos en vivo: no usamos Cache Components (incompatible con
  // `export const dynamic` / `runtime` en rutas de API y páginas con cookies).
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
