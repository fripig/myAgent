# 部署 runbook（給 AI agent 照著做）

這份文件寫給代替使用者部署本專案的 AI agent（例如 Claude Code）。

**步驟、指令和預期輸出都以 [`setup.md`](setup.md) 為準**，這份不重寫。這裡只補 agent 額外要守的東西：

- 每一步由**誰**做：agent 自己做，或交給使用者；
- 什麼情況**必須停下**回報；
- 怎麼處理 secret；
- 完成時要回報什麼。

---

## 0. 先讀這些規則

### 絕對不能做

1. **Access 檢查（setup.md 第 5 步）沒通過前，不要在任何電腦啟動 agent**，也不要執行 `agent/scripts/install.sh`。
2. **不要把 secret 印出來**，也不要寫進對話、commit、指令參數或 log。secret 包括：
   - host token（`AGENT_TOKENS` 裡的值）
   - Access service token 的 Client Secret
   - Cloudflare API token
3. **不要 commit `worker/wrangler.jsonc`**，它是使用者的個人設定（已列入 gitignore）。
4. **不要部署到別人的帳號或共用別人的 Worker。** 每個人部署自己的一份。
5. **不要改 `owner` policy 的 email**，只用使用者明確給你的那個。

### 處理 secret 的方式

- secret 只放在 shell 變數或權限 600 的檔案裡，用管線（`|`）、重新導向或環境變數傳遞。setup.md 的指令已經照這個方式寫，不要改成把值寫在參數裡。
- 需要使用者輸入 secret 時，請使用者在**自己的終端機視窗**執行指令，不要請他貼到對話裡。Claude Code 的 `! <指令>` 不能互動輸入，含 `read` 或提問的指令不要用它。
- 檢查 secret 是否存在時，只回報長度或「有／沒有」，不要顯示內容。例如 `ls -l` 看權限，不要 `cat`。

### 什麼時候停下來問使用者

- 第 1 步的任何前置條件不符合。
- `wrangler whoami` 列出多個帳號，而使用者沒說要用哪一個。
- 任何一步的實際輸出和 setup.md 寫的「預期」不同。照它的「不符合時」處理一次後仍不對，就停下回報，不要繼續換方法亂試。
- 任何會刪東西或停用服務的指令（`--uninstall`、`wrangler delete`、`wrangler rollback`、撤銷 token、換掉 `AGENT_TOKENS`）：每一步執行前都要先問。

---

## 分工

| setup.md 步驟 | 誰做 | agent 要額外注意的事 |
|---|---|---|
| [1. 準備工具](setup.md#1-準備工具) | agent | 用下面「第 1 步的檢查指令」實際確認；`wrangler login` 會開瀏覽器，請使用者執行 `! cd <repo>/worker && npx wrangler login`。問使用者登入網頁要用哪個 email。 |
| [2. 部署 Worker](setup.md#2-部署-worker) | agent | `wrangler.jsonc` 已存在就不要覆蓋（`[ -f wrangler.jsonc ] \|\| cp …`）。最後的 `403` 檢查一定要跑。 |
| [3. 建立 Access](setup.md#3-建立-access) | **使用者**（在 dashboard 操作） | 把 setup.md 第 3 節交給使用者，先把 `<worker>` 和 email 換成實際值。請使用者回報 **team domain** 和 **AUD Tag**（不是秘密，可以貼）；Client ID 和 Secret **不要貼到對話裡**。也提醒使用者做第 3 節的第 4 項（替 `owner` 開 MFA），並確認 `host-agents` 沒有設 MFA。 |
| [4. 設定 Worker](setup.md#4-設定-worker) | agent | 先問每台 Mac 的主機 ID。已經有 `AGENT_TOKENS` 時不要重新產生，改走「[新增一台電腦](setup.md#新增一台電腦)」。完成後告訴使用者把 `agent-tokens.json` 存進密碼管理器。 |
| [5. 檢查保護](setup.md#5-檢查保護) | 建 header 檔：**使用者**；跑檢查：agent | 建 `access-headers.txt` 那段請使用者在自己的終端機視窗執行（不是 `!`）。之後 agent 只用 `ls -l` 確認檔案存在、權限 600，再跑 A、B、C。**B 不是 `403` 就停下回報。** |
| [6. 安裝 agent](setup.md#6-在每台電腦安裝-agent) | 部署機：agent；其他 Mac：**使用者** | 見下面「第 6 步怎麼分工」。 |
| [7. 打開網頁](setup.md#7-打開網頁) | **使用者** | 請使用者回報看到的主機數量是否正確；少了哪台，就到那台確認 `launchctl` 和 log。 |

### 第 1 步的檢查指令

**部署用的電腦**

```sh
node --version                          # 預期 v26 以上
cd <repo>/worker && npm install
npx wrangler whoami                     # 預期列出已登入的帳號
```

**每台要被遠端操作的 Mac**

```sh
uname -s                                # 預期 Darwin；不是就停下，agent 目前只支援 launchd
node --version                          # 預期 v26 以上
command -v node                         # 記下絕對路徑
~/.local/bin/herdr-core --version       # 預期 0.1.21 以上；不在這裡就問使用者實際路徑（第 6 步用 CSR_HC）
```

選用：`gh auth status` 或 `glab auth status`。沒登入只影響網頁的「Issues」，不影響部署，告訴使用者一聲即可。

### 第 6 步怎麼分工

- **部署用的這台 Mac**：agent 用 setup.md 第 6 步「不想互動輸入」那段指令安裝，值從 `agent-tokens.json` 和 `access-headers.txt` 讀，不會顯示出來。裝好並確認 `launchctl` 和 log 之後，刪掉 `access-headers.txt`。
- **其他 Mac**：這兩個檔案只在部署機上。請使用者在那台 Mac **自己的終端機視窗**執行 `agent/scripts/install.sh`，互動輸入四個值。如果那台也有能執行指令的 agent，可以由它做第 1 步的檢查和安裝後的確認，但 secret 仍由使用者輸入。
- 腳本失敗時，照 setup.md 第 6 步的失敗對照表處理一次；還是不行就停下回報。

---

## 完成時要回報的內容

- Worker 網址 `<worker>`
- 第 5 步 A、B、C 三項的實際輸出
- 每台 Mac：主機 ID、`launchctl list` 的那一行、log 最後一行
- 確認 `~/.config/claude-session-remote/access-headers.txt` 已刪除
- 使用者還要做的事：
  - 把 `agent-tokens.json` 和 service token 存進密碼管理器
  - 記下 service token 的到期日

---

## 之後的維護

更新、新增電腦、停用、回到前一版、完全移除，都照 setup.md 的「[更新](setup.md#更新)」、「[新增一台電腦](setup.md#新增一台電腦)」、「[回復與停用](setup.md#回復與停用)」。會刪東西或停用的步驟，每一步都要先問過使用者。
