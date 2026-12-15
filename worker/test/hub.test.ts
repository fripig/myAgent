import { describe, expect, it } from "vitest";
import { connectAgent, connectUi, type Client } from "./helpers.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function closeAll(...clients: Client[]) {
  for (const c of clients) {
    try {
      c.ws.close(1000);
    } catch {
      // already closed
    }
  }
}

describe("One agent connection per host", () => {
  it("Same host reconnects while old socket lingers: old gets 4000 replaced, new gets the commands", async () => {
    const first = await connectAgent("aaa");
    const second = await connectAgent("aaa");
    expect(await first.closed).toEqual({ code: 4000, reason: "replaced" });

    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "c1", host: "macbook", action: "list" }));
    const got = await second.next((f) => f.type === "cmd");
    expect(got).toMatchObject({ type: "cmd", id: "c1", host: "macbook", action: "list" });
    expect(first.frames.some((f) => f.type === "cmd")).toBe(false);
    closeAll(second, ui);
  });

  it("Two hosts at once: both sockets stay open", async () => {
    const mb = await connectAgent("aaa");
    const mm = await connectAgent("bbb");
    await sleep(50);
    expect(mb.ws.readyState).toBe(WebSocket.OPEN);
    expect(mm.ws.readyState).toBe(WebSocket.OPEN);
    closeAll(mb, mm);
  });
});

describe("Command routing and results", () => {
  it("Command reaches only its host", async () => {
    const mb = await connectAgent("aaa");
    const mm = await connectAgent("bbb");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r1", host: "macmini", action: "list" }));
    const cmd = await mm.next((f) => f.type === "cmd");
    expect(cmd.origin).toEqual(expect.any(String));
    await sleep(50);
    expect(mb.frames.some((f) => f.type === "cmd")).toBe(false);
    closeAll(mb, mm, ui);
  });

  it("Two browsers, one result: only the origin browser receives it", async () => {
    const mm = await connectAgent("bbb");
    const a = await connectUi();
    const b = await connectUi();
    a.ws.send(JSON.stringify({ type: "cmd", id: "r1", host: "macmini", action: "list" }));
    const cmd = await mm.next((f) => f.type === "cmd");
    mm.ws.send(JSON.stringify({ type: "result", id: "r1", origin: cmd.origin, ok: true, data: [] }));
    expect(await a.next((f) => f.type === "result")).toEqual({ type: "result", id: "r1", ok: true, data: [] });
    await sleep(50);
    expect(b.frames.some((f) => f.type === "result")).toBe(false);
    closeAll(mm, a, b);
  });

  it("Term frame reaches only its watcher, with host and without origin, and is not stored", async () => {
    const mm = await connectAgent("bbb");
    const a = await connectUi();
    const b = await connectUi();
    a.ws.send(JSON.stringify({ type: "cmd", id: "w1", host: "macmini", action: "watch", target: "t4x" }));
    const cmd = await mm.next((f) => f.type === "cmd");
    mm.ws.send(JSON.stringify({ type: "term", origin: cmd.origin, target: "t4x", seq: 1, reset: true, cols: 80, rows: 24, data: "G1sxbQ==" }));
    expect(await a.next((f) => f.type === "term")).toEqual({
      type: "term",
      host: "macmini",
      target: "t4x",
      seq: 1,
      reset: true,
      cols: 80,
      rows: 24,
      data: "G1sxbQ==",
    });
    await sleep(50);
    expect(b.frames.some((f) => f.type === "term")).toBe(false);
    const c = await connectUi();
    await sleep(50);
    expect(c.frames.some((f) => f.type === "term")).toBe(false);
    closeAll(mm, a, b, c);
  });

  it("Mouse field is forwarded", async () => {
    const mm = await connectAgent("bbb");
    const ui = await connectUi();
    const mouse = { kind: "press", button: "left", col: 10, row: 5 };
    ui.ws.send(JSON.stringify({ type: "cmd", id: "m1", host: "macmini", action: "mouse", target: "t4x", mouse }));
    const cmd = await mm.next((f) => f.type === "cmd");
    expect(cmd).toEqual({ type: "cmd", id: "m1", host: "macmini", action: "mouse", target: "t4x", mouse, origin: cmd.origin });
    expect(typeof cmd.origin).toBe("string");
    closeAll(mm, ui);
  });

  it("only known command fields are forwarded to the agent", async () => {
    const mm = await connectAgent("bbb");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r2", host: "macmini", action: "send", target: "t1", text: "hi", origin: "spoofed", extra: 1 }));
    const cmd = await mm.next((f) => f.type === "cmd");
    expect(Object.keys(cmd).sort()).toEqual(["action", "host", "id", "origin", "target", "text", "type"]);
    expect(cmd.origin).not.toBe("spoofed");
    closeAll(mm, ui);
  });

  it("Issue number forwarded", async () => {
    const mm = await connectAgent("bbb");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r2", host: "macmini", action: "create", target: "t4w", text: "#12 x", issue: 12 }));
    const cmd = await mm.next((f) => f.type === "cmd");
    expect(cmd.issue).toBe(12);
    closeAll(mm, ui);
  });

  it("Non-numeric issue dropped", async () => {
    const mm = await connectAgent("bbb");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r3", host: "macmini", action: "create", target: "t4w", issue: "12; rm -rf ~" }));
    const cmd = await mm.next((f) => f.type === "cmd");
    expect("issue" in cmd).toBe(false);
    closeAll(mm, ui);
  });

  it("Launcher id forwarded", async () => {
    const mb = await connectAgent("aaa");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r3", host: "macbook", action: "create", target: "t4w", launcher: "codex" }));
    const cmd = await mb.next((f) => f.type === "cmd");
    expect(cmd.launcher).toBe("codex");
    closeAll(mb, ui);
  });

  it("Non-string launcher dropped", async () => {
    const mb = await connectAgent("aaa");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r4", host: "macbook", action: "create", target: "t4w", launcher: ["codex", "--yolo"] }));
    const cmd = await mb.next((f) => f.type === "cmd");
    expect("launcher" in cmd).toBe(false);
    closeAll(mb, ui);
  });

  it("Directory forwarded", async () => {
    const mm = await connectAgent("bbb");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r4", host: "macmini", action: "create", cwd: "/Users/x/git/myAgent" }));
    const cmd = await mm.next((f) => f.type === "cmd");
    expect(cmd.cwd).toBe("/Users/x/git/myAgent");
    expect("target" in cmd).toBe(false);
    closeAll(mm, ui);
  });

  it("Non-string directory dropped", async () => {
    const mb = await connectAgent("aaa");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r5", host: "macbook", action: "create", cwd: ["/Users/x"] }));
    const cmd = await mb.next((f) => f.type === "cmd");
    expect("cwd" in cmd).toBe(false);
    closeAll(mb, ui);
  });

  it("All scope forwarded", async () => {
    const mb = await connectAgent("aaa");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r5", host: "macbook", action: "issues", target: "t4w", scope: "all" }));
    const cmd = await mb.next((f) => f.type === "cmd");
    expect(cmd.scope).toBe("all");
    closeAll(mb, ui);
  });

  it("Other scope dropped", async () => {
    const mb = await connectAgent("aaa");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r6", host: "macbook", action: "issues", target: "t4w", scope: "--author=x" }));
    const cmd = await mb.next((f) => f.type === "cmd");
    expect("scope" in cmd).toBe(false);
    closeAll(mb, ui);
  });
});

