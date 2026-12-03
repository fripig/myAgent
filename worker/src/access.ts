// Cloudflare Access JWT verification (`Cf-Access-Jwt-Assertion`), plus per-host agent tokens.

/** Public keys per team domain, keyed by `kid`. Exported so tests can install a key they signed with. */
export const jwksCache = new Map<string, { keys: Map<string, CryptoKey>; fetchedAt: number }>();
const JWKS_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_S = 60;

function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJson(part: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(new TextDecoder().decode(b64urlDecode(part)));
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function loadKeys(teamDomain: string): Promise<Map<string, CryptoKey>> {
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs ${res.status}`);
  const body = (await res.json()) as { keys?: (JsonWebKey & { kid?: string })[] };
  const keys = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    if (!jwk.kid || jwk.kty !== "RSA") continue;
    keys.set(jwk.kid, await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
  }
  jwksCache.set(teamDomain, { keys, fetchedAt: Date.now() });
  return keys;
}

async function keyFor(teamDomain: string, kid: string): Promise<CryptoKey | undefined> {
  const cached = jwksCache.get(teamDomain);
  if (cached && Date.now() - cached.fetchedAt < JWKS_TTL_MS && cached.keys.has(kid)) return cached.keys.get(kid);
  // Unknown kid or stale cache: Access rotates keys, so refetch once.
  return (await loadKeys(teamDomain)).get(kid);
}

/** True when `token` is an RS256 JWT signed by the team's Access keys for audience `aud`, and currently valid. */
export async function verifyAccessJwt(token: string, teamDomain: string, aud: string, nowS = Date.now() / 1000): Promise<boolean> {
  return (await verifiedAccessClaims(token, teamDomain, aud, nowS)) !== null;
}

/** The JWT's claims when it passes every check of `verifyAccessJwt`, otherwise null. */
export async function verifiedAccessClaims(
  token: string,
  teamDomain: string,
  aud: string,
  nowS = Date.now() / 1000,
): Promise<Record<string, unknown> | null> {
  if (!teamDomain || !aud) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, p, s] = parts as [string, string, string];
  const header = decodeJson(h);
  const payload = decodeJson(p);
  if (!header || !payload || header.alg !== "RS256" || typeof header.kid !== "string") return null;

  let key: CryptoKey | undefined;
  try {
    key = await keyFor(teamDomain, header.kid);
  } catch {
    return null;
  }
  if (!key) return null;
  let sig: Uint8Array<ArrayBuffer>;
  try {
    sig = b64urlDecode(s);
  } catch {
    return null;
  }
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, new TextEncoder().encode(`${h}.${p}`));
  if (!valid) return null;

  if (payload.iss !== `https://${teamDomain}`) return null;
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) return null;
  if (typeof payload.exp !== "number" || payload.exp + CLOCK_SKEW_S < nowS) return null;
  if (typeof payload.nbf === "number" && payload.nbf - CLOCK_SKEW_S > nowS) return null;
  return payload;
}

const HOST_ID = /^[a-z0-9-]{1,32}$/;

async function digest(s: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
}

/**
 * The host id whose token equals the bearer token in `authorization`, or null.
 * `agentTokens` is the AGENT_TOKENS secret: a JSON object mapping host id to token.
 * Every entry is compared (no early exit), each in constant time over SHA-256 digests.
 */
export async function hostForBearer(authorization: string | null, agentTokens: string | undefined): Promise<string | null> {
  const m = /^Bearer (.+)$/.exec(authorization ?? "");
  if (!m || !agentTokens) return null;
  let map: unknown;
  try {
    map = JSON.parse(agentTokens);
  } catch {
    return null;
  }
  if (typeof map !== "object" || map === null) return null;
  const presented = await digest(m[1]!);
  let found: string | null = null;
  for (const [host, token] of Object.entries(map as Record<string, unknown>)) {
    if (typeof token !== "string" || token === "" || !HOST_ID.test(host)) continue;
    const equal = crypto.subtle.timingSafeEqual(presented, await digest(token));
    if (equal && found === null) found = host;
  }
  return found;
}
