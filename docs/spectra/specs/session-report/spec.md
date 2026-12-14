# session-report Specification

## Purpose

A fixed shape for what a Claude Code session leaves behind when it finishes, gets stuck, or needs the owner's decision: a `csr-report` block in its last message, and the issue comment built from it. The issue comment is the handoff record the next session reads.

## Requirements

### Requirement: Report block convention

The repository SHALL ship a Claude Code skill at `skills/csr-report/SKILL.md` that instructs Claude, when a session finishes its task, is stuck, or needs the owner's decision, to end that final message with exactly one fenced code block whose info string is `csr-report` and whose content is one JSON object, and to write no such block in any other message. The object SHALL have: `issue` (integer 1–999999, or `null` when the session is tied to no issue), `summary` (non-empty string), `commits` (array of `{ "sha": string, "title": string }`), `verification` (array of `{ "command": string, "result": string }`), `blockers` (array of strings), `decisions` (array of `{ "question": string, "options": string[] }`) and `post` (`"posted"`, `"review"` or `"none"`), plus `url` (string) when `post` is `"posted"`. The skill SHALL be installable by linking or copying `skills/csr-report` into `~/.claude/skills/`, and `docs/setup.md` SHALL describe that step.

#### Scenario: Finished task with a report

- **WHEN** a session working on issue #12 finishes and has committed `a1b2c3d 新增登入頁`
- **THEN** its last message ends with a `csr-report` block whose `issue` is `12`, whose `commits` contains `{ "sha": "a1b2c3d", "title": "新增登入頁" }`, and whose `post` is `"posted"` or `"review"`

#### Scenario: Session without an issue

- **WHEN** a session tied to no issue finishes
- **THEN** its block has `"issue": null` and `"post": "none"`, and no issue comment is posted

---
### Requirement: Posting routed by content

When `issue` is not `null`, Claude SHALL set `post` to `"review"` and post nothing when the report contains any number, measurement or statistic stated as a finding (counts, durations, percentages, costs, test or benchmark figures other than a plain pass/fail), or when Claude is unsure whether it does; otherwise Claude SHALL post the comment described in "Issue comment format" itself with `gh issue comment` or `glab issue note`, and then write the block with `post` `"posted"` and `url` set to the comment's URL. When `issue` is `null`, `post` SHALL be `"none"`.

#### Scenario: Report with a measurement waits for review

- **WHEN** the summary says `p95 從 820 ms 降到 310 ms`
- **THEN** the block has `"post": "review"` and no comment is posted by Claude

##### Example: routing

| Report content | issue | post |
| -------------- | ----- | ---- |
| `新增登入頁，測試通過` | 12 | `posted` |
| `修正 3 個 flaky test` | 12 | `review` |
| `錯誤率從 2.1% 降到 0.3%` | 12 | `review` |
| `重構完成` | null | `none` |

---
### Requirement: Issue comment format

A report comment, whether posted by Claude or by the host agent, SHALL be Markdown made of: the heading line `### 工作回報`; the `summary`; then, each only when its array is non-empty and in this order, a `**Commits**` list with items `` `<sha>` <title> ``, a `**驗證**` list with items `` `<command>` — <result> ``, a `**卡點**` list, and a `**待決定**` list with items `<question>（選項：<option>／<option>…）`. A comment posted by the host agent SHALL additionally start with the line `<!-- csr-report <id> -->`, where `<id>` is the report id defined in host-agent "Session report in snapshots".

#### Scenario: Empty sections are left out

- **WHEN** a report has `summary` `完成`, one commit, and empty `verification`, `blockers` and `decisions`
- **THEN** the comment holds the heading, `完成`, and the `**Commits**` list only

##### Example: full comment body

- **GIVEN** `summary` `新增登入頁`, commits `[{ "sha": "a1b2c3d", "title": "新增登入頁" }]`, verification `[{ "command": "npm test", "result": "42 passed" }]`, blockers `["等 OAuth 金鑰"]`, decisions `[{ "question": "要不要加記住我？", "options": ["要", "不要"] }]`
- **WHEN** the body is built
- **THEN** it reads, line by line: `### 工作回報`, ``, `新增登入頁`, ``, `**Commits**`, `` - `a1b2c3d` 新增登入頁 ``, ``, `**驗證**`, `` - `npm test` — 42 passed ``, ``, `**卡點**`, `- 等 OAuth 金鑰`, ``, `**待決定**`, `- 要不要加記住我？（選項：要／不要）`
