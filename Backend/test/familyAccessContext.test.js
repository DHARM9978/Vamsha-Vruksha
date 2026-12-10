
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const dbCalls = [];
let scenario = "valid-user";

let autoLinkConnectionCalls = [];
let autoLinkInsertRows = [];

const account = {
  user_id: 7,
  user_email: "user@example.com",
  role: "User",
  is_verified: 1,
};

const existingLink = {
  userId: 7,
  personId: 42,
  linkMethod: "admin_manual",
  familyId: 5,
  personEmail: "different@example.com",
};

const relationshipsFor42 = [
  {
    Relation_Id: 1,
    Person_Id: 42,
    Related_Person_Id: 44,
    Relation_Type: "Father",
    sourceFamilyId: 5,
    targetFamilyId: 5,
  },
  {
    Relation_Id: 2,
    Person_Id: 42,
    Related_Person_Id: 43,
    Relation_Type: "Husband-Wife",
    sourceFamilyId: 5,
    targetFamilyId: 6,
  },
];

const relationshipsFor44 = [
  relationshipsFor42[0],
  {
    Relation_Id: 3,
    Person_Id: 44,
    Related_Person_Id: 99,
    Relation_Type: "Father",
    sourceFamilyId: 5,
    targetFamilyId: 7,
  },
];

const allRelationships = [
  ...relationshipsFor42,
  relationshipsFor44[1],
];

// ======================================================
// MOCK TRANSACTION CONNECTION FOR VERIFIED EMAIL LINKING
// ======================================================

const autoLinkConnection = {
  async beginTransaction() {
    autoLinkConnectionCalls.push("beginTransaction");
  },

  async execute(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    autoLinkConnectionCalls.push({
      type: "execute",
      sql: normalized,
      params,
    });

    if (normalized.includes("FROM user_login")) {
      return [[
        {
          user_id: 7,
          user_email: "user@example.com",
          role: "User",
          is_verified: 1,
        },
      ], []];
    }

    if (normalized.includes("FROM user_person_link")) {
      return [[], []];
    }

    if (normalized.includes("FROM person")) {
      return [[
        {
          Person_Id: 42,
          Family_Id: 5,
        },
      ], []];
    }

    if (normalized.includes("INSERT INTO user_person_link")) {
      autoLinkInsertRows.push({
        sql: normalized,
        params,
      });

      return [{ affectedRows: 1 }, []];
    }

    throw new Error(
      `Unexpected transaction SQL: ${normalized}`
    );
  },

  async commit() {
    autoLinkConnectionCalls.push("commit");
  },

  async rollback() {
    autoLinkConnectionCalls.push("rollback");
  },

  release() {
    autoLinkConnectionCalls.push("release");
  },
};

// ======================================================
// MOCK DATABASE
// ======================================================

const dbMock = {
  async getConnection() {
    autoLinkConnectionCalls.push("getConnection");
    return autoLinkConnection;
  },

  async execute(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    dbCalls.push({
      sql: normalized,
      params,
    });

    if (normalized.includes("FROM user_login")) {
      return [[account], []];
    }

    if (normalized.includes("FROM user_person_link upl")) {
      if (
        scenario === "revoked" ||
        scenario === "auto-link" ||
        scenario === "ambiguous-email" ||
        scenario === "unassigned-person"
      ) {
        return [[], []];
      }

      if (scenario === "stale-link") {
        return [[
          {
            ...existingLink,
            linkMethod: "verified_email",
            personEmail: "old@example.com",
          },
        ], []];
      }

      return [[existingLink], []];
    }

    if (
      normalized.includes("FROM user_person_link_revocation")
    ) {
      return scenario === "revoked"
        ? [[{ user_id: 7 }], []]
        : [[], []];
    }

    // Verified-email lookup for automatic linking.
    if (
      normalized.includes("FROM person") &&
      normalized.includes("Email IS NOT NULL")
    ) {
      if (scenario === "ambiguous-email") {
        return [[
          {
            Person_Id: 42,
            Family_Id: 5,
          },
          {
            Person_Id: 43,
            Family_Id: 5,
          },
        ], []];
      }

      if (scenario === "unassigned-person") {
        return [[
          {
            Person_Id: 42,
            Family_Id: null,
          },
        ], []];
      }

      return [[
        {
          Person_Id: 42,
          Family_Id: 5,
        },
      ], []];
    }

    if (
      normalized.includes("FROM person") &&
      normalized.includes("WHERE Person_Id = ?")
    ) {
      return [[
        {
          Person_Id: 42,
          Family_Id: 5,
        },
      ], []];
    }

    if (normalized.includes("FROM family_relation fr")) {
      const requestedIds = params.slice(
        0,
        Math.floor((params.length - 1) / 2)
      );

      if (
        requestedIds.length === 1 &&
        requestedIds[0] === 42
      ) {
        return [relationshipsFor42, []];
      }

      if (
        requestedIds.length === 1 &&
        requestedIds[0] === 44
      ) {
        return [relationshipsFor44, []];
      }

      return [allRelationships, []];
    }

    if (
      normalized.includes("FROM person") &&
      normalized.includes("Person_Id IN")
    ) {
      return [[
        { Person_Id: 42, Family_Id: 5 },
        { Person_Id: 44, Family_Id: 5 },
        { Person_Id: 43, Family_Id: 6 },
      ], []];
    }

    if (
      normalized.includes("FROM person") &&
      normalized.includes("Family_Id IN")
    ) {
      return [[
        { Person_Id: 42 },
        { Person_Id: 43 },
        { Person_Id: 44 },
        { Person_Id: 45 },
        { Person_Id: 46 },
      ], []];
    }

    throw new Error(
      `Unexpected SQL in test: ${normalized}`
    );
  },
};

