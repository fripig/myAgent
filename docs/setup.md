# 啟動教學：部署你自己的一份

這個專案沒有共用的服務。每個人都 clone 一份，部署到**自己的** Cloudflare 帳號，用**自己的** Cloudflare Access 保護，agent 也只連自己的 Worker。不要把你的網址、service token 或 host token 給別人用；要給別人用，請他照這份文件部署他自己的一份。

想讓 AI agent（例如 Claude Code）代你部署，請它讀 [`agent-deploy.md`](agent-deploy.md)。那份只寫 agent 額外要守的規則、分工和回報內容，步驟本身仍以這份為準。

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

確認它現在一律拒絕：`curl -s -o /dev/null -w '%{http_code}\n' https://<worker>/` 應該是 `403`。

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
4. **（強烈建議）替 `owner` 開啟二階段驗證（MFA）**

   只用 One-time PIN 的話，能收你 email 的人就能登入。能登入的人可以在你的電腦上啟動 Claude、送 prompt（見 README 的「[風險](../README.md#風險)」）。所以建議再加一道第二因素：

   1. **Access controls → Access settings → Allow multi-factor authentication (MFA)**：勾選要允許的方式，例如 **Authenticator application**（TOTP，Google Authenticator 等）、**Biometrics**（Touch ID／Face ID／Passkey）、**Security key**，並設定 **Authentication duration**（例如 24 小時）。
      - 不用勾 **Apply global MFA settings by default**，那會套用到帳號裡所有 Access 應用程式。
   2. **Access controls → Policies** → 編輯 `owner` → **Multi-factor authentication (MFA)** 選 **Custom MFA settings**，選好方式和時長後存檔。
   3. 用瀏覽器打開 `https://<worker>/`，登入後依提示註冊驗證器（也可以直接開 `https://<team>.cloudflareaccess.com/AddMfaDevice`）。

   `host-agents` 不要設 MFA：service token 沒辦法做第二階段驗證。改完後如果 agent 連不上，先檢查是不是改到這條。

   官方說明：[Independent MFA](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/independent-mfa/)、[Enforce MFA](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/mfa-requirements/)。

## 4. 設定 Worker

1. 編輯 `worker/wrangler.jsonc`，把 `vars` 填上：

   ```jsonc
   "vars": {
     "ACCESS_TEAM_DOMAIN": "<team>.cloudflareaccess.com",
     "ACCESS_AUD": "<上一步的 AUD tag>"
   }
   ```

2. 幫每台電腦取一個主機 ID（小寫英數與 `-`，1–32 字，例如 `macbook`、`studio`）。下面這段替每台各產生一組 token，寫進權限 600 的檔案，再存成 Worker secret。token 不會印在畫面上，也不會留在 shell history：

   ```sh
   umask 077
   mkdir -p ~/.config/claude-session-remote
   T=~/.config/claude-session-remote/agent-tokens.json
   node -e '
     const ids = process.argv.slice(1);
     const out = Object.fromEntries(ids.map(id => [id, require("crypto").randomBytes(32).toString("hex")]));
     process.stdout.write(JSON.stringify(out));
   ' macbook studio > "$T"                 # 換成你的主機 ID
   chmod 600 "$T"
   npx wrangler secret put AGENT_TOKENS < "$T"
   ```

   `agent-tokens.json` 之後裝 agent 時會用到，也請存一份到你的密碼管理器。

   - **已經有 `AGENT_TOKENS`**：不要重新產生，否則每台電腦的舊 token 都會失效。新增電腦的方式見「[新增一台電腦](#新增一台電腦)」。

3. 重新部署：`npm run deploy`。

## 5. 檢查保護

先把 service token 存成一個權限 600 的 header 檔，讓 secret 不出現在指令參數裡。輸入 Secret 時畫面不會顯示：

```sh
umask 077; mkdir -p ~/.config/claude-session-remote
read -r -p 'Client ID: ' I; read -r -s -p 'Client Secret: ' S; echo
printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' "$I" "$S" > ~/.config/claude-session-remote/access-headers.txt
unset I S
```

然後跑三項檢查：

```sh
W=https://<worker>
H=~/.config/claude-session-remote/access-headers.txt
WS=(-H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==')

# A. 不帶憑證
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' "$W/ws"
# B. 只帶 service token 開網頁
curl -s -o /dev/null -w '%{http_code}\n' -H @"$H" "$W/"
# C. service token＋錯的 bearer 連 /agent
curl -s -o /dev/null -w '%{http_code}\n' -H @"$H" "${WS[@]}" -H 'Authorization: Bearer wrong' "$W/agent"
```

三項都要符合預期，才能進行下一步：

| 檢查 | 預期 | 不符合時 |
|---|---|---|
| A | `302 https://<team>.cloudflareaccess.com/...`（轉到登入頁） | Access 應用程式的網域沒有涵蓋 `<worker>`，檢查第 3 步的 Domain。 |
| B | `403`（service token 沒有 email，不能開網頁） | service token 能開網頁是嚴重問題，先停下，不要繼續。 |
| C | `401` | 回 `403`：`ACCESS_TEAM_DOMAIN`／`ACCESS_AUD` 填錯，或 service token 沒加進 `host-agents` policy。回 `302`：Client ID 或 Secret 錯了。 |

`access-headers.txt` 先留著。要在這台電腦用環境變數安裝 agent 時會用到（見第 6 步），裝完就刪掉。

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
5. 等 log 出現 `connected to hub` 才算完成，最後一行是 `==> done: the agent is connected. Log: ...`。

確認 agent 有在跑：

```sh
launchctl list | grep com.myagent.claude-session-remote   # 有一行，第一欄是 PID
tail -3 ~/Library/Logs/claude-session-remote.log          # 最後是 connected to hub
```

腳本失敗時：

| 訊息 | 處理 |
|---|---|
| `Node 26+ not found` | 設定 `CSR_NODE` 為絕對路徑 |
| `herdr-core not found` | 設定 `CSR_HC`，或先從 [herdr.dev/core](https://herdr.dev/core/) 安裝 Herdr |
| `expected a 302 to <team>.cloudflareaccess.com` | 回到第 3、5 步 |
| `the service token was not accepted` | Client ID／Secret 錯了，用 `--reconfigure` 重新輸入 |
| `expected 401` | 回到第 4 步，檢查 `wrangler.jsonc` 和 `AGENT_TOKENS` |
| `did not report a connection within 20 s` | 看腳本印出的 log；確認這台的主機 ID 和 token 有在 `AGENT_TOKENS` 裡 |

其他用法：

- 不想互動輸入：先設環境變數 `CSR_HUB_URL`、`CSR_HOST_TOKEN`、`CSR_ACCESS_CLIENT_ID`、`CSR_ACCESS_CLIENT_SECRET` 再執行。不要把 secret 寫在指令參數裡。在第 4、5 步那台電腦上，可以直接從那兩個檔案讀：

  ```sh
  D=~/.config/claude-session-remote
  CSR_HUB_URL=wss://<worker>/agent \
  CSR_HOST_TOKEN="$(node -p 'require(process.argv[1])[process.argv[2]]' $D/agent-tokens.json <主機ID>)" \
  CSR_ACCESS_CLIENT_ID="$(sed -n 's/^CF-Access-Client-Id: //p' $D/access-headers.txt)" \
  CSR_ACCESS_CLIENT_SECRET="$(sed -n 's/^CF-Access-Client-Secret: //p' $D/access-headers.txt)" \
    agent/scripts/install.sh
  ```
- Node 或 Herdr 不在預設位置：設定 `CSR_NODE=/絕對路徑/node`、`CSR_HC=/路徑/herdr-core`。launchd 不會讀 shell 的 PATH，所以 Node 一定要是絕對路徑。
- Node 路徑含版本號（例如 nvm 的 `~/.nvm/versions/node/v26.x.y/bin/node`）時，升級 Node 後要再跑一次腳本。
- 改 hub 網址或憑證：`agent/scripts/install.sh --reconfigure`。
- 日誌：`~/Library/Logs/claude-session-remote.log`。

### 新 session 的 PATH

上面的 `CSR_NODE` 只管 agent 自己。agent 開新 session 時，是用 login shell `zsh -lc` 啟動 `claude`，所以 session 拿到的 `PATH` 來自 **`~/.zprofile`**（另外還有 `~/.zshenv`）。**`~/.zshrc` 不會被讀到**，因為它只在互動式終端機才載入。

session 裡要用到的程式都必須在 `~/.zprofile` 的 `PATH` 上：

- `claude`。
- `node`：Claude Code 的 hook 和 plugin 常用 `node` 執行，例如 codex plugin。找不到時，session 畫面會出現 `SessionStart:startup hook failed`，訊息是 `/bin/sh: node: command not found`（exit 127）。
- `npx`、`php` 等等，看你的 hook、plugin 和 MCP server 需要什麼。

nvm、`mise activate` 這類版本管理工具，安裝時通常把自己加在 `~/.zshrc`，所以在新 session 裡會找不到。依你用的工具，在 `~/.zprofile` 加上：

- **nvm**（沒有 shims，依 nvm 的 default alias 把該版本加進 `PATH`，不載入 nvm 本身）：

  ```zsh
  if (( ! $+commands[node] )) && [[ -r $HOME/.nvm/alias/default ]]; then
    () {
      local want=${$(<$HOME/.nvm/alias/default)#v}
      local dirs=($HOME/.nvm/versions/node/v${want}(|.*)(N/nOn))
      (( $#dirs )) && path=($dirs[1]/bin $path)
    }
  fi
  ```

- **mise**（用 shims，node、php 等 mise 管的工具一次解決；`~/.zshrc` 裡原本的 `mise activate zsh` 保留不動）：

  ```zsh
  eval "$(mise activate zsh --shims)"
  ```

改完後檢查。用 `env -i` 清空環境，模擬 agent 開 session 的情況：

```sh
env -i HOME=$HOME /bin/zsh -lc 'command -v claude node'   # 兩行都要是路徑
```

這只影響之後新開的 session。已經開著的 session 在啟動時就固定了環境，要關掉重開才會套用。agent 本身不用重啟。

## 7. 打開網頁

用瀏覽器（手機也行）開 `https://<worker>`，用第 3 步 `owner` policy 裡的 email 登入。每台已安裝 agent 的電腦都會出現在列表上。

## 更新

先在每台電腦檢查 agent 要不要升級（不會改動任何東西）：

```sh
agent/scripts/check-update.sh
```

它比對三個版本：正在執行的 agent（啟動時寫在 log 裡）、磁碟上的 `agent/package.json`、GitHub 上最新的 release，最後印出要執行的指令。結束碼：`0` 已是最新、`2` 需要升級或重新載入、`1` 檢查本身失敗（例如連不到 GitHub）。版本號跟著 GitHub release 的 `vX.Y.Z` tag。

升級：

```sh
git pull
cd worker && npm install && npm run deploy   # Worker 和網頁
agent/scripts/install.sh                     # 每台電腦：沿用設定，重新載入 agent
```

`wrangler.jsonc` 不在 git 裡，`git pull` 不會動到它。如果 `wrangler.example.jsonc` 有新增設定（例如新的 binding 或 migration），要自己把變更合併進你的 `wrangler.jsonc`。可以用 `diff wrangler.example.jsonc wrangler.jsonc` 比對。

## 新 session 可選的 agent（選用）

預設「＋」只會開 Claude Code。要讓某台電腦也能開其他 agent CLI，或用不同參數開 Claude，就在**那台電腦**的 `~/.config/claude-session-remote/agent.json` 加上 `launchers` 和 `defaultLauncher`：

```json
{
  "hubUrl": "…",
  "token": "…",
  "launchers": [
    { "id": "claude", "label": "Claude Code", "argv": ["claude"] },
    { "id": "claude-opus", "label": "Claude Opus", "argv": ["claude", "--model", "opus"] },
    { "id": "codex", "label": "Codex", "argv": ["codex"] }
  ],
  "defaultLauncher": "claude"
}
```

改完重啟 agent：`launchctl kickstart -k gui/$(id -u)/com.myagent.claude-session-remote`。

- **規則**：
  - 最多 8 個。
  - `id` 只能用小寫英數和 `-`，最長 32 字。
  - `label` 是網頁上顯示的名字，最長 32 字。
  - `argv` 是要執行的程式和參數，最多 16 個。
  - 寫錯時 agent 不會啟動，log 會寫出是哪個欄位錯了。
- **網頁**：這台電腦有兩個以上選項時，「＋」表單會多一個 Agent 下拉選單，預設選 `defaultLauncher`。網頁只傳選項的 `id`，程式和參數只存在這個檔案裡。
- **Claude 的選項**（`argv` 第一個是 `claude`，或以 `/claude` 結尾的路徑）：照原本的方式啟動，額外參數放在名稱前面。狀態、「需要輸入」、回答卡片都照常。
  - 一律執行 login shell `PATH` 上的 `claude`。`argv` 第一個只用來認出這是 Claude 選項，寫成絕對路徑也不會改用那個路徑。`claude` 不在 `PATH` 上時，要先把它加進 `~/.zprofile` 的 `PATH`（見「[新 session 的 PATH](#新-session-的-path)」）。
  - **用另一個帳號開**：加上 `configDir`，填那個帳號的 Claude Code 設定資料夾（絕對路徑或 `~/` 開頭，資料夾要已存在），例如 `{ "id": "claude-work", "label": "Claude（工作帳號）", "argv": ["claude"], "configDir": "~/.claude-work" }`。這個選項開的 session 會用 `CLAUDE_CONFIG_DIR=<configDir>` 執行。這個資料夾也要裝 `csr-report` skill，見「[工作回報與接手](#工作回報與接手選用)」。
- **其他 CLI**（例如 `codex`、`gemini`）：
  - herdr-core 認不出它們，所以列表上的狀態一律是 `?`，不會出現在「需要輸入」，也沒有回答卡片。第一次執行時的信任資料夾、服務條款等畫面，要打開 session 看即時畫面，用按鍵回答。
  - agent 用標籤 `csr.launcher=<id>` 認出自己開的 session。你自己在 Herdr 手動開的 codex 不會出現在列表上。
  - 不在 login shell `PATH` 裡的程式（例如裝在 nvm 底下的 `gemini`），`argv` 第一個要寫絕對路徑，不然開了會馬上結束。這只適用於非 Claude 的 CLI。
- **從 issue 開 session（▶）**：一律用 Claude Code，因為只有 Claude 能帶入讀 issue 的第一句 prompt。

## 工作回報與接手（選用）

Claude 在任務完成、卡住或需要你決定時，可以在最後一則訊息寫一份固定格式的回報。回報會顯示在 session 列上，彙整到「待處理回報」，也會成為 issue 留言，下一個接手的 session 開工時就會讀到。回報的約定寫在 repo 的 skill `skills/csr-report/`，要在**每台跑 Claude Code 的電腦**上安裝：

```sh
mkdir -p ~/.claude/skills
ln -s "$PWD/skills/csr-report" ~/.claude/skills/csr-report   # 在 repo 根目錄執行；不想用連結就改成 cp -R
```

- **多個 Claude 帳號**：Claude Code 只讀自己設定資料夾裡的 skill。預設是 `~/.claude`；設了 `CLAUDE_CONFIG_DIR`，或用 launcher 的 `configDir`（見「[新 session 可選的 agent](#新-session-可選的-agent選用)」）開的 session，讀的是那個資料夾。所以**每個帳號的資料夾都要各裝一次**，例如帳號資料夾是 `~/.claude-work`：

  ```sh
  mkdir -p ~/.claude-work/skills
  ln -s "$PWD/skills/csr-report" ~/.claude-work/skills/csr-report   # 在 repo 根目錄執行
  ```

  - 用連結安裝時，repo 裡的 skill 更新後，每個帳號都會一起拿到新版；用 `cp -R` 的話，每個資料夾都要自己重新複製。
  - 裝好之後新開的 session 才會載入，已經開著的 session 要重開。
  - agent 啟動時會檢查每個 Claude 選項的資料夾：沒裝的會在 agent log 寫一行，附上這台電腦要用的安裝指令；網頁「＋」表單選到這個選項時，也會提示這個帳號的 session 不會產生回報。裝好後不用重啟 agent，提示就會消失。

- **回報怎麼進 issue**：
  - 沒有數字結論的回報，Claude 會自己用 `gh`／`glab` 貼留言，列上顯示「已貼」。
  - 有數字、量測或統計的回報，列上顯示「待確認」，等你看過後在面板按「貼到 issue」，由 agent 代貼。
  - 沒有對應 issue 的回報只顯示在網頁上，顯示「未貼」。
- **待決定事項**：面板上每個選項都是一顆按鈕，按下就把 `<問題> → <選項>` 送進那個 session。
- **接手**：面板的「接手」會用同一張 issue 開新 session，可以選別台電腦。新 session 開工時會先讀 issue 的留言。回報還沒貼到 issue 時，面板會提醒你下一手看不到這份回報。
- agent 代貼過的回報 id 記在 `~/.config/claude-session-remote/posted-reports.json`，agent 重啟也不會重複貼。
- 沒裝這個 skill 也能照常使用，只是 session 列上不會出現回報。

## 手機通知（選用）

session 進入「需要輸入」並維持 30 秒時，網頁可以推播通知到手機或電腦。30 秒內回答掉的不會推。通知只寫 session 名稱與主機，不含授權內容或畫面文字。

沒設定時一切照舊：網頁不會出現通知開關，Worker 也不會送任何推播。

1. 產生一組推播金鑰（VAPID）。私鑰寫進權限 600 的檔案，再存成 Worker secret；畫面上只印出公鑰：

   ```sh
   umask 077
   mkdir -p ~/.config/claude-session-remote
   K=~/.config/claude-session-remote/vapid-private.txt
   node -e '
     const { privateKey } = require("crypto").generateKeyPairSync("ec", { namedCurve: "prime256v1" });
     const j = privateKey.export({ format: "jwk" });
     require("fs").writeFileSync(process.argv[1], j.d, { mode: 0o600 });
     const pub = Buffer.concat([Buffer.from([4]), Buffer.from(j.x, "base64url"), Buffer.from(j.y, "base64url")]);
     console.log(pub.toString("base64url"));
   ' "$K"
   cd worker && npx wrangler secret put VAPID_PRIVATE_KEY < "$K"
   ```

   私鑰也存一份到密碼管理器。換掉金鑰後，每台裝置都要重新開啟通知。

2. 在 `worker/wrangler.jsonc` 的 `vars` 填上：
   - `VAPID_PUBLIC_KEY`：上一步印出的公鑰。
   - `VAPID_SUBJECT`：`mailto:` 加你的信箱，或一個 https 網址。推播服務（Apple、Google）遇到問題時會用它聯絡你。

3. 重新部署：`npm run deploy`。

4. 在每台裝置打開網頁，按頁首的「開啟通知」，允許通知，再按「測試」確認收得到。
   - **iPhone／iPad**：Safari 只讓「加入主畫面」的網頁收推播（iOS 16.4 以上）。先在 Safari 按分享 →「加入主畫面」，再從主畫面的圖示打開，頁首才會出現「開啟通知」。直接在 Safari 裡開，會顯示「通知：未支援 · 請先加入主畫面」。
   - **Access 登入過期**：從主畫面打開時，Access 可能要你在那個視窗裡重新登入。登入後就回到網頁。
   - 頁首顯示「通知已被瀏覽器封鎖」時，要到瀏覽器或系統設定裡，允許這個網站的通知。

- **點通知**：打開網頁並切到那個 session。網頁已經開著時，直接切過去。
- **上限**：最多 20 台裝置。推播服務回報某台裝置的訂閱已失效（HTTP 404 或 410）時，Worker 會自動刪掉它。
- **關掉**：在那台裝置按「關閉」。要讓所有裝置都停止，見「[回復與停用](#回復與停用)」。

## 自訂 App 名稱（選用）

網頁標題、頁首，以及「加入主畫面」後顯示的名稱，預設是「Claude sessions」（主畫面圖示下方顯示「Claude」）。要改的話：

1. 在 `worker/wrangler.jsonc` 的 `vars` 填上：
   - `APP_NAME`：完整名稱，用在分頁標題、頁首和安裝時的 App 名稱。
   - `APP_SHORT_NAME`：主畫面圖示下方的短名稱。留空時用 `APP_NAME`。
2. 重新部署：`npm run deploy`。

兩個都留空（或只填空白）時維持預設名稱。已經加入主畫面的 App 不一定會跟著改名：瀏覽器決定何時重新讀取名稱，iPhone／iPad 要刪掉圖示再重新「加入主畫面」。

## 新增一台電腦

1. 在 `agent-tokens.json` 加上新主機和一組新 token（`openssl rand -hex 32`），再把**包含所有主機**的完整 JSON 存回去：`npx wrangler secret put AGENT_TOKENS < ~/.config/claude-session-remote/agent-tokens.json`。
2. 在新電腦確認第 1 步的需求，再做第 6 步。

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
- **停止所有推播**：把 `wrangler.jsonc` 的 `VAPID_PUBLIC_KEY` 清空後重新部署，或 `npx wrangler secret delete VAPID_PRIVATE_KEY`。網頁的通知開關會消失，Worker 不再送推播。
- **回到前一版 Worker**：`cd worker && npx wrangler rollback`，或在 dashboard 的 Deployments 選前一版。
- **service token 到期前**（建立時選的期限）：在 Zero Trust 建一組新的，在每台電腦跑 `agent/scripts/install.sh --reconfigure`，再把 `host-agents` policy 換成新 token，最後刪掉舊的。
- **完全移除**：
  1. 每台電腦執行 `agent/scripts/install.sh --uninstall`，再刪除 `~/.config/claude-session-remote/`；
  2. `cd worker && npx wrangler delete`；
  3. 刪除 Access 應用程式與 service token。
