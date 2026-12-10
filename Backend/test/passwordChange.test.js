
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const dbPath = require.resolve("../src/config/db");
const bcryptPath = require.resolve("bcryptjs");

let calls = [];
let scenario;

const db = {
  async getConnection() {
    calls.push({ type: "get-connection" });

    return {
      async beginTransaction() {
        calls.push({ type: "begin" });
      },

      async execute(sql, params = []) {
        const normalized = sql.replace(/\s+/g, " ").trim();
        calls.push({ type: "connection-execute", sql: normalized, params });

        if (
          normalized.startsWith("SELECT") &&
          normalized.includes("FROM user_login")
        ) {
          return [
            normalized.includes("is_verified")
              ? scenario.adminRows
              : scenario.userRows,
            [],
          ];
        }

        if (normalized.startsWith("UPDATE user_login")) {
          return [{ affectedRows: scenario.updateAffectedRows }, []];
        }

        throw new Error(`Unexpected SQL in password-change test: ${normalized}`);
      },

      async commit() {
        calls.push({ type: "commit" });
      },

      async rollback() {
        calls.push({ type: "rollback" });
      },

      release() {
        calls.push({ type: "release" });
      },
    };
  },
};

const bcrypt = {
  async compare(plainText, storedHash) {
    calls.push({ type: "bcrypt-compare", plainText, storedHash });
    return scenario.passwordMatches;
  },

  async hash(plainText, rounds) {
    calls.push({ type: "bcrypt-hash", plainText, rounds });
    return "new-password-hash";
  },
};

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: db,
};

require.cache[bcryptPath] = {
  id: bcryptPath,
  filename: bcryptPath,
  loaded: true,
  exports: bcrypt,
};

const adminService = require("../src/services/admin.service");
const userService = require("../src/services/user.service");

const adminInput = (overrides = {}) => ({
  adminId: 41,
  currentPassword: "OldPass123!",
  newPassword: "NewPass123!",
  confirmPassword: "NewPass123!",
  ...overrides,
});

const userInput = (overrides = {}) => ({
  userId: 52,
  currentPassword: "OldPass123!",
  newPassword: "NewPass123!",
  confirmPassword: "NewPass123!",
  ...overrides,
});

test.beforeEach(() => {
  calls = [];
  scenario = {
    userRows: [{ user_id: 52, password: "existing-user-hash" }],
    adminRows: [{
      user_id: 41,
      password: "existing-admin-hash",
      role: "Admin",
      is_verified: 1,
    }],
    passwordMatches: true,
    updateAffectedRows: 1,
  };
});

test("User password change hashes the new password, increments token_version and commits", async () => {
  const result = await userService.changeUserPassword(userInput());

  assert.deepEqual(result, {
    message: "Password changed successfully. Please log in again.",
  });

  const update = calls.find(
    (call) => call.type === "connection-execute" && call.sql.startsWith("UPDATE user_login")
  );

  assert.ok(update);
  assert.match(update.sql, /token_version\s*=\s*token_version\s*\+\s*1/i);
  assert.deepEqual(update.params, ["new-password-hash", 52]);
  assert.deepEqual(
    calls.filter((call) => ["begin", "commit", "rollback", "release"].includes(call.type))
      .map((call) => call.type),
    ["begin", "commit", "release"]
  );
  assert.deepEqual(
    calls.find((call) => call.type === "bcrypt-hash"),
    { type: "bcrypt-hash", plainText: "NewPass123!", rounds: 12 }
  );
});

test("User password change rolls back when the current password is incorrect", async () => {
  scenario.passwordMatches = false;

  await assert.rejects(
    userService.changeUserPassword(userInput()),
    (error) => error.statusCode === 401
  );

  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "commit"), false);
  assert.equal(calls.some((call) => call.sql?.startsWith("UPDATE user_login")), false);
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("User password change rejects a missing account and rolls back", async () => {
  scenario.userRows = [];

  await assert.rejects(
    userService.changeUserPassword(userInput()),
    (error) => error.statusCode === 404
  );

  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "commit"), false);
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("User password change rejects mismatched confirmation before acquiring a connection", async () => {
  await assert.rejects(
    userService.changeUserPassword(
      userInput({ confirmPassword: "DifferentPass123!" })
    ),
    (error) => error.statusCode === 400
  );

  assert.equal(calls.some((call) => call.type === "get-connection"), false);
});

test("Admin password change hashes the new password, increments token_version and commits", async () => {
  const result = await adminService.changeAdminPassword(adminInput());

  assert.deepEqual(result, {
    message: "Admin password changed successfully. Please log in again.",
  });

  const select = calls.find(
    (call) => call.type === "connection-execute" && call.sql.startsWith("SELECT")
  );
  const update = calls.find(
    (call) => call.type === "connection-execute" && call.sql.startsWith("UPDATE user_login")
  );

  assert.ok(select);
  assert.match(select.sql, /role/);
  assert.match(select.sql, /is_verified/);
  assert.match(select.sql, /FOR UPDATE/i);
  assert.ok(update);
  assert.match(update.sql, /token_version\s*=\s*token_version\s*\+\s*1/i);
  assert.match(update.sql, /role\s*=\s*'Admin'/i);
  assert.deepEqual(update.params, ["new-password-hash", 41]);
  assert.equal(calls.some((call) => call.type === "commit"), true);
  assert.equal(calls.some((call) => call.type === "rollback"), false);
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("Admin password change rejects a missing or non-Admin account and rolls back", async () => {
  scenario.adminRows = [{
    user_id: 41,
    password: "existing-admin-hash",
    role: "User",
    is_verified: 1,
  }];

  await assert.rejects(
    adminService.changeAdminPassword(adminInput()),
    (error) => error.statusCode === 404
  );

  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "bcrypt-compare"), false);
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("Admin password change rejects an unverified account and rolls back", async () => {
  scenario.adminRows[0].is_verified = 0;

  await assert.rejects(
    adminService.changeAdminPassword(adminInput()),
    (error) => error.statusCode === 403
  );

  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "bcrypt-compare"), false);
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("Admin password change rejects an incorrect current password and rolls back", async () => {
  scenario.passwordMatches = false;

  await assert.rejects(
    adminService.changeAdminPassword(adminInput()),
    (error) => error.statusCode === 401
  );

  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "bcrypt-hash"), false);
  assert.equal(calls.some((call) => call.type === "commit"), false);
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("Admin password change rejects an unsuccessful conditional update and rolls back", async () => {
  scenario.updateAffectedRows = 0;

  await assert.rejects(
    adminService.changeAdminPassword(adminInput()),
    (error) => error.statusCode === 409
  );

  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "commit"), false);
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("Admin password change rejects invalid confirmation before acquiring a connection", async () => {
  await assert.rejects(
    adminService.changeAdminPassword(
      adminInput({ confirmPassword: "DifferentPass123!" })
    ),
    (error) => error.statusCode === 400
  );

  assert.equal(calls.some((call) => call.type === "get-connection"), false);
});
