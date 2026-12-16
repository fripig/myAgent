// Dashboard page script, bundled to public/app.js by `npm run build:ui`.

import "@xterm/xterm/css/xterm.css";
import {
  ALLOWED_KEYS,
  LIMITS,
  parseFrame,
  SPECTRA_GROUPS,
  type IssueItem,
  type IssuesData,
  type IssueScope,
  type MouseEvent,
  type ResultFrame,
  type SessionReport,
  type SkillEntry,
  type SpectraChange,
  type SpectraData,
  type SpectraGroup,
  type TermFrame,
} from "../../../shared/protocol.ts";
import { createScreen, type Screen } from "./screen.ts";
import {
  ANSWERED_KEY,
  HANDOFF_REMINDER,
  addAnswered,
  canHandOff,
  handoffCanStart,
  handoffChoice,
  handoffFrame,
  handoffNeedsCwd,
  handoffPrefill,
  handoffReminder,
  decisionFrame,
  parseAnswered,
  postButton,
  postPending,
  postReportFrame,
  postResult,
  reportInbox,
  reportPanelNode,
  reportRowNode,
  type InboxEntry,
  type PostState,
} from "./report.ts";
import { createPushControl } from "./push.ts";
import { asSkillsData, createSkillsCache, fillPrompt, groupBySource, matchSkills, MAX_SUGGESTIONS, slashQuery, suggestKey } from "./skills.ts";
import { sessionFromQuery, type OpenSessionMessage } from "./notify.ts";
import { asIssuesData, filterIssues, groupIssues, issueCwdStep, issueHostChoice, issueStartOnShown, issueNeedsCwd, issueStartParams, issuesHeader, labelChips, sessionsForIssue } from "./issues.ts";
import {
  asSpectraData,
  commandText,
  dateLabel,
  docRef,
  filterChanges,
  groupHeader,
  parseMarkdown,
  parseSpectraPrefs,
  progressLabel,
  progressStatus,
  proposersOf,
  serializeSpectraPrefs,
  sortChanges,
  SPECTRA_COMMANDS,
  SPECTRA_PREFS_KEY,
  SPECTRA_SORTS,
  spectraHeader,
  type Block,
  type SpectraSort,
  type Span,
} from "./spectra.ts";
import {
  PENDING_FEEDBACK,
  clockTime,
  actionFeedback,
  answerKeys,
  parseChoices,
  sendSteps,
  type ChoiceOption,
  type Choices,
  applyFrame,
  applyTermFrame,
  recapAge,
  cellAt,
  clickEvents,
  mouseButton,
  scrollSteps,
  lineKey,
  reuseLines,
  tapEvents,
  type ReadLine,
  mouseAllowed,
  stepEvents,
  wheelInput,
  releaseCell,
  serializeScreenFont,
  atBottom,
  followedRow,
  followScrollTop,
  stillFollowing,
  splitSwipe,
  readingLines,
  copyText,
  forcesSelection,
  parseScreenFont,
  stepScreenFont,
  SCREEN_FONT_KEY,
  type ScreenFont,
  clearFilters,
  CLOSE_ARM_MS,
  afterClose,
  afterCreate,
  armStep,
  closeFeedback,
  collapseAll,
  collapseKey,
  createFeedback,
  expandAll,
  groupSummary,
  toggleCollapsed,
  createDestination,
  createHostChoice,
  cwdPrefill,
  needsCwd,
  onlineHosts,
  workspaceSource,
  createParams,
  launcherChoices,
  skillNotice,
  emptyModel,
  filtersActive,
  findRow,
  parsePrefs,
  reconnectDelay,
  serializePrefs,
  termBytes,
  view,
  spaceFromQuery,
  isStandalone,
  spaceModel,
  spaceUrl,
  prefsKey,
  allRows,
  panelMetaLine,
  rowSubLine,
  SPACE_DEFAULT_OPTIONS,
  DEFAULT_OPTIONS,
  watchPlan,
  retryAfterRefusal,
  shouldRetryWatch,
  type Feedback,
  type Group,
  type GroupBy,
  type ListOptions,
  type Model,
  type TermState,
  type SortBy,
  type Row,
  type WatchKey,
  type WatchRetry,
} from "./model.ts";

const PING_INTERVAL_MS = 30_000;
/** How long a success line stays visible. */
const FEEDBACK_CLEAR_MS = 3000;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const model = emptyModel();
let ws: WebSocket | null = null;
let attempt = 0;
let pingTimer: ReturnType<typeof setInterval> | undefined;
let selected: { host: string; address: string } | null = null;
/** The emulator showing the selected session, created on first use, and what it has applied. */
let screen: Screen | null = null;
let termState: TermState | null = null;
/** The screen area follows the computed position (see `followedRow`); set on every reset frame. */
let following = true;
/** The scrollTop last applied while following, for telling the owner's scrolls apart. */
let followedTop = 0;
let watching: WatchKey | null = null;
let renewTimer: ReturnType<typeof setInterval> | undefined;
/** A refused watch of the selected session to try again once its host lists it (see `retryAfterRefusal`). */
let watchRetry: WatchRetry | null = null;
/** How long after a refusal to try again even if no list update arrives. */
const WATCH_RETRY_MS = 1000;
/** The space this page shows (`/?space=<name>`), or null on the main page; fixed for the page's life. */
const space = spaceFromQuery(location.search);
/** List grouping, sort and filters; all but the search text are kept in localStorage, per page. */
let opts: ListOptions = { ...parsePrefs(loadPrefs(), space === null ? DEFAULT_OPTIONS : SPACE_DEFAULT_OPTIONS), query: "" };

/** What the list, inboxes, selection and create form read: the whole model, or only this page's space. */
function listed(): Model {
  return space === null ? model : spaceModel(model, space);
}
const pending = new Map<string, { resolve: (r: ResultFrame) => void; timer: ReturnType<typeof setTimeout> }>();
/** The header's notification control; frames go out only while the socket is open. */
const push = createPushControl((frame) => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
});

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
    syncWatch();
  };
  sock.onmessage = (e) => {
    if (typeof e.data !== "string" || e.data === "pong") return;
    const f = parseFrame(e.data);
    if (!f) return;
    if (f.type === "term") {
      onTerm(f);
      return;
    }
    if (f.type === "push-config") {
      push.onConfig(f.publicKey);
      return;
    }
    if (f.type === "push-state") {
      push.onState(f.endpoint, f.subscribed, f.error);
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
    retryWatch();
    openRequested();
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    clearInterval(pingTimer);
    // Leases are tied to this socket's identity; a new socket watches again on open.
    setWatching(null);
    push.onDisconnect();
    setConn("closed");
    render();
    setTimeout(connect, reconnectDelay(attempt++));
  };
}

function cmd(
  host: string,
  action: string,
  extra: {
    target?: string;
    text?: string;
    key?: string;
    mouse?: MouseEvent;
    issue?: number;
    launcher?: string;
    cwd?: string;
    scope?: "all";
  } = {},
  timeoutMs: number = LIMITS.resultTimeoutMs,
): Promise<ResultFrame> {
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      resolve({ type: "result", id, ok: false, error: "agent_offline", detail: "page not connected" });
      return;
    }
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ type: "result", id, ok: false, error: "hc_failed", detail: "timed out" });
    }, timeoutMs);
    pending.set(id, { resolve, timer });
    ws.send(JSON.stringify({ type: "cmd", id, host, action, ...extra }));
  });
}

// ---------- rendering ----------

/** The recap text and its age; the text is set as text, never parsed as HTML. */
function recapBlock(className: string, r: Pick<Row, "recap" | "recapAt">): HTMLElement {
  const el = document.createElement("div");
  el.className = className;
  const text = document.createElement("span");
  text.className = "recap-text";
  text.textContent = r.recap ?? "";
  el.append(text);
  if (r.recapAt !== undefined) {
    const age = document.createElement("span");
    age.className = "recap-age";
    age.textContent = recapAge(r.recapAt, Date.now());
    el.append(" ", age);
  }
  return el;
}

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
  sub.textContent = rowSubLine(r, showHost);
  b.append(top, sub);
  if (r.recap) b.append(recapBlock("recap", r));
  const report = reportRowNode(document, r, Date.now());
  if (report) b.append(report);
  b.onclick = () => select(r.host, r.address);
  li.append(b);
  return li;
}

// ---------- list preferences ----------

function loadPrefs(): string | null {
  try {
    return localStorage.getItem(prefsKey(space));
  } catch {
    return null; // storage unavailable: keep the defaults in memory
  }
}

