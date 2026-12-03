// Dashboard page script, bundled to public/app.js by `npm run build:ui`.

import { ALLOWED_KEYS, LIMITS, parseFrame, type ResultFrame, type ScreenFrame } from "../../../shared/protocol.ts";
import {
  PENDING_FEEDBACK,
  PREFS_KEY,
  actionFeedback,
  applyFrame,
  applyScreenFrame,
  clearFilters,
  composeScreen,
  emptyModel,
  filtersActive,
  findRow,
  parsePrefs,
  reconnectDelay,
  serializePrefs,
  view,
  watchPlan,
  type GroupBy,
  type ListOptions,
  type LiveScreen,
  type SortBy,
  type Row,
  type WatchKey,
} from "./model.ts";

const PING_INTERVAL_MS = 30_000;
/** Give the session a moment to redraw before reading its screen after input. */
const REREAD_DELAY_MS = 600;
/** How long a success line stays visible. */
const FEEDBACK_CLEAR_MS = 3000;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const model = emptyModel();
let ws: WebSocket | null = null;
let attempt = 0;
let pingTimer: ReturnType<typeof setInterval> | undefined;
let selected: { host: string; address: string } | null = null;
let lastSelectedStatus = "";
/** Text of the last `read` (history plus screen) and the live screen lines streamed since. */
let history = "";
let live: LiveScreen | null = null;
let watching: WatchKey | null = null;
let renewTimer: ReturnType<typeof setInterval> | undefined;
/** List grouping, sort and filters; all but the search text are kept in localStorage. */
let opts: ListOptions = { ...parsePrefs(loadPrefs()), query: "" };
const pending = new Map<string, { resolve: (r: ResultFrame) => void; timer: ReturnType<typeof setTimeout> }>();

// ---------- connection ----------

function setConn(state: "connecting" | "open" | "closed") {
  const el = $("conn");
  el.dataset.state = state;
  el.textContent = state === "open" ? "已連線" : state === "closed" ? "重新連線中" : "連線中";
}

function connect() {
  setConn("connecting");
  const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => {
    attempt = 0;
    setConn("open");
    pingTimer = setInterval(() => sock.readyState === WebSocket.OPEN && sock.send("ping"), PING_INTERVAL_MS);
    render();
    if (selected) void readScreen();
  };
  sock.onmessage = (e) => {
    if (typeof e.data !== "string" || e.data === "pong") return;
    const f = parseFrame(e.data);
    if (!f) return;
    if (f.type === "screen") {
      onScreen(f);
      return;
    }
    if (f.type === "result") {
      const p = pending.get(f.id);
      if (p) {
        clearTimeout(p.timer);
        pending.delete(f.id);
        p.resolve(f);
      }
      return;
    }
    applyFrame(model, f);
    render();
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    clearInterval(pingTimer);
    // Leases are tied to this socket's identity; a new socket watches again after its first read.
    setWatching(null);
    setConn("closed");
    render();
    setTimeout(connect, reconnectDelay(attempt++));
  };
}

function cmd(host: string, action: string, extra: { target?: string; text?: string; key?: string } = {}): Promise<ResultFrame> {
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      resolve({ type: "result", id, ok: false, error: "agent_offline", detail: "page not connected" });
      return;
    }
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ type: "result", id, ok: false, error: "hc_failed", detail: "timed out" });
    }, LIMITS.resultTimeoutMs);
    pending.set(id, { resolve, timer });
    ws.send(JSON.stringify({ type: "cmd", id, host, action, ...extra }));
  });
}

// ---------- rendering ----------

function rowButton(r: Row, showHost: boolean): HTMLLIElement {
  const li = document.createElement("li");
  if (!r.online) li.className = "stale";
  const b = document.createElement("button");
  b.type = "button";
  b.className = "row";
  if (selected && selected.host === r.host && selected.address === r.address) b.setAttribute("aria-current", "true");
  const top = document.createElement("div");
  top.className = "top";
  const label = document.createElement("span");
  label.className = "label";
  label.textContent = r.label;
  const pill = document.createElement("span");
  pill.className = "pill";
  pill.dataset.status = r.status;
  pill.textContent = r.status || "?";
  top.append(label, pill);
  const sub = document.createElement("div");
  sub.className = "sub";
  sub.textContent = [showHost ? r.host : "", r.statusMsg ?? r.address].filter(Boolean).join(" · ");
  b.append(top, sub);
  b.onclick = () => select(r.host, r.address);
  li.append(b);
  return li;
}

