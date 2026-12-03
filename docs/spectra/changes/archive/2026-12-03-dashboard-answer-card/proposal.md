## Why

When a Claude Code session waits for an approval or an answer, the owner on the phone has to read the numbered options off a scaled-down terminal screen (often 200 columns wide) and then walk the selection with the ↑/↓ buttons before pressing Enter. The options are already on the screen the dashboard receives, so the page can show them as large buttons and answer with one tap.

## What Changes

- The session panel shows an answer card above the live screen while the selected session's `status` is `blocked` and the bottom of its screen holds a recognisable numbered choice list (`❯ 1. Yes` … `4. No`). The card shows the question line and one button per option.
- Tapping an option sends the option's number as a `key` action (`"key": "4"`); the host agent already accepts `1`–`9`, so the agent, the hub and the wire protocol do not change.
- Menus without numbers (such as the folder-trust question, footer `Enter to confirm`) also get a card; tapping an option sends ↑/↓ presses from the `❯` position, then Enter.
- Tapping the terminal screen itself stays as it is: Claude Code never turns mouse reporting on (checked 2026-12-03), so taps there do nothing; clicking options in herdr-app works only because herdr-app turns clicks into keys itself.
- The choice list is parsed in the page from the emulator's visible rows (the xterm.js screen added by `term-xterm-stream`); no extra `read` is sent.
- When the screen holds no recognisable list (multi-select checkboxes, free-text input, an unknown layout), no card is shown and the panel works exactly as before.
- The feedback line for an answer reads `已送出 <n>. <option text>`.
- The six key buttons and the prompt box stay as they are; the prompt box remains the way to type a free-text answer.

## Non-Goals

Recorded in design.md (Goals / Non-Goals).

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `session-dashboard`: new requirement for the answer card; "Every input action shows its outcome" gains the answer label.

## Impact

- Affected specs: `session-dashboard`
- Affected code: worker/src/dashboard/model.ts, worker/src/dashboard/screen.ts, worker/src/dashboard/main.ts, worker/public/index.html, worker/public/style.css
- New files: worker/test/answer.test.ts, worker/test/fixtures/ (screen-text samples of a permission prompt, a folder-trust menu and AskUserQuestion prompts)
- Depends on: `term-xterm-stream`, archived and committed 2026-12-03 (2d0011e); it provides the emulator the card reads
- Deployment: Worker redeploy only; neither computer's agent changes
