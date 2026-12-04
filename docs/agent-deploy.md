# 部署 runbook（給 AI agent 照著做）

這份文件寫給代替使用者部署本專案的 AI agent（例如 Claude Code）。給人看的教學在 [`setup.md`](setup.md)，兩份描述的是同一套流程。

這份 runbook 定的是：

- 每一步由**誰**做：agent 自己做，或交給使用者；
- 要跑什麼指令、預期看到什麼；
- 什麼情況**必須停下**回報。

---

## 0. 先讀這些規則

### 絕對不能做

1. **Access 檢查（第 5 步）沒通過前，不要在任何電腦啟動 agent**，也不要執行 `agent/scripts/install.sh`。
2. **不要把 secret 印出來**，也不要寫進對話、commit、指令參數或 log。secret 包括：
   - host token（`AGENT_TOKENS` 裡的值）
   - Access service token 的 Client Secret
   - Cloudflare API token
3. **不要 commit `worker/wrangler.jsonc`**，它是使用者的個人設定（已列入 gitignore）。
4. **不要部署到別人的帳號或共用別人的 Worker。** 每個人部署自己的一份。
5. **不要改 `owner` policy 的 email**，只用使用者明確給你的那個。

### 處理 secret 的方式

- secret 只放在 shell 變數或權限 600 的檔案裡，用管線（`|`）或環境變數傳遞。
- 需要使用者輸入 secret 時，請使用者在**自己的終端機視窗**執行指令，不要請他貼到對話裡。Claude Code 的 `! <指令>` 不能互動輸入，含 `read` 或提問的指令不要用它。
- 檢查 secret 是否存在時，只回報長度或「有／沒有」，不要顯示內容。

### 什麼時候停下來問使用者

- 第 1 步的任何前置條件不符合。
- `wrangler whoami` 列出多個帳號，而使用者沒說要用哪一個。
- 任何一步的實際輸出和「預期」不同。照「失敗時」的說明處理一次後仍不對，就停下回報，不要繼續換方法亂試。

---

## 流程總覽

| 步驟 | 做什麼 | 誰做 |
|---|---|---|
| 1 | 檢查前置條件 | agent |
| 2 | 第一次部署 Worker（這時一律回 403） | agent，`wrangler login` 由使用者做 |
| 3 | 在 Zero Trust 建立 Access 應用程式和 service token | **使用者**（在 dashboard 操作） |
| 4 | 填入 Access 設定、產生 host token、重新部署 | agent |
| 5 | 檢查 Access 保護 | agent |
| 6 | 在每台 Mac 安裝 agent | agent（每台各做一次） |
| 7 | 用瀏覽器打開並登入 | **使用者** |

下面用這些代號：

- `<repo>`：repo 的根目錄
- `<worker>`：Worker 的網域，例如 `claude-session-remote.xxx.workers.dev`
- `<team>`：Zero Trust 的 team 名稱

---

## 1. 檢查前置條件

**部署用的電腦**

```sh
node --version                          # 預期 v26 以上
cd <repo>/worker && npm install
npx wrangler whoami                     # 預期列出已登入的帳號
```

- `wrangler whoami` 顯示沒登入：請使用者執行 `! cd <repo>/worker && npx wrangler login`。這一步會開瀏覽器，agent 不能代做。
- 列出多個帳號：問使用者要用哪一個，記下 account ID。
- 問使用者：**登入網頁要用哪個 email**（第 3 步的 `owner` policy 會用到）。

**每台要被遠端操作的 Mac**

```sh
uname -s                                # 預期 Darwin
node --version                          # 預期 v26 以上
command -v node                         # 記下絕對路徑
~/.local/bin/herdr-core --version       # 預期 0.1.21 以上
```

- 不是 macOS：停下。agent 目前只支援 launchd。
- `herdr-core` 不在預設路徑：問使用者實際路徑，第 6 步用 `CSR_HC` 傳入。
- 選用：`gh auth status` 或 `glab auth status`。沒登入只影響網頁的「Issues」功能，不影響部署，告訴使用者一聲即可。