// ======================================================
// MOCK DEPENDENCIES BEFORE LOADING SERVICE
// ======================================================

const dbPath = require.resolve("../src/config/db");
const loggerPath = require.resolve("../src/utils/logger");
const traversalPath = require.resolve(
  "../src/services/familyTreeTraversal.service"
);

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

require.cache[traversalPath] = {
  id: traversalPath,
  filename: traversalPath,
  loaded: true,
  exports: {
    normalizeRelationship(relation) {
      const type = String(relation.Relation_Type || "");

      return {
        kind:
          type === "Husband-Wife" ||
          type === "Wife-Husband"
            ? "marriage"
            : "parent_child",
        sourceId: Number(relation.Person_Id),
        targetId: Number(relation.Related_Person_Id),
      };
    },
  },
};

const {
  getFamilyAccessContext,
} = require("../src/services/familyAccess.service");

// ======================================================
// TEST SETUP
// ======================================================

test.beforeEach(() => {
  scenario = "valid-user";
  dbCalls.length = 0;
  autoLinkConnectionCalls.length = 0;
  autoLinkInsertRows.length = 0;
});

// ======================================================
// TEST 1: ORDINARY USER ACCESS CONTEXT
// ======================================================

test("builds separate bloodline, spouse and extended family scopes", async () => {
  const context = await getFamilyAccessContext(7);

  assert.equal(context.userId, 7);
  assert.equal(context.role, "User");
  assert.equal(context.isGlobal, false);
  assert.equal(context.anchorPersonId, 42);
  assert.equal(context.linkMethod, "admin_manual");

  assert.deepEqual(context.bloodlinePersonIds, [42, 44]);
  assert.deepEqual(context.spousePersonIds, [43]);

  assert.deepEqual(context.bloodlineFamilyIds, [5]);
  assert.deepEqual(context.spouseFamilyIds, [6]);
  assert.deepEqual(context.familyIds, [5, 6]);

  assert.deepEqual(
    context.extendedPersonIds,
    [42, 43, 44, 45, 46]
  );

  // A cross-family bloodline relationship must not expand
  // the caller's bloodline to person 99.
  assert.equal(
    context.bloodlinePersonIds.includes(99),
    false
  );

  assert.equal(context.limits.actualBloodlinePeople, 2);
  assert.equal(context.limits.actualSpousePeople, 1);
  assert.equal(context.limits.actualExtendedPeople, 5);
});

// ======================================================
// TEST 2: STALE VERIFIED-EMAIL LINK
// ======================================================

test("rejects an existing verified-email link when the email no longer matches", async () => {
  scenario = "stale-link";

  await assert.rejects(
    getFamilyAccessContext(7),
    (error) => (
      error.code === "FAMILY_PERSON_LINK_STALE" &&
      error.statusCode === 409
    )
  );

  const relationshipQueries = dbCalls.filter(
    (call) => call.sql.includes("FROM family_relation fr")
  );

  assert.equal(relationshipQueries.length, 0);
});

