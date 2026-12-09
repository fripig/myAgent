import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectAgent, connectUi, hubStorage, type Client } from "./helpers.ts";
import { TEST_VAPID } from "./vapid-keys.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Push is enabled only with complete VAPID configuration", () => {
  it("Configured hub announces its key: one push-config after the snapshots and agent states", async () => {
    const ui = await connectUi();
    const cfg = await ui.next((f) => f.type === "push-config");
    expect(cfg).toEqual({ type: "push-config", publicKey: TEST_VAPID.VAPID_PUBLIC_KEY });
    await sleep(50);
    const at = ui.frames.indexOf(cfg);
    expect(ui.frames.filter((f) => f.type === "push-config")).toHaveLength(1);
    expect(ui.frames.slice(at + 1).some((f) => f.type === "snapshot" || f.type === "agent")).toBe(false);
    ui.ws.close(1000);
  });
});

// RFC 8291 Section 5 receiver keys: a well-formed p256dh (65 bytes) and auth (16 bytes).
const P256DH = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const AUTH = "BTBZMqHH6r4Tts7J_aSIgg";
const sub = (endpoint: string, p256dh = P256DH, auth = AUTH) => ({ type: "push-subscribe", subscription: { endpoint, keys: { p256dh, auth } } });

async function request(ui: Client, frame: object, endpoint: string): Promise<Record<string, unknown>> {
  const from = ui.frames.length;
  ui.ws.send(JSON.stringify(frame));
  return ui.next((f) => f.type === "push-state" && f.endpoint === endpoint, from);
}

describe("Subscriptions are managed over the dashboard socket", () => {
  it("Subscribe and unsubscribe", async () => {
    const ui = await connectUi();
    const ep = "https://web.push.apple.com/abc";
    expect(await request(ui, sub(ep), ep)).toEqual({ type: "push-state", endpoint: ep, subscribed: true });
    expect((await hubStorage("sub:")).get(`sub:${ep}`)).toMatchObject({ endpoint: ep, p256dh: P256DH, auth: AUTH });
    expect(await request(ui, { type: "push-unsubscribe", endpoint: ep }, ep)).toEqual({ type: "push-state", endpoint: ep, subscribed: false });
    expect((await hubStorage("sub:")).has(`sub:${ep}`)).toBe(false);
    ui.ws.close(1000);
  });

  it("Re-subscribing the same endpoint replaces the entry", async () => {
    const ui = await connectUi();
    const ep = "https://fcm.googleapis.com/fcm/send/same";
    const otherAuth = Buffer.from(new Uint8Array(16).fill(7)).toString("base64url");
    await request(ui, sub(ep), ep);
    await request(ui, sub(ep, P256DH, otherAuth), ep);
    const stored = await hubStorage("sub:");
    expect(stored.size).toBe(1);
    expect(stored.get(`sub:${ep}`)).toMatchObject({ auth: otherAuth });
    await request(ui, { type: "push-unsubscribe", endpoint: ep }, ep);
    ui.ws.close(1000);
  });

  const b64 = (n: number) => Buffer.from(new Uint8Array(n).fill(1)).toString("base64url");
  const cases: [string, ReturnType<typeof sub>][] = [
    ["endpoint not https", sub("http://push.example/x")],
    ["endpoint longer than 1024", sub("https://push.example/" + "a".repeat(1010))],
    ["p256dh not 65 bytes", sub("https://push.example/p", b64(33))],
    ["auth not 16 bytes", sub("https://push.example/a", P256DH, b64(8))],
    ["p256dh not base64url", sub("https://push.example/b", "not*base64")],
    ["endpoint not a URL", sub("not a url")],
  ];
  for (const [name, frame] of cases) {
    it(`Invalid subscriptions are refused: ${name}`, async () => {
      const ui = await connectUi();
      const ep = frame.subscription.endpoint;
      expect(await request(ui, frame, ep)).toEqual({ type: "push-state", endpoint: ep, subscribed: false, error: "invalid_subscription" });
      expect((await hubStorage("sub:")).size).toBe(0);
      ui.ws.close(1000);
    });
  }

  it("Invalid subscriptions are refused: the 1024-character boundary is accepted", async () => {
    const ui = await connectUi();
    const ep = "https://push.example/" + "a".repeat(1024 - "https://push.example/".length);
    expect(ep.length).toBe(1024);
    expect(await request(ui, sub(ep), ep)).toMatchObject({ subscribed: true });
    await request(ui, { type: "push-unsubscribe", endpoint: ep }, ep);
    ui.ws.close(1000);
  });

  it("Subscription limit: a 21st endpoint is refused, re-subscribing a stored one still succeeds", async () => {
    const ui = await connectUi();
    const eps = Array.from({ length: 20 }, (_, i) => `https://push.example/limit-${i}`);
    for (const ep of eps) expect(await request(ui, sub(ep), ep)).toMatchObject({ subscribed: true });
    const extra = "https://push.example/limit-20";
    expect(await request(ui, sub(extra), extra)).toEqual({ type: "push-state", endpoint: extra, subscribed: false, error: "subscription_limit" });
    expect(await request(ui, sub(eps[3]), eps[3])).toEqual({ type: "push-state", endpoint: eps[3], subscribed: true });
    for (const ep of eps) await request(ui, { type: "push-unsubscribe", endpoint: ep }, ep);
    expect((await hubStorage("sub:")).size).toBe(0);
    ui.ws.close(1000);
  });
});

