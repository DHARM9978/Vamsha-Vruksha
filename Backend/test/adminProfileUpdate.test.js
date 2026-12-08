"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

// Replace the MySQL pool before loading admin.service. These tests use only
// an in-memory connection stub and never connect to the local database.
const dbPath = require.resolve("../src/config/db");

let calls = [];
let scenario;

const makeProfileRow = (overrides = {}) => ({
  user_id: 41,
  user_name: "Updated Admin",
  user_email: "admin@example.com",
  user_phone_number: "9876543210",
  role: "Admin",
  is_verified: 1,
  created_at: "2026-12-07T10:00:00.000Z",
  ...overrides,
});

const db = {
  async execute(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    calls.push({ type: "pool-execute", sql: normalized, params });

    if (
      normalized.startsWith("SELECT") &&
      normalized.includes("FROM user_login")
    ) {
      return [[scenario.profileRow], []];
    }

    throw new Error(`Unexpected pool SQL in test: ${normalized}`);
  },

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
          normalized.includes("FROM user_login") &&
          normalized.includes("FOR UPDATE")
        ) {
          return [scenario.adminRows, []];
        }

        if (
          normalized.startsWith("SELECT") &&
          normalized.includes("user_phone_number = ?")
        ) {
          return [scenario.existingPhoneRows, []];
        }

        if (normalized.startsWith("UPDATE user_login")) {
          if (scenario.updateError) {
            throw scenario.updateError;
          }

          scenario.profileRow.user_name = params[0];
          scenario.profileRow.user_phone_number = params[1];
          return [{ affectedRows: scenario.affectedRows }, []];
        }

        throw new Error(`Unexpected connection SQL in test: ${normalized}`);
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

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: db,
};

const adminService = require("../src/services/admin.service");
const adminValidator = require("../src/validators/admin.validator");

test.beforeEach(() => {
  calls = [];
  scenario = {
    adminRows: [{
      user_id: 41,
      role: "Admin",
      is_verified: 1,
    }],
    existingPhoneRows: [],
    profileRow: makeProfileRow(),
    affectedRows: 1,
    updateError: null,
  };
});

const validInput = (overrides = {}) => ({
  adminId: 41,
  userName: "  Updated Admin  ",
  phone: " 9876543210 ",
  ...overrides,
});

const createResponse = () => {
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  return response;
};

