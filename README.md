# claude-session-remote

用一個網頁（手機也能用）查看並操作多台電腦上的 Claude Code session。這些 session 跑在 [Herdr](https://herdr.dev)（[herdr-core](https://herdr.dev/core/)）裡。

Herdr 的下載與安裝：

- 桌面版：[herdr.dev/download](https://herdr.dev/download/)
- herdr-core：[herdr.dev/core](https://herdr.dev/core/)。host agent 需要它，預設路徑是 `~/.local/bin/herdr-core`。

可以做的事：

- 看哪個 session 在等授權
- 看即時畫面
- 按鍵回答、送 prompt
- 點選、捲動、中斷

<p align="center">
  <img src="docs/images/answer-flow.webp" width="300" alt="在手機上打開等待授權的 session，點回答卡片的「1. Yes」，終端機畫面更新為測試通過，回到列表後「需要輸入」少了一個">
</p>

<sub>畫面中的主機、專案、路徑、issue 與人名都是示範資料。</sub>

```
手機/瀏覽器 ──HTTPS/WSS──▶ Cloudflare Access ──▶ Worker ＋ Hub Durable Object
                                                        ▲
             每台電腦的 host agent（只往外連）──WSS────────┘
             agent 透過 `hc` 操作本機的 Herdr 終端機
```

## 目錄

| 路徑 | 內容 |
|---|---|
| `worker/` | Cloudflare Worker、Hub Durable Object、網頁（`public/`、`src/dashboard/`） |
| `agent/` | host agent（Node 26 直接跑 TypeScript，沒有 runtime 相依套件） |
| `shared/protocol.ts` | 兩邊共用的訊息格式與限制 |
| `docs/setup.md` | **啟動教學**：從 clone 到手機打開網頁 |
| `docs/agent-deploy.md` | 給代為部署的 AI agent：分工、停下條件、secret 處理與回報（步驟以 setup.md 為準） |
| `demo/` | 假資料的本機示範環境：檢查畫面、產生 README 截圖 |
| `docs/spectra/specs/` | 規格 |
| `docs/spectra/changes/archive/` | 設計與變更紀錄 |

## 自己部署一份，不共用

這個專案沒有共用的服務。每個人：

1. clone 一份；
2. 部署到自己的 Cloudflare 帳號；
3. 用自己的 Cloudflare Access 保護；
4. 讓 agent 只連自己的 Worker。

網址、service token 和 host token 都不要給別人用。別人想用，請他照 [`docs/setup.md`](docs/setup.md) 部署自己的一份。

repo 裡沒有任何人的個人設定：

- Cloudflare 帳號、Access team domain 與 AUD：放在各自的 `worker/wrangler.jsonc`。這個檔案從 `wrangler.example.jsonc` 複製，已列入 gitignore。
- token：放在 Worker secret，以及各台電腦的 `~/.config/claude-session-remote/agent.json`。

## 功能

### Session 列表

<img src="docs/images/list.png" width="300" alt="Session 列表：依 workspace 分組，上方是需要輸入的 session">

- **分組**：Workspace／主機／狀態。預設是 Workspace，也就是 Herdr 名稱「 / 」前面那段。
- **排序**：名稱／狀態／Turn。
- **Session 名稱**：Claude Code 自己的 session 名稱（`claude -n`、`/rename` 設的，或 Claude 依對話自動取的）顯示在每列小字的主機後面。名稱已經出現在標題裡就不重複；只由目錄名加亂碼組成的名稱不顯示。需要該台主機的 agent 已更新到支援這個功能的版本。
- **篩選**：文字搜尋、狀態、主機、「隱藏閒置」。文字搜尋也比對 Claude Code 的 session 名稱。
- **收合**：點組標題可以收合或展開，也可以「全部收合／全部展開」。
  - 收合時，標題仍顯示數量，以及 working、blocked 各幾個。
  - 有搜尋文字時，所有組暫時展開。
- 「需要輸入」區塊不受篩選影響。
- 分組、排序、篩選與收合狀態記在各瀏覽器的 localStorage。搜尋文字不記。

### 終端機畫面

<img src="docs/images/answer.png" width="300" alt="Session 面板：上方是回答卡片，下方是終端機畫面與按鍵">

打開 session 時，畫面是網頁裡的 xterm.js 終端機，顯示 agent 從 herdr-core 轉送過來的原始輸出。顏色、粗體、游標位置和全螢幕程式都和電腦上一樣。

- **歷史**：可以往上捲看最近 160 行，最多保留 1000 行。
- **尺寸跟電腦一致**：agent 用 `hc get` 讀到的寬高去 attach，所以從手機看不會把電腦上的終端機縮小。
  - 網頁會把字縮小到符合面板寬度，最小 6 px，再寬就左右捲動。
  - 電腦上的視窗改變大小時，網頁會跟著改。
- **鍵盤**：網頁上的終端機不接受打字，輸入一律走按鍵按鈕和 prompt 框。
- **滑鼠**：
  - 程式有開啟滑鼠回報時（例如支援滑鼠的 TUI），點擊、觸控點一下、滾輪、上下滑動都會送進程式。
  - 沒開時，滾輪和滑動只捲動網頁上的歷史，不會送出任何東西。
- **重新連接**：右上角 ↻ 會重新連接畫面串流，從完整畫面重新開始。

### Issues

<img src="docs/images/issues.png" width="300" alt="Issues 看板：依狀態分組的 open issue">

上方狀態列的「Issues」按鈕，列出這個 workspace 的 git repo 裡指派給你的 open issue。

- **什麼時候有這個按鈕**：workspace 頁（`/?space=<workspace>`）一直都有；主頁只有在選了 session 時才有，對象是那個 session 的 workspace。Spectra 按鈕也一樣。
- **讀哪台主機的資料夾**：選中的 session 屬於這個 workspace 且主機在線時用它；否則用這個 workspace 有 session 的第一台在線主機（依名稱排序），取該主機上 address 最小的 session。檢視標題下方會寫用的是哪台主機。這個 workspace 沒有在線的 session 時，按鈕停用。

- `origin` 在 github.com 用 `gh`，其他用 `glab`。主機上要裝好並登入對應的工具。
- **分組**：依 repo 根目錄 `CLAUDE.md`（或 `.claude/CLAUDE.md`）的「## Issue 狀態」清單。
  - 沒有這段時，使用預設的 `進行中`／`檢驗中`／`測試站待檢驗`／`正式站待檢驗`／`已上線待檢驗`／`可處理`／`討論中`／`已完成`。
  - 最後一項預設收起。
- **操作**：
  - 點票號：開 issue 頁。
  - `↪`：列出同一台電腦、同一個 repo 裡，名稱或路徑提到這張票（`#12`、`gl-12-`、`issue 12`…）的 session，點了切過去。
  - `▶`：開一個叫 `#<id> <標題>` 的新 session。第一句固定是請 Claude 讀這張 issue 和留言，摘要後停下。

### Spectra

<img src="docs/images/spectra.png" width="300" alt="Spectra change 列表，展開一個 change 的文件與指令按鈕"> <img src="docs/images/spectra-doc.png" width="300" alt="用 markdown 檢視 proposal.md">

上方狀態列的「Spectra」按鈕（出現時機與讀哪台主機同 Issues），列出這個 workspace 所在 repo 的 [Spectra](https://spectra.5xcamp.us/) change。設計參考 Herdr 桌面版的 spectra-viewer mod。

- **分組**：進行中、暫存、已封存。已封存預設收起。
- **每個 change 顯示**：任務進度（`tasks.md` 的勾選數）、提案人與日期。
- **排序**：修改時間／建立時間／名稱。
- **篩選**：依名稱；提案人超過一位時，也可以依提案人。
- 排序與收合記在瀏覽器的 localStorage。
- 點 change 展開後：
  - 點文件：用 markdown 檢視，內容一律當純文字顯示。
  - `discuss`／`apply`／`ingest`／`archive`／`commit`：把 `/spectra-<指令> <change>` 填進選中 session 的 prompt 框，**不會自動送出**。沒選 session 時這些按鈕停用。
  - 「複製名稱」：只複製名稱。
  - 已封存的 change 沒有指令按鈕。
- 按「重新整理」才會重新讀取，不會自動更新。

### Skill 提示

<img src="docs/images/skills.png" width="300" alt="在 prompt 框輸入 /spe，上方列出符合的 skill"> <img src="docs/images/skills-panel.png" width="300" alt="Skills 面板依專案、個人、Plugin 分組列出 skill">

session 的 prompt 框可以直接看到這個 session 能用的 skill 和 slash command。

- **輸入 `/`**：prompt 框上方列出符合的 skill（名稱開頭相符的排前面，最多 8 筆）。↑ ↓ 選擇，Enter 或 Tab 填入 `/<名稱> `；Esc 關掉。清單開著時 Enter 只填入，**不會送出**。
- **「Skills」按鈕**：依「專案／個人／Plugin」分組列出全部，可以依名稱或描述篩選。點一筆會取代 prompt 框內容並把游標移回去，**不會送出**。
- 每個 session 只向 agent 要一次清單，之後重用；在 Skills 面板按「重新整理」才重新讀取。
- 舊版 agent 不認得 `skills`，畫面會顯示「無法取得 skill 清單」，送出 prompt 不受影響。

### 通知（選用）

session 進入「需要輸入」並維持 30 秒時，推播通知到手機或電腦；30 秒內回答掉的不會推。點通知會打開那個 session。

- 網頁可以「加入主畫面」，像 App 一樣打開。iPhone 一定要加入主畫面才收得到推播。
- 頁首的「開啟通知」逐台裝置開啟；「測試」送一則測試通知到這台裝置。
- 通知只寫 session 名稱與主機，不含授權內容、路徑或畫面文字。
- 要先產生推播金鑰並設定 Worker，見 [`docs/setup.md`](docs/setup.md) 的「手機通知（選用）」。沒設定時不會出現開關。

## 安全模型

### 認證

**整個 Worker 網址都在一個 Cloudflare Access 應用程式後面**，有兩條規則：

- `owner`：只允許你自己的 email 登入，給瀏覽器用。**建議再開二階段驗證（MFA）**，步驟見 [setup.md 第 3 步](docs/setup.md#3-建立-access)。
- `host-agents`：一組 service token，給你各台電腦的 agent 用。

**Worker 本身也會驗 Access JWT**（team domain 的金鑰、應用程式 AUD、有效期）：

- `/agent` 以外的路徑（網頁、`/ws`）：JWT 必須帶 `email`。所以光拿 service token 打不開網頁，也不能操作另一台電腦的 session。
- `/agent`：另外要 `Authorization: Bearer <token>`，比對 secret `AGENT_TOKENS`（每台主機一組）。比對到哪一組，就決定連線的主機身分，agent 無法冒充別台主機。

### agent 的限制

**電腦不開放任何對外連入的 port**，agent 只往外連 Worker。**沒有一般 shell。**

- **接受的動作**：`list`、`read`、`send`、`key`、`interrupt`、`watch`、`unwatch`、`mouse`、`create`、`close`、`issues`、`spectra`、`spectra-doc`、`post-report`、`skills`。
- **執行的 `hc` 指令**：`ls`、`events`、`get`、`read`、`send`、`keys`、`interrupt`、`run`、`kill`、`rm`、`connect`。
  - `connect` 只用來呼叫 `hello` 和 `terminal.attach`，替畫面串流開一條連線。
- **操作對象**：只限 `claude-code` 而且還活著的終端機。
- **按鍵**：限定 1–9、enter、esc、up、down、tab、end。網頁只提供 ↑ ↓ Tab Enter Esc End 六個按鈕，1–9 不在網頁上。
- **滑鼠（`mouse`）**：
  - 網頁只送「哪種動作、哪個鍵、第幾欄第幾列」，由 agent 自己組出滑鼠的 escape sequence。
  - 只有同時符合這三個條件才會送：這個網頁正在看這個 session、程式自己開了滑鼠回報、位置在畫面內。
  - 不接受網頁傳來的任何原始位元組。

### 各動作的細節

**新建 session（`create`）**

- 網頁只指定同一台電腦上一個現有的 session。新 session 開在它的資料夾、同一個 Herdr 桌面版 space。
- 預設執行 `/bin/zsh -lc 'exec claude "$@"' csr [-n 名稱]`。名稱最多 64 字，單獨當一個參數。
- 電腦的 `agent.json` 有設定其他啟動選項時，表單多一個 Agent 下拉選單（設定方式見 [setup.md](docs/setup.md#新-session-可選的-agent選用)）：
  - 網頁只傳選項的 id。程式和參數只存在那台電腦的設定檔裡，不在清單上的 id 一律拒絕（`launcher_not_allowed`）。
  - Claude 選項：額外參數接在 `csr` 後面。
  - 其他 CLI：執行 `/bin/zsh -lc 'exec "$@"' csr <argv…>`，並加上 herdr-core 標籤 `csr.launcher=<id>`，有名稱時再加 `csr.name=<名稱>`。這類 session 在列表上的狀態是 `?`，沒有「需要輸入」和回答卡片。
- 網頁不能指定路徑、程式或參數。
- 每台電腦的 session（Claude Code 加上有標籤的）達 40 個就拒絕（`session_limit`）。
- 用 login shell 是為了拿到平常的 `PATH`，所以會讀你的 zsh 設定檔，和桌面版分頁一樣。
- 帶 issue 編號（1–999999 的整數）時，agent 在名稱後面多加一個參數當第一句 prompt。內容固定，只有編號和 `gh`／`glab` 會變；網頁不能指定 prompt 文字。

**列出 issue（`issues`）**

- 只對活著的 Claude Code session（或有 `csr.launcher` 標籤的 session）的資料夾執行。
- 除了 `hc`，agent 只會啟動 `/bin/zsh -lc 'exec "$@"' csr` 加上這幾組固定指令：
  - `git rev-parse --show-toplevel`
  - `git remote get-url origin`
  - `gh issue list --assignee @me …`
  - `glab issue list --assignee=@me …`
- 每次最多 12 秒，輸出最多 1 MiB。
- 只讀 repo 根目錄的 `CLAUDE.md` 解析狀態清單，不回傳檔案內容。
- 不會改 issue。

**Spectra change（`spectra`、`spectra-doc`）**

- 只對活著的 Claude Code session（或有 `csr.launcher` 標籤的 session）的資料夾執行，唯讀。
- 透過同一個固定 login shell，只跑 `git rev-parse --show-toplevel` 和 `git rev-parse --path-format=absolute --git-common-dir`，其餘用 Node 直接讀檔。
- `spec_dir`：讀 repo 根目錄的 `.spectra.yaml` 決定。沒寫就是 `openspec`；指到 repo 外也改用 `openspec`。
- `spectra` 只列三個資料夾的 change：
  - `<spec_dir>/changes/`
  - `<spec_dir>/changes/archive/`
  - git 目錄下的 `spectra-app/changes/`（暫存）

  其中只讀 `tasks.md`、`.openspec.yaml`，以及 `.md` 的檔名與修改時間。不跟著 symlink 進資料夾。最多 1000 個 change、每個 100 份文件。
- `spectra-doc` 一次讀一份 `.md`，位置寫成 `<組>/<change>/<檔案>`：
  - 含 `..`、控制字元、反斜線，或不是 `.md` 的，一律拒絕。
  - 解開 symlink 後的實際路徑必須還在該組資料夾內。
  - 單檔最多 256 KiB。
- 網頁上的指令按鈕只把文字填進 prompt 框，送出走原本的 `send`。

**Skill 清單（`skills`）**

- 只對活著的 Claude Code session（或有 `csr.launcher` 標籤的 session）的資料夾執行，唯讀；不跑任何外部程式，也不需要 `issues` 的設定。
- 讀這些位置（同名時保留前面的）：
  1. `<session 資料夾>/.claude/skills/*/SKILL.md`、`<session 資料夾>/.claude/commands/**.md`（最多一層子資料夾）
  2. `~/.claude/skills/*/SKILL.md`、`~/.claude/commands/**.md`
  3. 已啟用 plugin 的 `skills/` 和 `commands/`，名稱加上 `<plugin>:` 前綴。是否啟用看 `~/.claude/plugins/installed_plugins.json`，以及 `~/.claude/settings.json`、`<session 資料夾>/.claude/settings.json`、`settings.local.json` 的 `enabledPlugins`（後面的蓋過前面）。
- 每個檔案只讀開頭 16 KiB 的 front matter，只回傳 `name`、`description`、`argument-hint` 三個值（各最多 300 字）；檔案內文不會離開電腦。會跟著 symlink（個人 skill 常是 symlink）。
- 設了 `user-invocable: false` 的、名稱以 `.` 開頭的資料夾不列。最多 500 筆。
- 不含 Claude Code 內建指令（`/clear`、`/compact` 等）與 MCP prompt。

**關閉 session（`close`）**

- 對 session 執行 `hc kill` 再 `hc rm`，會結束**整個 Herdr 分頁**（包括外層 shell）。
- 網頁要連按兩次「關閉」。
- 對話之後仍可在該資料夾用 `claude --resume` 接回。

### 風險

- **能通過 Access 的人可以在電腦上啟動新的 Claude 程序（或 `agent.json` 裡設定的其他 CLI），也能關掉任何 Claude Code 分頁。** 新 session 不帶自動允許模式，用工具時仍會詢問授權；`launchers` 裡如果寫了自動允許的參數（例如 Codex 的 `--full-auto`），開出來的 session 就沒有這層保護。
- **以 `bypassPermissions`（或其他自動允許模式）執行的 session，可以完全透過 prompt 操控。** 能通過 Access 的人送出的 prompt，可能讓 Claude 在那台電腦上直接執行指令，不會跳出授權詢問。不想被遠端驅動的 session，不要用這類模式啟動。
- **能通過 Access 的人可以看到你在這些 repo 被指派的 issue 標題**，因為 agent 用主機上 `gh`／`glab` 的登入身分讀取。
- **能通過 Access 的人可以讀 session 所在 repo 裡 Spectra change 資料夾內的所有 `.md`**，包括暫存（parked）中的草稿。
- **開啟通知後，session 名稱與主機名稱會出現在鎖定畫面**，並經過 Apple 或 Google 的推播服務。傳輸內容有加密，推播服務看不到；但看得到你手機螢幕的人看得到。session 名稱裡不要放不想被看到的資訊。
- **service token 放在每台電腦的 `~/.config/claude-session-remote/`**，權限是 600。拿到它的人只能連 `/agent`，而且還需要該主機的 bearer token。
- **service token 會到期**（建立時選的期限，建議一年）。到期前要在 Zero Trust 輪替，並在每台電腦更新設定（見 `docs/setup.md` 的「回復與停用」）。

## 部署、更新與停用

都在 [`docs/setup.md`](docs/setup.md)：

- 部署 Worker、建立 Access、設定 token、檢查保護。
- 用 `agent/scripts/install.sh` 在每台 Mac 安裝 agent。它會先檢查 Access 保護，沒通過就不啟動。
- 更新、本機開發與測試、立刻停用、回到前一版、完全移除。
