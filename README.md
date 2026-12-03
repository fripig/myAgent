# claude-session-remote

用一個網頁（手機也能用）查看並操作多台電腦上、在 Herdr（herdr-core）裡執行的 Claude Code session：哪個在等授權、看即時畫面、按鍵回答、送 prompt、點選與捲動、中斷。

```
手機/瀏覽器 ──HTTPS/WSS──▶ Cloudflare Access ──▶ Worker ＋ Hub Durable Object
                                                        ▲
             每台電腦的 host agent（只往外連）──WSS────────┘
             agent 透過 `hc` 操作本機的 Herdr 終端機
```

- `worker/`：Cloudflare Worker、Hub Durable Object、網頁（`public/`、`src/dashboard/`）。
- `agent/`：host agent（Node 26 直接跑 TypeScript，沒有 runtime 相依套件）。
- `shared/protocol.ts`：兩邊共用的訊息格式與限制。
- 規格與設計：`docs/spectra/changes/claude-session-remote/`。

網頁的 session 列表可以切換分組（Workspace／主機／狀態，預設 Workspace，即 Herdr 名稱「 / 」前那段），排序（名稱／狀態／Turn），並用文字搜尋、狀態、主機、「隱藏閒置」過濾。點組標題可以收合或展開該組（收合時標題仍顯示數量與 working、blocked 各幾個），也可以「全部收合／全部展開」；有搜尋文字時所有組暫時展開。分組、排序、篩選與收合狀態記在各瀏覽器的 localStorage（搜尋文字不記）。「需要輸入」區塊不受篩選影響。

打開一個 session 時，畫面是網頁裡的 xterm.js 終端機，顯示 agent 從 herdr-core 轉送過來的原始輸出，所以顏色、粗體、游標位置和全螢幕程式都和電腦上一樣，也可以往上捲看最近 160 行歷史（最多保留 1000 行）：

- **尺寸固定跟電腦一致**：agent 用 `hc get` 讀到的寬高去 attach，所以從手機看不會把電腦上的終端機縮小。網頁會把字縮小到符合面板寬度，最小 6 px，再寬就左右捲動。電腦上的視窗改變大小時，網頁會跟著改。
- **鍵盤**：網頁上的終端機不接受打字，輸入一律走按鍵按鈕和 prompt 框。
- **滑鼠**：程式有開啟滑鼠回報時（例如支援滑鼠的 TUI），點擊、觸控點一下、滾輪、上下滑動都會送進程式；沒開時，滾輪和滑動只捲動網頁上的歷史，不會送出任何東西。
- 右上角 ↻ 會重新連接畫面串流，從完整畫面重新開始。

session 面板的「Issues」按鈕列出該 session 所在 git repo 裡指派給你的 open issue（`origin` 在 github.com 用 `gh`，其他用 `glab`），依 repo 根目錄 `CLAUDE.md`（或 `.claude/CLAUDE.md`）的「## Issue 狀態」清單分組，沒有這段就用預設的 `進行中`／`檢驗中`／`測試站待檢驗`／`正式站待檢驗`／`已上線待檢驗`／`可處理`／`討論中`／`已完成`，最後一項預設收起。點票號開 issue 頁；`↪` 列出同一台電腦、同一個 repo 裡名稱或路徑提到這張票（`#12`、`gl-12-`、`issue 12`…）的 session，點了切過去；`▶` 開一個叫 `#<id> <標題>` 的新 session，第一句固定是請 Claude 讀這張 issue 和留言、摘要後停下。主機上要裝好並登入 `gh` 或 `glab`。

## 安全模型

- **整個 Worker 網址都在一個 Cloudflare Access 應用程式後面**，有兩條規則：
  - `owner`：只允許擁有者的 email 登入，給瀏覽器用；
  - `host-agents`：一組 service token，給兩台電腦的 agent 用。
- **Worker 本身也會驗 Access JWT**（team domain 的金鑰、應用程式 AUD、有效期）：
  - 除了 `/agent` 以外的路徑（網頁、`/ws`），JWT 必須帶 `email`。所以光拿 service token 打不開網頁，也不能操作另一台電腦的 session。
  - `/agent` 另外要 `Authorization: Bearer <token>`，比對 secret `AGENT_TOKENS`（每台主機一組）。比對到哪一組，就決定連線的主機身分，agent 無法冒充別台主機。
