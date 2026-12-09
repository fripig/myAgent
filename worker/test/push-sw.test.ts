// Runs with `node --test worker/test/push-sw.test.ts` (excluded from the Workers vitest pool).
import { test } from "node:test";
import assert from "node:assert/strict";
import { notificationFor, openSessionMessage, sessionUrl } from "../src/dashboard/notify.ts";

test("Notification display: a session payload shows its label, host and a per-session tag", () => {
  assert.deepEqual(notificationFor({ host: "macmini", address: "t6", label: "myAgent / push" }), {
    title: "myAgent / push",
    body: "macmini · 需要輸入",
    tag: "macmini/t6",
    data: { host: "macmini", address: "t6", label: "myAgent / push" },
  });
});

test("Notification display: a test push has the fixed body", () => {
  const n = notificationFor({ host: "", address: "", label: "測試通知" });
  assert.equal(n.title, "測試通知");
  assert.equal(n.body, "可以收到通知");
});

test("Notification display: a malformed payload still shows a notification", () => {
  for (const raw of [null, "x", { host: 1 }, {}]) {
    const n = notificationFor(raw);
    assert.equal(n.title, "Claude sessions", JSON.stringify(raw));
    assert.equal(n.body, "需要輸入");
    assert.deepEqual(n.data, { host: "", address: "", label: "" });
  }
});

test("Opening the session: URL and message for a session, none for a test push", () => {
  assert.equal(sessionUrl({ host: "macmini", address: "t6" }), "/?host=macmini&address=t6");
  assert.equal(sessionUrl({ host: "my host", address: "a/b&c" }), "/?host=my+host&address=a%2Fb%26c");
  assert.equal(sessionUrl({ host: "", address: "" }), "/");
  assert.deepEqual(openSessionMessage({ host: "macmini", address: "t6" }), { type: "open-session", host: "macmini", address: "t6" });
  assert.equal(openSessionMessage({ host: "", address: "" }), null);
});

import { isIos, pushView, resubscribeFrame, type PushInputs } from "../src/dashboard/push.ts";

const base: PushInputs = { configured: true, supported: true, ios: false, standalone: false, permission: "default", subscribed: false, busy: false };

test("Push not configured: no control at all", () => {
  assert.deepEqual(pushView({ ...base, configured: false }), { kind: "hidden" });
  assert.deepEqual(pushView({ ...base, configured: false, supported: false }), { kind: "hidden" });
});

test("Unsupported browser: 通知：未支援, with the home-screen hint only on iOS outside standalone", () => {
  assert.deepEqual(pushView({ ...base, supported: false }), { kind: "unsupported", text: "通知：未支援" });
  assert.deepEqual(pushView({ ...base, supported: false, ios: true }), { kind: "unsupported", text: "通知：未支援 · 請先加入主畫面" });
  assert.deepEqual(pushView({ ...base, supported: false, ios: true, standalone: true }), { kind: "unsupported", text: "通知：未支援" });
});

test("Turn notifications on: 開啟通知, then busy, then 通知已開啟 only after the hub confirms", () => {
  assert.deepEqual(pushView(base), { kind: "off", text: "開啟通知" });
  assert.deepEqual(pushView({ ...base, permission: "granted", busy: true }), { kind: "busy", text: "處理中…" });
  assert.deepEqual(pushView({ ...base, permission: "granted", subscribed: true }), { kind: "on", text: "通知已開啟" });
});

test("Turn notifications on: a refusal shows its error text and stays off", () => {
  const cases: [PushInputs["error"], string][] = [
    ["invalid_subscription", "訂閱資料無效"],
    ["subscription_limit", "裝置數已達上限（20）"],
    ["subscribe_failed", "無法訂閱推播"],
  ];
  for (const [error, text] of cases) assert.deepEqual(pushView({ ...base, permission: "granted", error }), { kind: "off", text: "開啟通知", error: text });
  assert.deepEqual(pushView({ ...base, permission: "granted", subscribed: true, error: "push_failed" }), { kind: "on", text: "通知已開啟", error: "測試通知送出失敗" });
});

