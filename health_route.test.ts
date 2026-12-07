import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { app } from "../src/index";

describe("Public Health Endpoint & Protected Route Guard", () => {
  it("GET /api/v1/health responds 200 without Authorization while protected routes still require Bearer auth", async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr !== "string");
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const healthRes = await fetch(`${baseUrl}/api/v1/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as Record<string, any>;
      assert.equal(healthBody.ok, true);
      assert.equal(typeof healthBody.geminiConfigured, "boolean");
      assert.equal(typeof healthBody.activeGeminiModel, "string");

      const protectedRes = await fetch(`${baseUrl}/api/v1/me`);
      assert.equal(protectedRes.status, 401);
      const protectedBody = (await protectedRes.json()) as Record<string, any>;
      assert.equal(protectedBody.error, "Missing Bearer authorization token.");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
