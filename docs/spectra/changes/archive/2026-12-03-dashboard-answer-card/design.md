## Context

The session panel today shows the live screen (xterm.js, fed by `term` frames, from `term-xterm-stream`), six key buttons (↑ ↓ Tab Enter Esc End), a prompt box and an Interrupt button. Claude Code asks for approval and asks questions with a numbered list on the screen, for example (from agent/test/fixtures/hc-read-sample.txt):

```
 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and always allow access to /tmp/csr-test from this project
   3. Yes, and switch to auto mode · auto mode handles these prompts for you
   4. No

 Esc to cancel · Tab to amend
```

The agent already forwards `status: "blocked"`, `statusKind` (e.g. `permission`) and `statusMsg` (e.g. `approve Bash: mkdir -p sub2`), and already accepts keys `1`–`9` (`ALLOWED_KEYS` in shared/protocol.ts). The page buttons for `1`–`9` were removed by `dashboard-key-set` to save space, not because number keys misbehave.

The owner chose (spectra-discuss, 2026-12-03): an answer card parsed from screen text, shown only inside the session panel, falling back to the existing controls when parsing fails. Hooks-based structured prompts and an answer-from-the-list shortcut were rejected.

Claude Code never turns mouse reporting on, so tapping its screen on the phone does nothing (checked 2026-12-03: a session recorded from start through the permission prompt sent no `ESC [ ? 1000/1002/1003/1006 h`; a control program that sets `1000;1006` was seen by both a live and a late attach, so herdr forwards these modes). Clicking an option in herdr-app works because herdr-app itself turns the click into keys. After that finding the owner kept the card rather than tapping option rows on the emulator (rows of a 200-column screen scaled to a phone are too short to hit reliably), and asked for menus without numbers to be supported as well.

Claude Code also shows menus without numbers, for example the folder-trust question on a new working directory (captured 2026-12-03):

```
 Security guide
 ❯ No, exit
   Yes, I trust this folder
 Enter to confirm · Esc to cancel
```

## Goals / Non-Goals

**Goals:**

- One tap answers a single-choice approval or question from the phone.
- The question and every option are readable at normal text size.
- Any screen the parser does not recognise leaves the panel exactly as it is today.

**Non-Goals:**

- Answering from the session list without opening the panel (would need a `read` per waiting session and hides the context).
- Claude Code hooks or any change to the computers' Claude Code settings.
- Multi-select questions (checkbox lists): no card; the key buttons still work.
- Tapping option rows on the emulator itself (as herdr-app does): rejected by the owner in favour of the card.
- A separate free-text box in the card: the existing prompt box already sends text.
- Agent, hub or protocol changes.

## Decisions

### Parse choices from the emulator's visible rows in the page

The page reads the emulator's visible rows (not scrollback) as plain text and parses them with a pure function in worker/src/dashboard/model.ts. Alternatives: a `read` command per change of screen (extra round trips, and `term-xterm-stream` stopped re-reading), or parsing in the agent (needs a protocol change and a deploy to both computers). Parsing in the page keeps the change to one Worker deploy and makes the parser unit-testable from text fixtures.

### Choice list recognition rules

`parseChoices(rows: string[]): Choices | null`, where rows are the visible rows with trailing spaces removed:

1. Option line pattern: optional leading spaces, an optional `❯` followed by spaces, a digit `1`–`9`, `.`, one or more spaces, then non-empty text.
2. Search upward from the last row for the last option row; from it, walk upward until option `1`, collecting option rows and skipping rows that are not option rows (option descriptions in AskUserQuestion). Rows made only of `─`, `╌` and spaces are skipped like other non-option rows, because AskUserQuestion puts its last option (`5. Chat about this`) below a rule (captured 2026-12-03, worker/test/fixtures/answer-question.txt). The walk stops at two consecutive blank rows.
3. The list is accepted only when its numbers are exactly `1..n` with `2 ≤ n ≤ 9`, and exactly one option line carries `❯`.
4. The list is rejected (returns `null`) when any option text starts with `[ ]`, `[x]`, `[X]` or `[✓]` (multi-select). Other checkbox glyphs are added only if task 1 finds them.
5. An option whose text starts with `Type something` is kept in the result with `freeText: true`; the card does not show a button for it.
6. Question: the nearest row above option `1` that is not blank and not made only of `─`, `╌` and spaces, trimmed; `undefined` when there is none at most 3 rows above option `1`.
7. Option text is trimmed and shown in full on the button (wrapping), with the leading `n. ` kept.

