import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { answerKeys, parseChoices, sendSteps, type Choices } from "../src/dashboard/model.ts";
import type { ResultFrame } from "../../shared/protocol.ts";

/** Visible rows as the screen gives them: one string per row, trailing spaces removed. */
function rows(text: string): string[] {
  return text.split("\n").map((r) => r.replace(/\s+$/, ""));
}
const fixture = (name: string) => rows(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

const opt = (n: number, text: string, selected = false, freeText = false) => ({ n, text, selected, freeText });

test("Approval prompt becomes a card: permission prompt", () => {
  assert.deepEqual(parseChoices(fixture("answer-permission.txt")), {
    numbered: true,
    question: "Do you want to proceed?",
    options: [
      opt(1, "1. Yes", true),
      opt(2, "2. Yes, and always allow access to /private/tmp/csr-ans from this project"),
      opt(3, "3. Yes, and switch to auto mode · auto mode handles these prompts for you"),
      opt(4, "4. No"),
    ],
  });
});

test("Approval prompt becomes a card: spec example rows", () => {
  const r = [
    " Do you want to proceed?",
    " ❯ 1. Yes",
    "   2. Yes, and always allow access to /tmp/csr-test from this project",
    "   3. Yes, and switch to auto mode · auto mode handles these prompts for you",
    "   4. No",
    "",
    " Esc to cancel · Tab to amend",
  ];
  const c = parseChoices(r);
  assert.equal(c?.question, "Do you want to proceed?");
  assert.deepEqual(c?.options.map((o) => [o.n, o.selected]), [[1, true], [2, false], [3, false], [4, false]]);
});

test("Question with descriptions becomes a card: single-select question", () => {
  assert.deepEqual(parseChoices(fixture("answer-question.txt")), {
    numbered: true,
    question: "Which colour should the button be?",
    options: [
      opt(1, "1. Red", true),
      opt(2, "2. Blue"),
      opt(3, "3. Green"),
      opt(4, "4. Type something.", false, true),
      opt(5, "5. Chat about this"),
    ],
  });
});

test("Unnumbered menu becomes a card: folder-trust fixture", () => {
  assert.deepEqual(parseChoices(fixture("answer-trust.txt")), {
    numbered: false,
    question: "Security guide",
    options: [opt(1, "No, exit", true), opt(2, "Yes, I trust this folder")],
  });
});

test("Unnumbered menu becomes a card: spec example rows", () => {
  const r = [" Security guide", " ❯ No, exit", "   Yes, I trust this folder", "", " Enter to confirm · Esc to cancel"];
  assert.deepEqual(parseChoices(r), {
    numbered: false,
    question: "Security guide",
    options: [opt(1, "No, exit", true), opt(2, "Yes, I trust this folder")],
  });
});

test("Unrecognised screens show no card: multi-select fixture", () => {
  assert.equal(parseChoices(fixture("answer-multiselect.txt")), null);
});

test("Unrecognised screens show no card: rejected lists", () => {
  const cases: Record<string, string[]> = {
    "multi-select": [" ❯ 1. [ ] Alpha", "   2. [x] Beta"],
    "no ❯ row": ["   1. Yes", "   2. No"],
    "numbers not 1..n": [" ❯ 1. Yes", "   3. No"],
    "fewer than 2 options": [" ❯ 1. Only"],
    "no option rows": ["Waiting for your reply"],
    "unnumbered menu without its footer": [" ❯ No, exit", "   Yes, I trust this folder"],
    "multi-select above an Enter to confirm footer": ["❯ 1. [ ] A", "  2. [ ] B", "", "Enter to confirm · Esc to cancel"],
  };
  for (const [reason, r] of Object.entries(cases)) assert.equal(parseChoices(r), null, reason);
});

test("Free-text option has no button: it is marked free text", () => {
  const c = parseChoices([" ❯ 1. Red", "   2. Blue", "   3. Type something."]);
  assert.deepEqual(c?.options, [opt(1, "1. Red", true), opt(2, "2. Blue"), opt(3, "3. Type something.", false, true)]);
});

test("question is undefined when no row is within 3 rows above option 1", () => {
  const c = parseChoices(["Far question", "", "", "", " ❯ 1. A", "   2. B"]);
  assert.ok(c);
  assert.equal(c.question, undefined);
  assert.equal(parseChoices(["Near question", "", "", " ❯ 1. A", "   2. B"])?.question, "Near question");
});

test("a rule row is never the question", () => {
  assert.equal(parseChoices(["Real question", "──────", " ❯ 1. A", "   2. B"])?.question, "Real question");
});

test("the last of two lists on screen is used", () => {
  const c = parseChoices([" ❯ 1. Old", "   2. Older", "", "", "New question", " ❯ 1. Yes", "   2. No"]);
  assert.equal(c?.question, "New question");
  assert.deepEqual(c?.options.map((o) => o.text), ["1. Yes", "2. No"]);
});

test("two blank rows end the walk before option 1", () => {
  assert.equal(parseChoices([" ❯ 1. Yes", "", "", "   2. No"]), null);
});

test("an unnumbered row at another column is not an option", () => {
  const c = parseChoices(["Pick one", " ❯ Alpha", "   Beta", "  Gamma", " Enter to confirm · Esc to cancel"]);
  assert.equal(c, null); // the block must reach the footer: Gamma is not aligned, so Beta is the block's end
});

/** An unnumbered menu of `count` options with `❯` on option `at`. */
function menu(count: number, at: number): Choices {
  return {
    numbered: false,
    options: Array.from({ length: count }, (_, i) => opt(i + 1, `Option ${i + 1}`, i + 1 === at)),
  };
}

test("Answer an unnumbered menu: arrow presses then enter", () => {
  const rowsOfTable: [number, number, number, string[]][] = [
    [2, 1, 2, ["down", "enter"]],
    [3, 3, 1, ["up", "up", "enter"]],
    [3, 2, 2, ["enter"]],
  ];
  for (const [count, at, tapped, keys] of rowsOfTable) {
    assert.deepEqual(answerKeys(menu(count, at), tapped), keys, `${count} options, ❯ on ${at}, tapped ${tapped}`);
  }
});

test("Tap an option: a numbered list sends the number key", () => {
  const c = parseChoices(fixture("answer-permission.txt"));
  assert.ok(c);
  assert.deepEqual(answerKeys(c, 4), ["4"]);
});

const okResult: ResultFrame = { type: "result", id: "r", ok: true, data: {} };
const timedOut: ResultFrame = { type: "result", id: "r", ok: false, error: "hc_failed", detail: "timed out" };

test("Failed arrow press ends the answer", async () => {
  const sent: string[] = [];
  const last = await sendSteps(["down", "down", "enter"], async (k) => (sent.push(k), sent.length === 1 ? timedOut : okResult), () => true);
  assert.deepEqual(sent, ["down"]);
  assert.deepEqual(last, timedOut);
});

test("each step is sent only after the previous result", async () => {
  const log: string[] = [];
  let release: (() => void) | undefined;
  const first = new Promise<void>((r) => (release = r));
  const done = sendSteps(["down", "enter"], async (k) => {
    log.push(`send ${k}`);
    if (k === "down") await first;
    log.push(`result ${k}`);
    return okResult;
  }, () => true);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(log, ["send down"]); // enter waits for down's result
  release!();
  assert.deepEqual(await done, okResult);
  assert.deepEqual(log, ["send down", "result down", "send enter", "result enter"]);
});

test("a session switch stops the remaining steps", async () => {
  const sent: string[] = [];
  let current = true;
  const last = await sendSteps(["down", "down", "enter"], async (k) => {
    sent.push(k);
    current = false; // another session is opened while the first step is in flight
    return okResult;
  }, () => current);
  assert.deepEqual(sent, ["down"]);
  assert.deepEqual(last, okResult);
});

test("nothing to send returns null", async () => {
  assert.equal(await sendSteps([], async () => okResult, () => true), null);
  assert.equal(await sendSteps(["4"], async () => okResult, () => false), null);
});
