// The hub: one Durable Object holding every browser socket and one agent socket per host,
// all through the WebSocket Hibernation API so idle connections cost no duration.

import { DurableObject } from "cloudflare:workers";
import {
  LIMITS,
  parseFrame,
  type AgentFrame,
  type CmdFrame,
  type PushConfigFrame,
  type PushError,
  type PushPayload,
  type PushStateFrame,
  type PushSubscribeFrame,
  type PushTestFrame,
  type PushUnsubscribeFrame,
  type ResultFrame,
  type SnapshotFrame,
  type StatusFrame,
  type Terminal,
  type TermFrame,
  terminalLabel,
} from "../../shared/protocol.ts";
import type { Env } from "./index.ts";
import { PUSH_CONFIG_ERROR, b64urlDecode, sendPush, type PushTarget, type Vapid } from "./webpush.ts";

type Attachment = { role: "ui"; id: string } | { role: "agent"; host: string };

const SNAP_PREFIX = "snap:";
const SUB_PREFIX = "sub:";
const PENDING_PREFIX = "pending:";
/** The label of a test push; the service worker shows it with a fixed body. */
const TEST_PUSH_LABEL = "測試通知";

/** `pending:<host>\u0000<address>`: the NUL keeps one host's prefix from matching another's. */
const pendingKey = (host: string, address: string) => `${PENDING_PREFIX}${host}\u0000${address}`;

interface PendingPush {
  host: string;
  address: string;
  due: number;
}

interface StoredSubscription extends PushTarget {
  createdAt: number;
}

