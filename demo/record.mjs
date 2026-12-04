// Record the answer flow as PNG frames via Chrome's screencast, then build an animated WebP with img2webp.
// Needs a fresh mock agent (answering changes its state): demo/run.sh capture restarts it first.
import { chromium } from "playwright-core";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const PAGE = "http://127.0.0.1:8799/";
const DIR = new URL("./out/frames/", import.meta.url).pathname;
const OUT = new URL("./out/answer-flow.webp", import.meta.url).pathname;
rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
const VIEW = { width: 430, height: 932 };

const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: "zh-TW", colorScheme: "dark", timezoneId: "Asia/Taipei" });
const p = await ctx.newPage();

async function tap(loc, hold = 380) {
  const box = await loc.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await p.evaluate(([x, y]) => {
    const d = document.createElement("div");
    d.style.cssText = `position:fixed;left:${x - 22}px;top:${y - 22}px;width:44px;height:44px;border-radius:50%;background:rgba(255,255,255,.35);border:2px solid rgba(255,255,255,.85);z-index:99999;pointer-events:none;transition:transform .45s,opacity .45s`;
    document.body.append(d);
    requestAnimationFrame(() => requestAnimationFrame(() => { d.style.transform = "scale(1.5)"; d.style.opacity = "0"; }));
    setTimeout(() => d.remove(), 600);
  }, [x, y]);
  await p.waitForTimeout(hold);
  await loc.click();
}

await p.goto(PAGE);
await p.locator("#needs-list .row").first().waitFor();
await p.waitForTimeout(400);

// Start capturing only once the list is on screen.
const frames = [];
const cdp = await ctx.newCDPSession(p);
cdp.on("Page.screencastFrame", async (f) => {
  frames.push({ data: f.data, t: f.metadata.timestamp * 1000 });
  await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send("Page.startScreencast", { format: "png", maxWidth: VIEW.width, maxHeight: VIEW.height, everyNthFrame: 1 });

// A static page sends no frames; nudge one so the first frame exists, then hold.
await p.evaluate(() => document.body.style.setProperty("--nudge", "1"));
await p.waitForTimeout(1800);
await tap(p.locator("#needs-list .row", { hasText: "acme-web / 1" }));
await p.locator("#answer-options button").first().waitFor();
await p.waitForTimeout(2400);
await tap(p.locator("#answer-options button").first());
await p.waitForTimeout(3800);
await tap(p.locator("#back"));
await p.waitForTimeout(2200);
const endT = Date.now();
await cdp.send("Page.stopScreencast");
await browser.close();

// Durations from timestamps; the last frame holds until the end of the recording.
const args = ["-loop", "0", "-lossy", "-q", "75", "-m", "4"];
frames.forEach((f, i) => {
  const file = `${DIR}${String(i).padStart(4, "0")}.png`;
  writeFileSync(file, Buffer.from(f.data, "base64"));
  const next = i + 1 < frames.length ? frames[i + 1].t : endT;
  const d = Math.max(20, Math.round(next - f.t));
  args.push("-d", String(d), file);
});
args.push("-o", OUT);
execFileSync("img2webp", args, { stdio: ["ignore", "ignore", "inherit"] });
const total = frames.length ? Math.round(endT - frames[0].t) : 0;
console.log(`frames=${frames.length} duration=${total}ms -> ${OUT}`);
