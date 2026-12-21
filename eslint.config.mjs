import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "public/sw.js",
    "supabase/functions/**",
    // 별도 React Native 프로젝트. 자체 설정으로 검사한다.
    "mobile/**",
    "docs/.vitepress/**",
    "public/docs/**",
    "tmp/**",
  ]),
]);

export default eslintConfig;
