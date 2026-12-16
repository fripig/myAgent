import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { TEST_VAPID } from "./test/vapid-keys.ts";


const bindings = {
  ACCESS_TEAM_DOMAIN: "test.cloudflareaccess.com",
  ACCESS_AUD: "aud-test",
  // .dev.vars may set DEV_SKIP_ACCESS=1 for local manual runs; tests must always enforce Access.
  DEV_SKIP_ACCESS: "",
  AGENT_TOKENS: JSON.stringify({ macbook: "aaa", macmini: "bbb" }),
};

// grouping.test.ts and the other files below are plain `node --test` files for the DOM-free dashboard code.
const NODE_TESTS = [
  "test/grouping.test.ts",
  "test/feedback.test.ts",
  "test/screen.test.ts",
  "test/list-controls.test.ts",
  "test/create.test.ts",
  "test/collapse.test.ts",
  "test/answer.test.ts",
  "test/issues.test.ts",
  "test/spectra.test.ts",
  "test/push-sw.test.ts",
  "test/recap.test.ts",
  "test/report.test.ts",
  "test/space.test.ts",
  "test/reload.test.ts",
  "test/copy.test.ts",
  "test/skills.test.ts",
  "test/session-name.test.ts",
];
const PUSH_DISABLED = "test/push-disabled.test.ts";
const PUSH_BADKEY = "test/push-badkey.test.ts";
const APP_NAME_SERVED = "test/app-name-served.test.ts";

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [
          cloudflareTest({
            // The committed example, so tests run on a fresh clone; the bindings below stand in for the vars.
            wrangler: { configPath: "./wrangler.example.jsonc" },
            miniflare: { bindings: { ...bindings, ...TEST_VAPID } },
          }),
        ],
        test: { name: "worker", include: ["test/**/*.test.ts"], exclude: [...NODE_TESTS, PUSH_DISABLED, PUSH_BADKEY, APP_NAME_SERVED] },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.example.jsonc" },
            // Push stays off when any VAPID value is missing: here the private key.
            miniflare: { bindings: { ...bindings, ...TEST_VAPID, VAPID_PRIVATE_KEY: "" } },
          }),
        ],
        test: { name: "push-disabled", include: [PUSH_DISABLED] },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.example.jsonc" },
            // Push is on but the private key is malformed: every push must fail cleanly.
            miniflare: { bindings: { ...bindings, ...TEST_VAPID, VAPID_PRIVATE_KEY: "not-a-key" } },
          }),
        ],
        test: { name: "push-badkey", include: [PUSH_BADKEY] },
      },
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.example.jsonc" },
            // A configured app name with markup characters; APP_SHORT_NAME left unset to exercise the fallback.
            miniflare: { bindings: { ...bindings, APP_NAME: 'A <b>&"x' } },
          }),
        ],
        test: { name: "app-name", include: [APP_NAME_SERVED] },
      },
    ],
  },
});