test("Denied permission: 通知已被瀏覽器封鎖, even with a stale confirmed subscription", () => {
  assert.deepEqual(pushView({ ...base, permission: "denied" }), { kind: "denied", text: "通知已被瀏覽器封鎖" });
  assert.deepEqual(pushView({ ...base, permission: "denied", subscribed: true }), { kind: "denied", text: "通知已被瀏覽器封鎖" });
});

test("Re-sent on reconnect: a held subscription becomes a push-subscribe frame", () => {
  const held = { endpoint: "https://web.push.apple.com/abc", expirationTime: null, keys: { p256dh: "P", auth: "A" } };
  assert.deepEqual(resubscribeFrame(held), { type: "push-subscribe", subscription: { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "P", auth: "A" } } });
  assert.equal(resubscribeFrame(null), null);
  assert.equal(resubscribeFrame({ endpoint: "https://x" }), null);
  assert.equal(resubscribeFrame({ keys: { p256dh: "P", auth: "A" } }), null);
});

test("isIos: iPhone, iPad and iPadOS desktop mode; not a Mac or Android", () => {
  assert.equal(isIos("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", "iPhone", 5), true);
  assert.equal(isIos("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)", "iPad", 5), true);
  assert.equal(isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 5), true);
  assert.equal(isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 0), false);
  assert.equal(isIos("Mozilla/5.0 (Linux; Android 15)", "Linux armv8l", 5), false);
});

import { sessionFromQuery } from "../src/dashboard/notify.ts";

test("Tap with the dashboard closed: the opened URL's query names the session", () => {
  assert.deepEqual(sessionFromQuery("?host=macmini&address=t6"), { host: "macmini", address: "t6" });
  // Round-trips what sessionUrl builds.
  assert.deepEqual(sessionFromQuery("?host=my+host&address=a%2Fb%26c"), { host: "my host", address: "a/b&c" });
  assert.equal(sessionFromQuery(""), null);
  assert.equal(sessionFromQuery("?host=macmini"), null);
  assert.equal(sessionFromQuery("?address=t6"), null);
  assert.equal(sessionFromQuery("?host=&address=t6"), null);
});

import { clickAction } from "../src/dashboard/notify.ts";

test("Tap with the dashboard open: focus it and post open-session", () => {
  assert.deepEqual(clickAction(true, { host: "macmini", address: "t6", label: "x" }), { kind: "focus", message: { type: "open-session", host: "macmini", address: "t6" } });
  // A test push only brings the window forward.
  assert.deepEqual(clickAction(true, { host: "", address: "", label: "測試通知" }), { kind: "focus", message: null });
});

test("Tap with the dashboard closed: open the session URL, or the page for a test or unreadable push", () => {
  assert.deepEqual(clickAction(false, { host: "macmini", address: "t6", label: "x" }), { kind: "open", url: "/?host=macmini&address=t6" });
  assert.deepEqual(clickAction(false, { host: "", address: "", label: "測試通知" }), { kind: "open", url: "/" });
  assert.deepEqual(clickAction(false, null), { kind: "open", url: "/" });
});

import { subscriptionPlan } from "../src/dashboard/push.ts";

test("Key changed since subscribing: reuse only a subscription made with the current key", () => {
  const k1 = "BJZY3QiUtk83PcfUs0J4BrB-2nuZnIeo9ROFAbS1uaSu6n5YpfL7dLePWOeauy0X2-ybzUQdstWBm1UIz84odFI";
  const k2 = "BOUVNuEt2PXFhx8pjBzn_MuQS5qvujMczHBSz57PGoIlaCVndqTQRm4thpS1PYOZ_uEuyXZHTfPFBFgYxbnYuDQ";
  const bytes = (k: string) => new Uint8Array(Buffer.from(k, "base64url"));
  assert.equal(subscriptionPlan(bytes(k1), k1), "reuse");
  assert.equal(subscriptionPlan(bytes(k1).buffer, k1), "reuse");
  assert.equal(subscriptionPlan(bytes(k1), k2), "replace");
  // Unknown key (some browsers omit options): replace rather than risk a rejected subscription.
  assert.equal(subscriptionPlan(null, k1), "replace");
  assert.equal(subscriptionPlan(undefined, k1), "replace");
});
