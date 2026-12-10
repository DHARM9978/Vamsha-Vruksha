
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

let accountScenario = "admin";
let accountQueryCount = 0;

const dbMock = {
  async execute(sql) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (normalized.includes("FROM user_login")) {
      accountQueryCount += 1;

      if (accountScenario === "missing-account") {
        return [[], []];
      }

      if (accountScenario === "unverified-account") {
        return [[{
          user_id: 7,
          user_email: "user@example.com",
          role: "User",
          is_verified: 0,
        }], []];
      }

      if (accountScenario === "invalid-role") {
        return [[{
          user_id: 7,
          user_email: "user@example.com",
          role: "Unknown",
          is_verified: 1,
        }], []];
      }

      if (accountScenario === "user") {
        return [[{
          user_id: 7,
          user_email: "user@example.com",
          role: "User",
          is_verified: 1,
        }], []];
      }

      return [[{
        user_id: 1,
        user_email: "admin@example.com",
        role: "Admin",
        is_verified: 1,
      }], []];
    }

    throw new Error(`Unexpected SQL in test: ${normalized}`);
  },
};

const dbPath = require.resolve("../src/config/db");
const loggerPath = require.resolve("../src/utils/logger");

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: dbMock,
};

require.cache[loggerPath] = {
  id: loggerPath,
  filename: loggerPath,
  loaded: true,
  exports: {
    info() {},
    warn() {},
    error() {},
  },
};

const {
  getFamilyAccessContext,
  hasFamilyAccess,
  hasPersonAccess,
  hasBloodlinePersonAccess,
} = require("../src/services/familyAccess.service");

const userContext = {
  userId: 7,
  role: "User",
  isGlobal: false,
  familyIds: [5, 6],
  bloodlineFamilyIds: [5],
  spouseFamilyIds: [6],
  bloodlinePersonIds: [42, 44],
  spousePersonIds: [43],
  extendedPersonIds: [42, 43, 44, 45],
};

const adminContext = {
  userId: 1,
  role: "Admin",
  isGlobal: true,
  familyIds: [],
  bloodlineFamilyIds: [],
  spouseFamilyIds: [],
  bloodlinePersonIds: [],
  spousePersonIds: [],
  extendedPersonIds: [],
};

test.beforeEach(() => {
  accountScenario = "admin";
  accountQueryCount = 0;
});

// ======================================================
// FAMILY ACCESS PREDICATE
// ======================================================

test("hasFamilyAccess returns false when access context is missing", () => {
  assert.equal(hasFamilyAccess(null, 5), false);
});

test("hasFamilyAccess grants global Admin access", () => {
  assert.equal(hasFamilyAccess(adminContext, 999), true);
});

test("hasFamilyAccess allows a family inside the User scope", () => {
  assert.equal(hasFamilyAccess(userContext, 5), true);
  assert.equal(hasFamilyAccess(userContext, "6"), true);
});

test("hasFamilyAccess rejects a family outside the User scope", () => {
  assert.equal(hasFamilyAccess(userContext, 999), false);
});

test("hasFamilyAccess rejects invalid family IDs", () => {
  assert.equal(hasFamilyAccess(userContext, 0), false);
  assert.equal(hasFamilyAccess(userContext, -1), false);
  assert.equal(hasFamilyAccess(userContext, "invalid"), false);
});

// ======================================================
// EXTENDED PERSON ACCESS PREDICATE
// ======================================================

test("hasPersonAccess returns false when access context is missing", () => {
  assert.equal(hasPersonAccess(null, 42), false);
});

test("hasPersonAccess grants global Admin access", () => {
  assert.equal(hasPersonAccess(adminContext, 999), true);
});

test("hasPersonAccess allows bloodline and spouse-side extended people", () => {
  assert.equal(hasPersonAccess(userContext, 42), true);
  assert.equal(hasPersonAccess(userContext, 43), true);
  assert.equal(hasPersonAccess(userContext, 45), true);
});

test("hasPersonAccess rejects people outside the extended scope", () => {
  assert.equal(hasPersonAccess(userContext, 999), false);
});

test("hasPersonAccess rejects invalid person IDs", () => {
  assert.equal(hasPersonAccess(userContext, 0), false);
  assert.equal(hasPersonAccess(userContext, -1), false);
  assert.equal(hasPersonAccess(userContext, "invalid"), false);
});

// ======================================================
// BLOODLINE PERSON ACCESS PREDICATE
// ======================================================

test("hasBloodlinePersonAccess returns false when context is missing", () => {
  assert.equal(hasBloodlinePersonAccess(null, 42), false);
});

test("hasBloodlinePersonAccess grants global Admin access", () => {
  assert.equal(hasBloodlinePersonAccess(adminContext, 999), true);
});

test("hasBloodlinePersonAccess allows bloodline members", () => {
  assert.equal(hasBloodlinePersonAccess(userContext, 42), true);
  assert.equal(hasBloodlinePersonAccess(userContext, 44), true);
});

test("hasBloodlinePersonAccess rejects spouse-only people", () => {
  assert.equal(hasPersonAccess(userContext, 43), true);
  assert.equal(hasBloodlinePersonAccess(userContext, 43), false);
});

test("hasBloodlinePersonAccess rejects people outside the bloodline", () => {
  assert.equal(hasBloodlinePersonAccess(userContext, 999), false);
});

test("hasBloodlinePersonAccess rejects invalid person IDs", () => {
  assert.equal(hasBloodlinePersonAccess(userContext, 0), false);
  assert.equal(hasBloodlinePersonAccess(userContext, -1), false);
  assert.equal(hasBloodlinePersonAccess(userContext, "invalid"), false);
});

// ======================================================
// ACCESS CONTEXT: CURRENT ACCOUNT VALIDATION
// ======================================================

test("getFamilyAccessContext rejects an invalid user ID before querying the database", async () => {
  await assert.rejects(
    getFamilyAccessContext(0),
    (error) => error.code === "INVALID_USER_ID"
  );

  assert.equal(accountQueryCount, 0);
});

test("getFamilyAccessContext rejects a missing account", async () => {
  accountScenario = "missing-account";

  await assert.rejects(
    getFamilyAccessContext(7),
    (error) => (
      error.code === "ACCOUNT_NOT_FOUND" &&
      error.statusCode === 401
    )
  );

  assert.equal(accountQueryCount, 1);
});

test("getFamilyAccessContext rejects an unverified account", async () => {
  accountScenario = "unverified-account";

  await assert.rejects(
    getFamilyAccessContext(7),
    (error) => (
      error.code === "ACCOUNT_NOT_VERIFIED" &&
      error.statusCode === 403
    )
  );

  assert.equal(accountQueryCount, 1);
});

test("getFamilyAccessContext rejects an unsupported account role", async () => {
  accountScenario = "invalid-role";

  await assert.rejects(
    getFamilyAccessContext(7),
    (error) => (
      error.code === "INVALID_ACCOUNT_ROLE" &&
      error.statusCode === 403
    )
  );

  assert.equal(accountQueryCount, 1);
});

test("getFamilyAccessContext gives a verified Admin global access", async () => {
  accountScenario = "admin";

  const context = await getFamilyAccessContext(1);

  assert.equal(context.userId, 1);
  assert.equal(context.role, "Admin");
  assert.equal(context.isGlobal, true);

  assert.deepEqual(context.familyIds, []);
  assert.deepEqual(context.bloodlinePersonIds, []);
  assert.deepEqual(context.spousePersonIds, []);
  assert.deepEqual(context.extendedPersonIds, []);

  assert.equal(context.limits, null);
  assert.equal(accountQueryCount, 1);
});
