// Checks the dashboard against the mock agents in a real Chrome at several widths (demo/run.sh check).
// Exit code 1 when any check fails. Screenshots of the session panel head go to demo/out/check/.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const PAGE = process.env.DEMO_URL ?? "http://127.0.0.1:8799/";
const OUT = new URL("./out/check/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
// Phones (iPhone SE … Pro Max), the 600 px panel breakpoint, and desktop where list and panel sit side by side.
const WIDTHS = (process.env.DEMO_WIDTHS ?? "320,360,393,430,600,900,1100,1400").split(",").map(Number);
const MIN_TITLE_PX = 120;

const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
  return ok;
};

const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const w of WIDTHS) {
    const mobile = w < 900;
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile, colorScheme: "dark", locale: "zh-TW" });
    const p = await ctx.newPage();
    // Every `cmd` action the page sends, to check what a UI step did or did not send.
    const sentCmds = [];
    p.on("websocket", (ws) =>
      ws.on("framesent", (f) => {
        try {
          const m = JSON.parse(String(f.payload));
          if (m.type === "cmd") sentCmds.push(m.action);
        } catch {}
      }),
    );
    const sentCount = (action) => sentCmds.filter((a) => a === action).length;
    // A dialog means page text ran as script (a recap carries markup on purpose).
    p.on("dialog", (d) => {
      check(false, `${w}px: unexpected dialog "${d.message()}"`);
      void d.dismiss();
    });
    await p.goto(PAGE);
    await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });

    // Session list.
    const hosts = await p.locator("#host-line").innerText();
    check(["studio", "laptop", "buildbox"].every((h) => hosts.includes(h)), `${w}px: all three demo hosts online (got "${hosts}")`);
    check((await p.locator("#needs-list .row").count()) === 2, `${w}px: two sessions under 需要輸入`);

    // Session panel: answer card and a readable name.
    await p.locator("#needs-list .row", { hasText: "acme-web / 1" }).click();
    await p.locator("#answer-options button").first().waitFor({ timeout: 10_000 });
    check((await p.locator("#answer-options button").count()) === 3, `${w}px: answer card shows three options`);
    const noRecap = await p.locator("#p-recap").evaluate((el) => ({ hidden: el.hidden, text: el.textContent }));
    check(noRecap.hidden && noRecap.text === "", `${w}px: the panel shows no recap for a session without one (got ${JSON.stringify(noRecap)})`);
    const m = await p.evaluate(() => {
      const t = document.querySelector("#p-label");
      return {
        title: Math.round(t.getBoundingClientRect().width),
        cut: t.scrollWidth > t.clientWidth,
        text: t.textContent,
        metaH: Math.round(document.querySelector("#p-meta").getBoundingClientRect().height),
      };
    });
    check(m.text === "acme-web / 1", `${w}px: panel name is "acme-web / 1" (got "${m.text}")`);
    check(!m.cut && m.title >= MIN_TITLE_PX, `${w}px: panel name fully visible and at least ${MIN_TITLE_PX}px wide (got ${m.title}px, cut=${m.cut})`);
    check(m.metaH <= 24, `${w}px: host · address · status on one line (got ${m.metaH}px high)`);
    await p.locator("#panel .panel-head").screenshot({ path: `${OUT}head-${w}.png` });

    // Skill hints: `/` suggestions fill the prompt box without sending and are fetched once per session.
    const box = p.locator("#prompt");
    const sends = sentCount("send");
    await box.fill("");
    await box.pressSequentially("/spe");
    await p.locator("#skill-suggest .skill-item").first().waitFor({ timeout: 10_000 }).catch(() => {});
    const sug = await p.locator("#skill-suggest .skill-name").allInnerTexts();
    check(sug.join(",") === "/spectra-apply,/spectra-archive", `${w}px: typing /spe suggests spectra-apply and spectra-archive (got ${JSON.stringify(sug)})`);
    const fits = await p.locator("#skill-suggest").evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth + 0.5 && el.scrollWidth <= el.clientWidth + 1);
    check(fits, `${w}px: the suggestion list fits the page width`);
    const sugBox = await p.locator("#skill-suggest").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), prompt: Math.round(document.querySelector("#prompt").getBoundingClientRect().top) };
    });
    check(sugBox.top >= 0 && sugBox.bottom <= sugBox.prompt, `${w}px: the suggestion list sits on screen right above the prompt box (got ${JSON.stringify(sugBox)})`);
    if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.screenshot({ path: `${OUT}skills-suggest-${w}.png` });
    await box.press("Enter");
    check((await box.inputValue()) === "/spectra-apply ", `${w}px: Enter fills /spectra-apply (got ${JSON.stringify(await box.inputValue())})`);
    check(await p.locator("#skill-suggest").isHidden(), `${w}px: filling hides the suggestion list`);
    await box.fill("");
    await box.pressSequentially("/dep");
    await p.locator("#skill-suggest .skill-item").first().waitFor({ timeout: 10_000 }).catch(() => {});
    check(sentCount("skills") === 1, `${w}px: the skill list is requested once for the session (got ${sentCount("skills")})`);
    await box.press("Escape");
    check(await p.locator("#skill-suggest").isHidden(), `${w}px: Esc hides the suggestion list`);

    // Skills panel: grouped by source, filter, pick replaces the prompt and focuses it, refresh requests again.
    await box.fill("hello");
    const promptTopBefore = await box.evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));
    await p.locator("#skills-open").click();
    await p.locator("#skill-list .skill-item").first().waitFor({ timeout: 10_000 }).catch(() => {});
    const groupsShown = await p.locator("#skill-list .skill-group").allInnerTexts();
    check(groupsShown.join(",") === "專案,個人,Plugin", `${w}px: the Skills panel groups 專案 / 個人 / Plugin (got ${JSON.stringify(groupsShown)})`);
    const promptTop = promptTopBefore;
    const placed = await p.evaluate(() => {
      const r = document.querySelector("#skill-panel").getBoundingClientRect();
      const box = document.querySelector("#prompt").getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), promptView: Math.round(box.top), prompt: Math.round(box.top + window.scrollY) };
    });
    check(placed.prompt === promptTop && placed.top >= 0 && placed.bottom <= placed.promptView, `${w}px: the Skills panel opens above the prompt box without moving it (got ${JSON.stringify(placed)}, prompt was at ${promptTop})`);
    if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.screenshot({ path: `${OUT}skills-panel-${w}.png` });
    // With the panel open, typing `/` in the prompt box shows no suggestion list on top of it.
    await box.fill("/sp");
    await p.waitForTimeout(150);
    check(await p.locator("#skill-suggest").isHidden(), `${w}px: no suggestion list over the open Skills panel`);
    await box.fill("hello");
    await p.locator("#skill-filter").fill("vault");
    const filtered = await p.locator("#skill-list .skill-name").allInnerTexts();
    check(filtered.join(",") === "/notes:summarize", `${w}px: the filter matches descriptions (got ${JSON.stringify(filtered)})`);
    await p.locator("#skill-list .skill-item").first().click();
    const picked = await p.evaluate(() => ({ value: document.querySelector("#prompt").value, focused: document.activeElement?.id, open: !document.querySelector("#skill-panel").hidden }));
    check(picked.value === "/notes:summarize " && picked.focused === "prompt" && !picked.open, `${w}px: picking replaces the prompt, closes the panel and focuses the box (got ${JSON.stringify(picked)})`);
    check(sentCount("send") === sends, `${w}px: skill hints sent no prompt`);
    await p.locator("#skills-open").click();
    await p.locator("#skill-refresh").click();
    await p.locator("#skill-list .skill-item").first().waitFor({ timeout: 10_000 }).catch(() => {});
    check(sentCount("skills") === 2, `${w}px: 重新整理 requests the list again (got ${sentCount("skills")})`);
    await p.locator("#skill-close").click();
    await box.fill("");

    // An agent without `skills` (buildbox): the list says so, and the prompt box still sends.
    await p.goto(PAGE);
    await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });
    await p.locator("#groups .row", { hasText: "infra / 1" }).first().click();
    await box.fill("");
    await box.pressSequentially("/");
    await p.locator("#skill-suggest .skill-status", { hasText: "無法取得" }).waitFor({ timeout: 10_000 }).catch(() => {});
    const failText = await p.locator("#skill-suggest .skill-status").innerText().catch(() => "");
    check(failText.startsWith("無法取得 skill 清單") && failText.includes("action_not_allowed"), `${w}px: an older agent shows 無法取得 skill 清單 (got ${JSON.stringify(failText)})`);
    await box.press("Enter");
    check((await box.inputValue()) === "/\n", `${w}px: with no suggestion, Enter is left to the prompt box (got ${JSON.stringify(await box.inputValue())})`);
    await box.fill("/status");
    const sendsOld = sentCount("send");
    await p.locator("#send").click();
    await p.waitForFunction(() => document.querySelector("#prompt").value === "", null, { timeout: 10_000 }).catch(() => {});
    check(sentCount("send") === sendsOld + 1, `${w}px: an older agent still gets the prompt sent`);
    // Back to acme-web / 1 for the checks below.
    await p.goto(PAGE);
    await p.locator("#needs-list .row", { hasText: "acme-web / 1" }).click();
    await p.locator("#answer-options button").first().waitFor({ timeout: 10_000 });

    // 複製: the live screen without a selection, the selected text in the reading view.
    if (!mobile) {
      await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(PAGE).origin });
      const clip = () => p.evaluate(() => navigator.clipboard.readText());
      await p.locator("#copy-screen").click();
      await p.locator("#p-feedback", { hasText: "已複製" }).waitFor({ timeout: 5_000 }).catch(() => {});
      const all = await clip();
      check(all.includes("Do you want to proceed?") && all.includes("Esc to cancel") && !all.endsWith("\n"), `${w}px: 複製 copies the screen (got "${all.slice(-60)}")`);
      await p.locator("#read-toggle").click();
      const picked = await p.evaluate(() => {
        const line = [...document.querySelectorAll("#read-view > div")].find((d) => d.textContent.includes("Do you want to proceed?"));
        const r = document.createRange();
        r.selectNodeContents(line);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
        return line.textContent;
      });
      await p.locator("#copy-screen").click();
      await p.waitForTimeout(300);
      const sel = await clip();
      check(sel === picked, `${w}px: 複製 copies the reading-view selection (got "${sel.slice(0, 60)}")`);
      await p.evaluate(() => getSelection().removeAllRanges());
      await p.locator("#read-toggle").click();

      // acme-web / 2 reports the mouse: a plain drag goes to the program, a Shift-drag selects text.
      await p.locator("#groups .row", { hasText: "acme-web / 2" }).first().click();
      await p.waitForTimeout(1_000);
      // A screen taller than the panel is scrolled to its bottom: bring its first row into view.
      await p.locator("#term-screen").evaluate((el) => (el.scrollTop = 0));
      const box = await p.locator("#term-screen .xterm-screen").boundingBox();
      const drag = async (key) => {
        if (key) await p.keyboard.down(key);
        await p.mouse.move(box.x + 5, box.y + 8);
        await p.mouse.down();
        await p.mouse.move(box.x + 120, box.y + 8, { steps: 8 }); // within the first row
        await p.mouse.up();
        if (key) await p.keyboard.up(key);
        await p.waitForTimeout(300);
      };
      await p.locator("#copy-screen").click();
      await p.waitForTimeout(300);
      const whole = await clip();
      await drag("Shift");
      await p.locator("#copy-screen").click();
      await p.waitForTimeout(300);
      const dragged = await clip();
      check(dragged !== "" && !dragged.includes("\n") && dragged.length < whole.length, `${w}px: Shift-drag selects text while the program reports the mouse (got ${dragged.length} of ${whole.length} chars: "${dragged.slice(0, 60)}")`);
      await p.locator("#needs-list .row", { hasText: "acme-web / 1" }).click();
      await p.locator("#answer-options button").first().waitFor({ timeout: 10_000 });
      await ctx.clearPermissions(); // the 開啟通知 check below needs the default permission state
    }

    // Issues and Spectra sit in the top bar for the selected session's workspace, not in the panel.
    const tools = await p.evaluate(() => ({
      inPanel: document.querySelectorAll("#panel #issues-open, #panel #spectra-open").length,
      shown: !document.querySelector("#ws-tools").hidden,
      enabled: !document.querySelector("#issues-open").disabled && !document.querySelector("#spectra-open").disabled,
      overflow: document.querySelector(".bar").scrollWidth - document.querySelector(".bar").clientWidth,
    }));
    check(tools.inPanel === 0 && tools.shown && tools.enabled && tools.overflow <= 0, `${w}px: Issues/Spectra are in the top bar, enabled, header not overflowing (got ${JSON.stringify(tools)})`);
    await p.locator("#issues-open").click();
    check(await p.locator("#i-groups li").first().waitFor({ timeout: 10_000 }).then(() => true, () => false), `${w}px: Issues view lists issues`);
    // ▶ can start on any online host: the view's host is preselected; another host asks for a directory.
    const iHosts = await p.evaluate(() => ({
      shown: !document.querySelector("#i-start-on").hidden,
      options: [...document.querySelectorAll("#i-host option")].map((o) => o.value),
      value: document.querySelector("#i-host").value,
      cwdShown: !document.querySelector("#i-cwd-wrap").hidden,
    }));
    check(iHosts.shown && iHosts.options.join(",") === "buildbox,laptop,studio" && iHosts.value === "studio" && !iHosts.cwdShown, `${w}px: issue view offers every online host with studio preselected (got ${JSON.stringify(iHosts)})`);
    await p.locator("#i-host").selectOption("laptop");
    check((await p.locator("#i-cwd-wrap").isVisible()) && (await p.locator("#i-cwd").inputValue()) === "/Users/demo/code/acme-web", `${w}px: laptop shows 目錄 prefilled with the issue list root`);
    if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.locator("#issues").screenshot({ path: `${OUT}issues-host-${w}.png` });
    await p.locator("#i-cwd").fill("");
    check(await p.locator(".i-start").first().isDisabled(), `${w}px: an empty 目錄 disables ▶`);
    await p.locator("#i-host").selectOption("studio");
    check((await p.locator("#i-cwd-wrap").isHidden()) && (await p.locator(".i-start").first().isEnabled()), `${w}px: back to studio hides 目錄 and enables ▶`);
    if (w === WIDTHS.at(-1)) {
      // Start once on laptop, at the last width only, since it changes the mock's state.
      await p.locator("#i-host").selectOption("laptop");
      await p.locator(".i-start").first().click();
      const started = await p.locator("#p-meta").filter({ hasText: "laptop" }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
      check(started, `${w}px: ▶ on laptop selects the new session on laptop`);
      await p.locator("#issues-open").click();
      await p.locator("#i-groups li").first().waitFor({ timeout: 10_000 });
    }
    // Tabs and filters: 全部 open loads once with scope all; keyword and label chips filter both tabs.
    {
      await p.evaluate(() => {
        window.__issueCmds = [];
        const send = WebSocket.prototype.send;
        if (!window.__sendPatched) {
          window.__sendPatched = true;
          WebSocket.prototype.send = function (d) {
            try {
              const f = JSON.parse(d);
              if (f.type === "cmd" && f.action === "issues") window.__issueCmds.push(f.scope ?? "mine");
            } catch {}
            return send.call(this, d);
          };
        }
      });
      const ids = () => p.locator("#i-groups .i-id").allInnerTexts();
      const tabSel = () => p.evaluate(() => [...document.querySelectorAll('#issues [role="tab"]')].map((b) => `${b.textContent}:${b.getAttribute("aria-selected")}`).join(","));
      check((await tabSel()) === "指派給我:true,全部 open:false", `${w}px: Issues opens on 指派給我 (got ${await tabSel()})`);
      await p.getByRole("tab", { name: "全部 open" }).click();
      const allShown = await p.locator("#i-groups .i-id", { hasText: "#44" }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
      check(allShown && (await tabSel()) === "指派給我:false,全部 open:true", `${w}px: 全部 open lists issues assigned to others (#44)`);
      await p.getByRole("tab", { name: "指派給我" }).click();
      const mineIds = await ids();
      await p.getByRole("tab", { name: "全部 open" }).click();
      await p.getByRole("tab", { name: "指派給我" }).click();
      const sent = await p.evaluate(() => window.__issueCmds.join(","));
      check(!mineIds.includes("#44") && sent === "all", `${w}px: each tab loads once; switching back sends nothing (sent ${sent}, mine ${mineIds.join(" ")})`);
      await p.locator("#i-q").fill("#42");
      check((await ids()).join(",") === "#42", `${w}px: keyword #42 leaves only #42 (got ${(await ids()).join(",")})`);
      await p.locator("#i-q").fill("zzz");
      check((await p.locator("#i-status").innerText()) === "沒有符合篩選的 issue。", `${w}px: no match says 沒有符合篩選的 issue。`);
      await p.locator("#i-q").fill("");
      const chips = await p.locator("#i-labels .chip").allInnerTexts();
      check(chips.join(",") === "bug 3,feature 4,ios 1,perf 1", `${w}px: label chips skip board statuses, A→Z with counts (got ${chips.join(",")})`);
      await p.locator("#i-labels .chip", { hasText: /^bug / }).click();
      const bugMine = (await ids()).sort().join(",");
      check(bugMine === "#31,#38,#42", `${w}px: the bug chip keeps #31 #38 #42 (got ${bugMine})`);
      await p.getByRole("tab", { name: "全部 open" }).click();
      const bugAll = (await ids()).sort().join(",");
      const pressed = await p.locator("#i-labels .chip", { hasText: /^bug / }).getAttribute("aria-pressed");
      check(bugAll === "#31,#38,#42,#44" && pressed === "true", `${w}px: the bug filter is kept on 全部 open (got ${bugAll}, pressed ${pressed})`);
      const overflow = await p.evaluate(() => {
        const box = document.querySelector("#issues");
        return box.scrollWidth - box.clientWidth;
      });
      check(overflow <= 0, `${w}px: the issue view has no horizontal overflow (${overflow}px)`);
      if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.locator("#issues").screenshot({ path: `${OUT}issues-filter-${w}.png` });
      await p.locator("#i-labels .chip", { hasText: /^bug / }).click();
      await p.getByRole("tab", { name: "指派給我" }).click();
    }
    // Spectra from the top bar replaces the open issue view.
    await p.locator("#spectra-open").click();
    check(await p.locator(".s-row").first().waitFor({ timeout: 10_000 }).then(() => true, () => false), `${w}px: Spectra view lists changes`);
    check(await p.locator("#issues").isHidden(), `${w}px: opening Spectra closes the issue view`);
    // With a session selected, apply replaces its prompt box text and sends nothing.
    await p.evaluate(() => {
      window.__sent = [];
      if (window.__sendAll) return;
      window.__sendAll = true;
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (d) {
        try {
          const f = JSON.parse(d);
          if (f.type === "cmd") window.__sent.push(f.action);
        } catch {}
        return send.call(this, d);
      };
      document.querySelector("#prompt").value = "hello";
    });
    await p.locator(".s-row").first().click();
    await p.locator(".s-cmd", { hasText: "apply" }).first().click();
    const filled = { prompt: await p.locator("#prompt").inputValue(), spectra: await p.locator("#spectra").isHidden(), sent: await p.evaluate(() => window.__sent) };
    check(filled.spectra && filled.prompt === "/spectra-apply checkout-rounding-fix" && !filled.sent.includes("send"), `${w}px: apply replaces the selected session's prompt text and sends nothing (got ${JSON.stringify(filled)})`);
    await p.locator("#prompt").fill("");

    // An agent from before scopes and labels: 指派給我 still lists; 全部 open says the agent is too old.
    await p.goto(PAGE);
    await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });
    check(await p.locator("#ws-tools").isHidden(), `${w}px: the main page with no session selected has no Issues/Spectra`);
    await p.locator("#groups .row", { hasText: "acme-web / ci" }).first().click();
    await p.locator("#issues-open").click();
    const oldListed = await p.locator("#i-groups li").first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
    await p.getByRole("tab", { name: "全部 open" }).click();
    const tooOld = await p.locator("#i-status", { hasText: "這台主機的 agent 版本太舊" }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
    check(oldListed && tooOld && (await p.locator("#i-groups li").count()) === 0 && (await p.locator("#i-labels").isHidden()), `${w}px: an old agent lists 指派給我 and 全部 open says it is too old`);

    // Agent select in the create form: studio offers Claude Code and Codex; buildbox offers one option.
    await p.goto(PAGE);
    await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });

    // Claude Code recaps: an extra line with its age, clamped to two lines, markup shown as text, full text in the panel.
    const recapOf = (label) => p.locator("#groups .row", { hasText: label }).first().locator(".recap");
    const short = await recapOf("acme-web / 2").innerText().catch(() => "");
    check(short.includes("首頁圖片改成 lazy loading") && short.includes("12 分鐘前"), `${w}px: acme-web / 2 shows its recap and 12 分鐘前 (got "${short}")`);
    check((await p.locator("#needs-list .row", { hasText: "acme-web / 1" }).locator(".recap").count()) === 0, `${w}px: a session without a recap has no recap line`);
    const markup = await recapOf("infra / 1").evaluate((el) => ({ text: el.textContent, imgs: el.querySelectorAll("img").length })).catch(() => ({ text: "", imgs: -1 }));
    check(markup.text.includes("<img src=x onerror=alert(1)>") && markup.imgs === 0, `${w}px: markup in a recap is shown as text (got ${JSON.stringify(markup)})`);
    check(markup.text.includes("3 小時前"), `${w}px: infra / 1 recap reads 3 小時前`);

    // Claude Code session names: after the host in the row's second line, markup shown as text, found by the search.
    const subOf = (label) => p.locator("#groups .row", { hasText: label }).first().locator(".sub");
    const named = await subOf("api-gateway / 1").innerText().catch(() => "");
    check(named.includes("rate-limit-monitor"), `${w}px: api-gateway / 1 shows its session name (got "${named}")`);
    const nameMarkup = await subOf("data-pipeline / 1").evaluate((el) => ({ text: el.textContent, bs: el.querySelectorAll("b").length })).catch(() => ({ text: "", bs: -1 }));
    check(nameMarkup.text.includes("<b>x</b>") && nameMarkup.bs === 0, `${w}px: markup in a session name is shown as text (got ${JSON.stringify(nameMarkup)})`);
    const clamp = await recapOf("mobile-app / 2").evaluate((el) => {
      const text = el.querySelector(".recap-text");
      const age = el.querySelector(".recap-age");
      const lh = parseFloat(getComputedStyle(text).lineHeight);
      const box = el.getBoundingClientRect();
      const a = age?.getBoundingClientRect();
      const ageVisible = Boolean(a && a.width > 0 && a.right <= box.right + 0.5 && a.bottom <= box.bottom + 0.5);
      return { h: text.clientHeight, full: text.scrollHeight, lh, age: age?.textContent ?? "", ageVisible };
    }).catch(() => ({ h: 0, full: 0, lh: 0, age: "", ageVisible: false }));
    check(clamp.h > 0 && clamp.h <= Math.ceil(clamp.lh * 2) + 1 && clamp.full > clamp.h, `${w}px: a long recap is clamped to two lines (got ${JSON.stringify(clamp)})`);
    check(clamp.age === "3 天前" && clamp.ageVisible, `${w}px: a clamped recap still shows its age (got ${JSON.stringify(clamp)})`);
    await p.locator("#groups .row", { hasText: "mobile-app / 2" }).first().click();
    const panel = await p.locator("#p-recap").innerText().catch(() => "");
    check(panel.includes("等推播一起發") && panel.includes("3 天前"), `${w}px: the panel shows the whole recap and 3 天前 (got "${panel.slice(-40)}")`);
    if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.screenshot({ path: `${OUT}recap-${w}.png` });
    await p.goto(PAGE);
    await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });

    // Session reports: posting label on rows, the 待處理回報 inbox, and the panel's 貼到 issue / 接手.
    const labelOf = (label) => p.locator("#groups .row", { hasText: label }).first().locator(".report-label").innerText().catch(() => "");
    const labels = { docs: await labelOf("docs-site / 1"), api: await labelOf("api-gateway / 1"), pipe: await labelOf("data-pipeline / 1"), ci: await labelOf("acme-web / ci") };
    check(labels.docs === "已貼" && labels.api === "待確認" && labels.pipe === "未貼" && labels.ci === "回報格式錯誤", `${w}px: report labels 已貼 / 待確認 / 未貼 / 回報格式錯誤 (got ${JSON.stringify(labels)})`);
    check((await p.locator("#reports").isVisible()) && (await p.locator("#reports-list .row", { hasText: "api-gateway / 1" }).count()) === 1, `${w}px: 待處理回報 lists api-gateway / 1`);
    check((await p.locator("#reports-list .row", { hasText: "docs-site / 1" }).count()) === 0, `${w}px: a posted report without decisions is not in 待處理回報`);
    await p.locator("#groups .row", { hasText: "api-gateway / 1" }).first().click();
    const rep = await p.locator("#p-report").innerText().catch(() => "");
    check(rep.includes("#31") && rep.includes("告警門檻要設多少？") && rep.includes("npm test"), `${w}px: the panel shows the whole report (got "${rep.slice(0, 60)}")`);
    check(await p.locator("#post-report").isVisible(), `${w}px: 貼到 issue shown for a review report`);
    await p.locator("#handoff-open").click();
    check((await p.locator("#handoff-reminder").isVisible()) && (await p.locator("#handoff-start").isEnabled()), `${w}px: 接手 shows the unposted reminder and 開始 stays enabled`);
    // Another host asks for a directory: prefilled with the session's Claude Code dir, and wide enough to read.
    await p.locator("#handoff-host").selectOption("studio");
    const cwd = await p.evaluate(() => {
      const input = document.querySelector("#handoff-cwd");
      const form = document.querySelector("#handoff");
      return { shown: !document.querySelector("#handoff-cwd-wrap").hidden, value: input.value, ratio: input.getBoundingClientRect().width / form.getBoundingClientRect().width };
    });
    check(cwd.shown && cwd.value === "/Users/demo/code/api-gateway", `${w}px: 接手 on another host shows 目錄 prefilled with the session's dir (got ${JSON.stringify(cwd)})`);
    check(cwd.ratio > 0.6, `${w}px: 接手 目錄 field spans most of the form (got ${cwd.ratio.toFixed(2)})`);
    if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.locator("#handoff").screenshot({ path: `${OUT}handoff-${w}.png` });
    if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.screenshot({ path: `${OUT}report-${w}.png` });
    if (w === WIDTHS.at(-1)) {
      // Post once, at the last width only, since it changes the mock's state.
      await p.locator("#post-report").click();
      const posted = await p
        .locator("#groups .row", { hasText: "api-gateway / 1" })
        .first()
        .locator(".report-label", { hasText: "已貼" })
        .waitFor({ timeout: 10_000 })
        .then(() => true, () => false);
      check(posted, `${w}px: 貼到 issue turns the row label into 已貼`);
    }
    await p.goto(PAGE);
    await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });

    const tagged = p.locator("#groups .row", { hasText: "購物車重構" }).filter({ hasText: "Codex" });
    check((await tagged.count()) === 1, `${w}px: tagged Codex session listed with its launcher label`);
    check((await tagged.locator(".pill").innerText().catch(() => "")) === "?", `${w}px: tagged Codex session shows status ?`);
    // acme-web spans studio (Claude Code, Codex) and buildbox (one option): switching hosts rebuilds the select.
    await p.getByRole("button", { name: "在 acme-web 新建 session" }).click();
    await p.locator("#create-host").selectOption("buildbox");
    check(await p.locator("#create-launcher-wrap").isHidden(), `${w}px: switching to buildbox hides the agent select`);
    check(await p.locator("#create-skill-note").isVisible(), `${w}px: buildbox (one launcher without csr-report) still shows the skill notice`);
    await p.locator("#create-host").selectOption("studio");
    const sel = await p.evaluate(() => ({
      shown: !document.querySelector("#create-launcher-wrap").hidden,
      options: [...document.querySelectorAll("#create-launcher option")].map((o) => o.textContent),
      value: document.querySelector("#create-launcher").value,
    }));
    check(sel.shown && sel.options.join(",") === "Claude Code,Codex,Claude Code（公司）" && sel.value === "claude", `${w}px: switching to studio shows Claude Code, Codex, Claude Code（公司） with the default preselected (got ${JSON.stringify(sel)})`);
    // An account without the csr-report skill: the notice shows only while that launcher is chosen.
    check(await p.locator("#create-skill-note").isHidden(), `${w}px: no skill notice for Claude Code`);
    await p.locator("#create-launcher").selectOption("claude-work");
    const note = p.locator("#create-skill-note");
    check((await note.isVisible()) && (await note.innerText()).includes("沒有安裝 csr-report skill"), `${w}px: choosing Claude Code（公司） shows the skill notice`);
    const noteOverflow = await p.evaluate(() => document.querySelector("#create-form").scrollWidth - document.querySelector("#create-form").clientWidth);
    check(noteOverflow <= 0, `${w}px: the skill notice causes no horizontal overflow (${noteOverflow}px)`);
    if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.locator("#create-form").screenshot({ path: `${OUT}create-skill-note-${w}.png` });
    await p.locator("#create-launcher").selectOption("claude");
    check(await note.isHidden(), `${w}px: back to Claude Code hides the skill notice`);
    await p.locator("#create-cancel").click();
    await p.getByRole("button", { name: "在 infra 新建 session" }).click();
    check(await p.locator("#create-launcher-wrap").isHidden(), `${w}px: no agent select for a host with one option`);
    // infra lives on buildbox only: every online host is offered, and one without a row asks for a directory.
    const infraHosts = await p.evaluate(() => ({
      options: [...document.querySelectorAll("#create-host option")].map((o) => o.value),
      value: document.querySelector("#create-host").value,
      cwdShown: !document.querySelector("#create-cwd-wrap").hidden,
    }));
    check(infraHosts.options.join(",") === "buildbox,laptop,studio" && infraHosts.value === "buildbox" && !infraHosts.cwdShown, `${w}px: infra form offers every online host, buildbox preselected, no 目錄 (got ${JSON.stringify(infraHosts)})`);
    await p.locator("#create-host").selectOption("laptop");
    check((await p.locator("#create-cwd-wrap").isVisible()) && (await p.locator("#create-cwd").inputValue()) === "/Users/demo/code/infra", `${w}px: laptop shows 目錄 prefilled with infra's Claude Code dir, not the terminal's cwd`);
    await p.locator("#create-cwd").fill("  ");
    check(await p.locator("#create-submit").isDisabled(), `${w}px: an empty 目錄 disables 建立`);
    await p.locator("#create-host").selectOption("buildbox");
    check((await p.locator("#create-cwd-wrap").isHidden()) && (await p.locator("#create-submit").isEnabled()), `${w}px: back to buildbox hides 目錄 and enables 建立`);
    if (w === WIDTHS[0] || w === WIDTHS.at(-1)) {
      await p.locator("#create-host").selectOption("laptop");
      await p.locator("#create-form").screenshot({ path: `${OUT}create-cwd-${w}.png` });
    }
    await p.locator("#create-cancel").click();
    if (w === WIDTHS.at(-1)) {
      // Create once in a named directory on a host without an infra row; the mock starts it in that directory.
      await p.getByRole("button", { name: "在 infra 新建 session" }).click();
      await p.locator("#create-host").selectOption("laptop");
      await p.locator("#create-name").fill("infra 跨機試做");
      await p.locator("#create-submit").click();
      const made = await p.locator("#p-label").filter({ hasText: "infra 跨機試做" }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
      check(made, `${w}px: creating on laptop with a directory selects the new session`);
      await p.goto(PAGE);
      await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });
    }
    if (w === WIDTHS.at(-1) && sel.shown) {
      // Create once, at the last width only, since it changes the mock's state.
      await p.getByRole("button", { name: "在 acme-web 新建 session" }).click();
      await p.locator("#create-host").selectOption("studio");
      await p.locator("#create-name").fill("codex 試做");
      await p.locator("#create-launcher").selectOption("codex");
      await p.locator("#create-submit").click();
      check(
        await p.locator("#groups .row", { hasText: "codex 試做" }).filter({ hasText: "Codex" }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false),
        `${w}px: creating with Codex lists the new tagged session`,
      );
    }

    // Installable page and the notification control (the demo hub has a VAPID key pair).
    await p.goto(PAGE);
    await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });
    const manifest = await p.evaluate(async () => {
      const link = document.querySelector('link[rel="manifest"]');
      const res = await fetch(link.href, { credentials: "include" });
      return { cross: link.getAttribute("crossorigin"), status: res.status, name: (await res.json()).name };
    });
    check(manifest.cross === "use-credentials" && manifest.status === 200 && manifest.name === "Claude sessions", `${w}px: manifest linked with credentials and served (got ${JSON.stringify(manifest)})`);
    check(await p.locator("#push-on").isVisible(), `${w}px: header shows 開啟通知`);
    check(await p.evaluate(async () => (await caches.keys()).length === 0), `${w}px: no Cache API storage`);

    // A notification tap with no window open: the query selects the session once it is listed, then is dropped.
    await p.goto(`${PAGE}?host=studio&address=t2`);
    const opened = await p.locator("#p-label").filter({ hasText: "acme-web / 2" }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
    check(opened, `${w}px: /?host=studio&address=t2 opens acme-web / 2`);
    check((await p.evaluate(() => location.search)) === "", `${w}px: the query is removed after opening`);
    // A session that is not listed yet keeps the query, so a reload before its snapshot still opens it.
    await p.goto(`${PAGE}?host=nohost&address=x`);
    await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });
    check((await p.evaluate(() => location.search)) === "?host=nohost&address=x", `${w}px: the query stays until its session is listed`);
    // A tapped notification while this window is open: the service worker's message switches the panel.
    await p.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "open-session", host: "studio", address: "t3" } })));
    const switched = await p.locator("#p-label").filter({ hasText: "docs-site / 1" }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
    check(switched, `${w}px: an open-session message switches to docs-site / 1`);

    // Space page: "↗" on workspace groups opens /?space=<name> with only that workspace, its own list choices.
    await p.goto(PAGE);
    await p.evaluate(() => localStorage.clear());
    await p.goto(PAGE);
    await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });
    await p.locator("#group-by").selectOption("workspace");
    const link = await p.locator(".host-head", { hasText: "acme-web" }).locator("a.space-link").evaluate((a) => ({ href: a.getAttribute("href"), target: a.target, rel: a.rel, label: a.getAttribute("aria-label") }));
    check(link.href === "/?space=acme-web" && link.target === "_blank" && link.rel === "noopener" && link.label === "在新分頁開啟 acme-web space", `${w}px: acme-web group has a ↗ to its space page (got ${JSON.stringify(link)})`);
    if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.locator(".host-head", { hasText: "acme-web" }).screenshot({ path: `${OUT}space-link-${w}.png` });
    const mainPrefs = await p.evaluate(() => localStorage.getItem("csr.listPrefs"));
    await p.locator("#group-by").selectOption("host");
    check((await p.locator("a.space-link").count()) === 0, `${w}px: no ↗ under host grouping`);
    await p.locator("#group-by").selectOption("workspace");
    const mainAfter = await p.evaluate(() => localStorage.getItem("csr.listPrefs"));
    await p.goto(`${PAGE}?space=acme-web`);
    await p.locator("#groups .row").first().waitFor({ timeout: 10_000 });
    const sp = await p.evaluate(() => ({
      title: document.title,
      head: !document.querySelector("#space-head").hidden,
      name: document.querySelector("#space-name").textContent,
      all: document.querySelector("#space-all").getAttribute("href"),
      groupBy: document.querySelector("#group-by").value,
      rows: [...document.querySelectorAll("#groups .row .label")].map((e) => e.textContent).sort(),
      links: document.querySelectorAll("a.space-link").length,
      add: !document.querySelector("#space-add").hidden,
      nameCut: document.querySelector("#space-name").scrollWidth > document.querySelector("#space-name").clientWidth,
      pushH: Math.round(document.querySelector("#push-on").getBoundingClientRect().height),
    }));
    check(!sp.nameCut, `${w}px: space name fully visible in the header`);
    check(sp.pushH <= 36, `${w}px: header buttons stay on one line on the space page (開啟通知 ${sp.pushH}px high)`);
    check(sp.head && sp.name === "acme-web" && sp.all === "/" && sp.title.startsWith("acme-web · "), `${w}px: space page header and title (got ${JSON.stringify(sp)})`);
    check(sp.groupBy === "host" && sp.links === 0 && sp.add, `${w}px: space page groups by host, has ＋ and no ↗ (got ${JSON.stringify(sp)})`);
    check(sp.rows.length > 0 && sp.rows.every((l) => l.startsWith("acme-web")), `${w}px: space page lists only acme-web sessions (got ${JSON.stringify(sp.rows)})`);
    check(!(await p.locator("#needs-list .row", { hasText: "mobile-app" }).count()), `${w}px: 需要輸入 on the space page holds no other workspace`);
    // The space page's top bar always has Issues/Spectra for the space; with nothing selected they use buildbox (A→Z).
    {
      const bar = await p.evaluate(() => ({ shown: !document.querySelector("#ws-tools").hidden, overflow: document.querySelector(".bar").scrollWidth - document.querySelector(".bar").clientWidth }));
      check(bar.shown && bar.overflow <= 0, `${w}px: space page top bar shows Issues/Spectra without overflow (got ${JSON.stringify(bar)})`);
      await p.locator("#spectra-open").click();
      await p.locator(".s-row").first().waitFor({ timeout: 10_000 });
      const meta = await p.locator("#s-meta").innerText();
      check(meta.startsWith("buildbox"), `${w}px: Spectra on the space page with nothing selected queries buildbox (meta ${meta})`);
      await p.locator(".s-row").first().click();
      const cmds = await p.evaluate(() => ({
        n: document.querySelectorAll(".s-cmd").length,
        disabled: [...document.querySelectorAll(".s-cmd")].every((b) => b.disabled),
        note: document.querySelector(".s-need-session")?.textContent ?? null,
      }));
      check(cmds.n > 0 && cmds.disabled && cmds.note === "先選一個 session 才能準備指令", `${w}px: with no session selected the Spectra commands are disabled with a note (got ${JSON.stringify(cmds)})`);
      await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(PAGE).origin });
      await p.locator(".s-actions button", { hasText: "複製名稱" }).first().click();
      const copied = await p.locator(".s-actions button", { hasText: "已複製" }).first().waitFor({ timeout: 5_000 }).then(() => true, () => false);
      const clipText = await p.evaluate(() => navigator.clipboard.readText()).catch(() => "");
      await ctx.clearPermissions();
      check(copied && clipText === "checkout-rounding-fix", `${w}px: 複製名稱 still works with no session selected (got ${copied}, ${JSON.stringify(clipText)})`);
      check((await p.locator("#s-back").getAttribute("aria-label")) === "返回列表", `${w}px: ← is labelled 返回列表 with no session selected`);
      if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.screenshot({ path: `${OUT}space-spectra-${w}.png` });
      await p.locator("#s-back").click();
      const back = await p.evaluate(() => ({ spectra: !document.querySelector("#spectra").hidden, panel: !document.querySelector("#panel").hidden, list: document.querySelector(".list").getBoundingClientRect().height > 0 }));
      check(!back.spectra && !back.panel && back.list, `${w}px: ← with no session selected closes Spectra back to the list (got ${JSON.stringify(back)})`);
      await p.locator("#issues-open").click();
      await p.locator("#i-groups li").first().waitFor({ timeout: 10_000 });
      const iMeta = await p.locator("#i-meta").innerText();
      await p.locator("#i-back").click();
      const iBack = await p.evaluate(() => ({ issues: !document.querySelector("#issues").hidden, panel: !document.querySelector("#panel").hidden, list: document.querySelector(".list").getBoundingClientRect().height > 0 }));
      check(iMeta.startsWith("buildbox") && !iBack.issues && !iBack.panel && iBack.list, `${w}px: Issues on the space page uses buildbox and ← returns to the list (meta ${iMeta}, got ${JSON.stringify(iBack)})`);
    }
    // ＋ in the space header under host grouping opens the form for the acme-web workspace group.
    await p.locator("#space-add").click();
    const form = await p.evaluate(() => ({
      shown: !document.querySelector("#create-form").hidden,
      title: document.querySelector("#create-title").textContent,
      hosts: [...document.querySelectorAll("#create-host option")].map((o) => o.value),
      host: document.querySelector("#create-host").value,
      cwdShown: !document.querySelector("#create-cwd-wrap").hidden,
    }));
    check(form.shown && form.title === "在 acme-web 新建 session" && form.hosts.length === 3 && form.host === "buildbox" && !form.cwdShown, `${w}px: space header ＋ opens the acme-web create form with its host choice (got ${JSON.stringify(form)})`);
    await p.locator("#create-cancel").click();
    await p.locator("#group-by").selectOption("workspace");
    const plus = { group: await p.locator(".host-head .add").count(), header: await p.locator("#space-add").isVisible() };
    check(plus.group === 0 && plus.header, `${w}px: a space page grouped by workspace keeps only the header ＋ (got ${JSON.stringify(plus)})`);
    await p.locator("#group-by").selectOption("status");
    const stored = await p.evaluate(() => ({ main: localStorage.getItem("csr.listPrefs"), space: localStorage.getItem("csr.listPrefs.space:acme-web") }));
    check(stored.main === mainAfter && mainAfter !== null && JSON.parse(stored.space ?? "{}").groupBy === "status", `${w}px: space choices stored apart from the main page (main before ${mainPrefs}, got ${JSON.stringify(stored)})`);
    if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await p.screenshot({ path: `${OUT}space-${w}.png` });
    await p.goto(`${PAGE}?space=nothing-here`);
    await p.locator("#host-line span").first().waitFor({ timeout: 10_000 });
    await p.waitForFunction(() => !document.querySelector("#space-empty").hidden, null, { timeout: 10_000 }).catch(() => {});
    const none = await p.evaluate(() => ({ text: document.querySelector("#space-empty").textContent, shown: !document.querySelector("#space-empty").hidden, add: !document.querySelector("#space-add").hidden, noMatch: !document.querySelector("#no-match").hidden }));
    check(none.shown && none.text === "沒有 nothing-here 的 session" && !none.add && !none.noMatch, `${w}px: unknown space shows its empty line and no ＋ (got ${JSON.stringify(none)})`);
    const noSource = await p.evaluate(() => ["#issues-open", "#spectra-open"].map((id) => { const b = document.querySelector(id); return `${b.disabled}:${b.title}`; }));
    check(!(await p.locator("#ws-tools").isHidden()) && noSource.every((x) => x === "true:這個 workspace 沒有在線的 session"), `${w}px: a workspace with no online session disables Issues/Spectra with a title (got ${JSON.stringify(noSource)})`);
    // A notification link on a space page keeps the space in the URL.
    await p.goto(`${PAGE}?space=acme-web&host=studio&address=t2`);
    const spOpened = await p.locator("#p-label").filter({ hasText: "acme-web / 2" }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
    check(spOpened && (await p.evaluate(() => location.search)) === "?space=acme-web", `${w}px: a session link on a space page opens it and keeps ?space=acme-web`);
    await p.evaluate(() => localStorage.clear());

    // Reload button: hidden in a browser tab, shown in the installed app (standalone display mode).
    await p.goto(PAGE);
    await p.locator("#host-line span").first().waitFor({ timeout: 10_000 });
    check(!(await p.locator("#reload").isVisible()), `${w}px: no reload button in a browser tab`);
    {
      const sctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile, colorScheme: "dark", locale: "zh-TW" });
      await sctx.addInitScript(() => {
        const real = window.matchMedia.bind(window);
        window.matchMedia = (q) => (q === "(display-mode: standalone)" ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } : real(q));
      });
      const sp2 = await sctx.newPage();
      await sp2.goto(PAGE);
      await sp2.locator("#host-line span").first().waitFor({ timeout: 10_000 });
      const btn = sp2.getByRole("button", { name: "重新載入" });
      const visible = await btn.isVisible();
      const box = visible ? await btn.boundingBox() : null;
      check(visible && box && box.height <= 36, `${w}px: installed app header shows the reload button on one line (got ${JSON.stringify(box)})`);
      if (visible) {
        await sp2.evaluate(() => { window.__beforeReload = true; });
        await Promise.all([sp2.waitForEvent("load"), btn.click()]);
        check((await sp2.evaluate(() => window.__beforeReload)) === undefined, `${w}px: pressing reload reloads the page`);
      }
      if (w === WIDTHS[0] || w === WIDTHS.at(-1)) await sp2.locator("header.bar").screenshot({ path: `${OUT}reload-${w}.png` });
      await sctx.close();
    }

    console.log(`${String(w).padStart(4)}px  name ${String(m.title).padStart(3)}px${m.cut ? " CUT" : ""}`);
    await ctx.close();
  }
} finally {
  await browser.close();
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`\nall checks passed at ${WIDTHS.length} widths; panel heads in ${OUT}`);
