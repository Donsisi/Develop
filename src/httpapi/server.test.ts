import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { createHandler } from "./server.js";

let servers: Server[] = [];

async function startTestServer(opts = {}) {
  const app = createHandler(opts);
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  servers.push(server);
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("unexpected address");
  }
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  await Promise.all(
    servers.map(
      (s) =>
        new Promise<void>((resolve) => {
          s.close(() => resolve());
        })
    )
  );
  servers = [];
});

describe("httpapi server", () => {
  it("GET /healthz returns OK with security headers", async () => {
    const baseUrl = await startTestServer();
    const res = await fetch(`${baseUrl}/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.ok(res.headers.get("content-security-policy"));
    const json = (await res.json()) as { status: string };
    assert.equal(json.status, "ok");
  });

  it("GET /readyz without checks is ready", async () => {
    const baseUrl = await startTestServer();
    const res = await fetch(`${baseUrl}/readyz`);
    assert.equal(res.status, 200);
  });

  it("GET /readyz reports failed check names without leaking error text", async () => {
    const secret = "password=hunter2 host=db.internal";
    const baseUrl = await startTestServer({
      checks: [
        {
          name: "database",
          fn: async () => {
            throw new Error(secret);
          },
        },
        {
          name: "cache",
          fn: async () => {},
        },
      ],
    });
    const res = await fetch(`${baseUrl}/readyz`);
    assert.equal(res.status, 503);
    const body = await res.text();
    assert.ok(body.includes("database"));
    assert.ok(!body.includes("hunter2"));
    assert.ok(!body.includes("db.internal"));
    assert.ok(!body.includes("cache"));
  });

  it("POST /healthz returns 405 Method Not Allowed", async () => {
    const baseUrl = await startTestServer();
    const res = await fetch(`${baseUrl}/healthz`, { method: "POST" });
    assert.equal(res.status, 405);
  });

  it("GET /admin returns 404 Not Found", async () => {
    const baseUrl = await startTestServer();
    const res = await fetch(`${baseUrl}/admin`);
    assert.equal(res.status, 404);
  });

  it("pricing quote, connection lifecycle, authz fail-closed, and 501 stubs work", async () => {
    const baseUrl = await startTestServer();

    const quoteRes = await fetch(`${baseUrl}/api/v1/pricing/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ complexity: 3, rankScore: 50 }),
    });
    assert.equal(quoteRes.status, 200);
    const quote = (await quoteRes.json()) as { fee: number; tier: number };
    assert.equal(quote.tier, 2);
    assert.equal(quote.fee, 375_000);

    const createRes = await fetch(`${baseUrl}/api/v1/connections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "conn-1",
        clientId: "client-1",
        lawyerId: "lawyer-1",
        feeRial: quote.fee,
      }),
    });
    assert.equal(createRes.status, 201);

    const ev1 = await fetch(`${baseUrl}/api/v1/connections/conn-1/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "client_selected" }),
    });
    assert.equal(ev1.status, 200);

    const ev2 = await fetch(`${baseUrl}/api/v1/connections/conn-1/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "payment_confirmed" }),
    });
    assert.equal(ev2.status, 200);
    const unlocked = (await ev2.json()) as { state: string; contactVisible: boolean; feeEarned: boolean };
    assert.equal(unlocked.state, "unlocked");
    assert.equal(unlocked.contactVisible, true);
    assert.equal(unlocked.feeEarned, true);

    const authzRes = await fetch(`${baseUrl}/api/v1/authz/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subjectId: "user:alice",
        permission: "view",
        resourceType: "case",
        resourceId: "123",
      }),
    });
    assert.equal(authzRes.status, 403);

    const stubRes = await fetch(`${baseUrl}/api/v1/cases`);
    assert.equal(stubRes.status, 501);
  });
});