// ---------- list preferences ----------

function loadPrefs(): string | null {
  try {
    return localStorage.getItem(PREFS_KEY);
  } catch {
    return null; // storage unavailable: keep the defaults in memory
  }
}

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, serializePrefs(opts));
  } catch {
    // storage unavailable or full: the choices still apply until the page closes
  }
}

function setOptions(next: ListOptions) {
  opts = next;
  savePrefs();
  render();
}

let hostBoxesKey = "";

/** One checkbox per known host, plus any stored host no longer reported so it can be unchecked. */
function renderHostFilter(known: string[]) {
  const hosts = [...new Set([...known, ...opts.hosts])].sort();
  const key = `${hosts.join("\n")}|${opts.hosts.join("\n")}`;
  if (key === hostBoxesKey) return;
  hostBoxesKey = key;
  const box = $("f-hosts");
  box.replaceChildren(
    box.querySelector("legend")!,
    ...hosts.map((host) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = host;
      input.checked = opts.hosts.includes(host);
      input.onchange = () => {
        const set = new Set(opts.hosts);
        if (input.checked) set.add(host);
        else set.delete(host);
        setOptions({ ...opts, hosts: [...set].sort() });
      };
      label.append(input, ` ${host}`);
      return label;
    }),
  );
}

/** Reflect `opts` in the controls (after load or clear). */
function syncControls() {
  const q = $<HTMLInputElement>("q");
  if (q.value !== opts.query) q.value = opts.query;
  $<HTMLSelectElement>("group-by").value = opts.groupBy;
  $<HTMLSelectElement>("sort-by").value = opts.sortBy;
  for (const input of $("f-status").querySelectorAll<HTMLInputElement>("input[type=checkbox]")) input.checked = opts.statuses.includes(input.value);
  $<HTMLInputElement>("hide-idle").checked = opts.hideIdle;
  for (const input of $("f-hosts").querySelectorAll<HTMLInputElement>("input[type=checkbox]")) input.checked = opts.hosts.includes(input.value);
}

function render() {
  const v = view(model, opts);
  const active = filtersActive(opts);

  syncControls();
  renderHostFilter(v.hostStates.map((h) => h.host));
  $("filters").dataset.active = String(opts.statuses.length > 0 || opts.hosts.length > 0 || opts.hideIdle);
  $("shown").textContent = `顯示 ${v.shown} / ${v.total}`;
  $<HTMLButtonElement>("clear").disabled = !active;
  $("host-line").replaceChildren(
    ...v.hostStates.map((h) => {
      const span = document.createElement("span");
      if (!h.online) span.className = "off";
      span.textContent = `${h.host} ${h.online ? "在線" : "離線"}`;
      return span;
    }),
  );

  const needs = $("needs");
  needs.hidden = v.needsInput.length === 0;
  $("needs-count").textContent = String(v.needsInput.length);
  $("needs-list").replaceChildren(...v.needsInput.map((r) => rowButton(r, true)));

  const showHost = opts.groupBy !== "host";
  $("groups").replaceChildren(
    ...v.groups.map((g) => {
      const sec = document.createElement("div");
      if (g.online === false) sec.className = "stale";
      const h = document.createElement("h2");
      h.className = `host-head${g.online === false ? " offline" : ""}`;
      const name = document.createElement("span");
      name.textContent = g.title;
      const state = document.createElement("span");
      state.className = "state";
      state.textContent = g.online === false ? `· 離線 offline（資料可能過時）· ${g.rows.length}` : `· ${g.rows.length}`;
      h.append(name, state);
      sec.append(h);
      if (g.rows.length > 0) {
        const ul = document.createElement("ul");
        ul.className = "rows";
        ul.append(...g.rows.map((r) => rowButton(r, showHost)));
        sec.append(ul);
      }
      return sec;
    }),
  );
  $("empty").hidden = v.hostStates.length > 0;
  $("no-match").hidden = v.hostStates.length === 0 || v.shown > 0;
  renderPanel();
}

