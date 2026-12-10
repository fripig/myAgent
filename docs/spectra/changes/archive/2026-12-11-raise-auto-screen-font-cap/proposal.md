## Summary

Let the session panel use the whole window width on desktop and raise the automatic-mode screen font cap from 12 px to 20 px, so a wide window shows the terminal at a larger font without the owner pressing `A+`.

## Motivation

The dashboard layout was capped at 1200 px wide, which left the session panel about 770 px wide on a desktop window next to the 320–380 px session list. A larger fixed font (`A+`) made the terminal wider than the panel, so it only scrolled sideways while the panel stayed narrow. Automatic mode fits the terminal's `cols` into the panel width but never goes above 12 px, so even a wide panel shows the terminal at 12 px.

## Proposed Solution

- Remove the 1200 px `max-width` from the dashboard's `.layout` rule, so on windows of 900 px and wider the session panel takes all the width beside the session list.
- Raise the automatic-mode upper bound in the "Screen font size control" requirement from 12 px to 20 px. The fixed-size range (6–24 px), the `A−` / `A+` / `自動` steps and the `csr.screenFont` storage stay as they are.
- The reading view keeps 12 px in automatic mode, as the "Reading view" requirement already says.

## Non-Goals

- Resizing the remote tmux pane (changing `cols`) to follow the font size: it would change the terminal for every other viewer of the same session.
- Changing the reading view's font size, the fixed-size range, or the mobile (below 900 px) layout.

## Alternatives Considered

- Size the panel to the terminal's content width: the layout would jump whenever the font size changes and squeeze the session list.
- A cap of 24 px (equal to the fixed maximum): with an 80-column terminal on a typical 1400–1900 px window the panel is about 950–1450 px wide, which fits 80 columns at roughly 19–30 px (estimate, from width / (80 × 0.6)); 20 px keeps text readable without making a short terminal look oversized. The owner chose 20 px.

## Impact

- Affected specs: session-dashboard (Screen font size control)
- Affected code:
  - Modified: worker/public/style.css, worker/src/dashboard/model.ts, worker/test/screen.test.ts
  - New: none
  - Removed: none