---

## 2. 第一次部署 Worker

```sh
cd <repo>/worker
[ -f wrangler.jsonc ] || cp wrangler.example.jsonc wrangler.jsonc
```

如果使用者有指定帳號，把 `wrangler.jsonc` 裡 `account_id` 那行取消註解並填入。其他內容先不改：`ACCESS_TEAM_DOMAIN` 和 `ACCESS_AUD` 留空時，Worker 對所有請求回 403，所以先部署是安全的。

```sh
npm run deploy
```

**預期**：輸出裡有 `https://<name>.<子網域>.workers.dev`。把網域記成 `<worker>`。

**驗證**：

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://<worker>/
```

預期是 `403`。

---

## 3. 建立 Access（交給使用者）

這一步在 Cloudflare dashboard 操作，agent 不要自己做。把下面這段**原文交給使用者**，`<worker>` 和 email 先替換成實際的值：

> 請到 Cloudflare dashboard → **Zero Trust → Access** 做三件事：
>
> 1. **建立 service token**：Access → Service credentials → Service Tokens → Create
>    - 名稱：`claude-session-remote-agents`，期限：一年
>    - 建立後馬上記下 **Client ID** 和 **Client Secret**（Secret 只會顯示這一次），存進你的密碼管理器
> 2. **建立應用程式**：Access → Applications → Add an application → Self-hosted
>    - Domain：`<worker>`（整個網域，不要填路徑）
>    - Policy `owner`：Action = **Allow**，Include → Emails = `<你的 email>`
>    - Policy `host-agents`：Action = **Service Auth**，Include → Service Token = 剛剛建立的那組
>    - 存檔後到 Overview 複製 **Application Audience (AUD) Tag**
> 3. 到 Zero Trust → Settings 找到 **team domain**（`<team>.cloudflareaccess.com`）
>
> 完成後告訴我 **team domain** 和 **AUD Tag**。這兩個不是秘密，可以直接貼。Client ID 和 Secret **不要貼到對話裡**，等一下我會請你在自己的終端機輸入。

收到 team domain 和 AUD Tag 才能進第 4 步。

---

## 4. 設定並重新部署 Worker

### 4.1 填入 Access 設定

編輯 `worker/wrangler.jsonc` 的 `vars`：

```jsonc
"vars": {
  "ACCESS_TEAM_DOMAIN": "<team>.cloudflareaccess.com",
  "ACCESS_AUD": "<AUD Tag>"
}
```

### 4.2 產生 host token

先問使用者每台 Mac 要用的主機 ID：小寫英數與 `-`，1–32 字，例如 `macbook`、`studio`。

用下面的方式產生 token，並寫進 Worker secret。全程不會把 token 印出來：

```sh
umask 077
mkdir -p ~/.config/claude-session-remote
T=~/.config/claude-session-remote/agent-tokens.json
node -e '
  const ids = process.argv.slice(1);
  const out = Object.fromEntries(ids.map(id => [id, require("crypto").randomBytes(32).toString("hex")]));
  process.stdout.write(JSON.stringify(out));
