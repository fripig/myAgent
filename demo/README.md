# 本機示範環境（假資料）

在本機開一份 dashboard，接上**假的** host agent，用真的 Chrome 檢查畫面，或產生 README 的截圖和動畫。

畫面上的主機、session、終端機內容、issue 和 Spectra change 全部是虛構的：

- 主機：`studio`、`laptop`、`buildbox`
- 專案：`acme-web` 等，路徑是 `/Users/demo/code/...`
- 人名：Alex、Mina；issue 網址指向 `github.com/example`

不會連到 herdr-core、git、你真的 agent 或 Cloudflare，所以截圖不會帶到個人資訊。

## 需要

- Node 26 以上
- Google Chrome（Playwright 用 `channel: "chrome"` 開，每次都是全新的暫存 profile）
- 選用：`img2webp`（`brew install webp`），產生動畫時才需要

第一次執行時，`run.sh` 會自己在 `demo/` 和 `worker/` 執行 `npm install`。

## 三種用法

```sh
demo/run.sh check            # 自動檢查，失敗時 exit 1
demo/run.sh serve            # 開著讓你用瀏覽器看，Ctrl-C 結束
demo/run.sh capture          # 截圖和動畫輸出到 demo/out/
demo/run.sh capture --docs   # 同上，再複製到 docs/images/（README 用的圖）
```

每次執行都會：

1. 建置網頁（`npm run build:ui`）；
2. 用 `worker/wrangler.example.jsonc` 啟動 `wrangler dev`（預設 port 8799，可用 `DEMO_PORT` 改）。不會讀你個人的 `wrangler.jsonc`；
3. 用 `--var` 帶入 `DEV_SKIP_ACCESS=1` 和示範用的 `AGENT_TOKENS`，會蓋過 `worker/.dev.vars`；
4. 啟動 `mock-agent.mjs`，等三台假主機都連上；
5. 結束時關掉 wrangler 和假 agent。

## 什麼時候跑

- **改了網頁（`worker/public/`、`worker/src/dashboard/`）之後**：跑 `demo/run.sh check`，確認手機和桌面寬度都正常。
- **畫面有明顯變動時**：跑 `demo/run.sh capture --docs`，更新 README 的圖。commit 前用 `git diff --stat docs/images` 看看哪些圖變了，並打開確認。

## `check` 檢查什麼

在 8 種視窗寬度各跑一次：320、360、393、430（手機）、600（session 面板標題列換行的分界）、900、1100、1400（桌面，列表和面板並排）。

- 三台假主機都在線，「需要輸入」有 2 個 session。
- 打開 `acme-web / 1`：
  - 回答卡片出現 3 個選項；
  - session 名稱完整顯示，寬度至少 120px；
  - 「主機 · address · 狀態」在同一行。
- Issues 和 Spectra 畫面都列得出資料。

每個寬度的面板標題列截圖存在 `demo/out/check/`。

要用不同寬度：`DEMO_WIDTHS=375,414 demo/run.sh check`。

## 檔案

| 檔案 | 用途 |
|---|---|
| `run.sh` | 啟動、執行、收尾 |
| `mock-agent.mjs` | 三台假主機。回應 `watch`、`key`、`issues`、`spectra`、`spectra-doc` 等動作；在 `acme-web / 1` 回答「1」後，畫面會依序變成測試中、完成 |
| `check.mjs` | 自動檢查 |
| `shoot.mjs` | 5 張截圖（430×932，2 倍解析度） |
| `record.mjs` | 回答授權的動畫：用 Chrome screencast 擷取畫格，再用 `img2webp` 組成動態 WebP |

## 改假資料時

- 只用虛構的名稱、路徑和網址。
- 加新的畫面或資料後，先跑一次 `capture`，打開每張圖確認沒有個人資訊。

## 已知限制

- 系統的 Homebrew ffmpeg 如果壞了，也不影響這裡：動畫不經過 ffmpeg。
- 假 agent 被回答過之後狀態會改變。`capture` 錄動畫前會自動重啟它；用 `serve` 手動玩過之後，重新執行一次 `run.sh` 就會還原。