/** Push-service requests the hub made; every one is answered `pushStatus`. Real alarms fire too, so the stub stays installed for the whole test. */
interface Pushed {
  url: string;
  /** Read inside the hub's request: its body cannot be read from the test's context later. */
  body: Uint8Array;
}
const pushes: Pushed[] = [];
let pushStatus = 201;
/** Install a push-service stub that records each request and answers `statusFor(url)`. */
function stubPushService(statusFor: (url: string) => number = () => pushStatus): void {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    pushes.push({ url: req.url, body: new Uint8Array(await req.arrayBuffer()) });
    return new Response(null, { status: statusFor(req.url) });
  });
}

/** Run the alarm now if one is set, then let any alarm already running finish. */
async function settleAlarm(): Promise<void> {
  await runDurableObjectAlarm(hubStub());
  await sleep(50);
}

const hubStub = () => env.HUB.get(env.HUB.idFromName("hub"));
/** Time passes for one pending push: move its due time into the past and re-arm the alarm. */
async function elapse(key: string): Promise<void> {
  await runInDurableObject(hubStub(), async (_o: unknown, s: DurableObjectState) => {
    const p = (await s.storage.get<{ due: number }>(key))!;
    await s.storage.put(key, { ...p, due: Date.now() - 1 });
    await s.storage.setAlarm(Date.now() + 60_000);
  });
}
const pendingKey = (host: string, address: string) => `pending:${host}\u0000${address}`;
const term = (address: string, status: string, extra: Record<string, unknown> = {}) => ({ address, agent: "claude-code", cwd: "/w", state: "ok", status, turn: 1, ...extra });

