import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const config = [
  { ignores: [".next/**", "node_modules/**", "venv/**", "Client Side/**", "ai-video-interviewer/**", "test-results/**", "public/tools/**", "next-env.d.ts"] },
  ...nextVitals,
  ...nextTypescript,
  { files: ["scripts/**"], rules: { "@typescript-eslint/no-require-imports": "off" } },
  // Pages load their data in an effect and set state after the request, which this rule can't tell apart.
  { rules: { "react-hooks/set-state-in-effect": "off" } },
  { rules: { "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }] } }
];

export default config;
