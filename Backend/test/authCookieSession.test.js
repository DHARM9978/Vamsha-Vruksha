"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const middlewarePath = path.resolve(__dirname, "../src/middleware/auth.middleware.js");
const dbPath = path.resolve(__dirname, "../src/config/db.js");
const originalLoad = Module._load;
let dbRows = [{ user_id: 7, role: "Admin", token_version: 3, is_verified: 1 }];
const fakeDb = {
  async execute() { return [[...dbRows], []]; },
};
const fakeJwt = {
  verify(token) {
    if (token !== "unit-test-token") throw new Error("invalid token");
    return { userId: 7, role: "Admin", tokenVersion: 3, exp: Math.floor(Date.now() / 1000) + 3600 };
  },
  sign() { return "unit-test-token"; },
};

Module._load = function patchedLoad(request, parent, isMain) {
  if (parent?.filename === middlewarePath && request === "../config/db") return fakeDb;
  if (parent?.filename === middlewarePath && request === "jsonwebtoken") return fakeJwt;
  return originalLoad.call(this, request, parent, isMain);
};
const authenticate = require(middlewarePath);
Module._load = originalLoad;

function createResponse() {
  return {
    statusCode: null,
    body: null,
    clearedCookie: null,
    clearCookie(name, options) { this.clearedCookie = { name, options }; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function createToken() {
  return "unit-test-token";
}

process.env.JWT_SECRET = "unit-test-jwt-secret";

test("cookie-based authentication", async (t) => {
  await t.test("accepts a valid HttpOnly-cookie JWT and attaches the database role", async () => {
    dbRows = [{ user_id: 7, role: "Admin", token_version: 3, is_verified: 1 }];
    const token = createToken();
    const req = { headers: { cookie: `other=x; vv_auth_token=${encodeURIComponent(token)}` } };
    const res = createResponse();
    let nextCalled = false;

    await authenticate(req, res, () => { nextCalled = true; });

    assert.equal(nextCalled, true);
    assert.deepEqual(req.user, { userId: 7, role: "Admin" });
    assert.equal(res.statusCode, null);
  });

  await t.test("retains Bearer authentication for non-browser API clients", async () => {
    dbRows = [{ user_id: 7, role: "Admin", token_version: 3, is_verified: 1 }];
    const req = { headers: { authorization: `Bearer ${createToken()}` } };
    const res = createResponse();
    let nextCalled = false;

    await authenticate(req, res, () => { nextCalled = true; });

    assert.equal(nextCalled, true);
  });

  await t.test("rejects an old token_version and clears the stale cookie", async () => {
    dbRows = [{ user_id: 7, role: "Admin", token_version: 4, is_verified: 1 }];
    const req = { headers: { cookie: `vv_auth_token=${createToken()}` } };
    const res = createResponse();

    await authenticate(req, res, () => assert.fail("next must not be called"));

    assert.equal(res.statusCode, 401);
    assert.equal(res.clearedCookie.name, "vv_auth_token");
  });
});

test("logout token revocation", async () => {
  const servicePath = path.resolve(__dirname, "../src/services/auth.service.js");
  const calls = [];
  const serviceDb = {
    async execute(sql, params) {
      calls.push({ sql: String(sql), params });
      return [{ affectedRows: 1 }, []];
    },
  };

  Module._load = function patchedLoad(request, parent, isMain) {
    if (parent?.filename === servicePath) {
      if (request === "../config/db") return serviceDb;
      if (request === "bcryptjs") return { hash: async () => "hash", compare: async () => true };
      if (request === "jsonwebtoken") return fakeJwt;
      if (request === "../utils/password") return { validatePassword: () => true, MAX_PASSWORD_BYTES: 72 };
      if (request === "../utils/otp") return { generateOtp: () => "123456", hashOtp: () => "hash", verifyOtpHash: () => true };
      if (request === "../utils/email") return { sendOtpEmail: async () => {} };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  delete require.cache[servicePath];
  const authService = require(servicePath);
  delete require.cache[servicePath];
  Module._load = originalLoad;

  const result = await authService.revokeUserTokens(7);

  assert.match(result.message, /Logout successful/);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /SET token_version = token_version \+ 1/);
  assert.deepEqual(calls[0].params, [7]);
});
