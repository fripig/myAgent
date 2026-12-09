// The dashboard's service worker: shows pushes and opens their session. It has no `fetch` listener and
// uses no Cache API, so every request still goes to the network and through the Access check.
import { clickAction, notificationFor } from "./notify.ts";

// The dashboard's tsconfig uses the DOM library; these are the few service-worker shapes used here.
interface ExtendableEventLike extends Event {
  waitUntil(p: Promise<unknown>): void;
}
interface PushEventLike extends ExtendableEventLike {
  data: { json(): unknown } | null;
}
interface NotificationEventLike extends ExtendableEventLike {
  notification: Notification;
}
interface WindowClientLike {
  focus(): Promise<unknown>;
  postMessage(message: unknown): void;
}
interface ServiceWorkerScope {
  registration: ServiceWorkerRegistration;
  clients: {
    claim(): Promise<void>;
    matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<WindowClientLike[]>;
    openWindow(url: string): Promise<unknown>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: "install" | "activate", listener: (e: ExtendableEventLike) => void): void;
  addEventListener(type: "push", listener: (e: PushEventLike) => void): void;
  addEventListener(type: "notificationclick", listener: (e: NotificationEventLike) => void): void;
}

const sw = self as unknown as ServiceWorkerScope;

sw.addEventListener("install", (e) => e.waitUntil(sw.skipWaiting()));
sw.addEventListener("activate", (e) => e.waitUntil(sw.clients.claim()));

sw.addEventListener("push", (e) => {
  let raw: unknown = null;
  try {
    raw = e.data?.json() ?? null;
  } catch {
    // Not JSON: notificationFor still shows a generic notification.
  }
  const n = notificationFor(raw);
  e.waitUntil(sw.registration.showNotification(n.title, { body: n.body, tag: n.tag, data: n.data, icon: "/icons/icon-192.png" }));
});

sw.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      const [win] = await sw.clients.matchAll({ type: "window", includeUncontrolled: true });
      const action = clickAction(win !== undefined, e.notification.data);
      if (action.kind === "open") {
        await sw.clients.openWindow(action.url);
        return;
      }
      await win!.focus();
      if (action.message) win!.postMessage(action.message);
    })(),
  );
});
