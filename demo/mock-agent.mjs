// Demo host agents for screenshots: fictional hosts, sessions, screens, issues and Spectra changes.
// Never touches hc, git or any real file. Started by demo/run.sh; by hand: node demo/mock-agent.mjs ws://127.0.0.1:8799/agent

const HUB = process.argv[2] ?? "ws://127.0.0.1:8799/agent";
const TOKENS = {
  studio: "demo-studio-token-0000000000000000000000",
  laptop: "demo-laptop-token-0000000000000000000000",
  buildbox: "demo-buildbox-token-000000000000000000000",
};
const HOME = "/Users/demo/code";
const COLS = 64;
const ROWS = 30;

const E = "\x1b[";
const dim = (s) => `${E}2m${s}${E}0m`;
const bold = (s) => `${E}1m${s}${E}0m`;
const orange = (s) => `${E}38;5;209m${s}${E}0m`;
const green = (s) => `${E}32m${s}${E}0m`;
const blue = (s) => `${E}38;5;111m${s}${E}0m`;
const cyan = (s) => `${E}36m${s}${E}0m`;
const rule = (ch = "─") => dim(ch.repeat(COLS));

const banner = (dir) => [
  orange(" ▐▛███▜▌") + "   " + bold("Claude Code"),
  orange("▝▜█████▛▘") + "  " + dim("Opus 5.5"),
  orange("  ▘▘ ▝▝") + "    " + dim(dir),
  "",
];

// ---- screens --------------------------------------------------------------------------------
const screens = {
  "acme-web-permission": () => [
    ...banner(`~/code/acme-web`),
    `${bold("❯")} 幫我修好結帳頁的金額四捨五入問題，然後跑測試`,
    "",
    `${green("⏺")} 找到原因了：${cyan("src/cart/total.ts")} 先四捨五入每一項，`,
    "  再加總，所以多件商品時會差 1 元。改成先加總再四捨五入。",
    "",
    `${green("⏺")} ${bold("Update")}(src/cart/total.ts)`,
    `  ⎿  Updated with 3 additions and 2 removals`,
    "",
    `${green("⏺")} ${bold("Bash")}(npm test -- cart)`,
    `  ⎿  Waiting…`,
    "",
    rule(),
    ` ${bold("Bash command")}`,
    "",
    `   npm test -- cart`,
    `   ${dim("Run the cart test suite")}`,
    "",
    ` Do you want to proceed?`,
    ` ${blue("❯")} ${blue("1. Yes")}`,
    `   2. Yes, and don't ask again for npm test commands`,
    `   3. No, and tell Claude what to do differently`,
    "",
    dim(" Esc to cancel"),
  ],
  "acme-web-running": () => [
    ...banner(`~/code/acme-web`),
    `${bold("❯")} 幫我修好結帳頁的金額四捨五入問題，然後跑測試`,
    "",
    `${green("⏺")} ${bold("Update")}(src/cart/total.ts)`,
    `  ⎿  Updated with 3 additions and 2 removals`,
    "",
    `${green("⏺")} ${bold("Bash")}(npm test -- cart)`,
    `  ⎿  ${green("✓")} cart/total.test.ts (14 tests) 38ms`,
    `     ${green("✓")} cart/discount.test.ts (9 tests) 21ms`,
    "",
    `     Test Files  ${green("2 passed")} (2)`,
    `          Tests  ${green("23 passed")} (23)`,
    "",
    `${orange("✻")} ${orange("Summarizing…")} ${dim("(4s · esc to interrupt)")}`,
  ],
  "acme-web-done": () => [
    ...banner(`~/code/acme-web`),
    `${bold("❯")} 幫我修好結帳頁的金額四捨五入問題，然後跑測試`,
    "",
    `${green("⏺")} ${bold("Update")}(src/cart/total.ts)`,
    `  ⎿  Updated with 3 additions and 2 removals`,
    "",
    `${green("⏺")} ${bold("Bash")}(npm test -- cart)`,
    `  ⎿  ${green("✓")} 23 passed (2 files)`,
    "",
    `${green("⏺")} 修好了。總金額改成先加總再四捨五入，並補了`,
    "  一個 3 件商品各 33.3 元的測試案例。23 個測試全部通過。",
    "",
    dim("✻ Worked for 41s"),
    "",
    rule(),
    `${bold("❯")} ${dim("Try \"add a test for free shipping\"")}`,
    rule(),
  ],
  "mobile-question": () => [
    ...banner(`~/code/mobile-app`),
    `${bold("❯")} 推播通知要用哪一套服務？幫我評估後接上`,
    "",
    `${green("⏺")} 我比較了三個選項，需要你決定一件事：`,
    "",
    rule(),
    ` ${bold("推播服務")}`,
    "",
    ` 要用哪一套推播服務？`,
    "",
    ` ${blue("❯")} ${blue("1. Firebase Cloud Messaging")}`,
    `      ${dim("免費、Android/iOS 都支援")}`,
    `   2. OneSignal`,
    `      ${dim("有後台介面，可排程")}`,
    `   3. 自架`,
    `      ${dim("完全掌控，維運成本高")}`,
    `   4. Type something.`,
    "",
    dim(" Enter to select · ↑/↓ to navigate · Esc to cancel"),
  ],
  generic: (dir, line) => [...banner(dir), `${bold("❯")} ${line}`, "", `${orange("✻")} ${orange("Working…")} ${dim("(esc to interrupt)")}`],
};

