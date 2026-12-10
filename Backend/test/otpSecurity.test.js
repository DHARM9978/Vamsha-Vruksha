
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

process.env.OTP_SECRET = "phase5b-otp-test-secret-with-at-least-32-bytes";
delete process.env.OTP_EXPIRY_MINUTES;

const backendDir = path.resolve(__dirname, "..");
const authServicePath = path.join(backendDir, "src/services/auth.service.js");
const realLoad = Module._load;

const capturedEmails = [];
const fakeDb = {
  nextConnection: null,
  async getConnection() {
    if (!this.nextConnection) {
      throw new Error("No OTP test connection configured");
    }
    const connection = this.nextConnection;
    this.nextConnection = null;
    return connection;
  },
};

const fakeEmail = {
  async sendOtpEmail(message) {
    capturedEmails.push({ ...message });
  },
};

const fakeBcrypt = {
  async hash(value, rounds) {
    return `bcrypt-test-hash:${rounds}:${value}`;
  },
  async compare() {
    return true;
  },
};

const fakePassword = {
  validatePassword(password) {
    if (typeof password !== "string" || password.length < 8) {
      const error = new Error("Password does not satisfy test policy");
      error.statusCode = 400;
      throw error;
    }
  },
  MAX_PASSWORD_BYTES: 72,
};

Module._load = function patchedLoad(request, parent, isMain) {
  if (parent?.filename === authServicePath) {
    if (request === "../config/db") return fakeDb;
    if (request === "bcryptjs") return fakeBcrypt;
    if (request === "jsonwebtoken") return { sign: () => "test-jwt" };
    if (request === "../utils/password") return fakePassword;
    if (request === "../utils/email") return fakeEmail;
  }
  return realLoad.call(this, request, parent, isMain);
};

const authService = require(authServicePath);
const otpUtils = require(path.join(backendDir, "src/utils/otp.js"));
Module._load = realLoad;

function createConnection(responses) {
  const calls = [];
  return {
    calls,
    commits: 0,
    rollbacks: 0,
    releases: 0,
    async beginTransaction() {
      calls.push({ type: "begin" });
    },
    async execute(sql, params = []) {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ type: "execute", sql: normalized, params });
      if (!responses.length) {
        throw new Error(`Unexpected SQL in OTP test: ${normalized}`);
      }
      return responses.shift();
    },
    async commit() {
      this.commits += 1;
      calls.push({ type: "commit" });
    },
    async rollback() {
      this.rollbacks += 1;
      calls.push({ type: "rollback" });
    },
    release() {
      this.releases += 1;
      calls.push({ type: "release" });
    },
  };
}

function resetTestState() {
  capturedEmails.length = 0;
  fakeDb.nextConnection = null;
}

const accountPending = {
  user_id: 101,
  is_verified: 0,
};

const accountVerified = {
  user_id: 101,
  is_verified: 1,
  password_reset_otp_requested_at: null,
  seconds_since_last_request: null,
};

const signupOtpRecord = (overrides = {}) => ({
  id: 501,
  otp: otpUtils.hashOtp("123456", "person@example.com", "signup"),
  expires_at: new Date(Date.now() + 5 * 60 * 1000),
  attempts: 0,
  is_expired: 0,
  ...overrides,
});

const forgotOtpRecord = (overrides = {}) => ({
  id: 601,
  otp: otpUtils.hashOtp("123456", "person@example.com", "forgot"),
  expires_at: new Date(Date.now() + 5 * 60 * 1000),
  attempts: 0,
  is_expired: 0,
  ...overrides,
});

test.beforeEach(resetTestState);

// ======================================================
// OTP CRYPTOGRAPHIC PRIMITIVES
// ======================================================

test("OTP generator always produces a six-digit numeric string", () => {
  for (let index = 0; index < 100; index += 1) {
    const otp = otpUtils.generateOtp();
    assert.match(otp, /^\d{6}$/);
  }
});