function savePrefs() {
  try {
    localStorage.setItem(prefsKey(space), serializePrefs(opts));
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
  const shownModel = listed();
  const v = view(shownModel, opts);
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

  const inbox = reportInbox(shownModel, new Set(answeredReports));
  const reports = $("reports");
  reports.hidden = inbox.length === 0;
  $("reports-count").textContent = String(inbox.length);
  $("reports-list").replaceChildren(...inbox.map(inboxEntry));

  const showHost = opts.groupBy !== "host";
  $("groups").replaceChildren(
    ...v.groups.map((g) => {
      const sec = document.createElement("div");
      if (g.online === false) sec.className = "stale";
      const h = document.createElement("h2");
      h.className = `host-head${g.online === false ? " offline" : ""}`;
      // The toggle is its own button so the "＋" beside it never collapses the group.
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "toggle";
      toggle.setAttribute("aria-expanded", String(!g.collapsed));
      const caret = document.createElement("span");
      caret.className = "caret";
      caret.textContent = g.collapsed ? "▸" : "▾";
      const name = document.createElement("span");
      name.textContent = g.title;
      const state = document.createElement("span");
      state.className = "state";
      state.textContent = g.online === false ? `· 離線 offline（資料可能過時）${groupSummary(g)}` : groupSummary(g);
      toggle.append(caret, name, state);
      toggle.onclick = () => setOptions(toggleCollapsed(opts, collapseKey(opts.groupBy, g.key)));
      h.append(toggle);
      if (opts.groupBy === "workspace" && space === null) {
        const link = document.createElement("a");
        link.className = "space-link";
        link.href = spaceUrl(g.key);
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "↗";
        link.setAttribute("aria-label", `在新分頁開啟 ${g.title} space`);
        h.append(link);
      }
      // A space page has its own "＋" in the header, so its groups get none.
      if (opts.groupBy === "workspace" && space === null && onlineHosts(model).length > 0) {
        const add = document.createElement("button");
        add.type = "button";
        add.className = "add";
        add.textContent = "＋";
        add.setAttribute("aria-label", `在 ${g.title} 新建 session`);
        add.onclick = () => openCreate(g.key);
        h.append(add);
      }
      sec.append(h);
      if (g.rows.length > 0 && !g.collapsed) {
        const ul = document.createElement("ul");
        ul.className = "rows";
        ul.append(...g.rows.map((r) => rowButton(r, showHost)));
        sec.append(ul);
      }
      return sec;
    }),
  );
  if (creatingKey !== null) syncCreateHosts();
  const spaceEmpty = space !== null && v.hostStates.length > 0 && allRows(shownModel).length === 0;
  $("empty").hidden = v.hostStates.length > 0;
  $("no-match").hidden = v.hostStates.length === 0 || v.shown > 0 || spaceEmpty;
  $("space-empty").hidden = !spaceEmpty;
  if (space !== null) $("space-add").hidden = spaceEmpty || onlineHosts(model).length === 0;
  renderWorkspaceTools();
  renderPanel();
}

/** The workspace the top bar's Issues and Spectra act on: this page's space, else the selected session's. */
function toolsWorkspace(): string | null {
  return space ?? currentRow()?.workspace ?? null;
}

/** Where the top bar's Issues and Spectra send their command, or null when the workspace has no online session. */
function toolsSource(): { host: string; address: string } | null {
  const workspace = toolsWorkspace();
  return workspace === null ? null : workspaceSource(model, workspace, selected);
}

function renderWorkspaceTools() {
  const workspace = toolsWorkspace();
  $("ws-tools").hidden = workspace === null;
  const source = workspace === null ? null : workspaceSource(model, workspace, selected);
  // Like the panel's controls before, they also wait while the page itself is not connected.
  const connected = ws?.readyState === WebSocket.OPEN;
  for (const id of ["issues-open", "spectra-open"]) {
    const b = $<HTMLButtonElement>(id);
    b.disabled = source === null || !connected;
    if (source === null) b.title = "這個 workspace 沒有在線的 session";
    else b.removeAttribute("title");
  }
}

function currentRow(): Row | undefined {
  if (!selected) return undefined;
  return findRow(listed(), selected.host, selected.address);
}

function renderPanel() {
  const panel = $("panel");
  $("spectra").hidden = !spectraView;
  if (spectraView) {
    // The Spectra view takes the panel's place until ← returns to the session (or the list, with none selected).
    $("issues").hidden = true;
    panel.hidden = true;
    document.body.classList.add("has-panel");
    renderSpectra();
    return;
  }
  $("issues").hidden = !issueView;
  if (issueView) {
    // The issue view takes the panel's place until ← returns to the session (or the list, with none selected).
    panel.hidden = true;
    document.body.classList.add("has-panel");
    renderIssues();
    return;
  }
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
  $("p-meta").textContent = panelMetaLine(selected.host, selected.address, r);
  const msg = $("p-msg");
  msg.hidden = !r?.statusMsg;
  msg.textContent = r?.statusMsg ?? "";
  const recap = $("p-recap");
  recap.hidden = !r?.recap;
  recap.replaceChildren(...(r?.recap ? [recapBlock("panel-recap", r)] : []));
  renderReport(r, online);
  $("p-offline").hidden = online;
  for (const el of panel.querySelectorAll<HTMLButtonElement | HTMLTextAreaElement>("button[data-key], #prompt, #send, #interrupt, #close, #refresh")) {
    el.disabled = !online;
  }
  renderAnswer();
}

// ---------- session report ----------

/** Report ids whose decision this browser answered ("Report inbox"), oldest first. */
let answeredReports: string[] = parseAnswered(readStored(ANSWERED_KEY));
/** Report ids with a decision answer in flight: their option buttons stay disabled. */
const answeringReports = new Set<string>();
/** What the panel's report was built from, so a frame that changes nothing keeps its buttons. */
let reportShown = "";

function markAnswered(id: string) {
  answeredReports = addAnswered(answeredReports, id);
  try {
    localStorage.setItem(ANSWERED_KEY, JSON.stringify(answeredReports));
  } catch {
    // storage unavailable or full: the answer still counts until the page closes
  }
}

/** One 待處理回報 entry: host, label and the report line; tapping it selects the session. */
function inboxEntry(e: InboxEntry): HTMLLIElement {
  const li = document.createElement("li");
  const b = document.createElement("button");
  b.type = "button";
  b.className = "row";
  if (selected && selected.host === e.host && selected.address === e.address) b.setAttribute("aria-current", "true");
  const top = document.createElement("div");
  top.className = "top";
  const label = document.createElement("span");
  label.className = "label";
  label.textContent = e.label;
  top.append(label);
  const sub = document.createElement("div");
  sub.className = "sub";
  sub.textContent = e.host;
  b.append(top, sub);
  const line = reportRowNode(document, { report: e.report }, Date.now());
  if (line) b.append(line);
  b.onclick = () => select(e.host, e.address);
  li.append(b);
  const state = postStates.get(e.report.id);
  const post = postButton(e.report, state);
  if (post.shown || state) {
    const actions = document.createElement("div");
    actions.className = "inbox-actions";
    if (post.shown) {
      const p = document.createElement("button");
      p.type = "button";
      p.className = "report-action";
      p.textContent = "貼到 issue";
      p.disabled = post.disabled || !(model.hosts.get(e.host)?.online && ws?.readyState === WebSocket.OPEN);
      p.onclick = () => void postReport(e.host, e.address, e.report);
      actions.append(p);
    }
    if (state) actions.append(postStatusNode(state));
    li.append(actions);
  }
  return li;
}

/** 「貼到 issue」 outcomes by report id, so the panel and the inbox entry show the same one. */
const postStates = new Map<string, PostState>();

/** The outcome line: 貼出中…, the error, or 已貼到 issue with the comment as a link. */
function postStatusNode(s: PostState): HTMLElement {
  const p = document.createElement("p");
  p.className = "report-status";
  p.dataset.kind = s.kind;
  p.textContent = s.text;
  if (s.url) {
    const a = document.createElement("a");
    a.href = s.url;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = s.url;
    p.append(" ", a);
  }
  return p;
}

/** Send `post-report` for the report; its button stays disabled until the result (or the timeout). */
async function postReport(host: string, address: string, rep: SessionReport) {
  if (postStates.get(rep.id)?.busy) return;
  postStates.set(rep.id, postPending());
  render();
  const f = postReportFrame(host, address, rep);
  // The agent finds the repository and runs gh/glab, as for the issue list.
  const r = await cmd(f.host, f.action, { target: f.target, text: f.text }, LIMITS.issuesResultTimeoutMs);
  postStates.set(rep.id, postResult(r));
  render();
}

function renderReport(r: Row | undefined, online: boolean) {
  const box = $("p-report");
  const now = Date.now();
  const key = r && (r.report || r.reportInvalid !== undefined) ? JSON.stringify([r.host, r.address, r.report, r.reportInvalid, reportRowNode(document, r, now)?.textContent]) : "";
  if (key !== reportShown) {
    reportShown = key;
    const node = r ? reportPanelNode(document, r, now, { onOption: (q, o) => void answerDecision(q, o) }) : null;
    box.replaceChildren(...(node ? [node] : []));
  }
  box.hidden = key === "";
  const busy = r?.report ? answeringReports.has(r.report.id) : false;
  for (const b of box.querySelectorAll<HTMLButtonElement>(".report-option")) b.disabled = !online || busy;
  renderReportActions(r, online);
}

/** 「貼到 issue」 and its outcome under the panel's report. */
function renderReportActions(r: Row | undefined, online: boolean) {
  const rep = r?.report;
  const state = rep ? postStates.get(rep.id) : undefined;
  const post = rep ? postButton(rep, state) : { shown: false, disabled: false };
  const button = $<HTMLButtonElement>("post-report");
  button.hidden = !post.shown;
  button.disabled = post.disabled || !online;
  button.onclick = () => r && rep && void postReport(r.host, r.address, rep);
  const status = $("post-status");
  status.hidden = !state;
  status.replaceChildren(...(state ? [postStatusNode(state)] : []));
  const handOff = Boolean(rep && canHandOff(rep));
  $("handoff-open").hidden = !handOff;
  $<HTMLButtonElement>("handoff-open").disabled = !online;
  if (!handOff || !r || !handoff || handoff.host !== r.host || handoff.address !== r.address) handoff = null;
  const reminder = $("handoff-reminder");
  reminder.textContent = HANDOFF_REMINDER;
  reminder.hidden = !(handoff && rep && handoffReminder(rep));
  syncHandoff(r);
  $("p-report-actions").hidden = !post.shown && !state && !handOff;
}

// ---------- hand-off ("Hand off a report's issue") ----------

interface HandoffState {
  host: string;
  address: string;
  /** Host 開始 creates on; undefined until the select picks one (the terminal's host when online). */
  chosen?: string;
  /** Whether the 目錄 field was shown at the last render: it is prefilled each time it appears. */
  cwdShown: boolean;
  busy: boolean;
  error?: string;
}

/** The open 「接手」 form, for the selected session only. */
let handoff: HandoffState | null = null;

/** Keep the form in step with the online hosts and the chosen host; gate 開始. */
function syncHandoff(r: Row | undefined) {
  const form = $("handoff");
  const h = handoff;
  form.hidden = !h || !r;
  if (!h || !r) return;
  const issue = r.report?.issue;
  $("handoff-title").textContent = issue != null ? `接手 #${issue}` : "接手";
  const { hosts, preselect } = handoffChoice(model, r.host);
  if (h.chosen === undefined || !hosts.includes(h.chosen)) h.chosen = preselect;
  const select = $<HTMLSelectElement>("handoff-host");
  if ([...select.options].map((o) => o.value).join("\n") !== hosts.join("\n")) select.replaceChildren(...hosts.map((x) => new Option(x, x)));
  select.value = h.chosen ?? "";
  const input = $<HTMLInputElement>("handoff-cwd");
  const needed = h.chosen !== undefined && handoffNeedsCwd(r, h.chosen);
  if (needed && !h.cwdShown) input.value = handoffPrefill(r);
  h.cwdShown = needed;
  $("handoff-cwd-wrap").hidden = !needed;
  const connected = ws?.readyState === WebSocket.OPEN;
  $<HTMLButtonElement>("handoff-start").disabled = h.busy || !handoffCanStart(model, r, h.chosen, input.value, connected);
  const status = $("handoff-status");
  const msg: [string, string] | null = h.busy ? ["pending", "建立中…"] : h.error ? ["error", h.error] : null;
  status.hidden = msg === null;
  status.dataset.kind = msg?.[0] ?? "";
  status.textContent = msg?.[1] ?? "";
}

/** 開始: `create` `#<issue> 接手` on the chosen host; on success select the new session there. */
async function startHandoff() {
  const h = handoff;
  const r = currentRow();
  const issue = r?.report?.issue;
  if (!h || h.busy || !r || issue == null || h.chosen === undefined) return;
  const f = handoffFrame(r, h.chosen, $<HTMLInputElement>("handoff-cwd").value, issue);
  if (!f) return;
  h.busy = true;
  h.error = undefined;
  render();
  const { type: _type, host, action, ...params } = f;
  const res = await cmd(host, action, params);
  if (handoff !== h) return;
  h.busy = false;
  const next = afterCreate(res);
  if (next.select) {
    handoff = null;
    showListFeedback(createFeedback(res));
    select(host, next.select);
    return;
  }
  h.error = createFeedback(res).text;
  render();
}

function wireHandoff() {
  $("handoff-open").onclick = () => {
    if (!selected) return;
    handoff = handoff ?? { host: selected.host, address: selected.address, cwdShown: false, busy: false };
    render();
  };
  $("handoff-cancel").onclick = () => {
    handoff = null;
    render();
  };
  $("handoff-host").onchange = () => {
    if (!handoff) return;
    handoff.chosen = $<HTMLSelectElement>("handoff-host").value;
    render();
  };
  $("handoff-cwd").oninput = () => {
    if (handoff) render();
  };
  $("handoff").onsubmit = (e) => {
    e.preventDefault();
    void startHandoff();
  };
}

/** Send `<question> → <option>` to the selected session; on `ok: true` its report counts as answered. */
async function answerDecision(question: string, option: string) {
  const r = currentRow();
  const id = r?.report?.id;
  if (!r || !id || answeringReports.has(id)) return;
  answeringReports.add(id);
  render();
  try {
    const { text } = decisionFrame(r.host, r.address, question, option);
    if (await runSteps("send", [{ text }], option)) markAnswered(id);
  } finally {
    answeringReports.delete(id);
    render();
  }
}

// ---------- answer card ("Answer card for numbered choices") ----------

/** Sessions (`host/address`) with an answer in flight: their card's buttons stay disabled. */
const answering = new Set<string>();
const sessionKey = (s: { host: string; address: string }) => `${s.host}/${s.address}`;
/** The options the card's buttons were built for, so a frame that changes nothing keeps them. */
let answerShown = "";

function renderAnswer() {
  const card = $("answer");
  const r = currentRow();
  const choices = selected && r?.status === "blocked" && screen ? parseChoices(screen.visibleRows()) : null;
  const options = choices?.options.filter((o) => !o.freeText) ?? [];
  if (!choices || options.length === 0) {
    card.hidden = true;
    answerShown = "";
    return;
  }
  card.hidden = false;
  $("answer-q").textContent = choices.question ?? r?.statusMsg ?? "";
  const box = $("answer-options");
  const shown = JSON.stringify(choices);
  if (shown !== answerShown) {
    answerShown = shown;
    box.replaceChildren(
      ...options.map((o) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = o.text;
        if (o.selected) b.setAttribute("aria-current", "true");
        b.onclick = () => void answer(choices, o);
        return b;
      }),
    );
  }
  const online = Boolean(r?.online) && ws?.readyState === WebSocket.OPEN;
  const busy = selected ? answering.has(sessionKey(selected)) : false;
  for (const b of box.querySelectorAll("button")) b.disabled = !online || busy;
}

