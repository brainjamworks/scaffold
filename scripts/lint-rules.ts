import type { UserConfig } from "vite-plus";

export const lintRules = {
  "no-empty": "warn",
  "typescript/ban-ts-comment": [
    "warn",
    {
      "ts-check": false,
      "ts-expect-error": "allow-with-description",
      "ts-ignore": "allow-with-description",
      "ts-nocheck": "allow-with-description",
      minimumDescriptionLength: 3,
    },
  ],
  "scaffold/explain-lint-disable": "warn",
  "scaffold/no-discarded-catch": "warn",

  "react/exhaustive-deps": "error",
  "react/rules-of-hooks": "warn",
  "react/immutability": "warn",
  "react/purity": "warn",
  "react/refs": "warn",
  "react/set-state-in-effect": "warn",
  "react/set-state-in-render": "warn",
  "typescript/no-floating-promises": [
    "warn",
    {
      allowForKnownSafeCalls: [{ from: "package", name: "test", package: "node:test" }],
    },
  ],
  "typescript/no-misused-promises": "warn",
  "typescript/switch-exhaustiveness-check": ["warn", { considerDefaultExhaustiveForUnions: false }],
  "typescript/no-unsafe-type-assertion": "warn",
  "typescript/no-explicit-any": "warn",
  "typescript/no-non-null-assertion": "warn",
} satisfies NonNullable<UserConfig["lint"]>["rules"];