// ======================================================
// TEST 3: REVOKED FAMILY ACCESS
// ======================================================

test("does not automatically relink a user whose family access was revoked", async () => {
  scenario = "revoked";

  await assert.rejects(
    getFamilyAccessContext(7),
    (error) => (
      error.code === "FAMILY_ACCESS_REVOKED" &&
      error.statusCode === 403
    )
  );

  const emailAutoLinkQueries = dbCalls.filter(
    (call) =>
      call.sql.includes("FROM person") &&
      call.sql.includes("Email IS NOT NULL")
  );

  assert.equal(emailAutoLinkQueries.length, 0);
});

// ======================================================
// TEST 4: VERIFIED-EMAIL AUTOMATIC LINKING
// ======================================================

test("automatically links a verified User to exactly one eligible person matching their email", async () => {
  scenario = "auto-link";

  const context = await getFamilyAccessContext(7);

  assert.equal(context.userId, 7);
  assert.equal(context.role, "User");
  assert.equal(context.isGlobal, false);
  assert.equal(context.anchorPersonId, 42);
  assert.equal(context.linkMethod, "verified_email");

  assert.equal(autoLinkInsertRows.length, 1);

  assert.deepEqual(
    autoLinkInsertRows[0].params,
    [7, 42]
  );

  assert.match(
    autoLinkInsertRows[0].sql,
    /VALUES\s*\(\?,\s*\?,\s*NULL,\s*'verified_email'\)/i
  );

  assert.deepEqual(
    autoLinkConnectionCalls.filter(
      (call) => typeof call === "string"
    ),
    [
      "getConnection",
      "beginTransaction",
      "commit",
      "release",
    ]
  );

  assert.equal(
    autoLinkConnectionCalls.includes("rollback"),
    false
  );

  const emailLookup = dbCalls.find(
    (call) =>
      call.sql.includes("FROM person") &&
      call.sql.includes("Email IS NOT NULL")
  );

  assert.ok(emailLookup);
  assert.deepEqual(emailLookup.params, ["user@example.com"]);
});

// ======================================================
// TEST 5: AMBIGUOUS VERIFIED-EMAIL MATCH
// ======================================================

test("rejects automatic linking when the email matches multiple family members", async () => {
  scenario = "ambiguous-email";

  await assert.rejects(
    getFamilyAccessContext(7),
    (error) => (
      error.code === "FAMILY_PERSON_LINK_AMBIGUOUS" &&
      error.statusCode === 409
    )
  );

  // Reject ambiguity before opening a transaction.
  assert.equal(
    autoLinkConnectionCalls.includes("getConnection"),
    false
  );

  assert.equal(autoLinkConnectionCalls.length, 0);

  // No automatic person mapping may be inserted.
  assert.equal(autoLinkInsertRows.length, 0);

  const emailLookup = dbCalls.find(
    (call) =>
      call.sql.includes("FROM person") &&
      call.sql.includes("Email IS NOT NULL")
  );

  assert.ok(emailLookup);
  assert.deepEqual(emailLookup.params, ["user@example.com"]);
});

// ======================================================
// TEST 6: PERSON NOT ASSIGNED TO A FAMILY
// ======================================================

test("rejects automatic linking when the matching person is not assigned to a family", async () => {
  scenario = "unassigned-person";

  await assert.rejects(
    getFamilyAccessContext(7),
    (error) => (
      error.code === "PERSON_NOT_ASSIGNED_TO_FAMILY" &&
      error.statusCode === 403
    )
  );

  // Reject before opening a transaction.
  assert.equal(
    autoLinkConnectionCalls.includes("getConnection"),
    false
  );

  assert.equal(autoLinkConnectionCalls.length, 0);

  // No automatic person mapping may be inserted.
  assert.equal(autoLinkInsertRows.length, 0);

  const emailLookup = dbCalls.find(
    (call) =>
      call.sql.includes("FROM person") &&
      call.sql.includes("Email IS NOT NULL")
  );

  assert.ok(emailLookup);
  assert.deepEqual(emailLookup.params, ["user@example.com"]);
});
