
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

process.env.OTP_SECRET = "phase5b-admin-otp-secret-with-at-least-32-bytes";
delete process.env.OTP_EXPIRY_MINUTES;

const backendDir = path.resolve(__dirname, "..");
const adminServicePath = path.join(backendDir, "src/services/admin.service.js");
const realLoad = Module._load;

const capturedEmails = [];
const dbCalls = [];
const fakeDb = {
  nextConnection: null,
  async getConnection() {
    if (!this.nextConnection) {
      throw new Error("No Admin OTP test connection configured");
    }
    const connection = this.nextConnection;
    this.nextConnection = null;
    return connection;
  },
  async execute(sql, params = []) {
    dbCalls.push({ sql: String(sql).replace(/\s+/g, " ").trim(), params });
    return [{ affectedRows: 1 }, []];
  },
};

const fakeEmail = {
  async sendOtpEmail(message) {
    capturedEmails.push({ ...message });
  },
};

const fakeBcrypt = {
  async compare() {
    return true;
  },
  async hash(value, rounds) {
    return `bcrypt-test-hash:${rounds}:${value}`;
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

const fakeLogger = {
  info() {},
  warn() {},
  error() {},
};

Module._load = function patchedLoad(request, parent, isMain) {
  if (parent?.filename === adminServicePath) {
    if (request === "../config/db") return fakeDb;
    if (request === "bcryptjs") return fakeBcrypt;
    if (request === "jsonwebtoken") return { sign: () => "test-jwt" };
    if (request === "../utils/logger") return fakeLogger;
    if (request === "../utils/password") return fakePassword;
    if (request === "../utils/email") return fakeEmail;
  }
  return realLoad.call(this, request, parent, isMain);
};

const adminService = require(adminServicePath);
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
        throw new Error(`Unexpected SQL in Admin OTP test: ${normalized}`);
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

const adminRow = (overrides = {}) => ({
  user_id: 41,
  user_email: "admin@example.com",
  password: "existing-admin-password-hash",
  role: "Admin",
  is_verified: 1,
  ...overrides,
});

const requestRow = (overrides = {}) => ({
  request_id: 901,
  old_email: "admin@example.com",
  new_email: "new-admin@example.com",
  otp_hash: otpUtils.hashOtp(
    "123456",
    "new-admin@example.com",
    "admin_email_change"
  ),
  attempts: 0,
  is_expired: 0,
  elapsed_seconds: 60,
  ...overrides,
});

function resetTestState() {
  capturedEmails.length = 0;
  dbCalls.length = 0;
  fakeDb.nextConnection = null;
}

test.beforeEach(resetTestState);

// ======================================================
// REQUEST ADMIN EMAIL CHANGE
// ======================================================

test("Admin email-change request stores a purpose-bound HMAC instead of the plaintext OTP", async () => {
  const connection = createConnection([
    [[adminRow()], []],
    [{ affectedRows: 0 }, []],
    [[], []],
    [[], []],
    [[], []],
    [{ affectedRows: 0 }, []],
    [{ insertId: 901, affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  const result = await adminService.requestAdminEmailChange({
    adminId: 41,
    newEmail: " New-Admin@Example.com ",
    currentPassword: "CurrentPassword123!",
  });

  assert.equal(result.requestId, 901);
  assert.equal(result.email, "new-admin@example.com");
  assert.equal(result.expiryMinutes, 5);
  assert.equal(result.resendAfterSeconds, 60);
  assert.equal(capturedEmails.length, 1);
  assert.equal(capturedEmails[0].email, "new-admin@example.com");
  assert.equal(capturedEmails[0].purpose, "admin_email_change");

  const insert = connection.calls.find(
    (call) => call.type === "execute" && /INSERT INTO admin_email_change_requests/.test(call.sql)
  );
  assert.ok(insert);
  assert.equal(insert.params[0], 41);
  assert.equal(insert.params[1], "admin@example.com");
  assert.equal(insert.params[2], "new-admin@example.com");
  assert.equal(
    insert.params[3],
    otpUtils.hashOtp(capturedEmails[0].otp, "new-admin@example.com", "admin_email_change")
  );
  assert.notEqual(insert.params[3], capturedEmails[0].otp);
  assert.equal(insert.params[4], 5);
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.equal(connection.releases, 1);
});

test("Admin email-change request rejects an incorrect current password before creating an OTP", async () => {
  const connection = createConnection([
    [[adminRow()], []],
  ]);
  fakeDb.nextConnection = connection;
  fakeBcrypt.compare = async () => false;

  await assert.rejects(
    adminService.requestAdminEmailChange({
      adminId: 41,
      newEmail: "new-admin@example.com",
      currentPassword: "WrongPassword123!",
    }),
    (error) => error.statusCode === 401 && /Current password is incorrect/.test(error.message)
  );

  assert.equal(connection.rollbacks, 1);
  assert.equal(connection.commits, 0);
  assert.equal(connection.calls.some((call) => call.type === "execute" && /INSERT INTO admin_email_change_requests/.test(call.sql)), false);
  assert.equal(capturedEmails.length, 0);
  fakeBcrypt.compare = async () => true;
});

test("Admin email-change request enforces its resend cooldown", async () => {
  const connection = createConnection([
    [[adminRow()], []],
    [{ affectedRows: 0 }, []],
    [[{ request_id: 901, elapsed_seconds: 25 }], []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    adminService.requestAdminEmailChange({
      adminId: 41,
      newEmail: "new-admin@example.com",
      currentPassword: "CurrentPassword123!",
    }),
    (error) => error.statusCode === 429 && /wait 35 seconds/.test(error.message)
  );

  assert.equal(connection.rollbacks, 1);
  assert.equal(connection.commits, 0);
  assert.equal(capturedEmails.length, 0);
});

// ======================================================
// RESEND ADMIN EMAIL CHANGE OTP
// ======================================================

test("Admin email-change resend enforces the 60-second cooldown", async () => {
  const connection = createConnection([
    [[adminRow()], []],
    [[requestRow({ elapsed_seconds: 12 })], []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    adminService.resendAdminEmailChangeOtp(41),
    (error) => error.statusCode === 429 && /wait 48 seconds/.test(error.message)
  );

  assert.equal(connection.rollbacks, 1);
  assert.equal(connection.commits, 0);
  assert.equal(capturedEmails.length, 0);
});

test("Admin email-change resend replaces the HMAC, resets attempts and sends to the reserved address", async () => {
  const connection = createConnection([
    [[adminRow()], []],
    [[requestRow({ elapsed_seconds: 60 })], []],
    [[], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  const result = await adminService.resendAdminEmailChangeOtp(41);

  assert.equal(result.requestId, 901);
  assert.equal(result.email, "new-admin@example.com");
  assert.equal(capturedEmails.length, 1);
  assert.equal(capturedEmails[0].purpose, "admin_email_change");

  const update = connection.calls.find(
    (call) => call.type === "execute" && /UPDATE admin_email_change_requests/.test(call.sql)
  );
  assert.ok(update);
  assert.equal(
    update.params[0],
    otpUtils.hashOtp(capturedEmails[0].otp, "new-admin@example.com", "admin_email_change")
  );
  assert.notEqual(update.params[0], capturedEmails[0].otp);
  assert.match(update.sql, /attempts\s*=\s*0/);
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
});

// ======================================================
// VERIFY ADMIN EMAIL CHANGE OTP
// ======================================================

test("Admin email-change verification increments attempts for an incorrect OTP", async () => {
  const connection = createConnection([
    [[adminRow()], []],
    [[requestRow()], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    adminService.verifyAdminEmailChangeOtp({ adminId: 41, otp: "654321" }),
    (error) => error.statusCode === 400 && /Invalid verification code/.test(error.message)
  );

  const update = connection.calls.find(
    (call) => call.type === "execute" && /SET attempts = \?/.test(call.sql)
  );
  assert.ok(update);
  assert.deepEqual(update.params, [1, 901]);
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
});

test("Admin email-change verification deletes the request after the fifth incorrect OTP", async () => {
  const connection = createConnection([
    [[adminRow()], []],
    [[requestRow({ attempts: 4 })], []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    adminService.verifyAdminEmailChangeOtp({ adminId: 41, otp: "654321" }),
    (error) => error.statusCode === 429 && /Maximum verification attempts/.test(error.message)
  );

  assert.equal(
    connection.calls.some((call) => call.type === "execute" && /DELETE FROM admin_email_change_requests/.test(call.sql)),
    true
  );
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
});

test("Admin email-change verification rejects an expired OTP without changing the account email", async () => {
  const connection = createConnection([
    [[adminRow()], []],
    [[requestRow({ is_expired: 1 })], []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    adminService.verifyAdminEmailChangeOtp({ adminId: 41, otp: "123456" }),
    /Verification code has expired/
  );

  assert.equal(connection.rollbacks, 1);
  assert.equal(connection.commits, 0);
  assert.equal(connection.calls.some((call) => call.type === "execute" && /UPDATE user_login/.test(call.sql)), false);
});

test("Admin email-change verification updates email, increments token_version and consumes the request", async () => {
  const connection = createConnection([
    [[adminRow()], []],
    [[requestRow()], []],
    [[], []],
    [{ affectedRows: 1 }, []],
    [{ affectedRows: 1 }, []],
    [{ affectedRows: 1 }, []],
  ]);
  fakeDb.nextConnection = connection;

  const result = await adminService.verifyAdminEmailChangeOtp({
    adminId: 41,
    otp: "123456",
  });

  assert.equal(result.userId, 41);
  assert.equal(result.email, "new-admin@example.com");

  const queries = connection.calls.filter((call) => call.type === "execute");
  const oldAddressCleanup = queries.find(
    (call) => /DELETE FROM otp_verification/.test(call.sql)
  );
  const accountUpdate = queries.find(
    (call) => /UPDATE user_login/.test(call.sql)
  );
  const requestConsume = queries.find(
    (call) => /DELETE FROM admin_email_change_requests/.test(call.sql)
  );

  assert.ok(oldAddressCleanup);
  assert.deepEqual(oldAddressCleanup.params, ["admin@example.com"]);
  assert.ok(accountUpdate);
  assert.match(accountUpdate.sql, /token_version\s*=\s*token_version\s*\+\s*1/i);
  assert.deepEqual(accountUpdate.params, ["new-admin@example.com", 41]);
  assert.ok(requestConsume);
  assert.deepEqual(requestConsume.params, [901, 41]);
  assert.equal(connection.commits, 1);
  assert.equal(connection.rollbacks, 0);
  assert.equal(connection.releases, 1);
});

test("Admin email-change verification refuses to reuse an already consumed request", async () => {
  const connection = createConnection([
    [[adminRow()], []],
    [[], []],
  ]);
  fakeDb.nextConnection = connection;

  await assert.rejects(
    adminService.verifyAdminEmailChangeOtp({ adminId: 41, otp: "123456" }),
    (error) => error.statusCode === 404 && /No pending email change request/.test(error.message)
  );

  assert.equal(connection.rollbacks, 1);
  assert.equal(connection.commits, 0);
  assert.equal(connection.calls.some((call) => call.type === "execute" && /UPDATE user_login/.test(call.sql)), false);
});

