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

    // Issues and Spectra views open from the panel.
    await p.locator("#issues-open").click();
    check(await p.locator("#i-groups li").first().waitFor({ timeout: 10_000 }).then(() => true, () => false), `${w}px: Issues view lists issues`);
    await p.locator("#i-back").click();
    await p.locator("#spectra-open").click();
    check(await p.locator(".s-row").first().waitFor({ timeout: 10_000 }).then(() => true, () => false), `${w}px: Spectra view lists changes`);

    // Agent select in the create form: studio offers Claude Code and Codex; buildbox offers one option.
    await p.goto(PAGE);
    await p.locator("#needs-list .row").first().waitFor({ timeout: 10_000 });
    const tagged = p.locator("#groups .row", { hasText: "購物車重構" }).filter({ hasText: "Codex" });
    check((await tagged.count()) === 1, `${w}px: tagged Codex session listed with its launcher label`);
    check((await tagged.locator(".pill").innerText().catch(() => "")) === "?", `${w}px: tagged Codex session shows status ?`);
    // acme-web spans studio (Claude Code, Codex) and buildbox (one option): switching hosts rebuilds the select.
    await p.getByRole("button", { name: "在 acme-web 新建 session" }).click();
    await p.locator("#create-host").selectOption("buildbox");
    check(await p.locator("#create-launcher-wrap").isHidden(), `${w}px: switching to buildbox hides the agent select`);
    await p.locator("#create-host").selectOption("studio");
    const sel = await p.evaluate(() => ({
      shown: !document.querySelector("#create-launcher-wrap").hidden,
      options: [...document.querySelectorAll("#create-launcher option")].map((o) => o.textContent),
      value: document.querySelector("#create-launcher").value,
    }));
    check(sel.shown && sel.options.join(",") === "Claude Code,Codex" && sel.value === "claude", `${w}px: switching to studio shows Claude Code, Codex with the default preselected (got ${JSON.stringify(sel)})`);
    await p.locator("#create-cancel").click();
    await p.getByRole("button", { name: "在 infra 新建 session" }).click();
    check(await p.locator("#create-launcher-wrap").isHidden(), `${w}px: no agent select for a host with one option`);
    await p.locator("#create-cancel").click();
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
