import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/node_modules", "**/.next", "**/.expo", "**/dist", "**/next-env.d.ts", "apps/mobile/android", "apps/mobile/ios"] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["apps/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: { "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "error" },
  },
  { rules: { "@typescript-eslint/no-non-null-assertion": "off" } },
);
