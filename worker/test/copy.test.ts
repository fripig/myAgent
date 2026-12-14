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

test("Shift drag selects instead of reaching the program; on a Mac Option too", () => {
  const none = { select: false, asOption: false };
  assert.deepEqual(forcesSelection({ shiftKey: true, altKey: false }, false), { select: true, asOption: false });
  assert.deepEqual(forcesSelection({ shiftKey: false, altKey: true }, false), none, "Alt does not force a selection off a Mac");
  assert.deepEqual(forcesSelection({ shiftKey: false, altKey: false }, false), none);
  assert.deepEqual(forcesSelection({ shiftKey: true, altKey: false }, true), { select: true, asOption: true }, "Shift on a Mac reaches xterm.js as Option");
  assert.deepEqual(forcesSelection({ shiftKey: false, altKey: true }, true), { select: true, asOption: false });
  assert.deepEqual(forcesSelection({ shiftKey: true, altKey: true }, true), { select: true, asOption: false });
  assert.deepEqual(forcesSelection({ shiftKey: false, altKey: false }, true), none);
});
