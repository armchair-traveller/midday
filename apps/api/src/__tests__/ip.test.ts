import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { withClientIp } from "../rest/middleware/ip";
import type { Context } from "../rest/types";
import { getClientIp } from "../rest/utils/ip";

function createIpTestApp() {
  const app = new Hono<Context>();
  app.use("*", withClientIp);
  app.get("/ip", (c) =>
    c.json({
      direct: getClientIp(c),
      middleware: c.get("clientIp"),
    }),
  );
  return app;
}

describe("getClientIp & withClientIp", () => {
  test("prefers x-vercel-forwarded-for over all other headers", async () => {
    const app = createIpTestApp();
    const res = await app.request("/ip", {
      headers: {
        "x-vercel-forwarded-for": " 203.0.113.10, 10.0.0.1 ",
        "cf-connecting-ip": "198.51.100.20",
        "x-forwarded-for": "192.0.2.30, 10.0.0.2",
        "x-real-ip": "192.0.2.40",
      },
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      direct: "203.0.113.10",
      middleware: "203.0.113.10",
    });
  });

  test("falls back to cf-connecting-ip when x-vercel-forwarded-for is absent or blank", async () => {
    const app = createIpTestApp();
    const res = await app.request("/ip", {
      headers: {
        "x-vercel-forwarded-for": "   ",
        "cf-connecting-ip": "198.51.100.20",
        "x-forwarded-for": "192.0.2.30",
        "x-real-ip": "192.0.2.40",
      },
    });

    expect(await res.json()).toEqual({
      direct: "198.51.100.20",
      middleware: "198.51.100.20",
    });
  });

  test("extracts the first hop from x-forwarded-for when higher-precedence headers are absent", async () => {
    const app = createIpTestApp();
    const res = await app.request("/ip", {
      headers: {
        "x-forwarded-for": " 192.0.2.30 , 10.0.0.2, 10.0.0.3 ",
        "x-real-ip": "192.0.2.40",
      },
    });

    expect(await res.json()).toEqual({
      direct: "192.0.2.30",
      middleware: "192.0.2.30",
    });
  });

  test("falls back to x-real-ip when forwarded headers are absent", async () => {
    const app = createIpTestApp();
    const res = await app.request("/ip", {
      headers: {
        "x-real-ip": " 192.0.2.40 ",
      },
    });

    expect(await res.json()).toEqual({
      direct: "192.0.2.40",
      middleware: "192.0.2.40",
    });
  });

  test('returns "unknown" when no IP headers are present', async () => {
    const app = createIpTestApp();
    const res = await app.request("/ip");

    expect(await res.json()).toEqual({
      direct: "unknown",
      middleware: "unknown",
    });
  });

  test("remains Node.js/Vercel compatible without hono/bun or Bun runtime imports", () => {
    const source = readFileSync(
      resolve(import.meta.dir, "../rest/utils/ip.ts"),
      "utf8",
    );

    expect(source).not.toContain("hono/bun");
    expect(source).not.toMatch(/\bBun\./);
  });
});