- **電腦不開放任何對外連入的 port**。agent 只往外連 Worker，而且只接受這些動作：
  - `list`、`read`、`send`、`key`、`interrupt`、`watch`、`unwatch`、`mouse`、`create`、`close`、`issues`；
  - 只會執行 `hc` 的 `ls`、`events`、`get`、`read`、`send`、`keys`、`interrupt`、`run`、`kill`、`rm`、`connect`。`connect` 只用來呼叫 `hello` 和 `terminal.attach`，替畫面串流開一條連線；
  - 只能對 `claude-code` 而且還活著的終端機操作；
  - 按鍵限定 1–9、enter、esc、up、down、tab、end；網頁只提供 ↑ ↓ Tab Enter Esc End 六個按鈕，1–9 不在網頁上。
  - **滑鼠（`mouse`）**：網頁只送「哪種動作、哪個鍵、第幾欄第幾列」，agent 自己組出滑鼠的 escape sequence。只有在這個網頁正在看這個 session、程式自己開了滑鼠回報、位置在畫面內時才會送，不接受網頁傳來的任何原始位元組。
- **新建 session（`create`）**：網頁只指定同一台電腦上一個現有的 Claude Code session，新 session 開在它的資料夾、同一個 Herdr 桌面版 space。agent 固定執行 `/bin/zsh -lc 'exec claude "$@"' csr [-n 名稱]`，名稱最多 64 字、單獨一個參數。網頁不能指定路徑、程式或參數。每台電腦的 Claude Code session 達 40 個就拒絕（`session_limit`）。用 login shell 是為了拿到平常的 `PATH`，所以會讀你的 zsh 設定檔，和桌面版分頁一樣。
  - 帶 issue 編號（1–999999 的整數）時，agent 在名稱後面多加一個參數當第一句 prompt，內容固定，只有編號和 `gh`／`glab` 會變；網頁不能指定 prompt 文字。
- **列出 issue（`issues`）**：只對活著的 Claude Code session 的資料夾執行。除了 `hc`，agent 只會啟動 `/bin/zsh -lc 'exec "$@"' csr` 加上這幾組固定指令：`git rev-parse --show-toplevel`、`git remote get-url origin`、`gh issue list --assignee @me …`、`glab issue list --assignee=@me …`，每次最多 12 秒、輸出最多 1 MiB。只讀 repo 根目錄的 `CLAUDE.md` 解析狀態清單，不回傳檔案內容。不會改 issue。
- **關閉 session（`close`）**：對 Claude Code session 執行 `hc kill` 再 `hc rm`，會結束**整個 Herdr 分頁**（包括外層 shell）。網頁要連按兩次「關閉」。對話之後仍可在該資料夾用 `claude --resume` 接回。
- **沒有一般 shell**。

### 風險

- **能通過 Access 的人可以在電腦上啟動新的 Claude 程序，也能關掉任何 Claude Code 分頁。** 新 session 不帶自動允許模式，用工具時仍會詢問授權。
- **以 `bypassPermissions`（或其他自動允許模式）執行的 session，可以完全透過 prompt 操控。** 能通過 Access 的人送出的 prompt，可能讓 Claude 在那台電腦上直接執行指令，不會跳出授權詢問。不想被遠端驅動的 session，不要用這類模式啟動。
- **能通過 Access 的人可以看到你在這些 repo 被指派的 issue 標題**，因為 agent 用主機上 `gh`／`glab` 的登入身分讀取。
- **service token 放在兩台電腦的 `~/.config/claude-session-remote/`**，權限是 600。拿到它的人只能連 `/agent`，而且還需要該主機的 bearer token。
- **service token 一年後到期**（目前那組到 2027-12-02）。到期前要在 Zero Trust 輪替，並更新兩台電腦的設定檔。

## 設定步驟

前提：Cloudflare 帳號已啟用 Zero Trust，`wrangler` 已登入，Node 26 以上。

1. **部署 Worker**

   ```sh
   cd worker && npm install && npm run deploy
   ```

   在 `ACCESS_TEAM_DOMAIN` 和 `ACCESS_AUD` 還是空的時候，Worker 對所有請求都回 403（fail closed），所以先部署是安全的。

2. **建立 Access**（Zero Trust → Access）：
   - service token：名稱例如 `claude-session-remote-agents`，期限一年。
   - Self-hosted 應用程式，網域填 Worker 網址（例如 `claude-session-remote.<子網域>.workers.dev`），兩條規則：
     - `owner`：Allow，Include email = 擁有者 email；
     - `host-agents`：Service Auth，Include service token = 上面那組。
   - 記下 team domain（`<team>.cloudflareaccess.com`）和應用程式的 AUD。
