import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      // The committed example, so tests run on a fresh clone; the bindings below stand in for the vars.
      wrangler: { configPath: "./wrangler.example.jsonc" },
      miniflare: {
        bindings: {
          ACCESS_TEAM_DOMAIN: "test.cloudflareaccess.com",
          ACCESS_AUD: "aud-test",
          // .dev.vars may set DEV_SKIP_ACCESS=1 for local manual runs; tests must always enforce Access.
          DEV_SKIP_ACCESS: "",
          AGENT_TOKENS: JSON.stringify({ macbook: "aaa", macmini: "bbb" }),
        },
      },
    }),
  ],
  // grouping.test.ts is a plain `node --test` file for the DOM-free dashboard model.
  test: { include: ["test/**/*.test.ts"], exclude: ["test/grouping.test.ts", "test/feedback.test.ts", "test/screen.test.ts", "test/list-controls.test.ts", "test/create.test.ts", "test/collapse.test.ts", "test/answer.test.ts", "test/issues.test.ts", "test/spectra.test.ts"] },
});
