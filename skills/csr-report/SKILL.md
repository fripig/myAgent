---
name: csr-report
description: End-of-task work report for claude-session-remote. Use when the task you were working on is finished, when you are stuck and cannot continue without help, or when you need the owner's decision before going on — write one `csr-report` block at the end of that final message (and, when allowed, post it to the issue). Do not use for ordinary progress messages, questions mid-task, or plain Q&A.
---

# 工作回報（csr-report）

任務**完成**、**卡住**，或**需要使用者決定**才能繼續時，在那一則訊息的最後寫一個 `csr-report` 區塊。claude-session-remote 的 dashboard 會讀這個區塊，顯示在 session 列上；它也是下一個接手的 session 會讀到的 issue 留言內容。

其他訊息一律不要寫這個區塊，包括進度回報、中途提問和一般問答。一則訊息只能有一個區塊。

## 區塊格式

訊息最後放一個 info string 為 `csr-report` 的 fenced code block，內容是一個 JSON 物件：

````
```csr-report
{
  "issue": 12,
  "summary": "新增登入頁，表單驗證與錯誤訊息都完成。",
  "commits": [{ "sha": "a1b2c3d", "title": "新增登入頁" }],
  "verification": [{ "command": "npm test", "result": "passed" }],
  "blockers": [],
  "decisions": [{ "question": "要不要加記住我？", "options": ["要", "不要"] }],
  "post": "posted",
  "url": "https://github.com/owner/repo/issues/12#issuecomment-1"
}
```
````

| 欄位 | 內容 |
|---|---|
| `issue` | 這個 session 處理的 issue 編號（1–999999）；沒有對應 issue 時寫 `null` |
| `summary` | 做了什麼、目前狀態，幾句話（非空字串，最多 600 字） |
| `commits` | 這次的 commit：`sha`（7–40 位小寫十六進位）與 `title`；沒有就寫 `[]` |
| `verification` | 實際跑過的驗證：`command` 與 `result`（照實際輸出寫，沒跑就不要列） |
| `blockers` | 卡住的原因，每項一句；沒有就寫 `[]` |
| `decisions` | 需要使用者決定的事：`question` 加 2–4 個 `options`（每個是簡短的按鈕文字）；沒有就寫 `[]` |
| `post` | `"posted"`、`"review"` 或 `"none"`，見下一節 |
| `url` | 只在 `post` 為 `"posted"` 時寫：你貼出的留言網址 |

所有欄位都要有；陣列沒有內容時寫 `[]`。JSON 要能被解析，否則 dashboard 會顯示「回報格式錯誤」。

## 要不要自己貼到 issue（依內容分流）

- **`issue` 是 `null`**：`post` 寫 `"none"`，什麼都不貼。
- **回報裡有任何當成結論的數字、量測或統計**（數量、時間、百分比、費用、測試或效能數字，單純的「通過／失敗」不算），**或你不確定算不算**：`post` 寫 `"review"`，**不要自己貼**。使用者會在 dashboard 看過後按「貼到 issue」。
- **其他情況**：先依下方「留言格式」自己貼到 issue，再寫區塊，`post` 寫 `"posted"`，`url` 填留言網址。
  - GitHub：`gh issue comment <issue> --body "<留言>"`，指令會印出留言網址。
  - GitLab：`glab issue note <issue> --message "<留言>"`。

拿不定主意時一律用 `"review"`：判斷錯的代價只是使用者多按一下，不會讓沒看過的數字公開出去。

##### 分流範例

| 回報內容 | issue | post |
| -------- | ----- | ---- |
| `新增登入頁，測試通過` | 12 | `posted` |
| `修正 3 個 flaky test` | 12 | `review` |
| `錯誤率從 2.1% 降到 0.3%` | 12 | `review` |
| `重構完成` | null | `none` |

## 留言格式

自己貼留言時照這個格式（agent 代貼時也用同一個格式）：

1. 第一行 `### 工作回報`
2. 空一行，`summary`
3. 下列各段**只在陣列不是空的時候**出現，依序、段與段之間空一行：
   - `**Commits**`，每項 `` - `<sha>` <title> ``
   - `**驗證**`，每項 `` - `<command>` — <result> ``
   - `**卡點**`，每項 `- <blocker>`
   - `**待決定**`，每項 `- <question>（選項：<option>／<option>…）`

範例（commits、verification、blockers、decisions 都有內容時）：

```markdown
### 工作回報

新增登入頁

**Commits**
- `a1b2c3d` 新增登入頁

**驗證**
- `npm test` — 42 passed

**卡點**
- 等 OAuth 金鑰

**待決定**
- 要不要加記住我？（選項：要／不要）
```

這個範例的驗證結果有數字（`42 passed`），所以實際上要用 `"review"`，由使用者確認後才貼。這裡只是示範格式。