describe("Agent offline handling per host", () => {
  it("Command to a sleeping host: agent_offline, and the other host's agent receives nothing", async () => {
    const mm = await connectAgent("bbb");
    const ui = await connectUi();
    ui.ws.send(JSON.stringify({ type: "cmd", id: "r7", host: "macbook", action: "read", target: "t4w" }));
    expect(await ui.next((f) => f.type === "result")).toEqual({ type: "result", id: "r7", ok: false, error: "agent_offline" });
    await sleep(50);
    expect(mm.frames.some((f) => f.type === "cmd")).toBe(false);
    closeAll(mm, ui);
  });

  it("an agent closing broadcasts online: false for its host", async () => {
    const ui = await connectUi();
    const mb = await connectAgent("aaa");
    await ui.next((f) => f.type === "agent" && f.host === "macbook" && f.online === true);
    const mark = ui.frames.length;
    mb.ws.close(1000);
    expect(await ui.next((f) => f.type === "agent", mark)).toEqual({ type: "agent", host: "macbook", online: false });
    closeAll(ui);
  });
});

describe("Status fan-out and last snapshot per host", () => {
  it("Agent cannot spoof another host: the hub stamps the socket's host", async () => {
    const mb = await connectAgent("aaa");
    const ui = await connectUi();
    mb.ws.send(JSON.stringify({ type: "snapshot", host: "macmini", terminals: [], at: 5 }));
    expect(await ui.next((f) => f.type === "snapshot" && f.at === 5)).toMatchObject({ host: "macbook" });
    mb.ws.send(JSON.stringify({ type: "status", host: "macmini", terminal: { address: "t4w", status: "blocked" }, at: 6 }));
    expect(await ui.next((f) => f.type === "status")).toMatchObject({ host: "macbook", terminal: { address: "t4w" } });
    closeAll(mb, ui);
  });

  it("Page opened after snapshots: the stored snapshot replay example", async () => {
    const mm = await connectAgent("bbb");
    const mb = await connectAgent("aaa");
    const terminals = [{ address: "t1", agent: "claude-code", status: "done" }];
    mm.ws.send(JSON.stringify({ type: "snapshot", terminals, at: 1000 }));
    mb.ws.send(JSON.stringify({ type: "snapshot", terminals: [], at: 1500 }));
    await sleep(100);
    const ui = await connectUi();
    const first = await ui.next((f) => f.type === "snapshot" && f.host === "macmini");
    expect(first).toEqual({ type: "snapshot", host: "macmini", terminals, at: 1000 });
    expect(await ui.next((f) => f.type === "snapshot" && f.host === "macbook")).toMatchObject({ at: 1500 });
    // Both stored snapshots arrive before any other frame.
    const firstOther = ui.frames.findIndex((f) => f.type !== "snapshot");
    const leading = firstOther === -1 ? ui.frames : ui.frames.slice(0, firstOther);
    expect(leading.filter((f) => f.type === "snapshot")).toHaveLength(2);
    closeAll(mm, mb, ui);
  });

  it("Launch options replayed", async () => {
    const mb = await connectAgent("aaa");
    const launchers = [
      { id: "claude", label: "Claude Code" },
      { id: "codex", label: "Codex" },
    ];
    mb.ws.send(JSON.stringify({ type: "snapshot", terminals: [], at: 1000, launchers, defaultLauncher: "codex" }));
    await sleep(100);
    const ui = await connectUi();
    const snap = await ui.next((f) => f.type === "snapshot" && f.host === "macbook");
    expect(snap).toEqual({ type: "snapshot", host: "macbook", terminals: [], at: 1000, launchers, defaultLauncher: "codex" });
    closeAll(mb, ui);
  });

  it("malformed launch options are not stored", async () => {
    const mb = await connectAgent("aaa");
    mb.ws.send(JSON.stringify({ type: "snapshot", terminals: [], at: 1000, launchers: "codex", defaultLauncher: 7 }));
    await sleep(100);
    const ui = await connectUi();
    const snap = await ui.next((f) => f.type === "snapshot" && f.host === "macbook");
    expect("launchers" in snap).toBe(false);
    expect("defaultLauncher" in snap).toBe(false);
    closeAll(mb, ui);
  });

  it("a status change updates the stored snapshot for later pages", async () => {
    const mm = await connectAgent("bbb");
    mm.ws.send(JSON.stringify({ type: "snapshot", terminals: [{ address: "t1", agent: "claude-code", status: "done" }], at: 1 }));
    mm.ws.send(JSON.stringify({ type: "status", terminal: { address: "t1", agent: "claude-code", status: "blocked", statusMsg: "approve Bash: ls" }, at: 2 }));
    await sleep(100);
    const ui = await connectUi();
    const snap = await ui.next((f) => f.type === "snapshot" && f.host === "macmini");
    expect(snap.terminals).toEqual([{ address: "t1", agent: "claude-code", status: "blocked", statusMsg: "approve Bash: ls" }]);
    closeAll(mm, ui);
  });

  it("a new page learns which hosts are online", async () => {
    const mm = await connectAgent("bbb");
    const ui = await connectUi();
    expect(await ui.next((f) => f.type === "agent" && f.host === "macmini")).toEqual({ type: "agent", host: "macmini", online: true });
    closeAll(mm, ui);
  });
});

describe("Hibernation-compatible sockets", () => {
  it("Malformed frame: ignored and the socket remains open", async () => {
    const ui = await connectUi();
    ui.ws.send("not json");
    ui.ws.send(JSON.stringify({ type: "nonsense" }));
    ui.ws.send(JSON.stringify([1, 2]));
    await sleep(50);
    expect(ui.ws.readyState).toBe(WebSocket.OPEN);
    closeAll(ui);
  });

  it("ping is answered with pong", async () => {
    const ui = await connectUi();
    const pong = new Promise<string>((resolve) =>
      ui.ws.addEventListener("message", (e) => {
        if (e.data === "pong") resolve(e.data);
      }),
    );
    ui.ws.send("ping");
    expect(await pong).toBe("pong");
    closeAll(ui);
  });
});