test("OTP HMAC normalizes email and binds the hash to its purpose", () => {
  const first = otpUtils.hashOtp(
    "123456",
    " Person@Example.com ",
    "signup"
  );
  const normalized = otpUtils.hashOtp(
    "123456",
    "person@example.com",
    "signup"
  );
  const otherPurpose = otpUtils.hashOtp(
    "123456",
    "person@example.com",
    "forgot"
  );

  assert.equal(first, normalized);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.notEqual(first, otherPurpose);
});

test("OTP verification accepts only the matching email, purpose and code", () => {
  const hash = otpUtils.hashOtp(
    "123456",
    "person@example.com",
    "signup"
  );

  assert.equal(
    otpUtils.verifyOtpHash("123456", "person@example.com", "signup", hash),
    true
  );
  assert.equal(
    otpUtils.verifyOtpHash("654321", "person@example.com", "signup", hash),
    false
  );
  assert.equal(
    otpUtils.verifyOtpHash("123456", "other@example.com", "signup", hash),
    false
  );
  assert.equal(
    otpUtils.verifyOtpHash("123456", "person@example.com", "forgot", hash),
    false
  );
});

test("OTP verification rejects malformed stored hashes", () => {
  for (const storedHash of [null, undefined, "", "xyz", "a".repeat(63), "g".repeat(64)]) {
    assert.equal(
      otpUtils.verifyOtpHash("123456", "person@example.com", "signup", storedHash),
      false
    );
  }
});

test("OTP HMAC refuses to operate when OTP_SECRET is missing", () => {
  const previous = process.env.OTP_SECRET;
  delete process.env.OTP_SECRET;

  try {
    assert.throws(
      () => otpUtils.hashOtp("123456", "person@example.com", "signup"),
      /OTP_SECRET is not configured/
    );
  } finally {
    process.env.OTP_SECRET = previous;
  }
});

// ======================================================
// SIGNUP OTP VERIFICATION
// ======================================================

