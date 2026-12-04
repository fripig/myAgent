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
