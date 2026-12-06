import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // The kit's pages read wallet state and localStorage in effects and set state from them, the
      // usual hydration-safe pattern. React's newer rule flags that as an error; keep it visible as
      // a warning instead of rewriting the kit's network handling.
      "react-hooks/set-state-in-effect": "warn",
      // A leading underscore marks an argument that is unused on purpose.
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