test("signup OTP success verifies the account and consumes the OTP", async () => {
  const connection = createConnection([
    [[accountPending], []],
    [[signupOtpRecord()], []],
    [{ affectedRows: 1 }, []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  const result = await authService.verifySignupOtp({
    email: " Person@Example.com ",
    otp: "123456",
  });

  assert.equal(result.email, "person@example.com");
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.equal(connection.releases, 1);

  const queries = connection.calls.filter((call) => call.type === "execute");
  assert.match(queries[0].sql, /FROM user_login/);
  assert.match(queries[0].sql, /FOR UPDATE/i);
  assert.match(queries[1].sql, /FROM otp_verification/);
  assert.match(queries[1].sql, /purpose = 'signup'/);
  assert.match(queries[2].sql, /SET is_verified = 1/);
  assert.match(queries[3].sql, /DELETE FROM otp_verification/);
});

test("signup OTP incorrect attempt increments attempts and commits before returning an error", async () => {
  const connection = createConnection([
    [[accountPending], []],
    [[signupOtpRecord()], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    authService.verifySignupOtp({
      email: "person@example.com",
      otp: "654321",
    }),
    (error) => error.statusCode === 400 && /Invalid OTP/.test(error.message)
  );

  const update = connection.calls.find(
    (call) => call.type === "execute" && /SET attempts = attempts \+ 1/.test(call.sql)
  );
  assert.ok(update);
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.equal(connection.releases, 1);
});

test("signup OTP expired record is deleted and committed", async () => {
  const connection = createConnection([
    [[accountPending], []],
    [[signupOtpRecord({ is_expired: 1 })], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    authService.verifySignupOtp({ email: "person@example.com", otp: "123456" }),
    /OTP has expired/
  );

  assert.match(
    connection.calls.find((call) => call.type === "execute" && /DELETE FROM otp_verification/.test(call.sql)).sql,
    /DELETE FROM otp_verification/
  );
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
});

test("signup OTP at the maximum attempt count is deleted and returns HTTP 429", async () => {
  const connection = createConnection([
    [[accountPending], []],
    [[signupOtpRecord({ attempts: 5 })], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    authService.verifySignupOtp({ email: "person@example.com", otp: "123456" }),
    (error) => error.statusCode === 429 && /Maximum OTP attempts/.test(error.message)
  );

  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.equal(
    connection.calls.filter((call) => call.type === "execute" && /DELETE FROM otp_verification/.test(call.sql)).length,
    1
  );
});

// ======================================================
// SIGNUP OTP RESEND
// ======================================================

test("signup OTP resend enforces the 60-second cooldown", async () => {
  const connection = createConnection([
    [[accountPending], []],
    [[{ id: 501, seconds_since_created: 20 }], []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    authService.resendSignupOtp({ email: "person@example.com" }),
    (error) => error.statusCode === 429 && /wait 40 seconds/.test(error.message)
  );

  assert.equal(connection.rollbacks, 1);
  assert.equal(connection.commits, 0);
  assert.equal(capturedEmails.length, 0);
  assert.equal(
    connection.calls.some((call) => call.type === "execute" && /INSERT INTO otp_verification/.test(call.sql)),
    false
  );
});

test("signup OTP resend replaces the old OTP with a purpose-bound HMAC and resets attempts", async () => {
  const connection = createConnection([
    [[accountPending], []],
    [[{ id: 501, seconds_since_created: 60 }], []],
    [{ affectedRows: 1 }, []],
    [{ insertId: 777, affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  const result = await authService.resendSignupOtp({
    email: " Person@Example.com ",
  });

  assert.match(result.message, /new signup OTP/);
  assert.equal(capturedEmails.length, 1);
  assert.equal(capturedEmails[0].email, "person@example.com");
  assert.equal(capturedEmails[0].purpose, "signup");

  const insert = connection.calls.find(
    (call) => call.type === "execute" && /INSERT INTO otp_verification/.test(call.sql)
  );
  assert.ok(insert);
  assert.equal(insert.params[0], "person@example.com");
  assert.equal(insert.params[1], otpUtils.hashOtp(capturedEmails[0].otp, "person@example.com", "signup"));
  assert.notEqual(insert.params[1], capturedEmails[0].otp);
  assert.match(insert.sql, /attempts\s*\)\s*VALUES\s*\(\?,\s*\?,\s*'signup',\s*\?,\s*0\)/i);
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.equal(connection.releases, 1);
});

// ======================================================
// FORGOT-PASSWORD OTP REQUEST
// ======================================================

test("forgot-password unknown account returns a generic response without sending an OTP", async () => {
  const connection = createConnection([
    [[], []],
  ]);
  fakeDb.nextConnection = connection;

  const result = await authService.requestPasswordReset({
    email: "unknown@example.com",
  });

  assert.match(result.message, /If an account exists/);
  assert.equal(capturedEmails.length, 0);
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.equal(connection.calls.filter((call) => call.type === "execute").length, 1);
});

test("forgot-password cooldown returns the same generic response and does not send another OTP", async () => {
  const connection = createConnection([
    [[{
      ...accountVerified,
      password_reset_otp_requested_at: new Date(),
      seconds_since_last_request: 15,
    }], []],
  ]);
  fakeDb.nextConnection = connection;

  const result = await authService.requestPasswordReset({
    email: "person@example.com",
  });

  assert.match(result.message, /If an account exists/);
  assert.equal(capturedEmails.length, 0);
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.equal(connection.calls.filter((call) => call.type === "execute").length, 1);
});

test("forgot-password request stores an HMAC hash and persists the cooldown timestamp", async () => {
  const connection = createConnection([
    [[accountVerified], []],
    [{ affectedRows: 1 }, []],
    [{ insertId: 888, affectedRows: 1 }, []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  const result = await authService.requestPasswordReset({
    email: " Person@Example.com ",
  });

  assert.match(result.message, /If an account exists/);
  assert.equal(capturedEmails.length, 1);
  assert.equal(capturedEmails[0].email, "person@example.com");
  assert.equal(capturedEmails[0].purpose, "forgot");

  const insert = connection.calls.find(
    (call) => call.type === "execute" && /INSERT INTO otp_verification/.test(call.sql)
  );
  assert.ok(insert);
  assert.equal(insert.params[0], "person@example.com");
  assert.equal(insert.params[1], otpUtils.hashOtp(capturedEmails[0].otp, "person@example.com", "forgot"));
  assert.notEqual(insert.params[1], capturedEmails[0].otp);

  const cooldownUpdate = connection.calls.find(
    (call) => call.type === "execute" && /password_reset_otp_requested_at = NOW\(\)/.test(call.sql)
  );
  assert.ok(cooldownUpdate);
  assert.deepEqual(cooldownUpdate.params, [101]);
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
});

// ======================================================
// PASSWORD-RESET OTP VERIFICATION AND CONSUMPTION
// ======================================================

test("password-reset OTP verification increments attempts for an incorrect code", async () => {
  const connection = createConnection([
    [[{ user_id: 101, is_verified: 1 }], []],
    [[forgotOtpRecord()], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    authService.verifyPasswordResetOtp({ email: "person@example.com", otp: "654321" }),
    (error) => error.statusCode === 400 && /Invalid OTP/.test(error.message)
  );

  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.ok(connection.calls.some((call) => call.type === "execute" && /SET attempts = attempts \+ 1/.test(call.sql)));
});

test("password-reset OTP verification deletes an expired record", async () => {
  const connection = createConnection([
    [[{ user_id: 101, is_verified: 1 }], []],
    [[forgotOtpRecord({ is_expired: 1 })], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    authService.verifyPasswordResetOtp({ email: "person@example.com", otp: "123456" }),
    /OTP has expired/
  );

  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.ok(connection.calls.some((call) => call.type === "execute" && /DELETE FROM otp_verification/.test(call.sql)));
});

test("password-reset OTP verification deletes an exhausted record and returns HTTP 429", async () => {
  const connection = createConnection([
    [[{ user_id: 101, is_verified: 1 }], []],
    [[forgotOtpRecord({ attempts: 5 })], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    authService.verifyPasswordResetOtp({ email: "person@example.com", otp: "123456" }),
    (error) => error.statusCode === 429
  );

  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
});

test("password reset updates password, increments token_version and consumes the OTP", async () => {
  const connection = createConnection([
    [[{ user_id: 101, token_version: 4, is_verified: 1 }], []],
    [[forgotOtpRecord()], []],
    [{ affectedRows: 1 }, []],
    [[{ token_version: 5 }], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  const result = await authService.resetPassword({
    email: "person@example.com",
    otp: "123456",
    newPassword: "StrongTestPassword123!",
  });

  assert.match(result.message, /Password reset successfully/);
  const queries = connection.calls.filter((call) => call.type === "execute");
  const passwordUpdate = queries.find((call) => /UPDATE user_login/.test(call.sql));
  assert.ok(passwordUpdate);
  assert.match(passwordUpdate.sql, /token_version\s*=\s*token_version\s*\+\s*1/i);
  assert.deepEqual(passwordUpdate.params, [
    "bcrypt-test-hash:12:StrongTestPassword123!",
    101,
    4,
  ]);
  assert.match(queries.at(-1).sql, /DELETE FROM otp_verification/);
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.equal(connection.releases, 1);
});

test("password reset rejects OTP reuse when the OTP record no longer exists", async () => {
  const connection = createConnection([
    [[{ user_id: 101, token_version: 5, is_verified: 1 }], []],
    [[], []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    authService.resetPassword({
      email: "person@example.com",
      otp: "123456",
      newPassword: "StrongTestPassword123!",
    }),
    /Invalid or expired OTP/
  );

  assert.equal(connection.rollbacks, 1);
  assert.equal(connection.commits, 0);
  assert.equal(connection.calls.some((call) => call.type === "execute" && /UPDATE user_login/.test(call.sql)), false);
});

test("password reset rejects an exhausted OTP and consumes the record", async () => {
  const connection = createConnection([
    [[{ user_id: 101, token_version: 4, is_verified: 1 }], []],
    [[forgotOtpRecord({ attempts: 5 })], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    authService.resetPassword({
      email: "person@example.com",
      otp: "123456",
      newPassword: "StrongTestPassword123!",
    }),
    (error) => error.statusCode === 429
  );

  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.equal(connection.calls.some((call) => call.type === "execute" && /UPDATE user_login/.test(call.sql)), false);
});
