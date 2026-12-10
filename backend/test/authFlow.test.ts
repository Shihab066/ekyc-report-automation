import assert from "node:assert/strict";
import {
  constants,
  generateKeyPairSync,
  privateDecrypt,
} from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";

function jsonResponse(
  value: Record<string, unknown>,
  status = 200,
): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("keeps Dexter credentials and tokens on the backend across OTP login", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const environment = {
    authPublicKey: process.env.DEXTER_AUTH_PUBLIC_KEY,
    nodeEnv: process.env.NODE_ENV,
  };
  process.env.DEXTER_AUTH_PUBLIC_KEY = Buffer.from(
    publicKey.export({ format: "pem", type: "spki" }),
  ).toString("base64");
  process.env.NODE_ENV = "test";

  const nativeFetch = globalThis.fetch;
  const upstreamRequests: Array<{
    url: URL;
    init: RequestInit | undefined;
  }> = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    if (url.hostname === "127.0.0.1") {
      return nativeFetch(input, init);
    }

    upstreamRequests.push({ url, init });
    const body = init?.body
      ? JSON.parse(String(init.body)) as Record<string, unknown>
      : {};

    if (url.pathname === "/api/auth/authenticate-user") {
      const decrypt = (value: unknown) =>
        privateDecrypt(
          {
            key: privateKey,
            padding: constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: "sha256",
          },
          Buffer.from(String(value), "base64"),
        ).toString("utf8");
      assert.equal(decrypt(body.username), "sample-user");
      assert.equal(decrypt(body.password), "sample-password");
      return jsonResponse({ message: "OTP sent", user: "upstream-user-id" });
    }

    if (url.pathname === "/api/auth/validate-otp") {
      assert.deepEqual(body, {
        user_id: "upstream-user-id",
        user_otp: "12345",
      });
      return jsonResponse({
        access: "upstream-access-token",
        refresh: "upstream-refresh-token",
        portal: "dexter",
      });
    }

    if (url.pathname === "/api/users/api/v1/details") {
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        "Bearer upstream-access-token",
      );
      return jsonResponse({
        user_id: "upstream-user-id",
        username: "sample-user",
        name: "Sample User",
        user_type: "employee",
        user_category: "assisted",
        scope: ["reports"],
      });
    }

    if (url.pathname === "/dexter-report/api/reports/v3/get-report-generation-status") {
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        "Bearer upstream-access-token",
      );
      return jsonResponse({
        status: "Generated",
        reportGenerationEndTime: "2026-12-10 10:00:00",
      });
    }

    if (url.pathname === "/api/auth/logout") {
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        "Bearer upstream-access-token",
      );
      return jsonResponse({ detail: "Logged out" });
    }

    throw new Error(`Unexpected upstream request: ${url.pathname}`);
  };

  let server: ReturnType<(typeof import("node:http"))["createServer"]> | undefined;
  try {
    const { createApp } = await import("../src/app");
    server = createApp().listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server?.once("listening", resolve);
      server?.once("error", reject);
    });
    const port = (server.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;

    const unauthenticatedReport = await nativeFetch(
      `${origin}/api/report/status`,
    );
    assert.equal(unauthenticatedReport.status, 401);

    const otpResponse = await nativeFetch(`${origin}/api/auth/otp/request`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "sample-user",
        password: "sample-password",
      }),
    });
    assert.equal(otpResponse.status, 200);
    const challengeCookie = otpResponse.headers.get("set-cookie");
    assert.match(challengeCookie ?? "", /HttpOnly/);
    assert.match(challengeCookie ?? "", /SameSite=Strict/);
    assert.doesNotMatch(await otpResponse.text(), /upstream-user-id|token/i);

    const verifyResponse = await nativeFetch(`${origin}/api/auth/otp/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: challengeCookie?.split(";")[0] ?? "",
      },
      body: JSON.stringify({ user_otp: "12345" }),
    });
    assert.equal(verifyResponse.status, 200);
    const authenticatedCookie = verifyResponse.headers.get("set-cookie");
    assert.notEqual(
      authenticatedCookie?.split(";")[0],
      challengeCookie?.split(";")[0],
    );
    const loginResult = await verifyResponse.json() as Record<string, unknown>;
    assert.equal(loginResult.authenticated, true);
    assert.equal(JSON.stringify(loginResult).includes("upstream-access-token"), false);
    assert.equal(JSON.stringify(loginResult).includes("upstream-refresh-token"), false);

    const sessionResponse = await nativeFetch(`${origin}/api/auth/session`, {
      headers: { Cookie: authenticatedCookie?.split(";")[0] ?? "" },
    });
    assert.equal(sessionResponse.status, 200);
    assert.equal((await sessionResponse.json() as { authenticated: boolean }).authenticated, true);

    const reportResponse = await nativeFetch(`${origin}/api/report/status`, {
      headers: { Cookie: authenticatedCookie?.split(";")[0] ?? "" },
    });
    assert.equal(reportResponse.status, 200);
    assert.equal(upstreamRequests.length, 4);

    const logoutResponse = await nativeFetch(`${origin}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: authenticatedCookie?.split(";")[0] ?? "" },
    });
    assert.equal(logoutResponse.status, 204);
    const afterLogout = await nativeFetch(`${origin}/api/auth/session`, {
      headers: { Cookie: authenticatedCookie?.split(";")[0] ?? "" },
    });
    assert.equal((await afterLogout.json() as { authenticated: boolean }).authenticated, false);
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    globalThis.fetch = nativeFetch;
    if (environment.authPublicKey === undefined) {
      delete process.env.DEXTER_AUTH_PUBLIC_KEY;
    } else {
      process.env.DEXTER_AUTH_PUBLIC_KEY = environment.authPublicKey;
    }
    if (environment.nodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = environment.nodeEnv;
    }
  }
});
