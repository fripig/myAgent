import { hostForBearer, verifiedAccessClaims } from "./access.ts";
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

  return env.ASSETS.fetch(req);
}

export default {
  async fetch(req, env): Promise<Response> {
    return forbidFraming(await route(req, env));
  },
} satisfies ExportedHandler<Env>;
