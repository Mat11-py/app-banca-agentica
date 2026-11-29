import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/lib/belo/tools",
              importNames: ["beloWrite"],
              message:
                "beloWrite solo puede importarse desde lib/engine/executor.ts. Las tools que mueven dinero no se llaman desde otros módulos.",
            },
            {
              name: "../belo/tools",
              importNames: ["beloWrite"],
              message:
                "beloWrite solo puede importarse desde lib/engine/executor.ts. Las tools que mueven dinero no se llaman desde otros módulos.",
            },
            {
              name: "./tools",
              importNames: ["beloWrite"],
              message:
                "beloWrite solo puede importarse desde lib/engine/executor.ts. Las tools que mueven dinero no se llaman desde otros módulos.",
            },
            {
              name: "../../lib/belo/tools",
              importNames: ["beloWrite"],
              message:
                "beloWrite solo puede importarse desde lib/engine/executor.ts. Las tools que mueven dinero no se llaman desde otros módulos.",
            },
          ],
          patterns: [
            {
              group: ["**/lib/belo/tools", "**/lib/belo/tools.*"],
              importNames: ["beloWrite"],
              message:
                "beloWrite solo puede importarse desde lib/engine/executor.ts. Las tools que mueven dinero no se llaman desde otros módulos.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["lib/engine/executor.ts"],
    rules: {
      "no-restricted-imports": "off",
    },
  },
  {
    // Las pruebas verifican justamente que beloWrite no se use fuera del executor.
    files: ["tests/**/*.ts"],
    rules: {
      "no-restricted-imports": "off",
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
