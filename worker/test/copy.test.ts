import assert from "node:assert/strict";
import { test } from "node:test";
import { copyText, forcesSelection } from "../src/dashboard/model.ts";

test("複製 copies the selection when there is one", () => {
  assert.equal(copyText("npm test\n  ok", ["$ npm test", "  ok", ""]), "npm test\n  ok");
});

test("複製 without a selection copies the live screen, empty rows at the end removed", () => {
  assert.equal(copyText("", ["$ ls", "", "a  b", "", "  "]), "$ ls\n\na  b");
  assert.equal(copyText("  \n ", ["x"]), "x", "a whitespace-only selection counts as none");
  assert.equal(copyText("", ["", " "]), "", "a blank screen copies nothing");
});

test("Shift (Option on a Mac) drag selects instead of reaching the program", () => {
  assert.equal(forcesSelection({ shiftKey: true, altKey: false }, false), true);
  assert.equal(forcesSelection({ shiftKey: false, altKey: true }, false), false);
  assert.equal(forcesSelection({ shiftKey: false, altKey: true }, true), true);
  assert.equal(forcesSelection({ shiftKey: true, altKey: false }, true), false, "xterm.js forces selection only with Option on a Mac");
});
