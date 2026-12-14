## 1. Report convention

- [x] 1.1 Write `skills/csr-report/SKILL.md` delivering the Report block convention, the Posting routed by content rule (Routing rule is conservative: any number stated as a finding, or doubt, means `review`), and the Issue comment format quoted verbatim, including the "full comment body" example. Add an install step (link or copy into `~/.claude/skills/`) to `docs/setup.md`. Verify by content review against specs/session-report/spec.md: every field, the routing table, and the comment example appear unchanged.

## 2. Protocol

- [x] 2.1 Add `SessionReport`, `Terminal.report`, `Terminal.reportInvalid`, the `post-report` action, the error codes `report_changed`, `no_issue`, `post_failed`, and the report bounds in `LIMITS` to `shared/protocol.ts`, as listed in design "Implementation Contract". Verify with `npm test` in agent/ and worker/ (types compile; existing tests pass).

## 3. Host agent

- [x] 3.1 [after: 2.1] Implement Session report in snapshots as design "Report read from the transcript beside the recap": make the transcript scan in `agent/src/recap.ts` run a list of line parsers and expose recap and report through `readAll()` (one scan for both), add `agent/src/report.ts` that finds the last assistant line with a `csr-report` fence, validates and bounds the block, and sets `report` (id per "Report id is the transcript line uuid") or `reportInvalid`. Verify with a new `agent/test/report.test.ts` covering every row of the "block checks" example and the three scenarios, and with `agent/test/recap.test.ts` still passing.
- [x] 3.2 [after: 3.1] Put `report` / `reportInvalid` on Claude Code terminals in snapshots in `agent/src/agent.ts`, kept across `status` merges and making the next periodic snapshot differ when they change. Verify with a test in `agent/test/connection.test.ts` mirroring the recap snapshot scenarios.
- [x] 3.3 [after: 2.1] Implement the comment body builder for Issue comment format (Comment format defined once in the spec, implemented twice), with the `<!-- csr-report <id> -->` first line. Verify with a test whose expected output is the spec's "full comment body" example plus the marker line, and the "Empty sections are left out" scenario.
- [x] 3.4 [after: 3.2, 3.3] Implement Post a session report to its issue: `post-report` with `report_changed` / `no_issue` checks, the fixed `gh issue comment <issue> --body <body>` / `glab issue note <issue> --message <body>` argv (The agent builds the comment body; the browser sends only the id), single-flight per id, and Posted ids recorded in a local file (`~/.config/claude-session-remote/posted-reports.json`, latest 500, in-memory fallback when unwritable). Verify with tests for the four scenarios of that requirement and a concurrent-same-id case asserting one tool run.
- [x] 3.5 [after: 3.4] Update Action allowlist and Target restricted to live local Claude Code terminals in `agent/src/allowlist.ts` to admit `post-report` only for allowed targets and only the two new argv shapes. Verify with `agent/test/allowlist.test.ts` cases "Post-report allowed" and "Post-report for a shell refused".

## 4. Dashboard

- [x] 4.1 [after: 2.1] Implement Session report on rows and the panel in `worker/src/dashboard/model.ts` and `worker/src/dashboard/main.ts`: posting label, clamped summary with age, full panel report with safe `postedUrl` link, `回報格式錯誤` for `reportInvalid`, all text-only. Verify with a new `worker/test/report.test.ts` (added to the `test` script) covering the posting-label table and the markup scenario.
- [x] 4.2 [after: 4.1] Implement Report inbox (`待處理回報` group below "Needs input", answered ids in `localStorage`, latest 200) and Answer a report decision (option buttons send `<question> → <option>`, recorded as answered on `ok: true`). Verify in `worker/test/report.test.ts`: inbox enter/leave scenarios and the exact `send` frame.
- [x] 4.3 [after: 4.1] Implement Post a report from the dashboard (「貼到 issue」 on panel and inbox entry, `貼出中…`, link on success, error code and detail on failure). Verify in `worker/test/report.test.ts`: the `post-report` frame and the `report_changed` scenario.
- [x] 4.4 [after: 4.3] Implement Hand off a report's issue (「接手」, host select, 目錄 field from `dir`, unposted reminder, `create` with `text` `#<issue> 接手` and `issue`). Verify in `worker/test/report.test.ts`: the three scenarios, including the exact `create` frame for another host.

## 5. Demo and end-to-end check

- [x] 5.1 [after: 3.2, 4.4] Give demo mock terminals reports in each state (posted, review, none, invalid, with decisions) in `demo/mock-agent.mjs`, and make `demo/run.sh check` assert the inbox, labels and 「接手」 render. Verify by running `demo/run.sh check` (passes) and, if the panel changed, regenerating screenshots with `--docs`.
- [x] 5.2 [after: 1.1, 3.5, 5.1] Manual end-to-end on one real issue-tied session with the skill installed (Claude writes the report; the agent only reads it): the row shows the report within one snapshot, 「貼到 issue」 posts a comment matching the format, and 「接手」 on another host starts a session that reads that comment. Record the observed outputs (comment URL, new session address) in the apply notes.
  - Apply notes (2026-12-14, test issue #4, Worker cc25c432, MacBook agent at 7ae6092, skill linked on the MacBook):
    - Report: macbook `myAgent / 3` (t6x) wrote a `csr-report` block with `post: "review"` on its own (the result held a count, 45); the panel and 待處理回報 showed 待確認 #4 within one snapshot, and the 200-character bound cut the long `git log` result with `…`.
    - 貼到 issue: posted https://github.com/fripig/myAgent/issues/4#issuecomment-7697654333; `gh api` read back the body, which matches session-report "Issue comment format" with the `<!-- csr-report 1383d295-7ae3-4160-a259-5b0ed72701da -->` line; `posted-reports.json` recorded the id; the label turned 已貼.
    - 接手: chose macbook2 (agent at 140b046), 目錄 prefilled `/Users/yungfuyen/git/sideproject/myAgent`; macbook2 started t54 (`#4 接手`). Checked on macbook2 (issue #5): `foreground.argv` carried the full read-the-issue prompt, and t54's status message reads 「issue #4 摘要完成：回報已貼，剩驗證接手與關單」, so it read the posted comment.
    - Not in this change: the dashboard showed t54's screen blank although the session had finished (cross-host new-session screen display) — tracked in #5.