describe("Push after a terminal stays blocked", () => {
  const EPS = ["https://push.example/blocked-a", "https://push.example/blocked-b"];
  let ui: Client;
  let agent: Client;

  beforeEach(async () => {
    pushes.length = 0;
    pushStatus = 201;
    stubPushService();
    ui = await connectUi();
    for (const ep of EPS) await request(ui, sub(ep), ep);
    agent = await connectAgent("bbb"); // macmini
  });
  afterEach(async () => {
    for (const ep of EPS) await request(ui, { type: "push-unsubscribe", endpoint: ep }, ep);
    for (const key of (await hubStorage("pending:")).keys()) await runInDurableObject(hubStub(), (_o: unknown, s: DurableObjectState) => s.storage.delete(key));
    ui.ws.close(1000);
    agent.ws.close(1000);
    vi.unstubAllGlobals();
  });

  const send = async (frame: object) => {
    agent.ws.send(JSON.stringify(frame));
    await sleep(50);
  };

  it("Blocked for 30 seconds: one push to every subscription, none again while it stays blocked", async () => {
    const t0 = Date.now();
    await send({ type: "snapshot", terminals: [term("b30", "working")], at: t0 - 1000 });
    await send({ type: "status", terminal: term("b30", "blocked"), at: t0 });
    expect((await hubStorage("pending:")).get(pendingKey("macmini", "b30"))).toEqual({ host: "macmini", address: "b30", due: expect.any(Number) });
    await elapse(pendingKey("macmini", "b30"));
    await settleAlarm();
    expect(pushes.map((r) => r.url).sort()).toEqual(EPS);
    expect((await hubStorage("pending:")).has(pendingKey("macmini", "b30"))).toBe(false);
    // Still blocked, a new statusMsg arrives: same episode, nothing more.
    await send({ type: "status", terminal: term("b30", "blocked", { statusMsg: "again" }), at: Date.now() });
    expect((await hubStorage("pending:")).has(pendingKey("macmini", "b30"))).toBe(false);
    await settleAlarm();
    expect(pushes).toHaveLength(2);
  });

  it("Host clock does not shift the delay: due 30 s after the hub received the frame", async () => {
    await send({ type: "snapshot", terminals: [term("bclock", "working")], at: Date.now() - 1000 });
    const before = Date.now();
    await send({ type: "status", terminal: term("bclock", "blocked"), at: before - 10 * 60_000 });
    const after = Date.now();
    const due = ((await hubStorage("pending:")).get(pendingKey("macmini", "bclock")) as { due: number }).due;
    expect(due).toBeGreaterThanOrEqual(before + 30_000);
    expect(due).toBeLessThanOrEqual(after + 30_000);
  });

  it("Answered within 30 seconds: no push", async () => {
    const t0 = Date.now();
    await send({ type: "snapshot", terminals: [term("b10", "working")], at: t0 - 1000 });
    await send({ type: "status", terminal: term("b10", "blocked"), at: t0 });
    expect((await hubStorage("pending:")).has(pendingKey("macmini", "b10"))).toBe(true);
    await send({ type: "status", terminal: term("b10", "working"), at: t0 + 10_000 });
    expect((await hubStorage("pending:")).has(pendingKey("macmini", "b10"))).toBe(false);
    await settleAlarm();
    expect(pushes).toHaveLength(0);
  });

  it("Due but no longer blocked in the stored snapshot: dropped without a push", async () => {
    await send({ type: "snapshot", terminals: [term("bgone", "working")], at: Date.now() - 1000 });
    await send({ type: "status", terminal: term("bgone", "blocked"), at: Date.now() });
    // The stored snapshot changes without a frame that ends the pending push (e.g. edited by an older hub).
    await runInDurableObject(hubStub(), async (_o: unknown, s: DurableObjectState) => {
      const snap = (await s.storage.get<{ terminals: { address: string; status: string }[] }>("snap:macmini"))!;
      snap.terminals = snap.terminals.map((t) => (t.address === "bgone" ? { ...t, status: "working" } : t));
      await s.storage.put("snap:macmini", snap);
    });
    await elapse(pendingKey("macmini", "bgone"));
    await settleAlarm();
    expect(pushes).toHaveLength(0);
    expect((await hubStorage("pending:")).has(pendingKey("macmini", "bgone"))).toBe(false);
  });

  it("Not yet due: the alarm leaves the pending push in place", async () => {
    await send({ type: "snapshot", terminals: [term("bdue", "working")], at: Date.now() - 1000 });
    await send({ type: "status", terminal: term("bdue", "blocked"), at: Date.now() });
    await settleAlarm();
    expect(pushes).toHaveLength(0);
    expect((await hubStorage("pending:")).has(pendingKey("macmini", "bdue"))).toBe(true);
    const alarm = await runInDurableObject(hubStub(), (_o: unknown, s: DurableObjectState) => s.storage.getAlarm());
    expect(alarm).not.toBeNull();
  });

  it("Snapshot does not trigger", async () => {
    await send({ type: "snapshot", terminals: [term("bsnap", "working")], at: Date.now() - 40_000 });
    agent.ws.close(1000);
    agent = await connectAgent("bbb");
    await send({ type: "snapshot", terminals: [term("bsnap", "blocked")], at: Date.now() - 31_000 });
    expect((await hubStorage("pending:")).has(pendingKey("macmini", "bsnap"))).toBe(false);
    await settleAlarm();
    expect(pushes).toHaveLength(0);
  });

  // Example: transitions. Each row starts from the stored status, then applies one frame.
  const rows: { stored: string | null; pending: boolean; frame: (a: string, at: number) => object; after: "created" | "unchanged" | "deleted" | "none" }[] = [
    { stored: "working", pending: false, frame: (a, at) => ({ type: "status", terminal: term(a, "blocked"), at }), after: "created" },
    { stored: null, pending: false, frame: (a, at) => ({ type: "status", terminal: term(a, "blocked"), at }), after: "created" },
    { stored: "blocked", pending: true, frame: (a, at) => ({ type: "status", terminal: term(a, "blocked", { statusMsg: "new" }), at }), after: "unchanged" },
    { stored: "blocked", pending: true, frame: (a, at) => ({ type: "status", terminal: term(a, "working"), at }), after: "deleted" },
    { stored: "blocked", pending: true, frame: (_a, at) => ({ type: "snapshot", terminals: [], at }), after: "deleted" },
    { stored: "working", pending: false, frame: (a, at) => ({ type: "snapshot", terminals: [term(a, "blocked")], at }), after: "none" },
  ];
  rows.forEach((row, i) => {
    it(`Example transitions row ${i + 1}: stored ${row.stored ?? "absent"} → ${row.after}`, async () => {
      const a = `tr${i}`;
      const at = Date.now();
      await send({ type: "snapshot", terminals: row.stored === "working" ? [term(a, "working")] : [], at: at - 2000 });
      if (row.stored === "blocked") await send({ type: "status", terminal: term(a, "blocked"), at: at - 1000 });
      const before = (await hubStorage("pending:")).get(pendingKey("macmini", a));
      expect(before !== undefined).toBe(row.pending);
      await send(row.frame(a, at));
      const after = (await hubStorage("pending:")).get(pendingKey("macmini", a));
      if (row.after === "created") {
        expect(after).toMatchObject({ host: "macmini", address: a });
        // Due 30 s after the hub received the frame (at or after `at`, within the 50 ms send wait plus slack).
        const due = (after as { due: number }).due;
        expect(due).toBeGreaterThanOrEqual(at + 30_000);
        expect(due).toBeLessThanOrEqual(Date.now() + 30_000);
      }
      if (row.after === "unchanged") expect(after).toEqual(before);
      if (row.after === "deleted" || row.after === "none") expect(after).toBeUndefined();
    });
  });
});

