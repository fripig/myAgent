import { describe, expect, it } from "vitest";
import { connectUi, hubStorage } from "./helpers.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Push is enabled only with complete VAPID configuration", () => {
  it("Missing private key disables push: no push-config, no push-state, nothing stored", async () => {
    const ui = await connectUi();
    ui.ws.send(
      JSON.stringify({
        type: "push-subscribe",
        subscription: { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" } },
      }),
    );
    ui.ws.send(JSON.stringify({ type: "push-test", endpoint: "https://web.push.apple.com/abc" }));
    await sleep(200);
    expect(ui.frames.some((f) => f.type === "push-config" || f.type === "push-state")).toBe(false);
    expect([...(await hubStorage("sub:")).keys()]).toEqual([]);
    ui.ws.close(1000);
  });
});