function currentRow(): Row | undefined {
  if (!selected) return undefined;
  return findRow(model, selected.host, selected.address);
}

function renderPanel() {
  const panel = $("panel");
  if (!selected) {
    panel.hidden = true;
    document.body.classList.remove("has-panel");
    return;
  }
  panel.hidden = false;
  document.body.classList.add("has-panel");
  const r = currentRow();
  const online = Boolean(r?.online) && ws?.readyState === WebSocket.OPEN;
  $("p-label").textContent = r?.label ?? selected.address;
  $("p-meta").textContent = `${selected.host} · ${selected.address} · ${r?.status ?? "已結束"}`;
  const msg = $("p-msg");
  msg.hidden = !r?.statusMsg;
  msg.textContent = r?.statusMsg ?? "";
  $("p-offline").hidden = online;
  for (const el of panel.querySelectorAll<HTMLButtonElement | HTMLTextAreaElement>("button[data-key], #prompt, #send, #interrupt, #refresh")) {
    el.disabled = !online;
  }
  // Re-read the screen when the selected session's status changes (e.g. a new approval appears).
  const status = `${r?.status}|${r?.statusMsg ?? ""}`;
  if (online && status !== lastSelectedStatus) {
    lastSelectedStatus = status;
    void readScreen();
  }
}

function showError(r: ResultFrame) {
  const el = $("p-error");
  if (r.ok) {
    el.hidden = true;
    el.textContent = "";
  } else {
    el.hidden = false;
    el.textContent = r.detail ? `${r.error}: ${r.detail}` : r.error;
  }
}

// ---------- actions ----------

async function readScreen() {
  if (!selected) return;
  const { host, address } = selected;
  const r = await cmd(host, "read", { target: address });
  if (!selected || selected.host !== host || selected.address !== address) return;
  showError(r);
  if (r.ok && typeof r.data === "string") {
    history = r.data;
    renderScreen(true);
    syncWatch();
  }
}

function renderScreen(forceBottom = false) {
  const screen = $("screen");
  // Keep the reader's place when they scrolled up into the history.
  const atBottom = screen.scrollHeight - screen.scrollTop - screen.clientHeight < 40;
  screen.textContent = composeScreen(history, live?.lines ?? null);
  if (forceBottom || atBottom) screen.scrollTop = screen.scrollHeight;
}

// ---------- live screen ----------

function setWatching(key: WatchKey | null) {
  watching = key;
  live = null;
  clearInterval(renewTimer);
  if (key) {
    renewTimer = setInterval(() => {
      if (watching) void sendWatch(watching);
    }, LIMITS.watchRenewMs);
  }
}

async function sendWatch(key: WatchKey) {
  const r = await cmd(key.host, "watch", { target: key.target });
  if (!r.ok && watching && watching.host === key.host && watching.target === key.target) {
    setWatching(null);
    showError(r);
  }
}

/** Start or stop watching to match the selected session, page visibility and connection. */
function syncWatch() {
  const visible = document.visibilityState === "visible" && ws?.readyState === WebSocket.OPEN;
  const plan = watchPlan(watching, { selected: selected ? { host: selected.host, target: selected.address } : null, visible });
  if (plan.unwatch) {
    void cmd(plan.unwatch.host, "unwatch", { target: plan.unwatch.target });
    setWatching(null);
  }
  if (plan.watch) {
    setWatching(plan.watch);
    void sendWatch(plan.watch);
  }
}

function onScreen(f: ScreenFrame) {
  if (!watching || f.host !== watching.host || f.target !== watching.target) return;
  const next = applyScreenFrame(live, f);
  if (next === "resync") {
    // A frame was missed: restart the lease so the agent sends a full frame.
    const key = watching;
    void cmd(key.host, "unwatch", { target: key.target }).then(() => {
      if (watching === key) void sendWatch(key);
    });
    live = null;
    return;
  }
  live = next;
  renderScreen();
}

