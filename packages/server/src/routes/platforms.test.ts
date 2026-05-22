import { describe, expect, it } from "vitest";

import { buildApp, SESSION_HEADER_NAME } from "../app.js";

async function getSessionToken(app: ReturnType<typeof buildApp>) {
  const response = await app.inject({ method: "GET", url: "/session" });
  const body = response.json<{ token: string; headerName: string }>();

  expect(response.statusCode).toBe(200);
  expect(body.headerName).toBe(SESSION_HEADER_NAME);
  expect(body.token).toEqual(expect.any(String));

  return body.token;
}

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

  it("does not allow arbitrary localhost origins through CORS", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms",
      headers: {
        origin: "http://localhost:5174",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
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

  it("allows the session header in write preflight requests", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "OPTIONS",
      url: "/platforms/cursor/apply",
      headers: {
        origin: "http://localhost:5173",
        "access-control-request-method": "POST",
        "access-control-request-headers": `content-type,${SESSION_HEADER_NAME}`,
      },
    });

    expect(response.statusCode).not.toBe(404);
    expect(String(response.headers["access-control-allow-headers"])).toContain(
      SESSION_HEADER_NAME,
    );
  });
});

describe("GET /session", () => {
  it("returns a no-store session token descriptor", async () => {
    const app = buildApp();
    const response = await app.inject({ method: "GET", url: "/session" });
    const body = response.json<{ token: string; headerName: string }>();

    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(body).toMatchObject({
      token: expect.any(String),
      headerName: SESSION_HEADER_NAME,
    });
  });
});

describe("write request session protection", () => {
  it("blocks platform apply writes without a session token", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/platforms/cursor/apply",
      payload: {
        itemName: "example",
        kind: "skill",
      },
    });

    expect(response.statusCode).toBe(403);
  });

  it("blocks migration writes without a session token on the /api prefix", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/migrations/apply",
      payload: {
        sourcePlatform: "cursor",
        targetPlatform: "codex",
        kind: "mcp",
        itemId: "example",
      },
    });

    expect(response.statusCode).toBe(403);
  });

  it("blocks change-center migration writes without a session token", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/changes/migrations/apply",
      payload: {
        requests: [
          {
            sourcePlatform: "cursor",
            targetPlatform: "codex",
            kind: "mcp",
            itemId: "example",
          },
        ],
      },
    });

    expect(response.statusCode).toBe(403);
  });

  it("blocks acceptance reruns without a session token on the /api prefix", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/changes/chg_route/acceptance/run",
    });

    expect(response.statusCode).toBe(403);
  });

  it("blocks config reveal requests without a session token", async () => {
    const app = buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/platforms/cursor/config/reveal",
      payload: {
        key: "service.apiKey",
        originFile: "/tmp/settings.json",
      },
    });

    expect(response.statusCode).toBe(403);
  });

  it("lets token-authenticated writes reach normal route validation", async () => {
    const app = buildApp();
    const token = await getSessionToken(app);
    const response = await app.inject({
      method: "POST",
      url: "/platforms/cursor/apply",
      headers: {
        [SESSION_HEADER_NAME]: token,
      },
      payload: {},
    });

    expect(response.statusCode).toBe(400);
  });

  it("lets token-authenticated config reveal requests reach normal route validation", async () => {
    const app = buildApp();
    const token = await getSessionToken(app);
    const response = await app.inject({
      method: "POST",
      url: "/api/platforms/cursor/config/reveal",
      headers: {
        [SESSION_HEADER_NAME]: token,
      },
      payload: {},
    });

    expect(response.statusCode).toBe(400);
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