' macbook studio > "$T"                 # 換成實際的主機 ID
chmod 600 "$T"
cd <repo>/worker && npx wrangler secret put AGENT_TOKENS < "$T"
```

- **預期**：`wrangler secret put` 回報成功。
- 告訴使用者：完整的 token 在 `~/.config/claude-session-remote/agent-tokens.json`，請存進密碼管理器。之後新增電腦時，要用**包含所有主機**的完整 JSON 再 `secret put` 一次。
- **已經有 `AGENT_TOKENS`**（例如之後要新增電腦）：不要覆蓋，先問使用者拿現有的 JSON 檔，在裡面加上新主機。

### 4.3 重新部署

```sh
cd <repo>/worker && npm run deploy
```

---

## 5. 檢查 Access 保護

三項**都要**符合預期，才能進第 6 步。

service token 從檔案讀取，不要放進指令參數。請使用者在**自己的終端機視窗**（不是 `!`）執行下面這段，輸入 Client ID 和 Secret。Secret 輸入時不會顯示：

```sh
umask 077; mkdir -p ~/.config/claude-session-remote
read -r -p 'Client ID: ' I; read -r -s -p 'Client Secret: ' S; echo
printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' "$I" "$S" > ~/.config/claude-session-remote/access-headers.txt
unset I S
```

使用者說完成後，確認檔案存在、權限是 600，只看不印內容：`ls -l ~/.config/claude-session-remote/access-headers.txt`。

然後執行檢查：

```sh
W=https://<worker>
H=~/.config/claude-session-remote/access-headers.txt
WS=(-H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==')

# A. 不帶憑證
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' "$W/ws"
# B. 只帶 service token 開網頁
curl -s -o /dev/null -w '%{http_code}\n' -H @"$H" "$W/"
# C. service token + 錯的 bearer 連 /agent
curl -s -o /dev/null -w '%{http_code}\n' -H @"$H" "${WS[@]}" -H 'Authorization: Bearer wrong' "$W/agent"
```

| 檢查 | 預期 | 不符合時 |
|---|---|---|
| A | `302 https://<team>.cloudflareaccess.com/...` | Access 應用程式的網域沒有涵蓋 `<worker>`。請使用者檢查第 3 步的 Domain。 |
| B | `403` | service token 能開網頁是嚴重問題。**停下回報**，不要繼續。 |
| C | `401` | 回 `403`：`ACCESS_TEAM_DOMAIN`／`ACCESS_AUD` 填錯，或 service token 沒加進 `host-agents` policy。回 `302`：Client ID 或 Secret 錯了。 |

三項都通過後，**先保留** `access-headers.txt`，第 6 步安裝本機 agent 時還會用到，裝完再刪。

---

## 6. 在每台 Mac 安裝 agent

每台 Mac 各做一次。那台電腦上要有這個 repo，只需要 `agent/` 和 `shared/`，不用 `npm install`。

### 6.1 準備輸入值

| 環境變數 | 值 | 來源 |
|---|---|---|
| `CSR_HUB_URL` | `wss://<worker>/agent` | 第 2 步 |
| `CSR_HOST_TOKEN` | 這台主機 ID 對應的 token | `agent-tokens.json` |
| `CSR_ACCESS_CLIENT_ID` | service token 的 Client ID | `access-headers.txt` |
| `CSR_ACCESS_CLIENT_SECRET` | service token 的 Client Secret | `access-headers.txt` |
| `CSR_NODE` | Node 的絕對路徑（選用，預設 `command -v node`） | 第 1 步 |
| `CSR_HC` | `herdr-core` 路徑（選用，預設 `~/.local/bin/herdr-core`） | 第 1 步 |

### 6.2 執行安裝

**部署用的這台 Mac**：agent 可以直接執行。所有值都從第 4、5 步的檔案讀取，不會顯示出來：

```sh
cd <repo>
D=~/.config/claude-session-remote
CSR_HUB_URL=wss://<worker>/agent \
CSR_HOST_TOKEN="$(node -p 'require(process.argv[1])[process.argv[2]]' $D/agent-tokens.json <主機ID>)" \
CSR_ACCESS_CLIENT_ID="$(sed -n 's/^CF-Access-Client-Id: //p' $D/access-headers.txt)" \
CSR_ACCESS_CLIENT_SECRET="$(sed -n 's/^CF-Access-Client-Secret: //p' $D/access-headers.txt)" \
  agent/scripts/install.sh
```

裝好並驗證（6.3）之後，刪掉 `access-headers.txt`。

**其他 Mac**：這兩個檔案只在部署機上。請使用者在那台 Mac **自己的終端機視窗**執行 `agent/scripts/install.sh`，腳本會互動詢問四個值。host token 從 `agent-tokens.json` 取對應主機的那一組。

如果 agent 能在那台 Mac 上執行指令（例如那台也有 Claude Code），就由那邊的 agent 做第 1 步的 Mac 檢查和 6.3 驗證，安裝本身仍由使用者輸入 secret。

腳本會依序：

1. 檢查 Node 和 `herdr-core`；
2. 寫入 `~/.config/claude-session-remote/agent.json`（權限 600）；
3. **重做第 5 步的 A、C 兩項檢查，沒通過就不啟動**；
4. 安裝 launchd job `com.myagent.claude-session-remote`；
5. 等到 log 出現 `connected to hub`。

**預期**最後一行：`==> done: the agent is connected. Log: ...`

### 6.3 驗證

```sh
launchctl list | grep com.myagent.claude-session-remote   # 預期有一行，第一欄是 PID
tail -3 ~/Library/Logs/claude-session-remote.log          # 預期最後是 connected to hub
```

### 失敗時

| 訊息 | 處理 |
|---|---|
| `Node 26+ not found` | 設定 `CSR_NODE` 為絕對路徑 |
| `herdr-core not found` | 設定 `CSR_HC`，或請使用者先從 [herdr.dev/core](https://herdr.dev/core/) 安裝 Herdr |
| `expected a 302 to <team>.cloudflareaccess.com` | 回到第 3、5 步 |
| `the service token was not accepted` | Client ID／Secret 錯了，用 `--reconfigure` 重新輸入 |
| `expected 401` | 回到第 4 步檢查 `wrangler.jsonc` 和 `AGENT_TOKENS` |
| `did not report a connection within 20 s` | 看腳本印出的 log；確認這台的主機 ID 和 token 有在 `AGENT_TOKENS` 裡 |

其他用法：

- 改 hub 網址或憑證：`agent/scripts/install.sh --reconfigure`
- Node 路徑含版本號（nvm、fnm、volta）時，升級 Node 後要再跑一次 `install.sh`。

---

## 7. 交給使用者打開

告訴使用者：

> 用瀏覽器（手機也行）打開 `https://<worker>`，用 `<email>` 登入。每台裝好 agent 的電腦都會出現在列表上。

請使用者回報看到的主機數量是否正確。沒看到某台電腦，就到那台檢查第 6.3 步。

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

## 附錄：更新、新增電腦、停用

### 更新

```sh
cd <repo> && git pull
cd worker && npm install && npm run deploy   # Worker 和網頁
cd <repo> && agent/scripts/install.sh        # 每台 Mac：沿用設定，重新載入 agent
```

- `git pull` 不會動到 `wrangler.jsonc`。
- 用 `diff worker/wrangler.example.jsonc worker/wrangler.jsonc` 檢查範本有沒有新增設定，例如 binding 或 migration。有的話合併進 `wrangler.jsonc` 再部署。

### 新增一台電腦

1. 在 `agent-tokens.json` 加上新主機，重新 `wrangler secret put AGENT_TOKENS`（第 4.2 步）。
2. 在新電腦做第 1 步的 Mac 檢查和第 6 步。

### 立刻停用

以下擇一，都需要先**問過使用者**：

- 每台 Mac：`agent/scripts/install.sh --uninstall`
- 在 Zero Trust 撤銷 service token（所有 agent 都會斷線）
- 把 `AGENT_TOKENS` 換成新值（舊 token 會被拒絕）

### 回到前一版 Worker

`cd worker && npx wrangler rollback`，執行前先問使用者。

### 完全移除

以下步驟都會刪東西，**每一步執行前都要問過使用者**：

1. 每台 Mac：`agent/scripts/install.sh --uninstall`，再刪除 `~/.config/claude-session-remote/`
2. `cd worker && npx wrangler delete`
3. 請使用者在 Zero Trust 刪除 Access 應用程式和 service token
