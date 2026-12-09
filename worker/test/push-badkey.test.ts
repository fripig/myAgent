import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectAgent, connectUi, hubStorage, type Client } from "./helpers.ts";

// This project runs with a malformed VAPID_PRIVATE_KEY (see vitest.config.ts).
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const P256DH = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const AUTH = "BTBZMqHH6r4Tts7J_aSIgg";
const hubStub = () => env.HUB.get(env.HUB.idFromName("hub"));

async function request(ui: Client, frame: object, endpoint: string) {
  const from = ui.frames.length;
  ui.ws.send(JSON.stringify(frame));
  return ui.next((f) => f.type === "push-state" && f.endpoint === endpoint, from);
}

describe("Web Push delivery and cleanup", () => {
  let sent = 0;
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("Malformed key fails like a push-service error: push_failed, config error logged, subscription kept", async () => {
    vi.stubGlobal("fetch", async () => {
      sent++;
      return new Response(null, { status: 201 });
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ui = await connectUi();
    const ep = "https://push.example/badkey/secret-path";
    expect(await request(ui, { type: "push-subscribe", subscription: { endpoint: ep, keys: { p256dh: P256DH, auth: AUTH } } }, ep)).toMatchObject({ subscribed: true });
    expect(await request(ui, { type: "push-test", endpoint: ep }, ep)).toEqual({ type: "push-state", endpoint: ep, subscribed: true, error: "push_failed" });
    const logged = warn.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("config error");
    expect(logged).toContain("https://push.example");
    expect(logged).not.toContain("secret-path");
    expect((await hubStorage("sub:")).has(`sub:${ep}`)).toBe(true);
    expect(sent).toBe(0);

    // The alarm handles every due push without throwing, so none is left to retry.
    const agent = await connectAgent("bbb");
    const term = (address: string, status: string) => ({ address, agent: "claude-code", cwd: "/w", state: "ok", status, turn: 1 });
    agent.ws.send(JSON.stringify({ type: "snapshot", terminals: [term("k1", "working"), term("k2", "working")], at: Date.now() }));
    await sleep(50);
    for (const a of ["k1", "k2"]) agent.ws.send(JSON.stringify({ type: "status", terminal: term(a, "blocked"), at: Date.now() }));
    await sleep(100);
    await runInDurableObject(hubStub(), async (_o: unknown, s: DurableObjectState) => {
      for (const [key, p] of await s.storage.list<{ due: number }>({ prefix: "pending:" })) await s.storage.put(key, { ...p, due: Date.now() - 1 });
      await s.storage.setAlarm(Date.now() + 60_000);
    });
    await runDurableObjectAlarm(hubStub());
    await sleep(50);
    expect((await hubStorage("pending:")).size).toBe(0);
    expect(warn.mock.calls.filter((c) => c.join(" ").includes("config error")).length).toBe(3);
    ui.ws.close(1000);
    agent.ws.close(1000);
  });
});
