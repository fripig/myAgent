import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { makeJwt } from "./helpers.ts";

// Runs in the `app-name` vitest project: APP_NAME is `A <b>&"x`, APP_SHORT_NAME is unset.
const NAME = 'A <b>&"x';

async function get(path: string, headers: Record<string, string> = {}) {
  return SELF.fetch(`https://hub.test${path}`, { headers: { "Cf-Access-Jwt-Assertion": await makeJwt(), ...headers } });
}

describe("Installable as a home-screen app: configured names", () => {
  it("Name with markup characters: manifest carries it as JSON strings, other fields unchanged", async () => {
    const res = await get("/manifest.webmanifest");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/manifest+json");
    expect(await res.json()).toEqual({
      name: NAME,
      short_name: NAME,
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#101418",
      theme_color: "#101418",
      icons: [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    });
  });

  it("Name with markup characters: page shows it as text in <title>, <h1> and the Apple title", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>A &lt;b&gt;&amp;\"x</title>");
    expect(html).toMatch(/<h1>A &lt;b&gt;&amp;"x<\/h1>/);
    expect(html).not.toContain("Claude sessions");
    // Inside a quoted attribute `<` creates no element; `&` and `"` must be escaped so the value decodes back to NAME.
    const apple = html.match(/<meta name="apple-mobile-web-app-title" content="([^"]*)" \/>/);
    expect(apple?.[1]).toBe("A <b>&amp;&quot;x");
    expect(html.replace(apple![0], "")).not.toContain("<b>");
  });

  it("rewritten responses drop validators so a renamed deploy is not served from a stale cache", async () => {
    for (const path of ["/", "/manifest.webmanifest"]) {
      const res = await get(path);
      await res.arrayBuffer();
      expect(res.headers.get("ETag"), path).toBeNull();
      expect(res.headers.get("Last-Modified"), path).toBeNull();
      expect(res.headers.get("Cache-Control"), path).toBe("no-cache");
    }
  });

  it("a browser holding the default-name copy gets the renamed page, not a 304", async () => {
    for (const path of ["/", "/manifest.webmanifest"]) {
      // The ETag the assets service gave out before the rename; the static file itself did not change.
      const plain = await env.ASSETS.fetch(`https://hub.test${path}`);
      await plain.arrayBuffer();
      const etag = plain.headers.get("ETag");
      expect(etag, path).toBeTruthy();
      const res = await get(path, { "If-None-Match": etag!, "If-Modified-Since": new Date().toUTCString() });
      expect(res.status, path).toBe(200);
      expect(await res.text(), path).toContain(path === "/" ? "A &lt;b&gt;" : JSON.stringify(NAME).slice(1, -1));
    }
  });

  it("HEAD requests are answered without a body and without an error", async () => {
    for (const path of ["/", "/manifest.webmanifest"]) {
      const res = await SELF.fetch(`https://hub.test${path}`, { method: "HEAD", headers: { "Cf-Access-Jwt-Assertion": await makeJwt() } });
      await res.arrayBuffer();
      expect(res.status, path).toBe(200);
    }
  });

  it("unrelated assets are not rewritten", async () => {
    const res = await get("/app.js");
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain(NAME);
  });

  it("Access still applies: 403 without a JWT", async () => {
    for (const path of ["/", "/manifest.webmanifest"]) {
      const res = await SELF.fetch(`https://hub.test${path}`);
      await res.arrayBuffer();
      expect(res.status, path).toBe(403);
    }
  });
});