function paint(lines) {
  return "\x1b[2J\x1b[H" + lines.slice(0, ROWS).join("\r\n");
}

// ---- hosts ----------------------------------------------------------------------------------
const t = (address, where, status, turn, cwd, ...extras) => Object.assign({ address, agent: "claude-code", cwd: `${HOME}/${cwd}`, state: "live", status, turn, where }, ...extras);
// Claude Code recaps, as a host agent reads them from the session transcript; recapAt is relative to start-up.
const MIN = 60_000;
const recap = (text, agoMs) => ({ recap: text, recapAt: Date.now() - agoMs });
// Session reports (`csr-report` blocks), as a host agent reads them; one of each kind the dashboard shows.
const ISSUE_URL = "https://github.com/example/acme-web/issues";
const report = (id, agoMs, fields) => ({
  report: { id, at: Date.now() - agoMs, issue: null, commits: [], verification: [], blockers: [], decisions: [], post: "none", ...fields },
});
const reportId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const hosts = {
  studio: {
    terms: [
      t("t1", "acme-web / 1", "blocked", 12, "acme-web", { statusKind: "permission", statusMsg: "Bash: npm test -- cart" }),
      t("t2", "acme-web / 2", "working", 5, "acme-web", recap("首頁圖片改成 lazy loading 已完成，剩商品列表頁。下一步請你確認縮圖要不要一起改。", 12 * MIN)),
      t("t3", "docs-site / 1", "idle", 3, "docs-site", report(reportId(1), 25 * MIN, {
        issue: 27,
        summary: "安裝說明改成新版 CLI 的步驟，並補上升級注意事項。",
        commits: [{ sha: "4e1f0a2", title: "docs: 更新安裝說明" }],
        verification: [{ command: "npm run build", result: "passed" }],
        post: "posted",
        url: `${ISSUE_URL}/27#issuecomment-1001`,
        postedUrl: `${ISSUE_URL}/27#issuecomment-1001`,
      })),
      // Started by the codex launcher: herdr-core reports no agent or status, only the csr.launcher tag.
      t("t7", "acme-web / 購物車重構", "", 0, "acme-web", { agent: "", launcher: "codex", name: "購物車重構" }),
    ],
    // studio offers two launch options (ids and labels only, as a real agent advertises them).
    launchers: [
      { id: "claude", label: "Claude Code" },
      { id: "codex", label: "Codex" },
      // A second Claude account whose folder has no csr-report skill: the create form warns when it is chosen.
      { id: "claude-work", label: "Claude Code（公司）", reportSkill: false },
    ],
    defaultLauncher: "claude",
    screen: { t7: ["generic", "~/code/acme-web", "把購物車的計價邏輯拆成獨立模組"], t1: "acme-web-permission", t2: ["generic", "~/code/acme-web", "把首頁的圖片改成 lazy loading"], t3: ["generic", "~/code/docs-site", "更新安裝說明"] },
  },
  laptop: {
    terms: [
      t("t1", "mobile-app / 1", "blocked", 8, "mobile-app", { statusKind: "question", statusMsg: "要用哪一套推播服務？" }),
      t(
        "t2",
        "mobile-app / 2",
        "done",
        21,
        "mobile-app",
        recap(
          "目標是整理 2.4 版的 release note：已把 38 個合併的 PR 分成新功能、修正與內部調整三類，並補上每項的使用者可見說明，草稿放在 docs/release/2.4.md。還沒處理的是推播相關的三個 PR，它們的行為要等推播服務選定後才能寫清楚。下一步請你決定要先發不含推播的版本，還是等推播一起發。",
          3 * 24 * 60 * MIN + 5 * MIN,
        ),
      ),
      // Claude Code's own session name (claude -n, /rename or its own title): shown after the host in the row's second line.
      t("t5", "api-gateway / 1", "idle", 7, "api-gateway", { sessionName: "rate-limit-monitor" }, report(reportId(2), 8 * MIN, {
        issue: 31,
        summary: "rate limit 監控已上線，p95 從 820 ms 降到 310 ms。",
        commits: [{ sha: "9c3d7b1", title: "加上 rate limit 指標" }],
        verification: [{ command: "npm test", result: "42 passed" }],
        decisions: [{ question: "告警門檻要設多少？", options: ["每分鐘 100 次", "每分鐘 300 次"] }],
        post: "review",
      })),
    ],
    screen: { t1: "mobile-question", t2: ["generic", "~/code/mobile-app", "整理 release note"], t5: ["generic", "~/code/api-gateway", "加上 rate limit 的監控"] },
  },
  buildbox: {
    // t3 puts acme-web on two hosts, so the create form shows a host select (buildbox offers one launch option).
    // Its only launcher's folder lacks the csr-report skill: the create form warns even without an agent select.
    launchers: [{ id: "claude", label: "Claude Code", reportSkill: false }],
    // The infra recap carries markup on purpose: check.mjs asserts it is shown as text.
    terms: [t("t1", "infra / 1", "idle", 2, "infra", {
        // The terminal's shell sits in ~ while Claude Code runs in ~/code/infra: the ＋ prefill must use dir.
        cwd: HOME,
        dir: `${HOME}/infra`,
        ...recap("terraform plan 有 3 筆變更，其中一筆說明含 <img src=x onerror=alert(1)>，等你確認後再 apply。", 3 * 60 * MIN + 10 * MIN),
      }), t("t2", "data-pipeline / 1", "working", 15, "data-pipeline", report(reportId(3), 40 * MIN, {
        summary: "重跑昨天失敗的批次，已全部完成。",
      }), { sessionName: "<b>x</b>" }), t("t3", "acme-web / ci", "idle", 4, "acme-web", { reportInvalid: Date.now() - 2 * MIN })],
    screen: { t3: ["generic", "~/code/acme-web", "修好 CI 的快取設定"], t1: ["generic", "~/code/infra", "檢查 terraform plan"], t2: ["generic", "~/code/data-pipeline", "重跑昨天失敗的批次"] },
  },
};