function select(host: string, address: string) {
  selected = { host, address };
  lastSelectedStatus = "";
  history = "";
  syncWatch(); // stops watching the previous session; the new one starts after its first read
  $("screen").textContent = "";
  showError({ type: "result", id: "", ok: true, data: null });
  feedbackSeq++;
  showFeedback("none");
  render();
}

let feedbackSeq = 0;
let feedbackTimer: ReturnType<typeof setTimeout> | undefined;

function showFeedback(kind: "pending" | "ok" | "error" | "none", text = "") {
  const el = $("p-feedback");
  clearTimeout(feedbackTimer);
  el.hidden = kind === "none";
  el.dataset.kind = kind;
  el.textContent = text;
}

async function act(action: "key" | "send" | "interrupt", extra: { key?: string; text?: string } = {}) {
  if (!selected) return false;
  const seq = ++feedbackSeq; // a newer action's feedback replaces an older one
  showFeedback("pending", PENDING_FEEDBACK);
  const r = await cmd(selected.host, action, { target: selected.address, ...extra });
  if (seq === feedbackSeq) {
    const fb = actionFeedback(action, extra.key, r);
    showFeedback(fb.kind, fb.text);
    if (fb.kind === "ok") feedbackTimer = setTimeout(() => showFeedback("none"), FEEDBACK_CLEAR_MS);
  }
  setTimeout(() => void readScreen(), REREAD_DELAY_MS);
  return r.ok;
}

function wireListControls() {
  $<HTMLInputElement>("q").oninput = (e) => {
    opts = { ...opts, query: (e.target as HTMLInputElement).value };
    render(); // the search text is not stored
  };
  $<HTMLSelectElement>("group-by").onchange = (e) => setOptions({ ...opts, groupBy: (e.target as HTMLSelectElement).value as GroupBy });
  $<HTMLSelectElement>("sort-by").onchange = (e) => setOptions({ ...opts, sortBy: (e.target as HTMLSelectElement).value as SortBy });
  for (const input of $("f-status").querySelectorAll<HTMLInputElement>("input[type=checkbox]")) {
    input.onchange = () => {
      const set = new Set(opts.statuses);
      if (input.checked) set.add(input.value);
      else set.delete(input.value);
      setOptions({ ...opts, statuses: [...set] });
    };
  }
  $<HTMLInputElement>("hide-idle").onchange = (e) => setOptions({ ...opts, hideIdle: (e.target as HTMLInputElement).checked });
  $("clear").onclick = () => setOptions(clearFilters(opts));
}

function wire() {
  wireListControls();
  $("back").onclick = () => {
    selected = null;
    syncWatch();
    render();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && selected) void readScreen(); // re-read, then watch again
    else syncWatch();
  });
  $("refresh").onclick = () => void readScreen();
  for (const b of document.querySelectorAll<HTMLButtonElement>("button[data-key]")) {
    const key = b.dataset.key!;
    if (!(ALLOWED_KEYS as readonly string[]).includes(key)) continue;
    b.onclick = () => void act("key", { key });
  }
  $("prompt-form").onsubmit = async (e) => {
    e.preventDefault();
    const box = $<HTMLTextAreaElement>("prompt");
    const text = box.value.trim();
    if (!text) return;
    if (await act("send", { text })) box.value = "";
  };
  // Interrupt needs two taps within 3 s.
  const interrupt = $<HTMLButtonElement>("interrupt");
  let armTimer: ReturnType<typeof setTimeout> | undefined;
  interrupt.onclick = () => {
    if (interrupt.dataset.armed === "true") {
      clearTimeout(armTimer);
      interrupt.dataset.armed = "false";
      interrupt.textContent = "中斷";
      void act("interrupt");
      return;
    }
    interrupt.dataset.armed = "true";
    interrupt.textContent = "再按一次中斷";
    armTimer = setTimeout(() => {
      interrupt.dataset.armed = "false";
      interrupt.textContent = "中斷";
    }, 3000);
  };
}

wire();
render();
connect();
