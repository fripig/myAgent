import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { verifyAccessJwt } from "../src/access.ts";
import { AUD, TEAM, connectAgent, connectUi, makeJwt } from "./helpers.ts";

describe("Worker responses forbid framing", () => {
  const expectNoFraming = (res: Response, label: string) => {
    expect(res.headers.get("Content-Security-Policy"), label).toBe("frame-ancestors 'none'");
    expect(res.headers.get("X-Frame-Options"), label).toBe("DENY");
  };

  it("Dashboard page and script cannot be framed: / and /app.js carry both headers", async () => {
    for (const path of ["/", "/app.js"]) {
      const res = await SELF.fetch(`https://hub.test${path}`, { headers: { "Cf-Access-Jwt-Assertion": await makeJwt() } });
      await res.arrayBuffer();
      expect(res.status, path).toBe(200);
      expectNoFraming(res, path);
    }
  });

  it("Refused request carries the same headers: 403 on / without a JWT", async () => {
    const res = await SELF.fetch("https://hub.test/");
    await res.arrayBuffer();
    expect(res.status).toBe(403);
    expectNoFraming(res, "403");
  });

  it("the Worker's 401 and 426 responses carry the same headers", async () => {
    const jwt = await makeJwt();
    const cases: [string, RequestInit, number][] = [
      ["/agent", { headers: { Upgrade: "websocket", "Cf-Access-Jwt-Assertion": jwt } }, 401],
      ["/ws", { headers: { "Cf-Access-Jwt-Assertion": jwt } }, 426],
    ];
    for (const [path, init, status] of cases) {
      const res = await SELF.fetch(`https://hub.test${path}`, init);
      await res.arrayBuffer();
      expect(res.status, path).toBe(status);
      expectNoFraming(res, path);
    }
  });
});

describe("Browser access requires a valid Cloudflare Access identity", () => {
  it("Request without Access JWT: 403, hub not reached", async () => {
    const res = await SELF.fetch("https://hub.test/ws", { headers: { Upgrade: "websocket" } });
    expect(res.status).toBe(403);
  });

  it("dashboard files are behind the same check", async () => {
    expect((await SELF.fetch("https://hub.test/")).status).toBe(403);
  });

  it("a JWT for another audience, issuer, or an expired one is refused", async () => {
    for (const claims of [{ aud: ["other"] }, { iss: "https://evil.cloudflareaccess.com" }, { exp: Math.floor(Date.now() / 1000) - 3600 }]) {
      const res = await SELF.fetch("https://hub.test/ws", {
        headers: { Upgrade: "websocket", "Cf-Access-Jwt-Assertion": await makeJwt(claims) },
      });
      expect(res.status, JSON.stringify(claims)).toBe(403);
    }
  });

  it("a tampered signature is refused", async () => {
    const jwt = await makeJwt();
    const [h, , s] = jwt.split(".");
    const forged = btoa(JSON.stringify({ iss: `https://${TEAM}`, aud: [AUD], exp: 9e9 })).replace(/=+$/, "");
    expect(await verifyAccessJwt(`${h}.${forged}.${s}`, TEAM, AUD)).toBe(false);
  });

  it("Request with valid Access JWT: the hub accepts the socket tagged ui", async () => {
    const ui = await connectUi();
    expect(ui.ws.readyState).toBe(WebSocket.OPEN);
    ui.ws.close();
  });
});

describe("The dashboard socket accepts only its own origin", () => {
  for (const [label, origin] of [
    ["another site", "https://evil.example"],
    ["a sibling subdomain", "https://x.hub.test"],
    ["the same host over http", "http://hub.test"],
    ["an opaque origin", "null"],
    ["no Origin header", undefined],
  ] as const) {
    it(`Valid Access JWT but ${label}: 403, no socket`, async () => {
      const headers: Record<string, string> = { Upgrade: "websocket", "Cf-Access-Jwt-Assertion": await makeJwt() };
      if (origin !== undefined) headers.Origin = origin;
      const res = await SELF.fetch("https://hub.test/ws", { headers });
      expect(res.status).toBe(403);
      expect(res.webSocket).toBeNull();
    });
  }

  it("the agent path does not require an Origin", async () => {
    const agent = await connectAgent("bbb");
    expect(agent.ws.readyState).toBe(WebSocket.OPEN);
    agent.ws.close();
  });
});