3. **設定 Worker**：
   - 把 team domain 和 AUD 填進 `worker/wrangler.jsonc` 的 `vars`；
   - 每台主機各產生一組 token（`openssl rand -hex 32`），用下面的指令寫入 secret；
   - 重新部署：`npm run deploy`。

   ```sh
   printf '{"macbook":"<token>","macmini":"<token>"}' | npx wrangler secret put AGENT_TOKENS
   ```

4. **檢查**（要先通過這一步，才能在任何電腦上啟動 agent）：

   ```sh
   # 不帶憑證：302 轉到 Access 登入頁
   curl -s -o /dev/null -w '%{http_code}\n' https://<worker>/ws
   # 只帶 service token 開網頁：403
   curl -s -o /dev/null -w '%{http_code}\n' -H 'CF-Access-Client-Id: …' -H 'CF-Access-Client-Secret: …' https://<worker>/
   # service token＋錯的 bearer 連 /agent：401
   curl -s -o /dev/null -w '%{http_code}\n' -H 'CF-Access-Client-Id: …' -H 'CF-Access-Client-Secret: …' \
     -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
     -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H 'Authorization: Bearer wrong' https://<worker>/agent
   ```

5. **每台電腦的 agent 設定**：
   - 在 `~/.config/claude-session-remote/agent.json` 寫入下面的內容，權限 600。agent 會拒絕權限更寬的設定檔。

     ```json
     { "hubUrl": "wss://<worker>/agent", "token": "<這台主機的 token>",
       "accessClientId": "<…>.access", "accessClientSecret": "<…>" }
     ```

   - Herdr 的 `hc` 預設路徑是 `~/.local/bin/herdr-core`。
   - 用 launchd 常駐（KeepAlive）。範本是 `agent/launchd/com.myagent.claude-session-remote.plist.template`，填入 node 路徑、`agent/` 目錄與家目錄後載入：

     ```sh
     L=com.myagent.claude-session-remote; P=~/Library/LaunchAgents/$L.plist
     sed -e "s#__NODE__#$HOME/.vite-plus/bin/node#" -e "s#__AGENT_DIR__#<repo>/agent#" -e "s#__HOME__#$HOME#g" \
       agent/launchd/$L.plist.template > $P
     plutil -lint $P && launchctl bootstrap gui/$(id -u) $P
     launchctl print gui/$(id -u)/$L | grep 'state ='   # 應為 running
     ```

     `__NODE__` 要填 Node 26 以上的絕對路徑，因為 launchd 不會讀 shell 的 PATH。日誌在 `~/Library/Logs/claude-session-remote.log`。

     macmini 用 nvm 安裝的 Node 26，`__NODE__` 填 `~/.nvm/versions/node/v26.14.0/bin/node`。這個路徑含版本號，升級 Node 後要重新產生 plist，並用 `launchctl bootout` 加 `bootstrap` 重新載入。

## 本機開發

- `worker/.dev.vars`（已列入 gitignore，不會上傳）可以設定：
  - `DEV_SKIP_ACCESS=1`：只在 `wrangler dev` 下略過 Access 檢查；
  - 本機用的 `AGENT_TOKENS`。
- 測試一定會檢查 Access，`vitest.config.ts` 會把 `DEV_SKIP_ACCESS` 清空。

```sh
cd worker && npm run typecheck && npm test   # Worker（vitest）＋網頁邏輯
cd agent && npm test                         # host agent（node --test）
```

## 回復與停用

- **立刻停止所有遠端操作**（擇一）：
  - 在每台電腦執行 `launchctl bootout gui/$(id -u)/com.myagent.claude-session-remote`；
  - 在 Zero Trust 撤銷 service token，agent 會連不上；
  - 把 `AGENT_TOKENS` 換成新值，舊 token 會被拒絕。
- **回到前一版 Worker**：`cd worker && npx wrangler rollback`，或在 dashboard 的 Deployments 選擇前一版。
- **完全移除**：
  1. 先停掉兩台電腦的 agent，刪除 `~/.config/claude-session-remote/`；
  2. 執行 `npx wrangler delete claude-session-remote`；
  3. 刪除 Access 應用程式與 service token。
