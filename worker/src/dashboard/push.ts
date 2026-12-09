// The header's notification control: a pure view of the push state, and the browser wiring around it.
import { LIMITS, type PushError, type PushSubscribeFrame } from "../../../shared/protocol.ts";

/** Everything the control's appearance depends on. */
export interface PushInputs {
  /** The hub sent `push-config` on this connection. */
  configured: boolean;
  /** The browser has `serviceWorker`, `PushManager` and `Notification`. */
  supported: boolean;
  ios: boolean;
  standalone: boolean;
  permission: "default" | "granted" | "denied";
  /** The hub confirmed this browser's subscription. */
  subscribed: boolean;
  busy: boolean;
  error?: PushError | "subscribe_failed";
}

export type PushView =
  | { kind: "hidden" }
  | { kind: "unsupported"; text: string }
  | { kind: "denied"; text: string }
  | { kind: "busy"; text: string }
  | { kind: "off"; text: string; error?: string }
  | { kind: "on"; text: string; error?: string };

export function pushView(s: PushInputs): PushView {
  if (!s.configured) return { kind: "hidden" };
  if (!s.supported) return { kind: "unsupported", text: s.ios && !s.standalone ? "通知：未支援 · 請先加入主畫面" : "通知：未支援" };
  if (s.permission === "denied") return { kind: "denied", text: "通知已被瀏覽器封鎖" };
  if (s.busy) return { kind: "busy", text: "處理中…" };
  const error = s.error ? { error: pushErrorText(s.error) } : {};
  return s.subscribed ? { kind: "on", text: "通知已開啟", ...error } : { kind: "off", text: "開啟通知", ...error };
}

export function pushErrorText(e: PushError | "subscribe_failed"): string {
  switch (e) {
    case "invalid_subscription":
      return "訂閱資料無效";
    case "subscription_limit":
      return `裝置數已達上限（${LIMITS.maxPushSubscriptions}）`;
    case "push_failed":
      return "測試通知送出失敗";
    case "subscribe_failed":
      return "無法訂閱推播";
  }
}

/** The frame that re-registers a subscription the browser already holds, or null when it is incomplete. */
export function resubscribeFrame(sub: { endpoint?: string; keys?: Record<string, string> } | null): PushSubscribeFrame | null {
  const endpoint = sub?.endpoint;
  const p256dh = sub?.keys?.p256dh;
  const auth = sub?.keys?.auth;
  if (!endpoint || !p256dh || !auth) return null;
  return { type: "push-subscribe", subscription: { endpoint, keys: { p256dh, auth } } };
}

/** iPhone, iPad, and iPadOS asking for the desktop site (a "Mac" with a touch screen). */
export function isIos(userAgent: string, platform: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1);
}

function b64urlBytes(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// ---------- browser wiring ----------

export interface PushControl {
  /** A `push-config` frame arrived: show the control and re-send any subscription this browser holds. */
  onConfig(publicKey: string): void;
  onState(endpoint: string, subscribed: boolean, error?: PushError): void;
  /** The socket closed: the next connection announces push again. */
  onDisconnect(): void;
}

/** Wire the header control; `send` delivers a frame over the dashboard socket when it is open. */
export function createPushControl(send: (frame: object) => void): PushControl {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const state: PushInputs = {
    configured: false,
    supported,
    ios: isIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
    standalone: matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true,
    permission: supported ? Notification.permission : "default",
    subscribed: false,
    busy: false,
  };
  let publicKey = "";
  let endpoint: string | null = null;

  const el = (id: string) => document.getElementById(id) as HTMLElement;
  const render = () => {
    const v = pushView(state);
    const root = el("push");
    root.hidden = v.kind === "hidden";
    root.dataset.state = v.kind;
    // Off, the 開啟通知 button carries the text itself.
    el("push-label").textContent = v.kind === "hidden" || v.kind === "off" ? "" : v.text;
    el("push-on").hidden = v.kind !== "off";
    el("push-test").hidden = v.kind !== "on";
    el("push-off").hidden = v.kind !== "on";
    el("push-error").textContent = (v.kind === "on" || v.kind === "off") && v.error ? v.error : "";
  };

  const registration = () => navigator.serviceWorker.ready;

  /**
   * The subscription to send: the held one when it was made with the hub's current key; otherwise the
   * stale one is dropped (in the browser and at the hub) and a new one made, when `create` allows it.
   */
  const usableSubscription = async (create: boolean): Promise<PushSubscription | null> => {
    const reg = await registration();
    const held = await reg.pushManager.getSubscription();
    if (held && subscriptionPlan(held.options?.applicationServerKey, publicKey) === "reuse") return held;
    if (held) {
      send({ type: "push-unsubscribe", endpoint: held.endpoint });
      await held.unsubscribe().catch(() => false);
      if (held.endpoint === endpoint) endpoint = null;
    }
    if (!create) return null;
    return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlBytes(publicKey) });
  };

  const sendSubscription = (sub: PushSubscription | null): boolean => {
    const frame = resubscribeFrame((sub?.toJSON() as { endpoint?: string; keys?: Record<string, string> }) ?? null);
    if (!frame) return false;
    endpoint = frame.subscription.endpoint;
    send(frame);
    return true;
  };

  el("push-on").onclick = async () => {
    state.error = undefined;
    // Asked from the click itself: browsers refuse a permission prompt without a user gesture.
    state.permission = await Notification.requestPermission();
    if (state.permission !== "granted") return render();
    state.busy = true;
    render();
    try {
      if (!sendSubscription(await usableSubscription(true))) throw new Error("incomplete subscription");
    } catch {
      state.busy = false;
      state.error = "subscribe_failed";
      render();
    }
  };

  el("push-test").onclick = () => {
    if (!endpoint) return;
    state.error = undefined;
    send({ type: "push-test", endpoint });
  };

  el("push-off").onclick = async () => {
    const reg = await registration();
    const sub = await reg.pushManager.getSubscription();
    const gone = sub?.endpoint ?? endpoint;
    await sub?.unsubscribe().catch(() => false);
    if (gone) send({ type: "push-unsubscribe", endpoint: gone });
    endpoint = null;
    state.subscribed = false;
    state.error = undefined;
    render();
  };

  render();
  return {
    onConfig(key) {
      publicKey = key;
      state.configured = true;
      render();
      if (!supported || Notification.permission !== "granted") return;
      // Re-send what this browser holds; a subscription from an earlier key is replaced, not re-sent.
      void registration()
        .then((reg) => reg.pushManager.getSubscription())
        .then((held) => (held ? usableSubscription(true) : null))
        .then(sendSubscription)
        .catch(() => {
          state.error = "subscribe_failed";
          render();
        });
    },
    onState(ep, subscribed, error) {
      if (ep !== endpoint) return;
      state.busy = false;
      state.subscribed = subscribed;
      state.error = error;
      if (!subscribed && !error) endpoint = null;
      render();
    },
    onDisconnect() {
      state.configured = false;
      render();
    },
  };
}

/** Whether a held subscription can be re-sent: only when it was created with the hub's current key. */
export function subscriptionPlan(heldKey: ArrayBuffer | Uint8Array | null | undefined, currentKey: string): "reuse" | "replace" {
  if (!heldKey) return "replace";
  const held = heldKey instanceof Uint8Array ? heldKey : new Uint8Array(heldKey);
  const current = b64urlBytes(currentKey);
  return held.length === current.length && held.every((b, i) => b === current[i]) ? "reuse" : "replace";
}
