"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const authServicePath = path.resolve(__dirname, "../src/services/auth.service.js");
const fakeDb = {
  nextConnection: null,
  async getConnection() {
    if (!this.nextConnection) throw new Error("No test connection configured");
    const connection = this.nextConnection;
    this.nextConnection = null;
    return connection;
  },
};

let emailSendCount = 0;
const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (parent?.filename === authServicePath) {
    if (request === "../config/db") return fakeDb;
    if (request === "bcryptjs") return { hash: async () => "test-password-hash", compare: async () => true };
    if (request === "jsonwebtoken") return { sign: () => "test-token" };
    if (request === "../utils/password") return { validatePassword: () => true, MAX_PASSWORD_BYTES: 72 };
    if (request === "../utils/otp") {
      return {
        generateOtp: () => "123456",
        hashOtp: () => "a".repeat(64),
        verifyOtpHash: () => true,
      };
    }
    if (request === "../utils/email") {
      return { sendOtpEmail: async () => { emailSendCount += 1; } };
    }
  }
  return originalLoad.call(this, request, parent, isMain);
};
const authService = require(authServicePath);
Module._load = originalLoad;

function createConnection(executeResponses) {
  const calls = [];
  const connection = {
    calls,
    commits: 0,
    rollbacks: 0,
    released: 0,
    async beginTransaction() { calls.push({ type: "begin" }); },
    async execute(sql, params = []) {
      calls.push({ type: "execute", sql: String(sql), params });
      if (executeResponses.length === 0) throw new Error("Unexpected execute call in test");
      return executeResponses.shift();
    },
    async commit() { this.commits += 1; calls.push({ type: "commit" }); },
    async rollback() { this.rollbacks += 1; calls.push({ type: "rollback" }); },
    release() { this.released += 1; },
  };
  return connection;
}

const verifiedAccount = {
  user_id: 101,
  is_verified: 1,
  password_reset_otp_requested_at: null,
  seconds_since_last_request: null,
};
const unverifiedAccount = { ...verifiedAccount, user_id: 202, is_verified: 0 };

test("OTP and account lifecycle guards", async (t) => {
  await t.test("forgot-password request keeps a generic response and sends no OTP to an unverified account", async () => {
    emailSendCount = 0;
    const connection = createConnection([[[{ ...unverifiedAccount }], []]]);
    fakeDb.nextConnection = connection;

    const result = await authService.requestPasswordReset({ email: "pending@example.test" });

    assert.match(result.message, /If an account exists/);
    assert.equal(emailSendCount, 0);
    assert.equal(connection.commits, 1);
    assert.equal(connection.rollbacks, 0);
    assert.equal(connection.calls.filter((call) => call.type === "execute").length, 1);
    assert.match(connection.calls[0 + 1].sql, /is_verified/);
  });

  await t.test("password-reset OTP verification rejects an unverified account before reading OTP rows", async () => {
    const connection = createConnection([[[{ user_id: 202, is_verified: 0 }], []]]);
    fakeDb.nextConnection = connection;

    await assert.rejects(
      authService.verifyPasswordResetOtp({ email: "pending@example.test", otp: "123456" }),
      /Invalid or expired OTP/,
    );

    assert.equal(connection.rollbacks, 1);
    assert.equal(connection.calls.filter((call) => call.type === "execute").length, 1);
  });

  await t.test("password reset rejects an unverified account before reading OTP rows or changing its password", async () => {
    const connection = createConnection([[[{ user_id: 202, token_version: 0, is_verified: 0 }], []]]);
    fakeDb.nextConnection = connection;

    await assert.rejects(
      authService.resetPassword({
        email: "pending@example.test",
        otp: "123456",
        newPassword: "ValidTest@123",
      }),
      /Invalid or expired OTP/,
    );

    assert.equal(connection.rollbacks, 1);
    assert.equal(connection.calls.filter((call) => call.type === "execute").length, 1);
  });

  await t.test("forgot-password request still sends an OTP to a verified account", async () => {
    emailSendCount = 0;
    const connection = createConnection([
      [[{ ...verifiedAccount }], []],
      [{ affectedRows: 0 }, []],
      [{ insertId: 999, affectedRows: 1 }, []],
      [{ affectedRows: 1 }, []],
    ]);
    fakeDb.nextConnection = connection;

    const result = await authService.requestPasswordReset({ email: "verified@example.test" });

    assert.match(result.message, /If an account exists/);
    assert.equal(emailSendCount, 1);
    assert.equal(connection.commits, 1);
    assert.equal(connection.rollbacks, 0);
  });

  await t.test("signup verification locks the account before locking its OTP", async () => {
    const connection = createConnection([
      [[{ user_id: 202, is_verified: 0 }], []],
      [[], []],
    ]);
    fakeDb.nextConnection = connection;

    await assert.rejects(
      authService.verifySignupOtp({ email: "pending@example.test", otp: "123456" }),
      /OTP not found/,
    );

    const queries = connection.calls.filter((call) => call.type === "execute");
    assert.equal(queries.length, 2);
    assert.match(queries[0].sql, /FROM user_login/);
    assert.match(queries[1].sql, /FROM otp_verification/);
    assert.equal(connection.rollbacks, 1);
  });
});
