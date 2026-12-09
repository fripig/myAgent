import { SELF, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { jwksCache } from "../src/access.ts";

export const TEAM = "test.cloudflareaccess.com";
export const AUD = "aud-test";
const KID = "test-kid";

let privateKey: CryptoKey | null = null;

/** Install a test signing key as the team's Access key; returns a signer for JWTs. */
export async function setupAccessKey(): Promise<void> {
  if (privateKey) return;
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  privateKey = pair.privateKey;
  jwksCache.set(TEAM, { keys: new Map([[KID, pair.publicKey]]), fetchedAt: Date.now() });
}

function b64url(data: ArrayBuffer | Uint8Array | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function makeJwt(claims: Record<string, unknown> = {}): Promise<string> {
  await setupAccessKey();
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", kid: KID, typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iss: `https://${TEAM}`, aud: [AUD], iat: now, nbf: now, exp: now + 300, email: "owner@example.com", ...claims }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey!, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(sig)}`;
}

export interface Client {
  ws: WebSocket;
  frames: Record<string, unknown>[];
  /** Resolve with the first received frame (from now or already received after `fromIndex`) matching `pred`. */
  next(pred: (f: Record<string, unknown>) => boolean, fromIndex?: number, timeoutMs?: number): Promise<Record<string, unknown>>;
  closed: Promise<{ code: number; reason: string }>;
}

function wrap(ws: WebSocket): Client {
  const frames: Record<string, unknown>[] = [];
  const waiters: (() => void)[] = [];
  let resolveClosed!: (v: { code: number; reason: string }) => void;
  const closed = new Promise<{ code: number; reason: string }>((r) => (resolveClosed = r));
  ws.addEventListener("message", (e) => {
    if (typeof e.data === "string" && e.data !== "pong") frames.push(JSON.parse(e.data));
    for (const w of waiters.splice(0)) w();
  });
  ws.addEventListener("close", (e) => resolveClosed({ code: e.code, reason: e.reason }));
  ws.accept();
  return {
    ws,
    frames,
    closed,
    next(pred, fromIndex = 0, timeoutMs = 2000) {
      return new Promise((resolve, reject) => {
        const check = () => {
          const f = frames.slice(fromIndex).find(pred);
          if (f) return resolve(f), true;
          return false;
        };
        if (check()) return;
        const timer = setTimeout(() => reject(new Error(`no matching frame; got ${JSON.stringify(frames)}`)), timeoutMs);
        const loop = () => {
          if (check()) clearTimeout(timer);
          else waiters.push(loop);
        };
        waiters.push(loop);
      });
    },
  };
}

export async function connectUi(): Promise<Client> {
  const res = await SELF.fetch("https://hub.test/ws", {
    headers: { Upgrade: "websocket", Origin: "https://hub.test", "Cf-Access-Jwt-Assertion": await makeJwt() },
  });
  if (res.status !== 101 || !res.webSocket) throw new Error(`ui connect ${res.status}`);
  return wrap(res.webSocket);
}

export async function connectAgent(token: string): Promise<Client> {
  const res = await SELF.fetch("https://hub.test/agent", {
    headers: { Upgrade: "websocket", "Cf-Access-Jwt-Assertion": await makeJwt(), Authorization: `Bearer ${token}` },
  });
  if (res.status !== 101 || !res.webSocket) throw new Error(`agent connect ${res.status}`);
  return wrap(res.webSocket);
}

/** Read the hub Durable Object's storage entries under `prefix`, as stored. */
export async function hubStorage(prefix: string): Promise<Map<string, unknown>> {
  const stub = env.HUB.get(env.HUB.idFromName("hub"));
  return runInDurableObject(stub, async (_obj: unknown, state: DurableObjectState) => state.storage.list({ prefix }));
}
