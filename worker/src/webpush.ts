// Web Push for the hub: RFC 8291 payload encryption (aes128gcm) and RFC 8292 VAPID, on WebCrypto only.

const enc = new TextEncoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Decode base64url (padding optional); throws on characters outside the alphabet. */
export function b64urlDecode(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(text)) throw new Error("invalid base64url");
  const b64 = text.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** The sender's ECDH key pair, injectable so tests can reproduce RFC 8291 Appendix A. */
export interface SenderKeys {
  privateKey: CryptoKey;
  /** Uncompressed P-256 point, 65 bytes. */
  publicRaw: Uint8Array;
}

export interface EncryptOptions {
  salt?: Uint8Array;
  sender?: SenderKeys;
}

const RECORD_SIZE = 4096;

async function freshSender(): Promise<SenderKeys> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const publicRaw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  return { privateKey: pair.privateKey, publicRaw };
}

/** Encrypt one push message body for a subscription (single record, record size 4096). */
export async function encryptPayload(plaintext: Uint8Array, uaPublic: Uint8Array, authSecret: Uint8Array, opts: EncryptOptions = {}): Promise<Uint8Array> {
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const sender = opts.sender ?? (await freshSender());
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  // Standard WebCrypto spells it `public`; workers-types names the field `$public`, which the runtime maps.
  const ecdh = { name: "ECDH", public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm;
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(ecdh, sender.privateKey, 256));

  // RFC 8291 Section 3.4: combine the ECDH secret with the auth secret, then RFC 8188 key and nonce.
  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, sender.publicRaw);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // A single, last record: padding delimiter 0x02 and no padding.
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(plaintext, new Uint8Array([2]))));

  const header = new Uint8Array(16 + 4 + 1);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = sender.publicRaw.length;
  return concat(header, sender.publicRaw, ciphertext);
}

/** VAPID configuration: `publicKey` is the uncompressed P-256 point, `privateKey` the 32-byte scalar, both base64url. */
export interface Vapid {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** The `Authorization` header value for one push request (RFC 8292). */
export async function vapidAuthorization(endpoint: string, vapid: Vapid, nowSec: number): Promise<string> {
  const pub = b64urlDecode(vapid.publicKey);
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    d: vapid.privateKey,
    x: b64urlEncode(pub.subarray(1, 33)),
    y: b64urlEncode(pub.subarray(33, 65)),
  };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const part = (v: object) => b64urlEncode(enc.encode(JSON.stringify(v)));
  // RFC 8292: `exp` at most 24 hours ahead; 12 hours leaves room for clock skew.
  const input = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: nowSec + VAPID_EXP_SECONDS, sub: vapid.subject })}`;
  // WebCrypto's ECDSA signature is already the raw r||s form JWS requires.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(input)));
  return `vapid t=${input}.${b64urlEncode(sig)}, k=${vapid.publicKey}`;
}

const VAPID_EXP_SECONDS = 12 * 3600;

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface SendOptions {
  ttlSeconds: number;
  now?: number;
  fetcher?: typeof fetch;
}

/** `sendPush` result when the payload could not be encrypted or the JWT signed (a malformed key). */
export const PUSH_CONFIG_ERROR = -1;

/**
 * POST one encrypted push; returns the push service's HTTP status, 0 when the request itself failed,
 * or PUSH_CONFIG_ERROR when a key could not be used. Never throws.
 */
export async function sendPush(target: PushTarget, payload: string, vapid: Vapid, opts: SendOptions): Promise<number> {
  let body: Uint8Array;
  let authorization: string;
  try {
    body = await encryptPayload(enc.encode(payload), b64urlDecode(target.p256dh), b64urlDecode(target.auth));
    authorization = await vapidAuthorization(target.endpoint, vapid, Math.floor((opts.now ?? Date.now()) / 1000));
  } catch {
    return PUSH_CONFIG_ERROR;
  }
  const fetcher = opts.fetcher ?? fetch;
  try {
    const res = await fetcher(target.endpoint, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(opts.ttlSeconds),
        Urgency: "high",
      },
      body,
    });
    await res.body?.cancel();
    return res.status;
  } catch {
    return 0;
  }
}
