import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_VERSION, startupLine } from "../src/version.ts";

test("AGENT_VERSION is agent/package.json's version", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  assert.equal(AGENT_VERSION, pkg.version);
  assert.match(AGENT_VERSION, /^\d+\.\d+\.\d+$/);
});

test("the startup log line carries the version in the form check-update.sh reads", () => {
  assert.equal(startupLine("0.1.0", 4242), "agent v0.1.0 starting (pid 4242)");
});