test("updates the authenticated Admin profile in a transaction and returns the refreshed profile", async () => {
  const result = await adminService.updateAdminProfile(validInput());

  assert.deepEqual(result, {
    userId: 41,
    userName: "Updated Admin",
    email: "admin@example.com",
    phone: "9876543210",
    role: "Admin",
    createdAt: "2026-12-07T10:00:00.000Z",
  });

  const updateCall = calls.find(
    (call) =>
      call.type === "connection-execute" &&
      call.sql.startsWith("UPDATE user_login")
  );

  assert.ok(updateCall);
  assert.deepEqual(updateCall.params, [
    "Updated Admin",
    "9876543210",
    41,
  ]);
  assert.match(updateCall.sql, /WHERE user_id = \? AND role = 'Admin'/);
  assert.doesNotMatch(updateCall.sql, /user_email|password|token_version/);
  assert.equal(calls.some((call) => call.type === "commit"), true);
  assert.equal(calls.some((call) => call.type === "rollback"), false);
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("allows an unchanged profile without treating zero changed rows as failure", async () => {
  scenario.affectedRows = 0;

  const result = await adminService.updateAdminProfile({
    adminId: 41,
    userName: "Updated Admin",
    phone: "9876543210",
  });

  assert.equal(result.userName, "Updated Admin");
  assert.equal(calls.some((call) => call.type === "commit"), true);
  assert.equal(calls.some((call) => call.type === "rollback"), false);
});

test("rejects an invalid name before acquiring a database connection", async () => {
  await assert.rejects(
    adminService.updateAdminProfile(validInput({ userName: " A " })),
    (error) => error.statusCode === 400
  );

  assert.equal(calls.some((call) => call.type === "get-connection"), false);
});

test("rejects an invalid mobile number before acquiring a database connection", async () => {
  await assert.rejects(
    adminService.updateAdminProfile(validInput({ phone: "12345" })),
    (error) => error.statusCode === 400
  );

  assert.equal(calls.some((call) => call.type === "get-connection"), false);
});

test("rejects a missing or non-Admin account and rolls back", async () => {
  scenario.adminRows = [];

  await assert.rejects(
    adminService.updateAdminProfile(validInput()),
    (error) => error.statusCode === 404
  );

  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(
    calls.some(
      (call) =>
        call.type === "connection-execute" &&
        call.sql.startsWith("UPDATE user_login")
    ),
    false
  );
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("rejects an unverified Admin and rolls back", async () => {
  scenario.adminRows = [{
    user_id: 41,
    role: "Admin",
    is_verified: 0,
  }];

  await assert.rejects(
    adminService.updateAdminProfile(validInput()),
    (error) => error.statusCode === 403
  );

  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(
    calls.some(
      (call) =>
        call.type === "connection-execute" &&
        call.sql.includes("user_phone_number = ?")
    ),
    false
  );
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("rejects a phone number already assigned to another account", async () => {
  scenario.existingPhoneRows = [{ user_id: 99 }];

  await assert.rejects(
    adminService.updateAdminProfile(validInput()),
    (error) => error.statusCode === 409
  );

  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(
    calls.some(
      (call) =>
        call.type === "connection-execute" &&
        call.sql.startsWith("UPDATE user_login")
    ),
    false
  );
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("maps a concurrent duplicate-phone database constraint error to HTTP 409", async () => {
  const duplicateError = new Error("Duplicate key");
  duplicateError.code = "ER_DUP_ENTRY";
  scenario.updateError = duplicateError;

  await assert.rejects(
    adminService.updateAdminProfile(validInput()),
    (error) => error.statusCode === 409
  );

  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "release"), true);
});

test("validates and normalizes only the allowed Admin profile fields", () => {
  const req = {
    body: {
      userName: "  Admin Name  ",
      phone: " 9876543210 ",
    },
  };
  const res = createResponse();
  let nextCalled = false;

  adminValidator.validateUpdateAdminProfile(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.deepEqual(req.body, {
    userName: "Admin Name",
    phone: "9876543210",
  });
});

test("rejects attempts to update Admin role, email or other protected fields", () => {
  const req = {
    body: {
      userName: "Admin Name",
      phone: "9876543210",
      role: "User",
    },
  };
  const res = createResponse();
  let nextCalled = false;

  adminValidator.validateUpdateAdminProfile(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
});

test("rejects an invalid Admin profile mobile number", () => {
  const req = {
    body: {
      userName: "Admin Name",
      phone: "12345",
    },
  };
  const res = createResponse();
  let nextCalled = false;

  adminValidator.validateUpdateAdminProfile(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
});

test("controller derives the Admin ID from the authenticated session and returns only approved profile fields", async (t) => {
  const adminController = require("../src/controllers/admin.controller");
  const originalUpdateAdminProfile = adminService.updateAdminProfile;
  let serviceInput;
  let forwardedError;

  t.after(() => {
    adminService.updateAdminProfile = originalUpdateAdminProfile;
  });

  adminService.updateAdminProfile = async (input) => {
    serviceInput = input;
    return {
      userId: 41,
      userName: "Updated Admin",
      email: "admin@example.com",
      phone: "9876543210",
      role: "Admin",
      createdAt: "2026-12-07T10:00:00.000Z",
      password: "must-not-be-returned",
      token_version: 99,
    };
  };

  const response = {
    statusCode: 200,
    headers: {},
    body: null,
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  await adminController.updateAdminProfile(
    {
      user: { userId: 41, role: "Admin" },
      body: {
        userName: "Updated Admin",
        phone: "9876543210",
        adminId: 999,
      },
    },
    response,
    (error) => {
      forwardedError = error;
    }
  );

  assert.equal(forwardedError, undefined);
  assert.deepEqual(serviceInput, {
    adminId: 41,
    userName: "Updated Admin",
    phone: "9876543210",
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
  assert.deepEqual(response.body.data.admin, {
    userId: 41,
    userName: "Updated Admin",
    email: "admin@example.com",
    phone: "9876543210",
    role: "Admin",
    createdAt: "2026-12-07T10:00:00.000Z",
  });
  assert.match(response.headers["Cache-Control"], /no-store/);
});
