// The hub: one Durable Object holding every browser socket and one agent socket per host,
// all through the WebSocket Hibernation API so idle connections cost no duration.

import { DurableObject } from "cloudflare:workers";
import { parseFrame, type AgentFrame, type CmdFrame, type ResultFrame, type SnapshotFrame, type StatusFrame, type TermFrame } from "../../shared/protocol.ts";
import type { Env } from "./index.ts";

type Attachment = { role: "ui"; id: string } | { role: "agent"; host: string };

const SNAP_PREFIX = "snap:";
const OPEN = 1;

export class Hub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];

    if (url.pathname === "/agent") {
      const host = url.searchParams.get("host");
      if (!host) return new Response("missing host", { status: 400 });
      for (const old of this.ctx.getWebSockets(`host:${host}`)) {
        try {
          old.close(4000, "replaced");
        } catch {
          // already closing
        }
      }
      this.ctx.acceptWebSocket(server, ["agent", `host:${host}`]);
      server.serializeAttachment({ role: "agent", host } satisfies Attachment);
      this.broadcast({ type: "agent", host, online: true } satisfies AgentFrame);
    } else {
      const id = crypto.randomUUID();
      this.ctx.acceptWebSocket(server, ["ui", `id:${id}`]);
      server.serializeAttachment({ role: "ui", id } satisfies Attachment);
      await this.greet(server);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Send a new browser every stored snapshot and the online state of every known host. */
  private async greet(ws: WebSocket): Promise<void> {
    const snaps = await this.ctx.storage.list<SnapshotFrame>({ prefix: SNAP_PREFIX });
    const hosts = new Set<string>();
    for (const [key, snap] of snaps) {
      const host = key.slice(SNAP_PREFIX.length);
      hosts.add(host);
      ws.send(JSON.stringify({ ...snap, host }));
    }
    for (const host of this.connectedHosts()) hosts.add(host);
    for (const host of [...hosts].sort()) {
      ws.send(JSON.stringify({ type: "agent", host, online: this.agentFor(host) !== null } satisfies AgentFrame));
    }
  }

  private connectedHosts(): string[] {
    return this.ctx
      .getWebSockets("agent")
      .filter((ws) => ws.readyState === OPEN)
      .map((ws) => (ws.deserializeAttachment() as Attachment & { role: "agent" }).host);
  }

  private agentFor(host: string, except?: WebSocket): WebSocket | null {
    return this.ctx.getWebSockets(`host:${host}`).find((ws) => ws !== except && ws.readyState === OPEN) ?? null;
  }

  private broadcast(frame: object): void {
    const text = JSON.stringify(frame);
    for (const ws of this.ctx.getWebSockets("ui")) {
      try {
        ws.send(text);
      } catch {
        // closing socket
      }
    }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    const frame = parseFrame(message);
    if (!frame) return;
    const att = ws.deserializeAttachment() as Attachment;

    if (att.role === "ui") {
      if (frame.type !== "cmd") return;
      const cmd = frame as CmdFrame;
      if (typeof cmd.id !== "string" || typeof cmd.host !== "string") return;
      const agent = this.agentFor(cmd.host);
      if (!agent) {
        ws.send(JSON.stringify({ type: "result", id: cmd.id, ok: false, error: "agent_offline" } satisfies ResultFrame));
        return;
      }
      const out: CmdFrame = { type: "cmd", id: cmd.id, host: cmd.host, action: cmd.action, origin: att.id };
      if (cmd.target !== undefined) out.target = cmd.target;
      if (cmd.text !== undefined) out.text = cmd.text;
      if (cmd.key !== undefined) out.key = cmd.key;
      if (cmd.mouse !== undefined) out.mouse = cmd.mouse;
      // The agent re-checks the range; the hub only keeps non-numbers from reaching it.
      if (typeof cmd.issue === "number") out.issue = cmd.issue;
      // Only an id: the agent maps it to a program from its own config, or refuses it.
      if (typeof cmd.launcher === "string") out.launcher = cmd.launcher;
      agent.send(JSON.stringify(out));
      return;
    }

    // From an agent: the socket's host id always wins over anything in the frame.
    const host = att.host;
    if (frame.type === "result") {
      const r = frame as ResultFrame;
      if (typeof r.origin !== "string") return;
      const { origin, ...rest } = r;
      for (const target of this.ctx.getWebSockets(`id:${origin}`)) target.send(JSON.stringify(rest));
    } else if (frame.type === "term") {
      // Terminal output goes to the one watching browser only, and is never stored.
      const t = frame as TermFrame;
      if (typeof t.origin !== "string") return;
      const { origin, ...rest } = t;
      const out: TermFrame = { ...rest, host };
      for (const target of this.ctx.getWebSockets(`id:${origin}`)) target.send(JSON.stringify(out));
    } else if (frame.type === "snapshot") {
      const snap = frame as SnapshotFrame;
      if (!Array.isArray(snap.terminals)) return;
      const stored: SnapshotFrame = { type: "snapshot", host, terminals: snap.terminals, at: Number(snap.at) || Date.now() };
      if (Array.isArray(snap.launchers)) stored.launchers = snap.launchers;
      if (typeof snap.defaultLauncher === "string") stored.defaultLauncher = snap.defaultLauncher;
      await this.ctx.storage.put(SNAP_PREFIX + host, stored);
      this.broadcast(stored);
    } else if (frame.type === "status") {
      const st = frame as StatusFrame;
      if (!st.terminal || typeof st.terminal.address !== "string") return;
      const out: StatusFrame = { type: "status", host, terminal: st.terminal, at: Number(st.at) || Date.now() };
      // Keep the stored snapshot current so a page opened later sees this change.
      const snap = await this.ctx.storage.get<SnapshotFrame>(SNAP_PREFIX + host);
      if (snap) {
        const i = snap.terminals.findIndex((t) => t.address === st.terminal.address);
        if (i >= 0) snap.terminals[i] = st.terminal;
        else snap.terminals.push(st.terminal);
        await this.ctx.storage.put(SNAP_PREFIX + host, snap);
      }
      this.broadcast(out);
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // already closed
    }
    const att = ws.deserializeAttachment() as Attachment | null;
    if (att?.role === "agent" && !this.agentFor(att.host, ws)) {
      this.broadcast({ type: "agent", host: att.host, online: false } satisfies AgentFrame);
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011, "error");
  }
}