const te = new TextEncoder();
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** A browser-side subscription: its own ECDH key pair and auth secret, so a test can decrypt what the hub sent. */
async function receiver(endpoint: string) {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const frame = sub(endpoint, Buffer.from(pub).toString("base64url"), Buffer.from(auth).toString("base64url"));
  /** RFC 8291 decryption of one aes128gcm body, written from the RFC for the receiving side. */
  const decrypt = async (body: Uint8Array): Promise<string> => {
    const salt = body.subarray(0, 16);
    const idlen = body[20];
    const asPub = body.subarray(21, 21 + idlen);
    const asKey = await crypto.subtle.importKey("raw", asPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey } as unknown as SubtleCryptoDeriveKeyAlgorithm, pair.privateKey, 256));
    const info = new Uint8Array([...te.encode("WebPush: info\0"), ...pub, ...asPub]);
    const ikm = await hkdf(auth, secret, info, 32);
    const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
    const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, body.subarray(21 + idlen)));
    expect(plain.at(-1)).toBe(2);
    return new TextDecoder().decode(plain.subarray(0, -1));
  };
  return { frame, decrypt };
}

describe("Web Push delivery and cleanup", () => {
  let ui: Client;
  let agent: Client;
  beforeEach(async () => {
    pushes.length = 0;
    pushStatus = 201;
    stubPushService();
    ui = await connectUi();
    agent = await connectAgent("bbb"); // macmini
  });
  afterEach(async () => {
    for (const key of (await hubStorage("sub:")).keys()) {
      const ep = key.slice("sub:".length);
      await request(ui, { type: "push-unsubscribe", endpoint: ep }, ep);
    }
    ui.ws.close(1000);
    agent.ws.close(1000);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const send = async (frame: object) => {
    agent.ws.send(JSON.stringify(frame));
    await sleep(50);
  };
  const blockAndFire = async (t: ReturnType<typeof term>) => {
    await send({ type: "snapshot", terminals: [{ ...t, status: "working" }], at: Date.now() - 1000 });
    await send({ type: "status", terminal: t, at: Date.now() });
    await elapse(pendingKey("macmini", t.address));
    await settleAlarm();
  };

  it("Payload excludes status detail: decrypts to exactly host, address and label", async () => {
    const r = await receiver("https://push.example/payload");
    await request(ui, r.frame, r.frame.subscription.endpoint);
    await blockAndFire(term("t6", "blocked", { where: "myAgent / push", cwd: "/Users/me/git/myAgent", statusMsg: "approve Bash: git push" }));
    expect(pushes).toHaveLength(1);
    expect(await r.decrypt(pushes[0].body)).toBe('{"host":"macmini","address":"t6","label":"myAgent / push"}');
  });

  it("Gone subscription removed: 410 deletes it, 404 too, and the others still get the push", async () => {
    const eps = ["https://push.example/gone-410", "https://push.example/gone-404", "https://push.example/kept"];
    for (const ep of eps) await request(ui, sub(ep), ep);
    stubPushService((url) => (url.endsWith("410") ? 410 : url.endsWith("404") ? 404 : 201));
    await blockAndFire(term("tgone", "blocked"));
    expect(pushes.map((r) => r.url).sort()).toEqual([...eps].sort());
    expect([...(await hubStorage("sub:")).keys()]).toEqual(["sub:https://push.example/kept"]);
  });

  it("Other failures are logged with the endpoint origin and status, and the subscription is kept", async () => {
    const ep = "https://push.example/flaky/secret-token";
    await request(ui, sub(ep), ep);
    pushStatus = 500;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await blockAndFire(term("tflaky", "blocked"));
    expect(pushes).toHaveLength(1);
    expect((await hubStorage("sub:")).has(`sub:${ep}`)).toBe(true);
    const logged = warn.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("https://push.example");
    expect(logged).toContain("500");
    expect(logged).not.toContain("secret-token");
  });
});

describe("Test notification", () => {
  let ui: Client;
  beforeEach(async () => {
    pushes.length = 0;
    pushStatus = 201;
    stubPushService();
    ui = await connectUi();
  });
  afterEach(async () => {
    for (const key of (await hubStorage("sub:")).keys()) {
      const ep = key.slice("sub:".length);
      await request(ui, { type: "push-unsubscribe", endpoint: ep }, ep);
    }
    ui.ws.close(1000);
    vi.unstubAllGlobals();
  });

  it("Test to own device: exactly one push to that endpoint, with the test payload", async () => {
    const r = await receiver("https://push.example/test-own");
    const ep = r.frame.subscription.endpoint;
    await request(ui, r.frame, ep);
    await request(ui, sub("https://push.example/test-other"), "https://push.example/test-other");
    expect(await request(ui, { type: "push-test", endpoint: ep }, ep)).toEqual({ type: "push-state", endpoint: ep, subscribed: true });
    expect(pushes.map((p) => p.url)).toEqual([ep]);
    expect(JSON.parse(await r.decrypt(pushes[0].body))).toEqual({ host: "", address: "", label: "測試通知" });
  });

  it("push_failed when the push service answers 500", async () => {
    const ep = "https://push.example/test-500";
    await request(ui, sub(ep), ep);
    pushStatus = 500;
    expect(await request(ui, { type: "push-test", endpoint: ep }, ep)).toEqual({ type: "push-state", endpoint: ep, subscribed: true, error: "push_failed" });
  });

  it("an endpoint that is not stored answers subscribed: false and sends nothing", async () => {
    const ep = "https://push.example/not-stored";
    expect(await request(ui, { type: "push-test", endpoint: ep }, ep)).toEqual({ type: "push-state", endpoint: ep, subscribed: false });
    expect(pushes).toHaveLength(0);
  });
});