// Sessions whose program turns mouse reporting on (button-event tracking, SGR encoding), like a
// full-screen Claude Code: clicks go to the program, Shift/Option-drag selects text.
const MOUSE_REPORTING = new Set(["studio|t2"]);

function screenFor(host, target) {
  const s = hosts[host].screen[target];
  const body = typeof s === "string" ? paint(screens[s]()) : paint(screens.generic(s[1], s[2]));
  return MOUSE_REPORTING.has(`${host}|${target}`) ? `${E}?1002h${E}?1006h` + body : body;
}

// ---- issues and spectra ---------------------------------------------------------------------
const STATUSES = ["進行中", "檢驗中", "測試站待檢驗", "正式站待檢驗", "已上線待檢驗", "可處理", "討論中", "已完成"];
const PALETTE = ["#e5534b", "#d29922", "#57ab5a", "#539bf5", "#986ee2", "#c96198", "#768390"];
const board = { statuses: STATUSES, colors: Object.fromEntries(STATUSES.slice(0, -1).map((s, i) => [s, PALETTE[i % PALETTE.length]])), done: "已完成" };
const issue = (id, title, status, day, labels = []) => ({ id, title, url: `https://github.com/example/acme-web/issues/${id}`, updatedAt: `2026-11-${day}T09:00:00Z`, status, labels: [...labels, status].filter((l) => l !== "（無狀態）") });
const issuesData = {
  root: `${HOME}/acme-web`,
  provider: "github",
  scope: "mine",
  board,
  issues: [
    issue(42, "結帳頁金額四捨五入差 1 元", "進行中", 30, ["bug"]),
    issue(38, "購物車在 iOS Safari 無法捲動", "進行中", 28, ["bug", "ios"]),
    issue(35, "新增免運門檻設定", "檢驗中", 27, ["feature"]),
    issue(31, "訂單匯出 CSV 編碼錯誤", "測試站待檢驗", 25, ["bug"]),
    issue(29, "會員等級折扣規則", "可處理", 22, ["feature"]),
    issue(27, "首頁圖片 lazy loading", "可處理", 21, ["perf"]),
    issue(24, "多幣別顯示", "討論中", 18, ["feature"]),
    issue(19, "登入頁加上記住我", "已完成", 12, ["feature"]),
  ],
};
// `scope: "all"`: every open issue, including ones assigned to others.
const allIssuesData = {
  ...issuesData,
  scope: "all",
  issues: [...issuesData.issues, issue(44, "商品頁 SEO 標題重複", "可處理", 29, ["bug", "seo"]), issue(40, "API 文件補上錯誤碼", "（無狀態）", 26, ["docs"])],
};
// buildbox runs an agent from before scopes and labels: it ignores `scope` and sends neither field.
const oldIssuesData = { ...issuesData, scope: undefined, issues: issuesData.issues.map(({ labels, ...i }) => i) };

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 1, 9);
const change = (name, done, total, proposer, created, ageDays, docs) => ({
  name,
  progress: total ? { complete: done, total } : null,
  proposer,
  createdAt: created,
  modifiedAt: NOW - ageDays * DAY,
  docs,
});
const fullDocs = (caps) => ["proposal.md", "design.md", "tasks.md", ...caps.map((c) => `specs/${c}/spec.md`)];
// The `skills` reply: all three sources, a plugin entry with an argument hint (fictional names).
const skillsData = {
  dir: `${HOME}/acme-web`,
  truncated: false,
  skills: [
    { name: "deploy-preview", description: "Build and deploy a preview of the current branch.", argumentHint: null, source: "project", kind: "skill" },
    { name: "release-notes", description: "Draft release notes from merged pull requests.", argumentHint: "[tag]", source: "project", kind: "command" },
    { name: "csr-report", description: "End-of-task work report for claude-session-remote.", argumentHint: null, source: "personal", kind: "skill" },
    { name: "spectra-apply", description: "Implement or resume tasks for an identified Spectra change.", argumentHint: null, source: "personal", kind: "skill" },
    { name: "spectra-archive", description: "Archive an identified, completed Spectra change.", argumentHint: null, source: "personal", kind: "skill" },
    { name: "notes:summarize", description: "Summarize a page into the notes vault.", argumentHint: "<url>", source: "plugin", kind: "skill" },
  ],
};