8. Unnumbered menu, tried only when no numbered list is found (a numbered list that is found and rejected as multi-select ends the parse with no card): a row containing `Enter to confirm` (the footer) and, above it with at most 2 blank rows between, a block of option rows. The `❯` row is an option; its text column is the column of the first character after `❯` and its spaces. The block is the `❯` row plus the rows directly above and below it, with no blank row between, whose first non-space character is at that same column. It is accepted when it holds 2 to 9 rows, exactly one `❯` row, and its last row is the last non-blank row above the footer; options are numbered 1 to n from the top only for the card's use, and the question is found as in rule 6 above the first option. A row like `Security guide` that starts at another column is not an option.

These rules are written against the four samples captured 2026-12-03 in worker/test/fixtures/: the permission prompt, the folder-trust menu, a single-select AskUserQuestion (options with indented descriptions, `4. Type something.`, a rule, then `5. Chat about this`) and a multi-select AskUserQuestion (options `1. [ ] Cheese` …).

### Answer an option with its number key

Tapping option `n` sends `{ action: "key", target, key: "<n>" }`. Alternative: `↓`/`↑` presses to the option then `enter` — several commands, and wrong if the cursor moved between parse and tap. Checked 2026-12-03 with `hc keys`: `1` in the permission prompt ran the command at once, and `2` in a single-select AskUserQuestion answered `Blue` at once; no `enter` is needed.

### Answer an unnumbered menu with arrow keys

For a menu without numbers, tapping option `k` while `❯` is on option `s` sends `|k − s|` presses of `down` (when `k > s`) or `up` (when `k < s`), one `key` command after another, each waiting for its `result`, then `enter`. The first failed command stops the sequence and its error shows as for any key action; nothing further is sent. Number keys are not used here because these menus do not show numbers. The feedback line shows `送出中…` for the whole sequence and the answer label after `enter` succeeds.

### When the card is shown and re-evaluated

The card is shown when all hold: a session is selected, its row's `status` is `blocked`, and `parseChoices` returns a list with at least one non-free-text option. It is re-evaluated after each `term` frame has been written (the existing write-done callback) and on each render of the panel. While an answer command has no result, the card's buttons are disabled to stop a double answer; the card hides as soon as the status leaves `blocked` or the parse returns `null`.

## Implementation Contract

- **Behavior**: while the selected session is `blocked` and its visible screen holds a recognisable list, the panel shows, above the live screen, a card with the question (or the row's `statusMsg` when no question line is found) and one button per non-free-text option labelled with its full text (`4. No`). Tapping sends `key` `"4"` to that session's host and target through the existing `act` path.
- **Data shape**: `Choices = { numbered: boolean; question?: string; options: { n: number; text: string; selected: boolean; freeText: boolean }[] }`; for an unnumbered menu `n` is the position from the top and the button label is `text` without a number.
- **Unnumbered answer**: the arrow presses and `enter` described in "Answer an unnumbered menu with arrow keys".
- **Feedback**: `送出中…`, then `已送出 <n>. <text>` with `<text>` cut to 30 characters plus `…` when longer; errors as for any key action.
- **Failure mode**: parse failure, multi-select, offline host, or non-`blocked` status → no card (offline: card buttons disabled like the key buttons if a card is already up).
- **Acceptance**: unit tests in worker/test/answer.test.ts over text fixtures (permission prompt, folder-trust menu, AskUserQuestion, multi-select, no list, two lists on screen, cursor missing) and for the arrow-key plan of an unnumbered answer; owner phone check of one approval and one question.
- **In scope**: worker dashboard code, page markup and styles, worker tests and fixtures.
- **Out of scope**: agent, hub, shared/protocol.ts, the six key buttons, the prompt box, the session list.

## Risks / Trade-offs

- [Claude Code changes its prompt layout] → parse returns `null` and the panel falls back to today's controls; fixtures pin the known layouts.
- [Stale card: the screen changes between parse and tap] → the number key is position-independent; the card is re-parsed after every frame. Arrow-key answers depend on the `❯` position at parse time; the buttons are disabled while the sequence runs, and a wrong landing is visible on the live screen before anything else is sent.
- [Unnumbered rule matches ordinary output] → it needs the `Enter to confirm` footer, a `❯` row, and aligned rows; no footer means no card.
- [A numbered list in ordinary output while `blocked` is a free-text wait] → the `❯` cursor requirement and the `blocked` status filter it out; at worst a wrong-looking card appears and the owner uses the keys.

## Migration Plan

Worker redeploy only (`npm run deploy` in `worker/`). Rollback: redeploy the previous Worker version. No agent restart.

## Open Questions

(none: both were answered by task 1.2 on 2026-12-03)
