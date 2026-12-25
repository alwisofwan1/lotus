import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Chat and Code both draw the Lotus Browser, so it must not know either of them. The exceptions:
    // a note's picture is saved as a chat attachment, and a note is dictated with the composers' voice.
    files: ["src/modules/browser/**/*.{ts,tsx}"],
    ignores: ["**/__tests__/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{
        regex: "^@/modules/(chat/(?!domain/thread-event$|runtime/chat-runtime-client$)|workspace-shell/(?!hooks/useCodeVoice$|services/code-voice-transcript$)|codespace/|codecanvas/(?!hooks/useVoice(Accuracy|Input)Settings$))",
        message: "modules/browser serves Chat, Code and Canvas: take what you need as a prop.",
      }] }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "src-tauri/target/**",
    "scripts/lotus-mcp-server.bundle.mjs",
    "scripts/chat-bridge/dist/**",
    "lotus-remote/dist/**",
  ]),
]);

export default eslintConfig;
