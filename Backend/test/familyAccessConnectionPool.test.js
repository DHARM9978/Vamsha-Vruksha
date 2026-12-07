"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const dbPath = require.resolve("../src/config/db");
const loggerPath = require.resolve("../src/utils/logger");
const traversalPath = require.resolve("../src/services/familyTreeTraversal.service");

const events = [];
let scenario;
let poolLinkLookupCount;

const existingLink = {
  userId: 7,
  personId: 42,
  linkMethod: "verified_email",
  familyId: 5,
  personEmail: "user@example.com",
};

const db = {
  async execute(sql) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (normalized.includes("FROM user_login")) {
      events.push("pool:account");
      return [[{
        user_id: 7,
        user_email: "user@example.com",
        role: "User",
        is_verified: 1,
      }], []];
    }

    if (normalized.includes("FROM user_person_link_revocation")) {
      events.push("pool:revocation");
      return [[], []];
    }

    if (normalized.includes("FROM person") && normalized.includes("Email IS NOT NULL")) {
      events.push("pool:person-email-match");
      return [[{ Person_Id: 42, Family_Id: 5 }], []];
    }

    if (normalized.includes("FROM user_person_link upl")) {
      poolLinkLookupCount += 1;
      if (poolLinkLookupCount === 1) {
        events.push("pool:initial-link-check");
        return [[], []];
      }
      events.push("pool:existing-link-reload");
      return [[existingLink], []];
    }

    if (normalized.includes("FROM person") && normalized.includes("WHERE Person_Id = ?")) {
      events.push("pool:anchor-person");
      return [[], []];
    }

    throw new Error(`Unexpected pool SQL in test: ${normalized}`);
  },

  async getConnection() {
    events.push("pool:acquire");
    return {
      async beginTransaction() {
        events.push("connection:begin");
      },
      async execute(sql) {
        const normalized = sql.replace(/\s+/g, " ").trim();

        if (normalized.includes("FROM user_login")) {
          events.push("connection:lock-account");
          return [[{
            user_id: 7,
            user_email: "user@example.com",
            role: "User",
            is_verified: 1,
          }], []];
        }

        if (normalized.includes("FROM user_person_link") && normalized.includes("WHERE user_id = ?")) {
          events.push("connection:lock-user-link");
          return [scenario === "existing-link" ? [{ user_id: 7, person_id: 42 }] : [], []];
        }

        if (normalized.includes("FROM person") && normalized.includes("Email IS NOT NULL")) {
          events.push("connection:lock-person");
          return [[{ Person_Id: 42, Family_Id: 5 }], []];
        }

        if (normalized.includes("FROM user_person_link") && normalized.includes("WHERE person_id = ?")) {
          events.push("connection:lock-person-link");
          return [[], []];
        }

        if (normalized.startsWith("INSERT INTO user_person_link")) {
          events.push("connection:insert-link");
          const error = new Error("Duplicate key");
          error.code = "ER_DUP_ENTRY";
          throw error;
        }

        throw new Error(`Unexpected connection SQL in test: ${normalized}`);
      },
      async commit() {
        events.push("connection:commit");
      },
      async rollback() {
        events.push("connection:rollback");
      },
      release() {
        events.push("connection:release");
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
require.cache[loggerPath] = {
  id: loggerPath,
  filename: loggerPath,
  loaded: true,
  exports: { info() {}, warn() {}, error() {} },
};
require.cache[traversalPath] = {
  id: traversalPath,
  filename: traversalPath,
  loaded: true,
  exports: { normalizeRelationship(value) { return value; } },
};

const familyAccessService = require("../src/services/familyAccess.service");

const accountId = 7;

test.beforeEach(() => {
  events.length = 0;
  poolLinkLookupCount = 0;
  scenario = "existing-link";
});

test("releases the transaction connection before reloading a concurrently-created mapping", async () => {
  scenario = "existing-link";

  await assert.rejects(
    familyAccessService.getFamilyAccessContext(accountId),
    (error) => error.code === "LINKED_PERSON_NOT_FOUND"
  );

  const releaseIndex = events.indexOf("connection:release");
  const reloadIndex = events.indexOf("pool:existing-link-reload");

  assert.notEqual(releaseIndex, -1, `transaction connection should be released; events=${events.join(",")}`);
  assert.notEqual(reloadIndex, -1, "existing mapping should be reloaded");
  assert.ok(releaseIndex < reloadIndex, "connection must be released before the pool lookup");
  assert.ok(events.indexOf("connection:commit") < releaseIndex);
});

test("releases the transaction connection before duplicate-key recovery lookup", async () => {
  scenario = "duplicate-key";

  await assert.rejects(
    familyAccessService.getFamilyAccessContext(accountId),
    (error) => error.code === "LINKED_PERSON_NOT_FOUND"
  );

  const rollbackIndex = events.indexOf("connection:rollback");
  const releaseIndex = events.indexOf("connection:release");
  const reloadIndex = events.indexOf("pool:existing-link-reload");

  assert.notEqual(rollbackIndex, -1, "duplicate-key path should roll back");
  assert.notEqual(releaseIndex, -1, "transaction connection should be released");
  assert.notEqual(reloadIndex, -1, "duplicate-key recovery should reload the mapping");
  assert.ok(rollbackIndex < releaseIndex);
  assert.ok(releaseIndex < reloadIndex, "connection must be released before the recovery lookup");
});