const spectraData = {
  root: `${HOME}/acme-web`,
  specDir: "openspec",
  truncated: false,
  active: [
    change("checkout-rounding-fix", 3, 5, "Alex", "2026-11-29", 0.2, fullDocs(["checkout"])),
    change("free-shipping-threshold", 6, 6, "Mina", "2026-11-26", 1, fullDocs(["shipping", "admin-settings"])),
    change("member-tier-discounts", 0, 8, "Alex", "2026-11-24", 3, ["proposal.md", "tasks.md"]),
  ],
  parked: [change("multi-currency", null, 0, "Mina", "2026-11-10", 15, ["proposal.md"])],
  archived: [
    change("2026-11-20-remember-me-login", 7, 7, "Alex", "2026-11-14", 11, fullDocs(["auth"])),
    change("2026-11-08-order-csv-export", 5, 5, "Mina", "2026-11-03", 23, fullDocs(["orders"])),
  ],
};
const docs = {
  "active/checkout-rounding-fix/proposal.md": `## Why

結帳頁在多件商品時，總金額會和收據差 1 元。原因是每一項先四捨五入再加總，誤差累積。

## What Changes

- 總金額改成**先加總、再四捨五入**到整數元。
- 單項小計仍顯示到小數一位，只影響最後的總額。
- 補上多件商品的測試案例。

## Capabilities

### Modified Capabilities

- \`checkout\`: 總金額的計算順序

## Impact

- 影響檔案：\`src/cart/total.ts\`、\`src/cart/total.test.ts\`
- 不影響已成立的訂單。
`,
};

