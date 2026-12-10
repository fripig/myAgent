## 1. Full-width session panel

- [x] 1.1 On windows 900 px and wider, the dashboard layout has no 1200 px width cap, so the session panel fills the width beside the session list (`.layout` rule in worker/public/style.css; already removed in the working tree — confirm it is gone). Verify: `demo/run.sh check` passes at all widths and its 1400 px capture shows the panel reaching the window's right edge.

## 2. Automatic-mode font cap of 20 px

- [x] 2.1 Screen font size control: automatic mode fits the terminal's `cols` into the panel width between 6 and 20 px (the `fitFontSize` upper bound in worker/src/dashboard/model.ts, now 12), while the reading view still uses 12 px in automatic mode (its `readFontPx` in worker/src/dashboard/main.ts returns a literal 12 and does not use the cap). Verify: the `fitFontSize` test in worker/test/screen.test.ts covers every row of the spec's "automatic sizes" example (576/80 → 12, 768/80 → 16, 1200/80 → 20, 400/100 → 6.67, 300/200 → 6), first failing on the 768 and 1200 rows before the cap changes, then `npm test` in worker passes. [after: 1.1]
- [x] 2.2 On a wide window, automatic mode shows the terminal larger than 12 px. Verify: `demo/run.sh check` passes, and a manual look at the dashboard at 1400 px or wider with `自動` selected shows the screen font above 12 px. [after: 2.1]
