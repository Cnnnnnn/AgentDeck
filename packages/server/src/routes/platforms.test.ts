import { describe, expect, it } from "vitest";

import { buildApp } from "../app.js";

describe("GET /platforms", () => {
  it("returns the discovered platform list", async () => {
    const app = buildApp();
    const response = await app.inject({ method: "GET", url: "/platforms" });

    expect(response.statusCode).toBe(200);
  });

  it("returns a local-dev CORS header for the web origin", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms",
      headers: {
        origin: "http://localhost:5173",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe(
      "http://localhost:5173",
    );
  });
});

describe("GET /api/platforms", () => {
  it("returns the discovered platform list with /api prefix", async () => {
    const app = buildApp();
    const response = await app.inject({ method: "GET", url: "/api/platforms" });

    expect(response.statusCode).toBe(200);
  });
});

describe("OPTIONS /platforms", () => {
  it("handles preflight requests", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "OPTIONS",
      url: "/platforms",
      headers: {
        origin: "http://localhost:5173",
        "access-control-request-method": "GET",
      },
    });

    expect(response.statusCode).not.toBe(404);
  });
});

describe("GET /platforms/:id/items", () => {
  it("returns 400 when kind is missing", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/cursor/items",
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns 400 when kind is invalid", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/cursor/items?kind=bad",
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns plugin resources when kind is plugin", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/cursor/items?kind=plugin",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(expect.any(Array));
  });
});

describe("GET /platforms/:id/config", () => {
  it("returns 404 for unknown platforms", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/unknown/config",
    });

    expect(response.statusCode).toBe(404);
  });
});

describe("GET /platforms/:id/stats", () => {
  it("returns stats for known platforms", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/cursor/stats",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      skills: {
        enabled: expect.any(Number),
        discoverable: expect.any(Number),
      },
      mcps: {
        enabled: expect.any(Number),
        discoverable: expect.any(Number),
      },
      plugins: {
        enabled: expect.any(Number),
        discoverable: expect.any(Number),
      },
    });
  });

  it("returns 404 for unknown platforms", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/unknown/stats",
    });

    expect(response.statusCode).toBe(404);
  });
});