// ---- connection -----------------------------------------------------------------------------
function startHost(host) {
  const h = hosts[host];
  const leases = new Map(); // origin|target -> seq
  const ws = new WebSocket(HUB, { headers: { Authorization: `Bearer ${TOKENS[host]}` } });
  const send = (f) => ws.readyState === 1 && ws.send(JSON.stringify(f));
  const snapshot = () =>
    send({ type: "snapshot", terminals: h.terms, at: Date.now(), launchers: h.launchers ?? [{ id: "claude", label: "Claude Code" }], defaultLauncher: h.defaultLauncher ?? "claude" });
  const term = (origin, target, data) => {
    const key = `${origin}|${target}`;
    if (!leases.has(key)) return;
    const seq = leases.get(key) + 1;
    leases.set(key, seq);
    const f = { type: "term", origin, target, seq, cols: COLS, rows: ROWS, data: Buffer.from(data).toString("base64") };
    if (seq === 1) f.reset = true;
    send(f);
  };
  const setStatus = (target, status, extra = {}) => {
    const r = h.terms.find((x) => x.address === target);
    delete r.statusKind;
    delete r.statusMsg;
    Object.assign(r, { status }, extra);
    send({ type: "status", terminal: r, at: Date.now() });
  };
  const ok = (cmd, data = {}) => send({ type: "result", id: cmd.id, origin: cmd.origin, ok: true, data });

  ws.onopen = () => {
    console.log(`${host} connected`);
    snapshot();
  };
  ws.onclose = (e) => {
    console.log(`${host} closed ${e.code} ${e.reason}; reconnecting`);
    setTimeout(() => startHost(host), 1000);
  };
  ws.onerror = (e) => console.log(`${host} error ${e.message ?? ""}`);
  ws.onmessage = (ev) => {
    const cmd = JSON.parse(ev.data);
    if (cmd.type !== "cmd") return;
    const { action, target, origin } = cmd;
    switch (action) {
      case "list":
        return ok(cmd, h.terms);
      case "watch": {
        const key = `${origin}|${target}`;
        const fresh = !leases.has(key);
        if (fresh) leases.set(key, 0);
        ok(cmd, { leaseMs: 30_000 });
        if (fresh) setTimeout(() => term(origin, target, screenFor(host, target)), 80);
        return;
      }
      case "unwatch":
        leases.delete(`${origin}|${target}`);
        return ok(cmd);
      case "key":
        ok(cmd);
        if (host === "studio" && target === "t1" && (cmd.key === "1" || cmd.key === "enter") && h.screen.t1 === "acme-web-permission") {
          h.screen.t1 = "acme-web-running";
          setStatus("t1", "working");
          for (const [k] of leases) if (k.endsWith("|t1")) term(k.split("|")[0], "t1", screenFor(host, "t1"));
          setTimeout(() => {
            h.screen.t1 = "acme-web-done";
            const r = h.terms.find((x) => x.address === "t1");
            r.turn += 1;
            setStatus("t1", "idle");
            for (const [k] of leases) if (k.endsWith("|t1")) term(k.split("|")[0], "t1", screenFor(host, "t1"));
          }, 2200);
        }
        return;
      case "send":
      case "interrupt":
      case "mouse":
        return ok(cmd);
      case "create": {
        const options = h.launchers ?? [{ id: "claude", label: "Claude Code" }];
        const id = cmd.launcher ?? h.defaultLauncher ?? "claude";
        if (!options.some((o) => o.id === id)) return send({ type: "result", id: cmd.id, origin, ok: false, error: "launcher_not_allowed" });
        // Either beside a sibling (`target`) or in a named directory (`cwd`), like the real agent.
        if (cmd.cwd !== undefined && (target !== undefined || typeof cmd.cwd !== "string" || !cmd.cwd.startsWith(`${HOME}/`)))
          return send({ type: "result", id: cmd.id, origin, ok: false, error: "cwd_not_allowed" });
        const sib = h.terms.find((x) => x.address === target);
        if (cmd.cwd === undefined && !sib) return send({ type: "result", id: cmd.id, origin, ok: false, error: "target_not_allowed" });
        const dir = cmd.cwd ?? sib.cwd;
        const address = `t${(h.terms.length + 20).toString(36)}`;
        const rec =
          id === "claude"
            ? { address, agent: "claude-code", cwd: dir, state: "live", status: "idle", turn: 0, ...(cmd.text ? { name: cmd.text } : {}) }
            : { address, agent: "", cwd: dir, state: "live", status: "", turn: 0, launcher: id, ...(cmd.text ? { name: cmd.text } : {}) };
        if (sib?.where) rec.where = `${sib.where.split(" / ")[0]} / ${cmd.text ?? id}`;
        h.terms.push(rec);
        h.screen[address] = ["generic", dir.replace(HOME, "~/code"), cmd.text ?? "新 session"];
        ok(cmd, { address });
        return snapshot();
      }
      case "post-report": {
        // Like the real agent: only the current report, only with an issue; the comment URL comes back.
        const r = h.terms.find((x) => x.address === target)?.report;
        if (!r || r.id !== cmd.text) return send({ type: "result", id: cmd.id, origin, ok: false, error: "report_changed" });
        if (r.issue === null) return send({ type: "result", id: cmd.id, origin, ok: false, error: "no_issue" });
        r.postedUrl ??= `${ISSUE_URL}/${r.issue}#issuecomment-2002`;
        ok(cmd, { url: r.postedUrl });
        return snapshot();
      }
      case "issues":
        if (host === "buildbox") return ok(cmd, oldIssuesData);
        return ok(cmd, cmd.scope === "all" ? allIssuesData : issuesData);
      case "spectra":
        return ok(cmd, spectraData);
      case "skills":
        console.log(`${host} skills ${target}`);
        // buildbox plays an agent older than the `skills` action.
        if (host === "buildbox") return send({ type: "result", id: cmd.id, origin, ok: false, error: "action_not_allowed" });
        return ok(cmd, skillsData);
      case "spectra-doc": {
        const text = docs[cmd.text] ?? `# ${cmd.text.split("/").at(-1)}\n\n（示範內容）\n`;
        return ok(cmd, { ref: cmd.text, text, modifiedAt: NOW });
      }
      default:
        return send({ type: "result", id: cmd.id, origin, ok: false, error: "action_not_allowed" });
    }
  };
}

for (const host of Object.keys(hosts)) startHost(host);
