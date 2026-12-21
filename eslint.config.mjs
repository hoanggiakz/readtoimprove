import { defineConfig } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  {
    ignores: [".next/**", "next-env.d.ts", "node_modules/**", "build/**", "dist/**", "coverage/**", ".vitest/**"],
  },
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      // eslint-config-next 16 turns this new React Hooks rule on as an error. The
      // existing effects predate it; warn until they are rewritten.
      "react-hooks/set-state-in-effect": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["src/**/__tests__/**/*", "src/**/*.test.*", "src/**/*.spec.*"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
]);

export default eslintConfig;
