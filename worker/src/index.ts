import { hostForBearer, verifiedAccessClaims } from "./access.ts";
import { type AppNames, appNames } from "./app-name.ts";
import type { Hub } from "./hub.ts";

export { Hub } from "./hub.ts";

export interface Env {
  HUB: DurableObjectNamespace<Hub>;
  ASSETS: Fetcher;
  /** e.g. "myteam.cloudflareaccess.com" */
  ACCESS_TEAM_DOMAIN: string;
  /** The Access application's AUD tag. */
  ACCESS_AUD: string;
  /** Secret: JSON object mapping host id to that host agent's bearer token. */
  AGENT_TOKENS: string;
  /** Web Push: base64url uncompressed P-256 public key. Push is off unless all three VAPID values are set. */
  VAPID_PUBLIC_KEY?: string;
  /** Web Push: `mailto:` or `https:` contact the push services may use. */
  VAPID_SUBJECT?: string;
  /** Secret: base64url 32-byte P-256 private scalar matching VAPID_PUBLIC_KEY. */
  VAPID_PRIVATE_KEY?: string;
  /** Optional app name for the manifest, page title and header; blank keeps "Claude sessions". */
  APP_NAME?: string;
  /** Optional short name for the manifest and iOS home screen; blank falls back to APP_NAME, then "Claude". */
  APP_SHORT_NAME?: string;
  /** "1" only in .dev.vars for `wrangler dev`; never set in deployed configuration. */
  DEV_SKIP_ACCESS?: string;
}

/**
 * Access check for every request. Outside `/agent` the JWT must name a signed-in person (`email` claim):
 * the agents' service token passes the same Access application but carries no email, so it cannot
 * open the dashboard or `/ws`.
 */
async function accessOk(req: Request, env: Env, pathname: string): Promise<boolean> {
  if (env.DEV_SKIP_ACCESS === "1") return true;
  const jwt = req.headers.get("Cf-Access-Jwt-Assertion");
  if (!jwt) return false;
  const claims = await verifiedAccessClaims(jwt, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
  if (!claims) return false;
  if (pathname === "/agent") return true;
  return typeof claims.email === "string" && claims.email.length > 0;
}

function isUpgrade(req: Request): boolean {
  return req.headers.get("Upgrade")?.toLowerCase() === "websocket";
}

function hub(env: Env) {
  return env.HUB.get(env.HUB.idFromName("hub"));
}

/**
 * Clickjacking: another site could frame the signed-in dashboard and trick the owner into clicking it.
 * Every response but a WebSocket upgrade (101, never rendered and carrying the socket) refuses framing.
 * A copy, because responses from the assets binding have immutable headers.
 */
function forbidFraming(res: Response): Response {
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  out.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  out.headers.set("X-Frame-Options", "DENY");
  return out;
}

/**
 * Puts the configured app names into the manifest and the dashboard page. Only 200 responses are rewritten;
 * the static files' validators are dropped so a browser never keeps a copy carrying an earlier name.
 */
const RENAMED_PATHS = new Set(["/", "/index.html", "/manifest.webmanifest"]);

async function withAppNames(res: Response, pathname: string, names: AppNames): Promise<Response> {
  if (res.status !== 200) return res;
  const isManifest = pathname === "/manifest.webmanifest";
  const isPage = !isManifest && (res.headers.get("Content-Type") ?? "").startsWith("text/html");
  if (!isManifest && !isPage) return res;

  const headers = new Headers(res.headers);
  headers.delete("ETag");
  headers.delete("Last-Modified");
  headers.delete("Content-Length");
  headers.set("Cache-Control", "no-cache");

  if (isManifest) {
    headers.set("Content-Type", "application/manifest+json");
    // HEAD: the assets service answers without a body, so there is nothing to parse.
    if (!res.body) return new Response(null, { status: 200, headers });
    const manifest = { ...(await res.json<Record<string, unknown>>()), name: names.name, short_name: names.shortName };
    return new Response(JSON.stringify(manifest), { status: 200, headers });
  }
  // setInnerContent's text mode escapes <, > and &. setAttribute escapes only quotes, so & is escaped first:
  // otherwise a name containing "&lt;" would be decoded by the browser into "<".
  const page = new HTMLRewriter()
    .on("title", { element: (el) => void el.setInnerContent(names.name) })
    .on("header.bar h1", { element: (el) => void el.setInnerContent(names.name) })
    .on('meta[name="apple-mobile-web-app-title"]', { element: (el) => void el.setAttribute("content", names.shortName.replaceAll("&", "&amp;")) })
    .transform(new Response(res.body, { status: 200, headers }));
  return page;
}

async function route(req: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (!(await accessOk(req, env, pathname))) return new Response("Forbidden", { status: 403 });

  if (pathname === "/agent") {
    const host = await hostForBearer(req.headers.get("Authorization"), env.AGENT_TOKENS);
    if (!host) return new Response("Unauthorized", { status: 401 });
    if (!isUpgrade(req)) return new Response("Upgrade Required", { status: 426 });
    // A fresh request: nothing the client sent (headers, query) reaches the hub except the upgrade.
    return hub(env).fetch(`https://hub/agent?host=${encodeURIComponent(host)}`, { headers: { Upgrade: "websocket" } });
  }

  if (pathname === "/ws") {
    if (!isUpgrade(req)) return new Response("Upgrade Required", { status: 426 });
    // Cross-site WebSocket hijacking: another page in the signed-in browser could open this socket
    // carrying the Access cookie. Only the dashboard's own origin may connect; a missing Origin is refused too.
    if (req.headers.get("Origin") !== new URL(req.url).origin) return new Response("Forbidden", { status: 403 });
    return hub(env).fetch("https://hub/ui", { headers: { Upgrade: "websocket" } });
  }

  const names = appNames(env);
  // Default names are already in the static files: serve them untouched, validators and all.
  if (!names.custom || !RENAMED_PATHS.has(pathname)) return env.ASSETS.fetch(req);
  // A browser may still hold the default-name copy, whose ETag the unchanged static file still matches:
  // without the conditional headers the assets service always sends a full 200 that can be rewritten.
  const headers = new Headers(req.headers);
  headers.delete("If-None-Match");
  headers.delete("If-Modified-Since");
  return withAppNames(await env.ASSETS.fetch(new Request(req, { headers })), pathname, names);
}

export default {
  async fetch(req, env): Promise<Response> {
    return forbidFraming(await route(req, env));
  },
} satisfies ExportedHandler<Env>;
