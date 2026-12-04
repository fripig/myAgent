# 啟動教學：部署你自己的一份

這個專案沒有共用的服務。每個人都 clone 一份，部署到**自己的** Cloudflare 帳號，用**自己的** Cloudflare Access 保護，agent 也只連自己的 Worker。不要把你的網址、service token 或 host token 給別人用；要給別人用，請他照這份文件部署他自己的一份。

想讓 AI agent（例如 Claude Code）代你部署，請它讀 [`agent-deploy.md`](agent-deploy.md)。

整個流程大約 20–30 分鐘：

1. 準備工具
2. 部署 Worker（這時還沒設定 Access，所以一律回 403）
3. 在 Zero Trust 建立 Access 應用程式和 service token
4. 把 Access 設定和 host token 填進 Worker，重新部署
5. 檢查保護是否生效
6. 在每台電腦安裝 agent
7. 用瀏覽器打開

> **順序很重要**：第 5 步沒通過前，不要在任何電腦啟動 agent。安裝腳本也會自己再檢查一次，沒通過就不會啟動。

## 1. 準備工具

**部署用的電腦**（任一台）：

- Node 26 以上。
- 一個 Cloudflare 帳號，而且已啟用 Zero Trust（第一次進 Zero Trust 時會請你選 team 名稱和方案）。
- `wrangler` 已登入：`cd worker && npm install && npx wrangler login`，再用 `npx wrangler whoami` 確認帳號。

**每台要被遠端操作的 Mac**：