/** Send the answer's keys one after another (`runSteps`); the first failure ends it and shows its error. */
async function answer(choices: Choices, o: ChoiceOption) {
  if (!selected) return;
  const key = sessionKey(selected);
  if (answering.has(key)) return;
  answering.add(key);
  renderAnswer();
  try {
    await runSteps("key", answerKeys(choices, o.n).map((k) => ({ key: k })), o.text);
  } finally {
    answering.delete(key);
    renderAnswer();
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

/** The screen font choice, kept per browser ("Screen font size control"). */
let screenFont: ScreenFont = parseScreenFont(readStored(SCREEN_FONT_KEY));

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setScreenFont(choice: ScreenFont) {
  screenFont = choice;
  try {
    localStorage.setItem(SCREEN_FONT_KEY, serializeScreenFont(choice));
  } catch {
    // private mode or storage full: the choice still applies to this page
  }
  screen?.setFont(choice);
  if (following) followScreen();
  renderFontButtons();
  if (reading) renderReading();
}

/** Reading view: the screen as wrapping text ("Reading view"); off on every page load. */
let reading = false;
let readTimer: ReturnType<typeof setTimeout> | undefined;
/** Shortest gap between two reading-view redraws while frames stream in. */
const READ_REDRAW_MS = 250;

function readFontPx(): number {
  return screenFont === "auto" ? 12 : screenFont;
}

function setReading(on: boolean) {
  reading = on;
  $("read-toggle").setAttribute("aria-pressed", String(on));
  $("term-screen").hidden = on;
  $("read-view").hidden = !on;
  if (on) renderReading();
  else screen?.fit();
}

function scheduleReading() {
  if (!reading || readTimer !== undefined) return;
  readTimer = setTimeout(() => {
    readTimer = undefined;
    renderReading();
  }, READ_REDRAW_MS);
}

/** The keys of the lines the reading view shows now, one per child element. */
let readKeys: string[] = [];

function renderReading() {
  const view = $("read-view");
  view.style.fontSize = `${readFontPx()}px`;
  const pin = atBottom(view);
  const lines = readingLines(screen?.readLines() ?? []);
  const keys = lines.map(lineKey);
  // Keep the nodes of unchanged lines; build only new or changed ones.
  const old = [...view.children];
  if (old.length !== readKeys.length) readKeys = [];
  const reuse = reuseLines(readKeys, keys);
  const frag = document.createDocumentFragment();
  lines.forEach((line, i) => {
    const keep = reuse[i]!;
    frag.append(keep >= 0 ? old[keep]! : lineNode(line));
  });
  view.replaceChildren(frag);
  readKeys = keys;
  if (pin) view.scrollTop = view.scrollHeight;
}

function lineNode(line: ReadLine): HTMLElement {
  const div = document.createElement("div");
  for (const r of line.runs) {
    const span = document.createElement("span");
    span.textContent = r.text; // terminal text is never parsed as HTML
    if (r.fg) span.style.color = r.fg;
    if (r.bg) span.style.backgroundColor = r.bg;
    if (r.bold) span.style.fontWeight = "700";
    if (r.italic) span.style.fontStyle = "italic";
    if (r.underline) span.style.textDecoration = "underline";
    div.append(span);
  }
  if (line.runs.length === 0) div.append(document.createElement("br"));
  return div;
}

function renderFontButtons() {
  $("font-auto").setAttribute("aria-pressed", String(screenFont === "auto"));
}

function getScreen(): Screen {
  screen ??= createScreen($("term-screen"), screenFont);
  return screen;
}

// ---------- live screen ----------

function setWatching(key: WatchKey | null) {
  watching = key;
  termState = null;
  clearInterval(renewTimer);
  if (key) {
    renewTimer = setInterval(() => {
      if (watching) void sendWatch(watching);
    }, LIMITS.watchRenewMs);
  }
}

async function sendWatch(key: WatchKey) {
  const r = await cmd(key.host, "watch", { target: key.target });
  if (r.ok) {
    watchRetry = null;
    return;
  }
  if (watching && watching.host === key.host && watching.target === key.target) {
    setWatching(null);
    watchRetry = retryAfterRefusal(key, r, watchRetry);
    // A session created moments ago is refused until its host recognises it: retry instead of erroring.
    if (watchRetry) setTimeout(retryWatch, WATCH_RETRY_MS);
    else showError(r);
  }
}

/** Watch the selected session again after a `target_not_allowed` refusal, once its host lists it. */
function retryWatch() {
  const sel = selected ? { host: selected.host, target: selected.address } : null;
  const isListed = selected !== null && findRow(listed(), selected.host, selected.address) !== undefined;
  if (!watchRetry || !shouldRetryWatch(watchRetry, sel, watching, isListed)) return;
  watchRetry = { ...watchRetry, left: watchRetry.left - 1 };
  syncWatch();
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

/** Start the selected session's stream over: `unwatch`, then `watch`, so the next frame resets the screen. */
function restartWatch() {
  const key = watching;
  if (!key) return syncWatch();
  setWatching(null);
  void cmd(key.host, "unwatch", { target: key.target }).then(() => syncWatch());
}

// ---------- copy from the screen ----------

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The fields of a DOM mouse event, to dispatch a copy of it. */
function mouseInit(e: globalThis.MouseEvent): MouseEventInit {
  const { bubbles, cancelable, composed, view, detail, screenX, screenY, clientX, clientY, ctrlKey, shiftKey, altKey, metaKey, button, buttons, relatedTarget } = e;
  return { bubbles, cancelable, composed, view, detail, screenX, screenY, clientX, clientY, ctrlKey, shiftKey, altKey, metaKey, button, buttons, relatedTarget };
}

/** The text selected inside the reading view, or "". */
function readSelection(): string {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !$("read-view").contains(sel.anchorNode)) return "";
  return sel.toString();
}

/** 複製: the selection (emulator or reading view), else the live screen's rows, to the clipboard. */
function copyScreen() {
  if (!screen) return;
  const text = copyText(reading ? readSelection() : screen.selection(), screen.visibleRows());
  const done = (kind: "ok" | "error", msg: string) => {
    feedbackSeq++; // replaces an action's pending feedback, like a newer action would
    showFeedback(kind, msg);
    if (kind === "ok") feedbackTimer = setTimeout(() => showFeedback("none"), FEEDBACK_CLEAR_MS);
  };
  if (text === "") return done("error", "畫面沒有內容可複製");
  if (!navigator.clipboard) return done("error", "無法複製");
  navigator.clipboard.writeText(text).then(
    () => done("ok", "已複製"),
    () => done("error", "無法複製"),
  );
}

// ---------- mouse input on the screen ----------

/** Send mouse commands for the watched session, in order; a refusal shows in the panel's error line. */
function sendMouse(events: MouseEvent[]) {
  if (!watching || reading) return;
  const { host, target } = watching;
  for (const mouse of events) void cmd(host, "mouse", { target, mouse }).then((r) => !r.ok && showError(r));
}

/**
 * Mouse and touch over the screen. While the program reports the mouse, clicks, taps, wheel steps
 * and vertical swipes become `mouse` commands and xterm.js does not see them; otherwise the wheel
 * and swipes scroll the local scrollback and nothing is sent.
 */
function wireScreenInput() {
  const el = $("term-screen");
  // True when mouse input goes to the program (it reports the mouse and the reading view is off).
  const reporting = () => mouseAllowed(Boolean(screen?.mouseReporting()), reading);
  const capture = { capture: true, passive: false } as const;
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };
  // Any scroll of the screen area (owner or program) decides whether new output keeps following.
  el.addEventListener("scroll", () => (following = stillFollowing(el, followedTop)), { passive: true });

  let wheelAcc = 0;
  el.addEventListener(
    "wheel",
    (e) => {
      if (!screen) return;
      const g = screen.grid();
      const r = wheelInput({
        reporting: Boolean(screen.mouseReporting()),
        reading,
        acc: wheelAcc,
        deltaPx: e.deltaMode === 1 ? e.deltaY * g.cellHeight : e.deltaY,
        cellHeight: g.cellHeight,
        cell: cellAt(e.clientX, e.clientY, g),
      });
      wheelAcc = r.rest;
      if (r.local) return; // xterm.js scrolls its own scrollback
      swallow(e);
      sendMouse(r.events);
    },
    capture,
  );

  // The last press's cell, so a release dragged off the grid still reaches the program.
  let pressed: { col: number; row: number } | null = null;
  el.addEventListener(
    "mousedown",
    (e) => {
      if (!screen || !reporting()) return; // selection and focus behave as usual
      const force = forcesSelection(e, IS_MAC);
      if (force.asOption) {
        // Shift on a Mac: hand xterm.js the same press with Option held, so it selects text.
        swallow(e);
        e.target?.dispatchEvent(new window.MouseEvent("mousedown", { ...mouseInit(e), altKey: true }));
        return;
      }
      if (force.select) return; // xterm.js selects text
      swallow(e);
      const button = mouseButton(e.button);
      const cell = cellAt(e.clientX, e.clientY, screen.grid());
      if (!button || !cell) return;
      pressed = cell;
      sendMouse([{ kind: "press", button, ...cell }]);
    },
    capture,
  );
  // On the window, so a release outside the screen is seen too.
  window.addEventListener(
    "mouseup",
    (e) => {
      const from = pressed;
      pressed = null;
      if (!screen || !reporting() || !from) return;
      if (el.contains(e.target as Node)) swallow(e);
      const button = mouseButton(e.button);
      const cell = releaseCell(cellAt(e.clientX, e.clientY, screen.grid()), from);
      if (button && cell) sendMouse([{ kind: "release", button, ...cell }]);
    },
    capture,
  );
  el.addEventListener("contextmenu", (e) => reporting() && e.preventDefault(), capture);

  // Touch: a tap clicks, a vertical swipe scrolls one row per row of movement.
  let touch: {
    cell: { col: number; row: number } | null;
    lastY: number;
    acc: number;
    moved: boolean;
  } | null = null;
  el.addEventListener(
    "touchstart",
    (e) => {
      const t = e.touches[0];
      if (!screen || !t || e.touches.length > 1) {
        touch = null;
        return;
      }
      touch = { cell: cellAt(t.clientX, t.clientY, screen.grid()), lastY: t.clientY, acc: 0, moved: false };
    },
    capture,
  );
  el.addEventListener(
    "touchmove",
    (e) => {
      const t = e.touches[0];
      if (!screen || !touch || !t) return;
      const g = screen.grid();
      const dy = touch.lastY - t.clientY;
      touch.lastY = t.clientY;
      if (Math.abs(dy) > 0) touch.moved = true;
      if (reporting()) {
        const step = scrollSteps(touch.acc, dy, g.cellHeight);
        touch.acc = step.rest;
        sendMouse(stepEvents(step.kind, step.count, touch.cell));
        return;
      }
      // The screen area moves first, so the last rows of a tall screen can be reached; the rest scrolls the history.
      const split = splitSwipe(dy, el.scrollTop, el.scrollHeight - el.clientHeight);
      el.scrollTop += split.area;
      const step = scrollSteps(touch.acc, split.scrollback, g.cellHeight);
      touch.acc = step.rest;
      if (step.count > 0) screen.scrollLines(step.kind === "wheel-down" ? step.count : -step.count);
    },
    capture,
  );
  el.addEventListener(
    "touchend",
    (e) => {
      const t = touch;
      touch = null;
      if (!t) return;
      const events = tapEvents({
        moved: t.moved,
        reporting: Boolean(screen?.mouseReporting()),
        reading,
        cell: t.cell,
      });
      if (events.length === 0) return;
      e.preventDefault(); // no synthesized mouse events: the tap is sent once, here
      sendMouse(events);
    },
    capture,
  );
}

function onTerm(f: TermFrame) {
  if (!watching || f.host !== watching.host || f.target !== watching.target) return;
  const step = applyTermFrame(termState, f);
  if (step.kind === "resync") {
    // A frame was missed: start the stream over (frames still in flight are ignored meanwhile).
    restartWatch();
    return;
  }
  const s = getScreen();
  // Keep a tall screen's latest conversation in view: after a reset, and while the owner has not scrolled away.
  const pin = step.kind === "reset" || following;
  if (step.kind === "reset") s.reset(f.cols, f.rows);
  else if (step.resize) s.resize(f.cols, f.rows);
  s.write(termBytes(f.data), () => {
    if (pin) {
      following = true;
      followScreen();
    }
    scheduleReading();
    renderAnswer();
  });
  termState = step.next;
}

/**
 * Scroll the screen area to its followed position: the last conversation row above a long blank run
 * when the bottom would hide it (a short conversation in a tall terminal), else the bottom.
 */
function followScreen() {
  const area = $("term-screen");
  const g = screen?.grid();
  const viewRows = g && g.cellHeight > 0 ? Math.floor(area.clientHeight / g.cellHeight) : 0;
  const anchor = screen ? followedRow(screen.visibleRows(), viewRows) : null;
  followedTop = followScrollTop(anchor, {
    cellsTop: g ? g.top - area.getBoundingClientRect().top + area.scrollTop : 0,
    cellHeight: g?.cellHeight ?? 0,
    clientHeight: area.clientHeight,
    scrollHeight: area.scrollHeight,
  });
  area.scrollTop = followedTop;
}

/** A session a notification asked to open, selected once its host lists it. */
let openRequest = sessionFromQuery(location.search);

function openRequested() {
  if (!openRequest || !findRow(listed(), openRequest.host, openRequest.address)) return;
  const { host, address } = openRequest;
  openRequest = null;
  select(host, address);
  // Dropped only once the session is open: a reload before its host is listed still opens it.
  if (sessionFromQuery(location.search)) history.replaceState(null, "", space === null ? location.pathname : spaceUrl(space));
}

function select(host: string, address: string) {
  issueView = null;
  handoff = null;
  spectraView = null;
  closeSkillUi();
  selected = { host, address };
  watchRetry = null;
  syncWatch(); // stops watching the previous session and starts watching this one
  termState = null;
  screen?.term.reset();
  $("read-view").replaceChildren(); // no text from the previous session
  readKeys = [];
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
  return runSteps(action, [extra]); // the live screen shows the result
}

/**
 * Send one or more commands of `action` to the selected session through `sendSteps`, with one
 * feedback line for all of them: `送出中…`, then the last result (labelled `answerLabel` for an answer).
 */
async function runSteps(action: "key" | "send" | "interrupt", steps: { key?: string; text?: string }[], answerLabel?: string) {
  if (!selected) return false;
  const { host, address } = selected;
  const seq = ++feedbackSeq; // a newer action's feedback replaces an older one
  showFeedback("pending", PENDING_FEEDBACK);
  const last = await sendSteps(
    steps,
    (extra) => cmd(host, action, { target: address, ...extra }),
    () => selected?.host === host && selected.address === address,
  );
  if (last && seq === feedbackSeq) {
    const fb = actionFeedback(action, steps.at(-1)?.key, last, answerLabel);
    showFeedback(fb.kind, fb.text);
    if (fb.kind === "ok") feedbackTimer = setTimeout(() => showFeedback("none"), FEEDBACK_CLEAR_MS);
  }
  return last?.ok ?? false;
}

// ---------- create and close ----------

let creatingKey: string | null = null;
let createBusy = false;
let listFeedbackTimer: ReturnType<typeof setTimeout> | undefined;

function showListFeedback(fb: Feedback) {
  const el = $("list-feedback");
  clearTimeout(listFeedbackTimer);
  el.hidden = false;
  el.dataset.kind = fb.kind;
  el.textContent = fb.text;
  if (fb.kind === "ok") listFeedbackTimer = setTimeout(() => (el.hidden = true), FEEDBACK_CLEAR_MS);
}

function setCreateStatus(kind: "pending" | "error" | "none", text = "") {
  const el = $("create-status");
  el.hidden = kind === "none";
  el.dataset.kind = kind;
  el.textContent = text;
}

/** The workspace group the form is for, as currently shown. */
function creatingGroup() {
  // Always the workspace group, whatever the list's grouping (a space page groups by host by default).
  return creatingKey === null ? undefined : view(listed(), { ...opts, groupBy: "workspace" }).groups.find((g) => g.key === creatingKey);
}

/** Keep the host select in step with the hosts that can still start a session in that workspace. */
function syncCreateHosts() {
  const g = creatingGroup();
  const { hosts, preselect } = g ? createHostChoice(listed(), g) : { hosts: [], preselect: undefined };
  const select = $<HTMLSelectElement>("create-host");
  const current = select.value;
  if ([...select.options].map((o) => o.value).join("\n") !== hosts.join("\n")) {
    select.replaceChildren(...hosts.map((h) => new Option(h, h)));
    select.value = hosts.includes(current) ? current : (preselect ?? "");
  }
  $("create-host-wrap").hidden = hosts.length < 2;
  const host = g ? creatingHost(g) : undefined;
  syncCreateCwd(g, host);
  syncCreateLaunchers(host);
}

/** The host the form would create on now: the host select when it is shown, else the only host. */
function creatingHost(g: Group): string | undefined {
  const { hosts } = createHostChoice(listed(), g);
  return hosts.length > 1 ? $<HTMLSelectElement>("create-host").value : hosts[0];
}

/** Show the 目錄 field for a host without a row in the group (prefilled each time it appears) and gate 建立 on it. */
function syncCreateCwd(g: Group | undefined, host: string | undefined) {
  const wrap = $("create-cwd-wrap");
  const input = $<HTMLInputElement>("create-cwd");
  const needed = Boolean(g && host && needsCwd(g, host));
  if (needed && wrap.hidden) input.value = cwdPrefill(g!);
  wrap.hidden = !needed;
  $<HTMLButtonElement>("create-submit").disabled = createBusy || !host || (needed && input.value.trim() === "");
}

/** Host whose launch options the agent select shows; a different host rebuilds it with that host's default. */
let launcherSelectHost: string | undefined;
let launcherSelectKey = "";

/** The host the create form's skill notice is about: the last one the agent select was synced for. */
let createSkillHost: string | undefined;

function syncCreateLaunchers(host: string | undefined) {
  createSkillHost = host;
  const choice = host ? launcherChoices(model, host) : null;
  const select = $<HTMLSelectElement>("create-launcher");
  $("create-launcher-wrap").hidden = choice === null;
  if (!choice) {
    launcherSelectHost = undefined;
    launcherSelectKey = "";
    select.replaceChildren();
    syncSkillNote();
    return;
  }
  const key = choice.options.map((o) => `${o.id}\t${o.label}\t${o.reportSkill ?? ""}`).join("\n");
  if (host === launcherSelectHost && key === launcherSelectKey) return syncSkillNote(); // keep the owner's pick
  const keep = host === launcherSelectHost ? select.value : undefined;
  select.replaceChildren(...choice.options.map((o) => new Option(o.label, o.id)));
  select.value = keep !== undefined && choice.options.some((o) => o.id === keep) ? keep : choice.selected;
  launcherSelectHost = host;
  launcherSelectKey = key;
  syncSkillNote();
}

/** The create form's notice when the chosen launcher's account has no csr-report skill. */
function syncSkillNote() {
  const host = $("create-form").hidden ? undefined : createSkillHost;
  const chosen = $("create-launcher-wrap").hidden ? undefined : $<HTMLSelectElement>("create-launcher").value;
  $("create-skill-note").hidden = !(host !== undefined && skillNotice(model, host, chosen));
}

function openCreate(key: string) {
  creatingKey = key;
  createBusy = false;
  $("create-title").textContent = `在 ${key} 新建 session`;
  $<HTMLInputElement>("create-name").value = "";
  // Rebuilt by syncCreateHosts with this group's preselected host and, when needed, a fresh 目錄 prefill.
  $<HTMLSelectElement>("create-host").replaceChildren();
  $("create-cwd-wrap").hidden = true;
  setCreateStatus("none");
  $("create-form").hidden = false;
  launcherSelectHost = undefined;
  syncCreateHosts();
  $<HTMLInputElement>("create-name").focus();
}

function closeCreate() {
  creatingKey = null;
  createBusy = false;
  $("create-form").hidden = true;
}

async function submitCreate() {
  const g = creatingGroup();
  const host = g ? creatingHost(g) : undefined;
  const dest = g && host ? createDestination(g, host, $<HTMLInputElement>("create-cwd").value) : null;
  if (!host || !dest) {
    setCreateStatus("error", g && host && needsCwd(g, host) ? "cwd_not_allowed" : "target_not_allowed");
    return;
  }
  const launcher = $("create-launcher-wrap").hidden ? undefined : $<HTMLSelectElement>("create-launcher").value;
  const params = createParams(dest, $<HTMLInputElement>("create-name").value, launcher);
  createBusy = true;
  syncCreateHosts();
  setCreateStatus("pending", "建立中…");
  const r = await cmd(host, "create", params);
  createBusy = false;
  const fb = createFeedback(r);
  const next = afterCreate(r);
  if (!next.closeForm) {
    setCreateStatus("error", fb.text);
    syncCreateHosts();
    return;
  }
  closeCreate();
  showListFeedback(fb);
  if (next.select) select(host, next.select);
}

async function closeSelected() {
  if (!selected) return;
  const { host, address } = selected;
  const label = findRow(model, host, address)?.label ?? address;
  const seq = ++feedbackSeq;
  showFeedback("pending", "關閉中…");
  const r = await cmd(host, "close", { target: address });
  const fb = closeFeedback(r, label);
  if (!afterClose(r).deselect) {
    if (seq === feedbackSeq) showFeedback(fb.kind, fb.text);
    return;
  }
  if (selected && selected.host === host && selected.address === address) {
    selected = null;
    syncWatch();
  }
  showListFeedback(fb);
  render();
}

function wireCreateAndClose() {
  $("create-form").onsubmit = (e) => {
    e.preventDefault();
    if (!createBusy) void submitCreate();
  };
  $("create-cancel").onclick = () => closeCreate();
  $("create-host").onchange = () => syncCreateHosts();
  $("create-launcher").onchange = () => syncSkillNote();
  $("create-cwd").oninput = () => {
    const g = creatingGroup();
    syncCreateCwd(g, g ? creatingHost(g) : undefined);
  };
  // Close needs two taps within 3 s, like interrupt.
  const close = $<HTMLButtonElement>("close");
  let armedAt: number | null = null;
  let armTimer: ReturnType<typeof setTimeout> | undefined;
  const disarm = () => {
    armedAt = null;
    close.dataset.armed = "false";
    close.textContent = "關閉";
  };
  close.onclick = () => {
    const step = armStep({ armedAt }, Date.now());
    clearTimeout(armTimer);
    if (step.fire) {
      disarm();
      void closeSelected();
      return;
    }
    armedAt = step.armedAt;
    close.dataset.armed = "true";
    close.textContent = "再按一次關閉";
    armTimer = setTimeout(disarm, CLOSE_ARM_MS);
  };
}

// ---------- issue view ----------

/** One tab's list: loaded once, kept while the view stays open, reloaded by 重新整理. */
interface IssueTabState {
  /** Bumped per request so a late result of an older one is dropped. */
  seq: number;
  loading: boolean;
  /** Whether a request was ever sent for this tab. */
  requested: boolean;
  data?: IssuesData;
  fetchedAt?: string;
  error?: string;
}

const TOO_OLD_FOR_ALL = "這台主機的 agent 版本太舊，不支援「全部 open」。";

interface IssueViewState {
  host: string;
  /** The session the view was opened from: `issues` and ▶ act beside it. */
  target: string;
  tab: IssueScope;
  tabs: Record<IssueScope, IssueTabState>;
  /** Keyword and selected labels; shared by both tabs, cleared when the view closes. */
  query: string;
  labels: string[];
  /** Collapsed statuses; null until the first list arrives (then the done status). */
  collapsed: Set<string> | null;
  starting: boolean;
  startError?: string;
  /** Host ▶ starts on; undefined until the host select picks one (the view's host when online). */
  chosen?: string;
  /** Whether the 目錄 field was shown at the last render, and whether it got the list's root since it appeared. */
  cwd: { shown: boolean; prefilled: boolean };
}

let issueView: IssueViewState | null = null;

const errorText = (r: ResultFrame): string => (r.ok ? "" : r.detail ? `${r.error}: ${r.detail}` : r.error);

function openIssues() {
  const source = toolsSource();
  if (!source) return;
  spectraView = null;
  const tab = (): IssueTabState => ({ seq: 0, loading: false, requested: false });
  issueView = {
    host: source.host,
    target: source.address,
    tab: "mine",
    tabs: { mine: tab(), all: tab() },
    query: "",
    labels: [],
    collapsed: null,
    starting: false,
    cwd: { shown: false, prefilled: false },
  };
  $<HTMLInputElement>("i-q").value = "";
  void loadIssues();
}

/** The shown tab's list, or the other tab's (for its root) when the shown one has none yet. */
const issueData = (v: IssueViewState): IssuesData | undefined => v.tabs[v.tab].data;
const anyIssueRoot = (v: IssueViewState): string | undefined => (v.tabs[v.tab].data ?? v.tabs[v.tab === "all" ? "mine" : "all"].data)?.root;

/** Sends `issues` for the shown tab (with `scope: "all"` on 全部 open). */
async function loadIssues() {
  const v = issueView;
  if (!v) return;
  const scope = v.tab;
  const t = v.tabs[scope];
  const seq = ++t.seq;
  t.loading = true;
  t.requested = true;
  render();
  const r = await cmd(v.host, "issues", scope === "all" ? { target: v.target, scope: "all" } : { target: v.target }, LIMITS.issuesResultTimeoutMs);
  if (issueView !== v || t.seq !== seq) return;
  t.loading = false;
  const data = r.ok ? asIssuesData(r.data) : undefined;
  if (data && scope === "all" && data.scope !== "all") {
    t.data = undefined;
    t.error = TOO_OLD_FOR_ALL;
  } else if (data) {
    t.data = data;
    t.error = undefined;
    t.fetchedAt = clockTime(new Date());
    v.collapsed ??= new Set([data.board.done]);
  } else {
    t.error = r.ok ? "issues_failed: unexpected reply" : errorText(r);
  }
  render();
}

function showIssueTab(scope: IssueScope) {
  const v = issueView;
  if (!v || v.tab === scope) return;
  v.tab = scope;
  if (!v.tabs[scope].requested) void loadIssues();
  else render();
}

async function startIssue(issue: IssueItem) {
  const v = issueView;
  if (!v || v.starting) return;
  v.starting = true;
  v.startError = undefined;
  render();
  const host = v.chosen;
  const params = host ? issueStartParams(v, host, $<HTMLInputElement>("i-cwd").value, issue.id, issue.title) : null;
  if (!host || !params) {
    v.starting = false;
    render();
    return;
  }
  const r = await cmd(host, "create", params);
  if (issueView !== v) return;
  v.starting = false;
  const next = afterCreate(r);
  if (next.select) {
    showListFeedback(createFeedback(r));
    select(host, next.select);
    return;
  }
  v.startError = createFeedback(r).text;
  render();
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function issueRow(v: IssueViewState, issue: IssueItem, root: string, canStart: boolean): HTMLLIElement {
  const li = el("li", "i-issue");
  const line = el("div", "i-line");
  let id: HTMLElement;
  if (issue.url.startsWith("https://")) {
    const a = el("a", "i-id", `#${issue.id}`);
    a.href = issue.url;
    a.target = "_blank";
    a.rel = "noopener";
    id = a;
  } else {
    id = el("span", "i-id", `#${issue.id}`);
  }
  const title = el("span", "i-text", issue.title);
  title.title = issue.title;
  const start = el("button", "i-start", "▶");
  start.type = "button";
  start.setAttribute("aria-label", `為 #${issue.id} 開新 session`);
  start.disabled = !canStart || v.starting;
  start.onclick = () => void startIssue(issue);
  line.append(id, title, start);
  li.append(line);
  for (const s of sessionsForIssue(model, v.host, root, issue.id)) {
    const b = el("button", "i-session", `↪ ${s.label} · ${s.status}`);
    b.type = "button";
    b.onclick = () => select(s.host, s.address);
    li.append(b);
  }
  return li;
}

function renderIssues() {
  const v = issueView;
  if (!v) return;
  $("i-back").setAttribute("aria-label", selected ? "返回 session" : "返回列表");
  const online = Boolean(model.hosts.get(v.host)?.online) && ws?.readyState === WebSocket.OPEN;
  const t = v.tabs[v.tab];
  const data = t.data;
  $("i-title").textContent = data ? issuesHeader(data) : "Issues";
  $("i-meta").textContent = [v.host, t.fetchedAt ? `更新於 ${t.fetchedAt}` : ""].filter(Boolean).join(" · ");
  $<HTMLButtonElement>("i-refresh").disabled = !online || t.loading;
  for (const scope of ["mine", "all"] as const) $(`i-tab-${scope}`).setAttribute("aria-selected", String(v.tab === scope));

  const shown = data ? filterIssues(data.issues, { query: v.query, labels: v.labels }) : [];
  const chips = data ? labelChips(data.issues, data.board, v.labels) : v.labels.map((label) => ({ label, count: 0, selected: true }));
  const labelBox = $("i-labels");
  labelBox.hidden = chips.length === 0;
  labelBox.replaceChildren(
    ...chips.map((c) => {
      const b = el("button", "chip", `${c.label} ${c.count}`);
      b.type = "button";
      b.setAttribute("aria-pressed", String(c.selected));
      b.onclick = () => {
        v.labels = c.selected ? v.labels.filter((l) => l !== c.label) : [...v.labels, c.label];
        render();
      };
      return b;
    }),
  );
  const filtering = v.query.trim() !== "" || v.labels.length > 0;

  const status = $("i-status");
  const msg: [string, string] | null = t.loading
    ? ["pending", "讀取中…"]
    : t.error
      ? ["error", t.error]
      : v.starting
        ? ["pending", "建立中…"]
        : v.startError
          ? ["error", v.startError]
          : !online
            ? ["error", "這台主機目前離線，無法操作。"]
            : data && data.issues.length === 0
              ? ["pending", v.tab === "all" ? "沒有 open issue。" : "沒有指派給你的 open issue。"]
              : data && filtering && shown.length === 0
                ? ["pending", "沒有符合篩選的 issue。"]
                : null;
  status.hidden = msg === null;
  status.dataset.kind = msg?.[0] ?? "";
  status.textContent = msg?.[1] ?? "";

  const canStart = syncIssueStartOn(v);
  const box = $("i-groups");
  if (!data) {
    box.replaceChildren();
    return;
  }
  const collapsed = v.collapsed ?? new Set<string>();
  box.replaceChildren(
    ...groupIssues(data.board, shown).map((g) => {
      const sec = el("div", g.done ? "i-group done" : "i-group");
      const h = el("h2", "");
      const toggle = el("button", "i-toggle", `${collapsed.has(g.status) ? "▸" : "▾"} ${g.status}（${g.issues.length}）`);
      toggle.type = "button";
      toggle.setAttribute("aria-expanded", String(!collapsed.has(g.status)));
      if (g.color) toggle.style.color = g.color;
      toggle.onclick = () => {
        const set = new Set(collapsed);
        if (set.has(g.status)) set.delete(g.status);
        else set.add(g.status);
        v.collapsed = set;
        render();
      };
      h.append(toggle);
      sec.append(h);
      if (!collapsed.has(g.status)) {
        const ul = el("ul", "rows");
        ul.append(...g.issues.map((i) => issueRow(v, i, data.root, canStart)));
        sec.append(ul);
      }
      return sec;
    }),
  );
}

/**
 * The host select (every online host, when more than one) and the 目錄 field for another host, prefilled with the
 * list's root each time it appears (or once the list loads, when it appeared first). Returns whether ▶ can start now.
 */
function syncIssueStartOn(v: IssueViewState): boolean {
  const { hosts, preselect } = issueHostChoice(model, v.host);
  if (v.chosen === undefined || !hosts.includes(v.chosen)) v.chosen = preselect;
  const select = $<HTMLSelectElement>("i-host");
  if ([...select.options].map((o) => o.value).join("\n") !== hosts.join("\n")) select.replaceChildren(...hosts.map((h) => new Option(h, h)));
  select.value = v.chosen ?? "";
  const input = $<HTMLInputElement>("i-cwd");
  const needed = v.chosen !== undefined && issueNeedsCwd(v, v.chosen);
  const { value, ...cwd } = issueCwdStep(v.cwd, needed, anyIssueRoot(v), input.value);
  if (value !== undefined) input.value = value;
  v.cwd = cwd;
  const shown = issueStartOnShown(hosts.length, needed);
  $("i-start-on").hidden = !shown.row;
  $("i-host-wrap").hidden = !shown.hostSelect;
  $("i-cwd-wrap").hidden = !shown.cwd;
  const connected = ws?.readyState === WebSocket.OPEN;
  return connected && v.chosen !== undefined && Boolean(issueData(v)) && (!needed || input.value.trim() !== "");
}

function wireIssues() {
  $("issues-open").onclick = () => openIssues();
  $("i-refresh").onclick = () => void loadIssues();
  $("i-tab-mine").onclick = () => showIssueTab("mine");
  $("i-tab-all").onclick = () => showIssueTab("all");
  $<HTMLInputElement>("i-q").oninput = (e) => {
    if (!issueView) return;
    issueView.query = (e.target as HTMLInputElement).value;
    render();
  };
  $("i-host").onchange = () => {
    if (!issueView) return;
    issueView.chosen = $<HTMLSelectElement>("i-host").value;
    render();
  };
  $("i-cwd").oninput = () => {
    if (issueView) render();
  };
  $("i-back").onclick = () => {
    issueView = null;
    render();
    screen?.fit(); // the panel was hidden while the issue view was open
  };
}

// ---------- Spectra view ----------

interface SpectraDocState {
  name: string;
  path: string;
  ref: string;
  seq: number;
  loading: boolean;
  text?: string;
  error?: string;
  /** False until the current text or error is in the DOM, so live updates do not rebuild it. */
  rendered: boolean;
}

interface SpectraViewState {
  host: string;
  /** The session the view was opened from: `spectra`, `spectra-doc` and the prompt box belong to it. */
  target: string;
  seq: number;
  loading: boolean;
  data?: SpectraData;
  fetchedAt?: string;
  error?: string;
  query: string;
  proposer: string | null;
  /** `<group>/<name>` of expanded changes. */
  expanded: Set<string>;
  /** Feedback of the last 複製名稱, by `<group>/<name>`. */
  copied?: { key: string; text: string };
  doc?: SpectraDocState;
  /** The list's scroll position when a document was opened. */
  listScroll: number;
  /** Bumped on every change to what the list shows; the list is rebuilt only when it moved. */
  rev: number;
  renderedRev: number;
  renderedOnline: boolean | null;
  /** Whether a session was selected at the last list rebuild: command buttons depend on it. */
  renderedSelected: boolean | null;
}

let spectraView: SpectraViewState | null = null;

function loadSpectraPrefs() {
  try {
    return parseSpectraPrefs(localStorage.getItem(SPECTRA_PREFS_KEY));
  } catch {
    return parseSpectraPrefs(null);
  }
}

let spectraPrefs = loadSpectraPrefs();

function saveSpectraPrefs() {
  try {
    localStorage.setItem(SPECTRA_PREFS_KEY, serializeSpectraPrefs(spectraPrefs));
  } catch {
    // storage unavailable (private mode): the choice lasts for this page only
  }
}

function spectraChanged(v: SpectraViewState) {
  v.rev++;
  renderSpectra();
}

function openSpectra() {
  const source = toolsSource();
  if (!source) return;
  issueView = null;
  spectraView = {
    host: source.host,
    target: source.address,
    seq: 0,
    loading: false,
    query: "",
    proposer: null,
    expanded: new Set(),
    listScroll: 0,
    rev: 0,
    renderedRev: -1,
    renderedOnline: null,
    renderedSelected: null,
  };
  $<HTMLInputElement>("s-q").value = "";
  $("spectra").scrollTop = 0;
  void loadSpectra();
}

async function loadSpectra() {
  const v = spectraView;
  if (!v) return;
  const seq = ++v.seq;
  v.loading = true;
  render();
  const r = await cmd(v.host, "spectra", { target: v.target }, LIMITS.spectraResultTimeoutMs);
  if (spectraView !== v || v.seq !== seq) return;
  v.loading = false;
  const data = r.ok ? asSpectraData(r.data) : undefined;
  if (data) {
    v.data = data;
    v.error = undefined;
    v.fetchedAt = clockTime(new Date());
    if (v.proposer !== null && !proposersOf(data).includes(v.proposer)) v.proposer = null;
  } else {
    v.error = r.ok ? "spectra_failed: unexpected reply" : errorText(r);
  }
  v.rev++;
  render();
}

function openSpectraDoc(group: SpectraGroup, name: string, path: string) {
  const v = spectraView;
  if (!v) return;
  v.listScroll = $("spectra").scrollTop;
  v.doc = { name, path, ref: docRef(group, name, path), seq: 0, loading: false, rendered: false };
  $("spectra").scrollTop = 0;
  void loadSpectraDoc();
}

async function loadSpectraDoc() {
  const v = spectraView;
  const doc = v?.doc;
  if (!v || !doc) return;
  const seq = ++doc.seq;
  doc.loading = true;
  doc.rendered = false;
  render();
  const r = await cmd(v.host, "spectra-doc", { target: v.target, text: doc.ref }, LIMITS.spectraResultTimeoutMs);
  if (spectraView !== v || v.doc !== doc || doc.seq !== seq) return;
  doc.loading = false;
  const text = r.ok && typeof (r.data as { text?: unknown } | null)?.text === "string" ? (r.data as { text: string }).text : undefined;
  if (text !== undefined) {
    doc.text = text;
    doc.error = undefined;
  } else {
    doc.error = r.ok ? "spectra_failed: unexpected reply" : errorText(r);
  }
  doc.rendered = false;
  render();
}

function closeSpectraDoc() {
  const v = spectraView;
  if (!v) return;
  v.doc = undefined;
  render();
  $("spectra").scrollTop = v.listScroll;
}

// ---------- skill hints ----------

/** One `skills` request per session for the page's life (see "Skill suggestions in the prompt box"). */
const skillsCache = createSkillsCache(async (host, address) => {
  const r = await cmd(host, "skills", { target: address }, LIMITS.skillsResultTimeoutMs);
  const data = r.ok ? asSkillsData(r.data) : undefined;
  if (!data) throw new Error(r.ok ? "skills_failed: unexpected reply" : errorText(r));
  return data;
});
/** The last failure per session; kept until the panel's 重新整理, so typing `/` never re-requests. */
const skillsErrors = new Map<string, string>();
const skillKey = (s: { host: string; address: string }) => `${s.host}\u0000${s.address}`;

/** The shown suggestion list: its entries and highlighted index, or a status line. */
let suggest: { items: SkillEntry[]; highlight: number } | null = null;
/** Esc hides the list until the prompt text changes. */
let suggestDismissed: string | null = null;
let skillPanelOpen = false;

type SkillsState = { kind: "ready"; skills: SkillEntry[] } | { kind: "loading" } | { kind: "error"; text: string };

/** Sessions whose first `skills` request is in flight, so later keystrokes add no second callback. */
const skillsWaiting = new Set<string>();

/** The selected session's list as known now; starts the one request when none was made yet. */
function skillsNow(): SkillsState {
  if (!selected) return { kind: "error", text: "沒有選取 session" };
  const sel = selected;
  const k = skillKey(sel);
  const cached = skillsCache.peek(sel.host, sel.address);
  if (cached) return { kind: "ready", skills: cached.skills };
  const err = skillsErrors.get(k);
  if (err !== undefined) return { kind: "error", text: err };
  if (!skillsWaiting.has(k)) {
    skillsWaiting.add(k);
    const settled = () => {
      skillsWaiting.delete(k);
      if (!isSelected(sel)) return;
      // Redraw whichever skill view is open now.
      updateSuggest();
      renderSkillPanel();
    };
    skillsCache.get(sel.host, sel.address).then(settled, (e: unknown) => {
      skillsErrors.set(k, e instanceof Error ? e.message : String(e));
      settled();
    });
  }
  return { kind: "loading" };
}

const isSelected = (s: { host: string; address: string } | null) => s !== null && selected !== null && s.host === selected.host && s.address === selected.address;

function skillStatus(text: string): HTMLElement {
  const p = document.createElement("p");
  p.className = "skill-status";
  p.textContent = text;
  return p;
}

function skillStateText(st: Exclude<SkillsState, { kind: "ready" }>): string {
  return st.kind === "loading" ? "載入中…" : `無法取得 skill 清單（${st.text}）`;
}

/** A pickable row: name, argument hint and description, all set as text. */
function skillItem(s: SkillEntry, onPick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "skill-item";
  const name = document.createElement("span");
  name.className = "skill-name";
  name.textContent = `/${s.name}`;
  b.append(name);
  if (s.argumentHint) {
    const hint = document.createElement("span");
    hint.className = "skill-hint";
    hint.textContent = s.argumentHint;
    b.append(hint);
  }
  if (s.description) {
    const d = document.createElement("span");
    d.className = "skill-desc";
    d.textContent = s.description;
    d.title = s.description;
    b.append(d);
  }
  // Keep the prompt box focused (and the phone keyboard up) while tapping a suggestion.
  b.onmousedown = (e) => e.preventDefault();
  b.onclick = onPick;
  return b;
}

/** Sets the prompt box to `/<name> ` with the caret at the end; never sends. */
function pickSkill(name: string) {
  const box = $<HTMLTextAreaElement>("prompt");
  const text = fillPrompt(name);
  box.value = text;
  box.focus();
  box.setSelectionRange(text.length, text.length);
  hideSuggest();
}

function hideSuggest() {
  suggest = null;
  const el = $("skill-suggest");
  el.hidden = true;
  el.replaceChildren();
}

/** Shows or hides the suggestion list to match the prompt text and caret. */
function updateSuggest() {
  const box = $<HTMLTextAreaElement>("prompt");
  const query = slashQuery(box.value, box.selectionStart ?? -1);
  // The Skills panel sits in the same place: only one of the two is shown.
  if (query === null || !selected || skillPanelOpen || suggestDismissed === box.value) {
    hideSuggest();
    return;
  }
  const st = skillsNow();
  const el = $("skill-suggest");
  el.hidden = false;
  if (st.kind !== "ready") {
    suggest = null;
    el.replaceChildren(skillStatus(skillStateText(st)));
    return;
  }
  const items = matchSkills(st.skills, query, MAX_SUGGESTIONS);
  const before = suggest?.items[suggest.highlight]?.name;
  const keep = items.findIndex((s) => s.name === before);
  suggest = { items, highlight: items.length === 0 ? -1 : Math.max(keep, 0) };
  renderSuggest();
}

function renderSuggest() {
  const el = $("skill-suggest");
  if (!suggest) return;
  if (suggest.items.length === 0) {
    el.replaceChildren(skillStatus("沒有可用的 skill"));
    return;
  }
  el.replaceChildren(
    ...suggest.items.map((s, i) => {
      const b = skillItem(s, () => pickSkill(s.name));
      b.setAttribute("role", "option");
      b.setAttribute("aria-selected", String(i === suggest!.highlight));
      return b;
    }),
  );
  el.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
}

function onPromptKeydown(e: KeyboardEvent) {
  if (e.isComposing || $("skill-suggest").hidden) return; // an IME is composing: its Enter is not ours
  const action = suggestKey({ count: suggest?.items.length ?? 0, highlight: suggest?.highlight ?? -1 }, e.key);
  if (action.kind === "pass") return;
  e.preventDefault();
  if (action.kind === "close") {
    suggestDismissed = $<HTMLTextAreaElement>("prompt").value;
    hideSuggest();
  } else if (action.kind === "move") {
    suggest!.highlight = action.index;
    renderSuggest();
  } else {
    pickSkill(suggest!.items[action.index]!.name);
  }
}

function setSkillPanel(open: boolean) {
  skillPanelOpen = open;
  $("skill-panel").hidden = !open;
  $("skills-open").setAttribute("aria-expanded", String(open));
  if (open) {
    hideSuggest();
    $<HTMLInputElement>("skill-filter").value = "";
    renderSkillPanel();
  }
}

function renderSkillPanel() {
  if (!skillPanelOpen) return;
  const list = $("skill-list");
  const st = skillsNow();
  if (st.kind !== "ready") {
    list.replaceChildren(skillStatus(skillStateText(st)));
    return;
  }
  const groups = groupBySource(st.skills, $<HTMLInputElement>("skill-filter").value);
  if (groups.length === 0) {
    list.replaceChildren(skillStatus("沒有可用的 skill"));
    return;
  }
  const out: HTMLElement[] = [];
  for (const g of groups) {
    const h = document.createElement("div");
    h.className = "skill-group";
    h.textContent = g.label;
    out.push(h, ...g.entries.map((s) => skillItem(s, () => {
      setSkillPanel(false);
      pickSkill(s.name);
    })));
  }
  list.replaceChildren(...out);
}

function refreshSkills() {
  if (!selected) return;
  const sel = selected;
  skillsErrors.delete(skillKey(sel));
  skillsCache.refresh(sel.host, sel.address).then(
    () => {
      if (isSelected(sel)) renderSkillPanel();
    },
    (e: unknown) => {
      skillsErrors.set(skillKey(sel), e instanceof Error ? e.message : String(e));
      if (isSelected(sel)) renderSkillPanel();
    },
  );
  $("skill-list").replaceChildren(skillStatus("載入中…"));
}

/** Leaving a session closes its skill list and panel. */
function closeSkillUi() {
  suggestDismissed = null;
  hideSuggest();
  setSkillPanel(false);
}

/** Puts `/spectra-<command> <name>` in the session's prompt box without sending it. */
function prepareCommand(text: string) {
  if (!selected) return;
  spectraView = null;
  render();
  screen?.fit(); // the panel was hidden while the Spectra view was open
  const box = $<HTMLTextAreaElement>("prompt");
  box.value = text;
  box.focus();
  box.setSelectionRange(text.length, text.length);
}

function copyChangeName(v: SpectraViewState, key: string, name: string) {
  const done = (text: string) => {
    if (spectraView !== v) return;
    v.copied = { key, text };
    spectraChanged(v);
    setTimeout(() => {
      if (spectraView === v && v.copied?.key === key && v.copied.text === text) {
        v.copied = undefined;
        spectraChanged(v);
      }
    }, 2000);
  };
  if (!navigator.clipboard) {
    done("無法複製");
    return;
  }
  navigator.clipboard.writeText(name).then(
    () => done("已複製"),
    () => done("無法複製"),
  );
}

function spanNodes(spans: Span[]): Node[] {
  return spans.map((s) => (s.kind === "text" ? document.createTextNode(s.text) : el(s.kind === "bold" ? "strong" : "code", "", s.text)));
}

function blockNode(b: Block): HTMLElement {
  switch (b.kind) {
    case "heading": {
      const h = el(`h${b.level}` as "h1", "");
      h.append(...spanNodes(b.spans));
      return h;
    }
    case "paragraph": {
      const p = el("p", "");
      p.append(...spanNodes(b.spans));
      return p;
    }
    case "item": {
      const row = el("div", "s-li");
      row.style.paddingLeft = `${b.depth * 16}px`;
      const text = el("span", "");
      text.append(...spanNodes(b.spans));
      row.append(el("span", "s-mark", b.checked === null ? "•" : b.checked ? "☑" : "☐"), text);
      return row;
    }
    case "code": {
      const pre = el("pre", "");
      pre.append(el("code", "", b.lines.join("\n")));
      return pre;
    }
    case "rule":
      return el("hr", "");
  }
}

function changeRow(v: SpectraViewState, group: SpectraGroup, c: SpectraChange): HTMLLIElement {
  const key = `${group}/${c.name}`;
  const open = v.expanded.has(key);
  const li = el("li", "s-change");
  const row = el("button", "s-row");
  row.type = "button";
  row.setAttribute("aria-expanded", String(open));
  const progress = el("span", "s-progress", progressLabel(c.progress));
  progress.dataset.status = progressStatus(c.progress);
  const name = el("span", "s-name", c.name);
  name.title = c.name;
  row.append(name, progress);
  if (c.proposer) row.append(el("span", "s-who", c.proposer));
  const date = dateLabel(c, spectraPrefs.sort);
  if (date) row.append(el("span", "s-date", date));
  row.onclick = () => {
    if (v.expanded.has(key)) v.expanded.delete(key);
    else v.expanded.add(key);
    spectraChanged(v);
  };
  li.append(row);
  if (!open) return li;

  const detail = el("div", "s-detail");
  if (c.docs.length) {
    const docs = el("div", "s-docs");
    for (const path of c.docs) {
      const b = el("button", "", path);
      b.type = "button";
      b.onclick = () => openSpectraDoc(group, c.name, path);
      docs.append(b);
    }
    detail.append(docs);
  }
  const actions = el("div", "s-actions");
  if (group !== "archived") {
    for (const command of SPECTRA_COMMANDS) {
      const b = el("button", "s-cmd", command);
      b.type = "button";
      b.setAttribute("aria-label", `在 prompt 填入 ${commandText(command, c.name)}`);
      b.onclick = () => prepareCommand(commandText(command, c.name));
      // Opened from a workspace page with no session selected: there is no prompt box to fill.
      b.disabled = selected === null;
      actions.append(b);
    }
  }
  const copy = el("button", "", v.copied?.key === key ? v.copied.text : "複製名稱");
  copy.type = "button";
  copy.onclick = () => copyChangeName(v, key, c.name);
  actions.append(copy);
  detail.append(actions);
  if (group !== "archived" && selected === null) detail.append(el("p", "s-need-session", "先選一個 session 才能準備指令"));
  li.append(detail);
  return li;
}

function renderSpectraList(v: SpectraViewState, data: SpectraData) {
  const filtering = v.query.trim() !== "" || v.proposer !== null;
  const people = proposersOf(data);
  const who = $("s-proposers");
  who.hidden = people.length < 2;
  who.replaceChildren(
    ...(people.length < 2 ? [] : [null, ...people]).map((p) => {
      const b = el("button", "", p ?? "全部");
      b.type = "button";
      b.setAttribute("aria-pressed", String(v.proposer === p));
      b.onclick = () => {
        v.proposer = p;
        spectraChanged(v);
      };
      return b;
    }),
  );

  const notes: string[] = [];
  if (data.warning) notes.push(`.spectra.yaml 的 spec_dir 無法使用（${data.warning}），改用 openspec`);
  if (data.truncated) notes.push(`change 太多，只列出前 ${LIMITS.maxSpectraChanges} 個`);
  const notesBox = $("s-notes");
  notesBox.hidden = notes.length === 0;
  notesBox.replaceChildren(...notes.map((n) => el("p", "", n)));

  $("s-groups").replaceChildren(
    ...SPECTRA_GROUPS.map((group) => {
      const all = data[group];
      const shown = sortChanges(filterChanges(all, v.query, v.proposer), spectraPrefs.sort);
      const collapsed = spectraPrefs.collapsed.includes(group);
      const sec = el("div", group === "archived" ? "i-group done" : "i-group");
      const h = el("h2", "");
      const toggle = el("button", "i-toggle", groupHeader(group, collapsed, shown.length, all.length, filtering));
      toggle.type = "button";
      toggle.setAttribute("aria-expanded", String(!collapsed));
      toggle.onclick = () => {
        spectraPrefs = {
          ...spectraPrefs,
          collapsed: collapsed ? spectraPrefs.collapsed.filter((g) => g !== group) : [...spectraPrefs.collapsed, group],
        };
        saveSpectraPrefs();
        spectraChanged(v);
      };
      h.append(toggle);
      sec.append(h);
      if (!collapsed && shown.length) {
        const ul = el("ul", "rows");
        ul.append(...shown.map((c) => changeRow(v, group, c)));
        sec.append(ul);
      }
      return sec;
    }),
  );
}

function renderSpectra() {
  const v = spectraView;
  if (!v) return;
  const online = Boolean(model.hosts.get(v.host)?.online) && ws?.readyState === WebSocket.OPEN;
  const doc = v.doc;
  $("s-list").hidden = Boolean(doc);
  $("s-doc").hidden = !doc;
  $("s-back").setAttribute("aria-label", doc ? "返回 change 列表" : selected ? "返回 session" : "返回列表");
  $("s-title").textContent = doc ? `${doc.name} / ${doc.path}` : v.data ? spectraHeader(v.data) : "Spectra";
  $("s-meta").textContent = [v.host, !doc && v.fetchedAt ? `更新於 ${v.fetchedAt}` : ""].filter(Boolean).join(" · ");
  $<HTMLButtonElement>("s-refresh").disabled = !online || (doc ? doc.loading : v.loading);
  $<HTMLSelectElement>("s-sort").value = spectraPrefs.sort;

  const status = $("s-status");
  const loading = doc ? doc.loading : v.loading;
  const error = doc ? doc.error : v.error;
  const msg: [string, string] | null = loading
    ? ["pending", "讀取中…"]
    : error
      ? ["error", error]
      : !online
        ? ["error", "這台主機目前離線，無法操作。"]
        : null;
  status.hidden = msg === null;
  status.dataset.kind = msg?.[0] ?? "";
  status.textContent = msg?.[1] ?? "";

  if (doc) {
    if (!doc.rendered) {
      // Every string goes in through textContent or a text node: document text is never parsed as HTML.
      $("s-doc").replaceChildren(...(doc.text === undefined || doc.error ? [] : parseMarkdown(doc.text).map(blockNode)));
      doc.rendered = true;
    }
    return;
  }
  if (!v.data) {
    $("s-groups").replaceChildren();
    return;
  }
  if (v.renderedRev === v.rev && v.renderedOnline === online && v.renderedSelected === (selected !== null)) return;
  v.renderedRev = v.rev;
  v.renderedOnline = online;
  v.renderedSelected = selected !== null;
  renderSpectraList(v, v.data);
}

function wireSpectra() {
  $("spectra-open").onclick = () => openSpectra();
  $("s-refresh").onclick = () => void (spectraView?.doc ? loadSpectraDoc() : loadSpectra());
  $("s-back").onclick = () => {
    if (spectraView?.doc) {
      closeSpectraDoc();
      return;
    }
    spectraView = null;
    render();
    screen?.fit(); // the panel was hidden while the Spectra view was open
  };
  $<HTMLInputElement>("s-q").oninput = (e) => {
    const v = spectraView;
    if (!v) return;
    v.query = (e.target as HTMLInputElement).value;
    spectraChanged(v);
  };
  $<HTMLSelectElement>("s-sort").onchange = (e) => {
    const value = (e.target as HTMLSelectElement).value;
    if (!(SPECTRA_SORTS as readonly string[]).includes(value)) return;
    spectraPrefs = { ...spectraPrefs, sort: value as SpectraSort };
    saveSpectraPrefs();
    if (spectraView) spectraChanged(spectraView);
  };
}

/** The installed app has no browser toolbar, so its header gets a ↻ that reloads the page. */
function wireReload() {
  if (!isStandalone({ matchMedia: window.matchMedia?.bind(window), standalone: (navigator as { standalone?: unknown }).standalone })) return;
  $("reload").hidden = false;
  $("reload").onclick = () => location.reload();
}

/** On a space page: the header with the space name, its "＋" and the 全部 link, and the tab title. */
function wireSpace() {
  if (space === null) return;
  document.title = `${space} · ${document.title}`;
  $("space-name").textContent = space;
  $("space-empty").textContent = `沒有 ${space} 的 session`;
  $("space-add").setAttribute("aria-label", `在 ${space} 新建 session`);
  $("space-add").onclick = () => openCreate(space);
  $("space-head").hidden = false;
}

function wireListControls() {
  $<HTMLInputElement>("q").oninput = (e) => {
    opts = { ...opts, query: (e.target as HTMLInputElement).value };
    render(); // the search text is not stored
  };
  $<HTMLSelectElement>("group-by").onchange = (e) => {
    const groupBy = (e.target as HTMLSelectElement).value as GroupBy;
    // On the main page "＋" exists only under workspace grouping; a space page's "＋" sits in its header.
    if (groupBy !== "workspace" && space === null) closeCreate();
    setOptions({ ...opts, groupBy });
  };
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
  // Every group of the current grouping, including ones the search or filters hide right now.
  $("collapse-all").onclick = () => setOptions(collapseAll(opts, view(listed(), clearFilters(opts)).groups));
  $("expand-all").onclick = () => setOptions(expandAll(opts));
}

function wire() {
  window.addEventListener("resize", () => screen?.fit());
  const shown = () => (reading ? readFontPx() : (screen?.fontSize() ?? 12));
  $("read-toggle").onclick = () => setReading(!reading);
  $("copy-screen").onclick = copyScreen;
  $("font-smaller").onclick = () => setScreenFont(stepScreenFont(shown(), "A−"));
  $("font-larger").onclick = () => setScreenFont(stepScreenFont(shown(), "A+"));
  $("font-auto").onclick = () => setScreenFont(stepScreenFont(shown(), "自動"));
  renderFontButtons();
  wireScreenInput();
  wireListControls();
  wireSpace();
  wireReload();
  wireCreateAndClose();
  wireIssues();
  wireHandoff();
  wireSpectra();
  $("back").onclick = () => {
    selected = null;
    syncWatch();
    render();
  };
  document.addEventListener("visibilitychange", () => {
    syncWatch(); // hidden: unwatch; visible again: watch, which starts over with a reset frame
  });
  $("refresh").onclick = () => restartWatch();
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
    if (await act("send", { text })) {
      box.value = "";
      hideSuggest();
    }
  };
  const promptBox = $<HTMLTextAreaElement>("prompt");
  promptBox.addEventListener("keydown", onPromptKeydown);
  promptBox.addEventListener("input", () => {
    if (suggestDismissed !== promptBox.value) suggestDismissed = null;
    updateSuggest();
  });
  promptBox.addEventListener("click", updateSuggest);
  promptBox.addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement !== promptBox) hideSuggest();
  }, 150));
  $("skills-open").onclick = () => setSkillPanel(!skillPanelOpen);
  $("skill-close").onclick = () => setSkillPanel(false);
  $("skill-refresh").onclick = refreshSkills;
  const skillFilter = $<HTMLInputElement>("skill-filter");
  skillFilter.addEventListener("input", renderSkillPanel);
  // The filter sits inside the prompt form: Enter there must not send the prompt.
  skillFilter.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault();
    if (e.key === "Escape") setSkillPanel(false);
  });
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
// Only for push notifications and installation; the worker caches nothing.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  // A tapped notification while this window is open: switch to its session without reloading.
  navigator.serviceWorker.addEventListener("message", (e) => {
    const m = e.data as Partial<OpenSessionMessage> | null;
    if (m?.type !== "open-session" || typeof m.host !== "string" || typeof m.address !== "string") return;
    openRequest = { host: m.host, address: m.address };
    openRequested();
  });
}
