// What a push shows and where tapping it leads; shared by the service worker and the page, DOM-free.
import type { PushPayload } from "../../../shared/protocol.ts";

export interface NotificationSpec {
  title: string;
  body: string;
  tag: string;
  data: PushPayload;
}

const EMPTY: PushPayload = { host: "", address: "", label: "" };

function asPayload(raw: unknown): PushPayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { host, address, label } = raw as Record<string, unknown>;
  if (typeof host !== "string" || typeof address !== "string" || typeof label !== "string") return null;
  return { host, address, label };
}

/**
 * Every push must show a notification (Safari revokes subscriptions that stay silent), so a payload
 * this page cannot read still gets a generic one.
 */
export function notificationFor(raw: unknown): NotificationSpec {
  const p = asPayload(raw);
  if (!p) return { title: "Claude sessions", body: "需要輸入", tag: "unknown", data: EMPTY };
  return {
    title: p.label,
    // An empty host marks the hub's test push.
    body: p.host ? `${p.host} · 需要輸入` : "可以收到通知",
    tag: `${p.host}/${p.address}`,
    data: p,
  };
}

/** Where a tap opens a new window: the session's selection in the query, or the plain page. */
export function sessionUrl(p: Pick<PushPayload, "host" | "address">): string {
  if (!p.host) return "/";
  return `/?${new URLSearchParams({ host: p.host, address: p.address })}`;
}

export interface OpenSessionMessage {
  type: "open-session";
  host: string;
  address: string;
}

/** What a tap posts to an open dashboard window; null when there is no session to select. */
export function openSessionMessage(p: Pick<PushPayload, "host" | "address">): OpenSessionMessage | null {
  if (!p.host) return null;
  return { type: "open-session", host: p.host, address: p.address };
}

/** The session a notification asked to open, from the page's query string; null without both values. */
export function sessionFromQuery(search: string): { host: string; address: string } | null {
  const q = new URLSearchParams(search);
  const host = q.get("host");
  const address = q.get("address");
  return host && address ? { host, address } : null;
}

/** What a notification tap does: focus an open dashboard window (and maybe switch it), or open a new one. */
export type ClickAction = { kind: "focus"; message: OpenSessionMessage | null } | { kind: "open"; url: string };

export function clickAction(hasWindow: boolean, data: unknown): ClickAction {
  const p = notificationFor(data).data;
  return hasWindow ? { kind: "focus", message: openSessionMessage(p) } : { kind: "open", url: sessionUrl(p) };
}