- macOS（agent 用 launchd 常駐，目前只支援 macOS）。
- Node 26 以上（agent 直接跑 TypeScript，沒有其他相依套件）。
- [Herdr](https://herdr.dev)（`herdr-core`，預設路徑 `~/.local/bin/herdr-core`），版本要支援 `hc connect` 的 framed attach（0.1.21 以上）。Claude Code 要在 Herdr 的終端機裡執行，網頁才看得到。
  - 桌面版：[herdr.dev/download](https://herdr.dev/download/)
  - herdr-core：[herdr.dev/core](https://herdr.dev/core/)
- 選用：`gh` 或 `glab` 已登入，網頁上的「Issues」才能列出指派給你的 issue。

## 2. 部署 Worker

```sh
git clone <這個 repo> claude-session-remote
cd claude-session-remote/worker
npm install
cp wrangler.example.jsonc wrangler.jsonc
```

`wrangler.jsonc` 是你個人的設定檔，已列入 `.gitignore`，不會被 commit。這時先不用改內容：

- `ACCESS_TEAM_DOMAIN` 和 `ACCESS_AUD` 留空，Worker 會對所有請求回 403（fail closed），所以先部署是安全的。
- 如果 `wrangler whoami` 列出不只一個帳號，把 `account_id` 那行取消註解，填入你要用的帳號 ID（或改設環境變數 `CLOUDFLARE_ACCOUNT_ID`）。
- 想換 Worker 名稱，可以改 `name`。網址會跟著變成 `<name>.<你的子網域>.workers.dev`。

```sh
npm run deploy
```

記下輸出裡的 Worker 網址，例如 `claude-session-remote.<你的子網域>.workers.dev`，下面用 `<worker>` 表示。

## 3. 建立 Access

在 Cloudflare dashboard 進入 **Zero Trust → Access**：

1. **Service token**（Access → Service credentials → Service Tokens → Create）
   - 名稱例如 `claude-session-remote-agents`，期限選一年。
   - 建立後**立刻**記下 Client ID 和 Client Secret。Secret 只會顯示這一次。
2. **應用程式**（Access → Applications → Add an application → Self-hosted）
   - Domain 填 `<worker>`（整個網域，不要填路徑）。
   - 加兩條 policy：
     - `owner`：Action = **Allow**，Include → Emails = 你自己的 email。這條給瀏覽器登入用；登入方式用預設的 One-time PIN 即可。
     - `host-agents`：Action = **Service Auth**，Include → Service Token = 上一步建立的那組。這條給 agent 用。
   - 存檔後，到應用程式的 Overview 記下 **Application Audience (AUD) Tag**。
3. 記下你的 team domain：`<team>.cloudflareaccess.com`，在 Zero Trust 的 Settings 裡可以看到。

## 4. 設定 Worker

1. 編輯 `worker/wrangler.jsonc`，把 `vars` 填上：

   ```jsonc
   "vars": {
     "ACCESS_TEAM_DOMAIN": "<team>.cloudflareaccess.com",
     "ACCESS_AUD": "<上一步的 AUD tag>"
   }
   ```

2. 幫每台電腦取一個主機 ID（小寫英數與 `-`，1–32 字，例如 `macbook`、`studio`），各產生一組 token：

   ```sh
   openssl rand -hex 32   # 每台各跑一次
   ```

   把它們寫成一個 secret。這組 JSON 之後裝 agent 時會用到，請存在你的密碼管理器裡：

   ```sh
   printf '{"macbook":"<token1>","studio":"<token2>"}' | npx wrangler secret put AGENT_TOKENS
   ```

   之後要新增電腦，就用完整的新 JSON 再 `secret put` 一次。

3. 重新部署：`npm run deploy`。

## 5. 檢查保護

三個都要符合，才能進行下一步：

```sh
W=https://<worker>
WS=(-H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==')

# 不帶憑證：302，轉到 <team>.cloudflareaccess.com 的登入頁
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' "$W/ws"

# 只帶 service token 開網頁：403（service token 沒有 email，不能開網頁）
curl -s -o /dev/null -w '%{http_code}\n' -H 'CF-Access-Client-Id: <id>' -H 'CF-Access-Client-Secret: <secret>' "$W/"

# service token＋錯的 bearer 連 /agent：401
curl -s -o /dev/null -w '%{http_code}\n' -H 'CF-Access-Client-Id: <id>' -H 'CF-Access-Client-Secret: <secret>' \
  "${WS[@]}" -H 'Authorization: Bearer wrong' "$W/agent"
```

- 第一個不是 302：Access 應用程式的網域沒有涵蓋 `<worker>`。
- 第三個是 403：`ACCESS_TEAM_DOMAIN` 或 `ACCESS_AUD` 填錯，或是 service token 沒加進 `host-agents` policy。

## 6. 在每台電腦安裝 agent

在那台電腦上 clone 同一個 repo（只需要 `agent/` 和 `shared/`，不用 `npm install`），然後執行：

```sh
agent/scripts/install.sh
```

腳本會問四個值。兩個 secret 的輸入不會顯示在畫面上：

| 問題 | 填什麼 |
| --- | --- |
| Hub URL | `wss://<worker>/agent` |
| host token | 這台電腦在 `AGENT_TOKENS` 裡的那組 token |
| Client ID／Client Secret | 第 3 步的 service token |

腳本會依序：

1. 確認 Node 26 以上和 `herdr-core` 存在。
2. 把設定寫進 `~/.config/claude-session-remote/agent.json`（權限 600，agent 會拒絕權限更寬的設定檔）。
3. 做第 5 步的第一和第三項檢查，任何一項沒過就停下，不會啟動 agent。
4. 產生 `~/Library/LaunchAgents/com.myagent.claude-session-remote.plist`，用 launchd 常駐（開機登入後自動啟動、掛掉會重啟）。
5. 等 log 出現 `connected to hub` 才算完成。

其他用法：

- 不想互動輸入：先設環境變數 `CSR_HUB_URL`、`CSR_HOST_TOKEN`、`CSR_ACCESS_CLIENT_ID`、`CSR_ACCESS_CLIENT_SECRET` 再執行。不要把 secret 寫在指令參數裡。
- Node 或 Herdr 不在預設位置：設定 `CSR_NODE=/絕對路徑/node`、`CSR_HC=/路徑/herdr-core`。launchd 不會讀 shell 的 PATH，所以 Node 一定要是絕對路徑。
- Node 路徑含版本號（例如 nvm 的 `~/.nvm/versions/node/v26.x.y/bin/node`）時，升級 Node 後要再跑一次腳本。
- 改 hub 網址或憑證：`agent/scripts/install.sh --reconfigure`。
- 日誌：`~/Library/Logs/claude-session-remote.log`。

## 7. 打開網頁

用瀏覽器（手機也行）開 `https://<worker>`，用第 3 步 `owner` policy 裡的 email 登入。每台已安裝 agent 的電腦都會出現在列表上。

## 更新

```sh
git pull
cd worker && npm install && npm run deploy   # Worker 和網頁
agent/scripts/install.sh                     # 每台電腦：沿用設定，重新載入 agent
```

`wrangler.jsonc` 不在 git 裡，`git pull` 不會動到它。如果 `wrangler.example.jsonc` 有新增設定（例如新的 binding 或 migration），要自己把變更合併進你的 `wrangler.jsonc`。可以用 `diff wrangler.example.jsonc wrangler.jsonc` 比對。

## 本機開發

- `worker/.dev.vars`（已列入 gitignore）可以設定：
  - `DEV_SKIP_ACCESS=1`：只在 `wrangler dev` 下略過 Access 檢查；
  - 本機用的 `AGENT_TOKENS`。
- 本機 agent 連 `wrangler dev` 時，`hubUrl` 可以用 `ws://127.0.0.1:8787/agent`，這時不需要 service token：

  ```sh
  cd agent && node src/main.ts /path/to/dev-agent.json
  ```

- 測試讀的是 `wrangler.example.jsonc`，不需要你的個人設定。測試一定會檢查 Access，`vitest.config.ts` 會把 `DEV_SKIP_ACCESS` 清空。

```sh
cd worker && npm run typecheck && npm test   # Worker（vitest）＋網頁邏輯
cd agent && npm test                         # host agent（node --test）
demo/run.sh check                            # 網頁在手機與桌面寬度的實際畫面（假資料）
```

改了網頁之後，用 [`demo/`](../demo/README.md) 的假資料環境在真的 Chrome 裡檢查畫面；README 的截圖也是用它產生的。

## 回復與停用

- **立刻停止所有遠端操作**（擇一）：
  - 在每台電腦執行 `agent/scripts/install.sh --uninstall`；
  - 在 Zero Trust 撤銷 service token，所有 agent 都會連不上；
  - 把 `AGENT_TOKENS` 換成新值，舊 token 會被拒絕。
- **回到前一版 Worker**：`cd worker && npx wrangler rollback`，或在 dashboard 的 Deployments 選前一版。
- **service token 到期前**（建立時選的期限）：在 Zero Trust 建一組新的，在每台電腦跑 `agent/scripts/install.sh --reconfigure`，再把 `host-agents` policy 換成新 token，最後刪掉舊的。
- **完全移除**：
  1. 每台電腦執行 `agent/scripts/install.sh --uninstall`，再刪除 `~/.config/claude-session-remote/`；
  2. `cd worker && npx wrangler delete`；
  3. 刪除 Access 應用程式與 service token。