describe("Service token is limited to the agent path", () => {
  // An Access service-token JWT carries common_name and no email claim.
  const serviceJwt = () => makeJwt({ email: undefined, common_name: "abc.access" });

  it("Service token cannot open the dashboard: /, /app.js and /ws get 403", async () => {
    for (const path of ["/", "/app.js"]) {
      const res = await SELF.fetch(`https://hub.test${path}`, { headers: { "Cf-Access-Jwt-Assertion": await serviceJwt() } });
      expect(res.status, path).toBe(403);
    }
    const ws = await SELF.fetch("https://hub.test/ws", { headers: { Upgrade: "websocket", "Cf-Access-Jwt-Assertion": await serviceJwt() } });
    expect(ws.status).toBe(403);
    expect(ws.webSocket).toBeNull();
  });

  it("a JWT with an empty email claim is refused on the dashboard too", async () => {
    const res = await SELF.fetch("https://hub.test/", { headers: { "Cf-Access-Jwt-Assertion": await makeJwt({ email: "" }) } });
    expect(res.status).toBe(403);
  });

  it("Service token still reaches the agent path: host id macmini", async () => {
    const res = await SELF.fetch("https://hub.test/agent", {
      headers: { Upgrade: "websocket", "Cf-Access-Jwt-Assertion": await serviceJwt(), Authorization: "Bearer bbb" },
    });
    expect(res.status).toBe(101);
    res.webSocket!.accept();
    const ui = await connectUi();
    await ui.next((f) => f.type === "agent" && f.host === "macmini" && f.online === true);
    res.webSocket!.close();
    ui.ws.close();
  });
});

describe("Host agent connection requires a per-host bearer token", () => {
  it("Agent connects with wrong token: 401", async () => {
    const res = await SELF.fetch("https://hub.test/agent", {
      headers: { Upgrade: "websocket", "Cf-Access-Jwt-Assertion": await makeJwt(), Authorization: "Bearer wrong" },
    });
    expect(res.status).toBe(401);
  });

  it("an agent without the Access JWT is refused before the token is looked at", async () => {
    const res = await SELF.fetch("https://hub.test/agent", { headers: { Upgrade: "websocket", Authorization: "Bearer bbb" } });
    expect(res.status).toBe(403);
  });

  it("Host id comes from the token: Bearer bbb is macmini", async () => {
    const ui = await connectUi();
    const mark = ui.frames.length;
    const agent = await connectAgent("bbb");
    expect(await ui.next((f) => f.type === "agent" && f.online === true, mark)).toEqual({ type: "agent", host: "macmini", online: true });
    agent.ws.close();
    ui.ws.close();
  });

  it("Non-WebSocket request to a socket path: 426", async () => {
    const jwt = await makeJwt();
    expect((await SELF.fetch("https://hub.test/ws", { headers: { "Cf-Access-Jwt-Assertion": jwt } })).status).toBe(426);
    expect(
      (await SELF.fetch("https://hub.test/agent", { headers: { "Cf-Access-Jwt-Assertion": jwt, Authorization: "Bearer bbb" } })).status,
    ).toBe(426);
  });
});

describe("Installable as a home-screen app", () => {
  it("Manifest fetched through Access: 200 with the declared fields, 403 without a JWT", async () => {
    const res = await SELF.fetch("https://hub.test/manifest.webmanifest", { headers: { "Cf-Access-Jwt-Assertion": await makeJwt() } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      name: "Claude sessions",
      short_name: "Claude",
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#101418",
      theme_color: "#101418",
      icons: expect.arrayContaining([
        expect.objectContaining({ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }),
        expect.objectContaining({ src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }),
      ]),
    });
    const denied = await SELF.fetch("https://hub.test/manifest.webmanifest");
    await denied.arrayBuffer();
    expect(denied.status).toBe(403);
  });

  it("icons are served as PNG through Access", async () => {
    for (const size of [180, 192, 512]) {
      const res = await SELF.fetch(`https://hub.test/icons/icon-${size}.png`, { headers: { "Cf-Access-Jwt-Assertion": await makeJwt() } });
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(res.status, String(size)).toBe(200);
      expect(res.headers.get("Content-Type"), String(size)).toBe("image/png");
      // PNG signature, then IHDR width and height.
      expect([...bytes.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
      const view = new DataView(bytes.buffer, bytes.byteOffset);
      expect([view.getUint32(16), view.getUint32(20)], String(size)).toEqual([size, size]);
    }
  });

  it("the page links the manifest with credentials and the apple-touch-icon", async () => {
    const res = await SELF.fetch("https://hub.test/", { headers: { "Cf-Access-Jwt-Assertion": await makeJwt() } });
    const html = await res.text();
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/icon-180.png" />');
  });
  it("Default names: with APP_NAME and APP_SHORT_NAME empty the page shows Claude sessions / Claude, cacheable as before", async () => {
    const res = await SELF.fetch("https://hub.test/", { headers: { "Cf-Access-Jwt-Assertion": await makeJwt() } });
    const html = await res.text();
    expect(html).toContain("<title>Claude sessions</title>");
    expect(html).toContain("<h1>Claude sessions</h1>");
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Claude" />');
    expect(res.headers.get("Cache-Control")).not.toBe("no-cache");
  });
});
