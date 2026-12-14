// Runs with `node --test worker/test/reload.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { isStandalone } from "../src/dashboard/model.ts";

const mm = (standalone: boolean) => (q: string) => ({ matches: standalone && q === "(display-mode: standalone)" });

test("standalone detection (Reload button in the installed app example)", () => {
  assert.equal(isStandalone({ matchMedia: mm(true) }), true, "display-mode standalone");
  assert.equal(isStandalone({ matchMedia: mm(false), standalone: true }), true, "iOS navigator.standalone");
  assert.equal(isStandalone({ matchMedia: mm(false), standalone: false }), false);
  assert.equal(isStandalone({ matchMedia: mm(false) }), false);
  assert.equal(isStandalone({}), false, "matchMedia unavailable");
  assert.equal(isStandalone({ matchMedia: mm(false), standalone: "yes" }), false, "only true counts");
});