/** A subscription the hub will store and later POST to, or null when any part is malformed. */
function validSubscription(s: unknown): PushTarget | null {
  if (typeof s !== "object" || s === null) return null;
  const { endpoint, keys } = s as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || endpoint.length > LIMITS.pushEndpointMaxChars) return null;
  try {
    if (new URL(endpoint).protocol !== "https:") return null;
  } catch {
    return null;
  }
  const { p256dh, auth } = keys ?? {};
  if (typeof p256dh !== "string" || typeof auth !== "string") return null;
  try {
    if (b64urlDecode(p256dh).length !== 65 || b64urlDecode(auth).length !== 16) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}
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
    const vapid = this.vapid();
    if (vapid) ws.send(JSON.stringify({ type: "push-config", publicKey: vapid.publicKey } satisfies PushConfigFrame));
  }

  /** The VAPID configuration, or null when any value is missing: push is then off entirely. */
  private vapid(): Vapid | null {
    const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = this.env;
    if (!publicKey || !privateKey || !subject) return null;
    return { publicKey, privateKey, subject };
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
      if (frame.type === "push-subscribe" || frame.type === "push-unsubscribe" || frame.type === "push-test") {
        await this.pushFrame(ws, frame);
        return;
      }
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
      // A directory for `create` on a host with no sibling; the agent checks it.
      if (typeof cmd.cwd === "string") out.cwd = cmd.cwd;
      // `issues` scope: only the one known value, so nothing else from the page reaches the agent.
      if (cmd.scope === "all") out.scope = "all";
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
      await this.dropPendingAfterSnapshot(host, stored.terminals);
      this.broadcast(stored);
    } else if (frame.type === "status") {
      const st = frame as StatusFrame;
      if (!st.terminal || typeof st.terminal.address !== "string") return;
      const out: StatusFrame = { type: "status", host, terminal: st.terminal, at: Number(st.at) || Date.now() };
      // Keep the stored snapshot current so a page opened later sees this change.
      const snap = await this.ctx.storage.get<SnapshotFrame>(SNAP_PREFIX + host);
      const before = snap?.terminals.find((t) => t.address === st.terminal.address)?.status;
      // The delay starts when the hub hears of it: the host's clock (`at`) may be off.
      await this.trackBlocked(host, st.terminal, before, Date.now());
      if (snap) {
        const i = snap.terminals.findIndex((t) => t.address === st.terminal.address);
        if (i >= 0) snap.terminals[i] = st.terminal;
        else snap.terminals.push(st.terminal);
        await this.ctx.storage.put(SNAP_PREFIX + host, snap);
      }
      this.broadcast(out);
    }
  }

  /**
   * A `status` frame entering `blocked` starts a pending push due `pushDelayMs` after the hub received it;
   * any other status ends it. Only status frames start one, so snapshots on reconnect never notify twice.
   */
  private async trackBlocked(host: string, terminal: Terminal, before: string | undefined, receivedAt: number): Promise<void> {
    const key = pendingKey(host, terminal.address);
    if (terminal.status !== "blocked") {
      await this.ctx.storage.delete(key);
      return;
    }
    if (before === "blocked" || !this.vapid()) return;
    const due = receivedAt + LIMITS.pushDelayMs;
    await this.ctx.storage.put(key, { host, address: terminal.address, due } satisfies PendingPush);
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > due) await this.ctx.storage.setAlarm(due);
  }

  /** A snapshot ends the pending push of every terminal of that host it does not list as `blocked`. */
  private async dropPendingAfterSnapshot(host: string, terminals: Terminal[]): Promise<void> {
    const blocked = new Set(terminals.filter((t) => t.status === "blocked").map((t) => t.address));
    const pending = await this.ctx.storage.list<PendingPush>({ prefix: pendingKey(host, "") });
    const gone = [...pending].filter(([, p]) => !blocked.has(p.address)).map(([k]) => k);
    if (gone.length) await this.ctx.storage.delete(gone);
  }

  /** Send the pushes that are due, if their terminal is still `blocked`; re-arm for the rest. */
  async alarm(): Promise<void> {
    const now = Date.now();
    const pending = await this.ctx.storage.list<PendingPush>({ prefix: PENDING_PREFIX });
    let next: number | null = null;
    for (const [key, p] of pending) {
      if (p.due > now) {
        next = next === null ? p.due : Math.min(next, p.due);
        continue;
      }
      await this.ctx.storage.delete(key);
      const snap = await this.ctx.storage.get<SnapshotFrame>(SNAP_PREFIX + p.host);
      const t = snap?.terminals.find((x) => x.address === p.address);
      if (t?.status === "blocked") await this.pushAll({ host: p.host, address: p.address, label: terminalLabel(t) });
    }
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }

  /** One push to every stored subscription. */
  private async pushAll(payload: PushPayload): Promise<void> {
    const subs = await this.ctx.storage.list<StoredSubscription>({ prefix: SUB_PREFIX });
    await Promise.all([...subs.values()].map((s) => this.pushOne(s, payload)));
  }

  /**
   * One push; true when the push service accepted it. 404 and 410 mean the subscription is gone, so it
   * is deleted; any other failure is logged by origin only (the path is the device's capability URL) and kept.
   */
  private async pushOne(target: PushTarget, payload: PushPayload): Promise<boolean> {
    const vapid = this.vapid();
    if (!vapid) return false;
    const status = await sendPush(target, JSON.stringify(payload), vapid, { ttlSeconds: LIMITS.pushTtlSeconds });
    if (status >= 200 && status < 300) return true;
    if (status === 404 || status === 410) await this.ctx.storage.delete(SUB_PREFIX + target.endpoint);
    else {
      const why = status === PUSH_CONFIG_ERROR ? "config error (check the VAPID keys)" : status === 0 ? "network error" : `HTTP ${status}`;
      console.warn(`push to ${new URL(target.endpoint).origin} failed: ${why}`);
    }
    return false;
  }

  /** Subscription management from a browser; ignored entirely while push is off. */
  private async pushFrame(ws: WebSocket, frame: PushSubscribeFrame | PushUnsubscribeFrame | PushTestFrame): Promise<void> {
    if (!this.vapid()) return;
    const reply = (endpoint: string, subscribed: boolean, error?: PushError) => {
      const out: PushStateFrame = { type: "push-state", endpoint, subscribed };
      if (error) out.error = error;
      ws.send(JSON.stringify(out));
    };
    if (frame.type === "push-subscribe") {
      const target = validSubscription(frame.subscription);
      const endpoint = typeof frame.subscription?.endpoint === "string" ? frame.subscription.endpoint : "";
      if (!target) return reply(endpoint, false, "invalid_subscription");
      const key = SUB_PREFIX + target.endpoint;
      if (!(await this.ctx.storage.get(key))) {
        const count = (await this.ctx.storage.list({ prefix: SUB_PREFIX })).size;
        if (count >= LIMITS.maxPushSubscriptions) return reply(target.endpoint, false, "subscription_limit");
      }
      await this.ctx.storage.put(key, { ...target, createdAt: Date.now() } satisfies StoredSubscription);
      return reply(target.endpoint, true);
    }
    if (typeof frame.endpoint !== "string") return;
    if (frame.type === "push-unsubscribe") {
      await this.ctx.storage.delete(SUB_PREFIX + frame.endpoint);
      return reply(frame.endpoint, false);
    }
    const stored = await this.ctx.storage.get<StoredSubscription>(SUB_PREFIX + frame.endpoint);
    if (!stored) return reply(frame.endpoint, false);
    const ok = await this.pushOne(stored, { host: "", address: "", label: TEST_PUSH_LABEL });
    return reply(frame.endpoint, true, ok ? undefined : "push_failed");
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
