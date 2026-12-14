// Screenshots of the dashboard against the mock agents (demo/run.sh capture). Output: demo/out/*.png
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const PAGE = "http://127.0.0.1:8799/";
const OUT = new URL("./out/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const VIEW = { width: 430, height: 932 };
const base = { viewport: VIEW, isMobile: true, hasTouch: true, locale: "zh-TW", colorScheme: "dark", timezoneId: "Asia/Taipei" };

const browser = await chromium.launch({ channel: "chrome" });

async function tap(p, loc, hold = 350) {
  const box = await loc.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await p.evaluate(([x, y]) => {
    const d = document.createElement("div");
    d.style.cssText = `position:fixed;left:${x - 22}px;top:${y - 22}px;width:44px;height:44px;border-radius:50%;background:rgba(255,255,255,.35);border:2px solid rgba(255,255,255,.8);z-index:99999;pointer-events:none;transition:transform .45s,opacity .45s`;
    document.body.append(d);
    requestAnimationFrame(() => requestAnimationFrame(() => { d.style.transform = "scale(1.5)"; d.style.opacity = "0"; }));
    setTimeout(() => d.remove(), 600);
  }, [x, y]);
  await p.waitForTimeout(hold);
  await loc.click();
}

// ---- stills ---------------------------------------------------------------------------------
{
  const ctx = await browser.newContext({ ...base, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  await p.goto(PAGE);
  await p.locator("#needs-list .row").first().waitFor();
  await p.waitForTimeout(600);
  await p.screenshot({ path: OUT + "01-list.png" });

  await p.locator("#needs-list .row", { hasText: "acme-web / 1" }).click();
  await p.locator("#answer-options button").first().waitFor();
  await p.waitForTimeout(900);
  await p.screenshot({ path: OUT + "02-answer.png" });

  await p.locator("#issues-open").click();
  await p.locator("#i-groups li").first().waitFor();
  await p.waitForTimeout(600);
  await p.screenshot({ path: OUT + "03-issues.png" });

  await p.locator("#i-back").click();
  await p.locator("#spectra-open").click();
  await p.locator(".s-row").first().waitFor();
  await p.locator(".s-row", { hasText: "checkout-rounding-fix" }).click();
  await p.waitForTimeout(600);
  await p.screenshot({ path: OUT + "04-spectra.png" });

  await p.locator(".s-docs button", { hasText: "proposal.md" }).click();
  await p.locator("#s-doc h2").first().waitFor();
  await p.waitForTimeout(600);
  await p.screenshot({ path: OUT + "05-spectra-doc.png" });

  // Skill hints: `/` suggestions above the prompt box, then the Skills panel.
  await p.goto(PAGE);
  await p.locator("#needs-list .row", { hasText: "acme-web / 1" }).click();
  await p.locator("#answer-options button").first().waitFor();
  const box = p.locator("#prompt");
  await box.scrollIntoViewIfNeeded();
  await box.pressSequentially("/spe");
  await p.locator("#skill-suggest .skill-item").first().waitFor();
  await p.waitForTimeout(400);
  await p.screenshot({ path: OUT + "06-skills.png" });
  await box.fill("");
  await p.locator("#skills-open").click();
  await p.locator("#skill-list .skill-item").first().waitFor();
  await p.waitForTimeout(400);
  await p.screenshot({ path: OUT + "07-skills-panel.png" });
  await ctx.close();
}

await browser.close();
