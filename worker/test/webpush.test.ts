import { describe, expect, it } from "vitest";
import { PUSH_CONFIG_ERROR, b64urlDecode, b64urlEncode, encryptPayload, sendPush, vapidAuthorization, type Vapid } from "../src/webpush.ts";

// Every value below is copied from RFC 8291 Section 5 and Appendix A (whitespace removed).
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  body:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
    "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
    "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** Import a raw P-256 key pair (base64url `d` and uncompressed point) as an ECDH private key. */
export async function importEcdhPrivate(d: string, publicRaw: string): Promise<CryptoKey> {
  const pub = Buffer.from(publicRaw, "base64url");
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    d,
    x: Buffer.from(pub.subarray(1, 33)).toString("base64url"),
    y: Buffer.from(pub.subarray(33, 65)).toString("base64url"),
  };
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
}

describe("Web Push delivery and cleanup", () => {
  it("base64url round-trips without padding", () => {
    expect(b64urlEncode(new Uint8Array([0xfb, 0xff, 0x01]))).toBe("-_8B");
    expect([...b64urlDecode("-_8B")]).toEqual([0xfb, 0xff, 0x01]);
    expect(b64urlDecode(RFC.uaPublic).length).toBe(65);
  });

  it("Encryption matches RFC 8291: Appendix A inputs produce the Section 5 body byte for byte", async () => {
    const sender = { privateKey: await importEcdhPrivate(RFC.asPrivate, RFC.asPublic), publicRaw: new Uint8Array(Buffer.from(RFC.asPublic, "base64url")) };
    const out = await encryptPayload(
      new TextEncoder().encode(RFC.plaintext),
      new Uint8Array(Buffer.from(RFC.uaPublic, "base64url")),
      new Uint8Array(Buffer.from(RFC.authSecret, "base64url")),
      { salt: new Uint8Array(Buffer.from(RFC.salt, "base64url")), sender },
    );
    expect(Buffer.from(out).toString("base64url")).toBe(RFC.body);
  });

  it("without injected values, salt and sender key are fresh for each message", async () => {
    const ua = new Uint8Array(Buffer.from(RFC.uaPublic, "base64url"));
    const auth = new Uint8Array(Buffer.from(RFC.authSecret, "base64url"));
    const a = await encryptPayload(new TextEncoder().encode("x"), ua, auth);
    const b = await encryptPayload(new TextEncoder().encode("x"), ua, auth);
    // Header: salt(16) rs(4) idlen(1)=65 keyid(65), then 1 byte + delimiter + 16-byte tag.
    expect(a.length).toBe(86 + 1 + 1 + 16);
    expect(a[20]).toBe(65);
    expect(Buffer.from(a.subarray(0, 16)).equals(Buffer.from(b.subarray(0, 16)))).toBe(false);
    expect(Buffer.from(a.subarray(21, 86)).equals(Buffer.from(b.subarray(21, 86)))).toBe(false);
  });
});

async function testVapid(): Promise<{ vapid: Vapid; verifyKey: CryptoKey }> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  return { vapid: { publicKey: Buffer.from(raw).toString("base64url"), privateKey: jwk.d!, subject: "mailto:owner@example.com" }, verifyKey: pair.publicKey };
}

const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

describe("VAPID and sendPush", () => {
  it("Authorization carries an ES256 JWT for the endpoint origin, verifiable with the public key, and k = the public key", async () => {
    const { vapid, verifyKey } = await testVapid();
    const now = 1_765_000_000;
    const header = await vapidAuthorization("https://web.push.apple.com:443/QGx/abc?x=1", vapid, now);
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(m).not.toBeNull();
    const [h, b, s] = m![1].split(".");
    expect(m![2]).toBe(vapid.publicKey);
    expect(json(h)).toEqual({ typ: "JWT", alg: "ES256" });
    expect(json(b)).toEqual({ aud: "https://web.push.apple.com", exp: now + 12 * 3600, sub: "mailto:owner@example.com" });
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, Buffer.from(s, "base64url"), new TextEncoder().encode(`${h}.${b}`));
    expect(ok).toBe(true);
  });

  it("sendPush POSTs the encrypted body with the required headers and returns the status", async () => {
    const { vapid } = await testVapid();
    const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const p256dh = Buffer.from((await crypto.subtle.exportKey("raw", ua.publicKey)) as ArrayBuffer).toString("base64url");
    const calls: Request[] = [];
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(new Request(input, init));
      return new Response(null, { status: 201 });
    }) as typeof fetch;
    const status = await sendPush({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh, auth: "BTBZMqHH6r4Tts7J_aSIgg" }, '{"a":1}', vapid, { ttlSeconds: 3600, fetcher });
    expect(status).toBe(201);
    expect(calls).toHaveLength(1);
    const req = calls[0];
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://fcm.googleapis.com/fcm/send/abc");
    expect(req.headers.get("Content-Encoding")).toBe("aes128gcm");
    expect(req.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(req.headers.get("TTL")).toBe("3600");
    expect(req.headers.get("Urgency")).toBe("high");
    expect(req.headers.get("Authorization")).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
    // 86-byte header + 7-byte payload + delimiter + 16-byte tag.
    expect((await req.arrayBuffer()).byteLength).toBe(86 + 7 + 1 + 16);
  });

  it("sendPush returns 0 when the request fails", async () => {
    const { vapid } = await testVapid();
    const fetcher = (async () => {
      throw new TypeError("network");
    }) as typeof fetch;
    const status = await sendPush({ endpoint: "https://push.example/x", p256dh: RFC.uaPublic, auth: RFC.authSecret }, "{}", vapid, { ttlSeconds: 60, fetcher });
    expect(status).toBe(0);
  });
});

describe("Web Push delivery and cleanup: configuration errors", () => {
  it("a malformed private key returns PUSH_CONFIG_ERROR without sending", async () => {
    const { vapid } = await testVapid();
    let sent = 0;
    const fetcher = (async () => {
      sent++;
      return new Response(null, { status: 201 });
    }) as typeof fetch;
    const target = { endpoint: "https://push.example/x", p256dh: RFC.uaPublic, auth: RFC.authSecret };
    for (const privateKey of ["not-a-key", "", "abc+/=="]) {
      expect(await sendPush(target, "{}", { ...vapid, privateKey }, { ttlSeconds: 60, fetcher }), privateKey).toBe(PUSH_CONFIG_ERROR);
    }
    expect(PUSH_CONFIG_ERROR).toBe(-1);
    expect(sent).toBe(0);
  });
});
