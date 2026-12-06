"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

// Replace the database pool before loading person.service: these tests never
// connect to MySQL and cannot modify live family data.
const dbPath = require.resolve("../src/config/db");
const db = { getConnection: null };
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
const personService = require("../src/services/person.service");

let calls;
let scenario;

const createConnection = () => ({
  async beginTransaction() { calls.push({ type: "begin" }); },
  async execute(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    calls.push({ type: "execute", sql: normalized, params });

    if (normalized.startsWith("SELECT") && normalized.includes("COUNT(*) AS totalMembers")) {
      return [[{ totalMembers: scenario.memberCount }], []];
    }
    if (normalized.startsWith("SELECT") && normalized.includes("FROM person") && !normalized.includes("First_Name")) {
      return [scenario.preliminaryRows, []];
    }
    if (normalized.startsWith("SELECT") && /FROM family\b/.test(normalized)) {
      return [scenario.familyRows, []];
    }
    if (normalized.startsWith("SELECT") && normalized.includes("FROM person") && normalized.includes("First_Name")) {
      return [scenario.personRows, []];
    }
    if (normalized.startsWith("SELECT") && normalized.includes("FROM family_relation")) {
      return [scenario.relationshipRows, []];
    }
    if (normalized.startsWith("SELECT") && normalized.includes("FROM user_person_link")) {
      return [scenario.linkRows, []];
    }
    if (normalized.startsWith("SELECT") && normalized.includes("FROM user_login")) {
      return [scenario.accountRows, []];
    }
    if (normalized.startsWith("INSERT INTO family_relation_audit")) {
      if (scenario.failRelationAudit) throw new Error("simulated relation audit insert failure");
      return [{ insertId: calls.length }, []];
    }
    if (normalized.startsWith("INSERT INTO user_person_link_revocation")) {
      return [{ affectedRows: 1 }, []];
    }
    if (normalized.startsWith("INSERT INTO person_deletion_audit")) {
      if (scenario.failPersonAudit) throw new Error("simulated person audit insert failure");
      return [{ insertId: 101 }, []];
    }
    if (normalized.startsWith("DELETE FROM family_relation")) {
      return [{ affectedRows: scenario.relationshipRows.length }, []];
    }
    if (normalized.startsWith("DELETE FROM user_person_link")) {
      return [{ affectedRows: scenario.linkRows.length }, []];
    }
    if (normalized.startsWith("DELETE FROM person")) {
      return [{ affectedRows: 1 }, []];
    }

    throw new Error(`Unexpected SQL in test: ${normalized}`);
  },
  async commit() { calls.push({ type: "commit" }); },
  async rollback() { calls.push({ type: "rollback" }); },
  release() { calls.push({ type: "release" }); },
});

test.beforeEach(() => {
  calls = [];
  scenario = {
    preliminaryRows: [{ Person_Id: 12, Family_Id: 3 }],
    familyRows: [{ Family_Id: 3, Head_Person_Id: 2 }],
    personRows: [{
      Person_Id: 12,
      Family_Id: 3,
      First_Name: "Test",
      Last_Name: "Member",
      Gender: "Male",
    }],
    memberCount: 4,
    relationshipRows: [
      { Relation_Id: 11, Person_Id: 12, Related_Person_Id: 2, Relation_Type: "Son", Created_At: "2020-01-01T00:00:00.000Z" },
      { Relation_Id: 12, Person_Id: 2, Related_Person_Id: 12, Relation_Type: "Father", Created_At: "2020-01-01T00:00:00.000Z" },
      { Relation_Id: 13, Person_Id: 12, Related_Person_Id: 4, Relation_Type: "Brother", Created_At: "2021-01-01T00:00:00.000Z" },
    ],
    linkRows: [{ user_id: 27, person_id: 12 }],
    accountRows: [{ user_id: 27, role: "User" }],
    failRelationAudit: false,
    failPersonAudit: false,
  };
  const connection = createConnection();
  db.getConnection = async () => connection;
});

const request = (overrides = {}) => ({
  personId: 12,
  input: { reason: "Approved duplicate-record cleanup" },
  actor: { userId: 7, role: "Admin" },
  ...overrides,
});

test("deletes a non-head person with relationship snapshots, revocation, and person audit in one transaction", async () => {
  const { personId, input, actor } = request();
  const result = await personService.deletePerson(personId, input, actor);

  assert.deepEqual(result, {
    personId: 12,
    familyId: 3,
    deletedRelationshipRows: 3,
    deletedRelationshipPairs: 2,
    revokedUserCount: 1,
    message: "Person deleted successfully; relationship, account-revocation, and deletion audit records were committed",
  });

  const relationAudits = calls.filter((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO family_relation_audit"));
  assert.equal(relationAudits.length, 2);
  assert.equal(JSON.parse(relationAudits[0].params[3]).length, 2);
  assert.equal(JSON.parse(relationAudits[1].params[3]).length, 1);
  assert.equal(relationAudits.every((call) => call.params[0] === 11 || call.params[0] === 13), true);

  const revocationIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO user_person_link_revocation"));
  const personAuditIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO person_deletion_audit"));
  const personDeleteIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person"));
  const linkDeleteIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM user_person_link"));
  const relationshipDeleteIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM family_relation"));
  const relationAuditIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO family_relation_audit"));
  assert.ok(revocationIndex >= 0 && revocationIndex < linkDeleteIndex && linkDeleteIndex < personDeleteIndex);
  assert.ok(personAuditIndex >= 0 && personAuditIndex < personDeleteIndex);
  assert.ok(relationAuditIndex >= 0 && relationAuditIndex < relationshipDeleteIndex && relationshipDeleteIndex < personDeleteIndex);
  assert.equal(calls.some((call) => call.type === "commit"), true);
  assert.equal(calls.some((call) => call.type === "rollback"), false);
});

test("blocks deletion of the canonical family head from family.Head_Person_Id", async () => {
  scenario.preliminaryRows = [{ Person_Id: 12, Family_Id: 3 }];
  scenario.familyRows = [{ Family_Id: 3, Head_Person_Id: 12 }];

  await assert.rejects(
    personService.deletePerson(12, { reason: "Approved deletion attempt" }, { userId: 7, role: "Admin" }),
    (error) => error.statusCode === 409 && /assigned family head/i.test(error.message)
  );

  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person")), false);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO person_deletion_audit")), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
});

test("returns not found without attempting cleanup when the person is missing", async () => {
  scenario.preliminaryRows = [];

  await assert.rejects(
    personService.deletePerson(12, { reason: "Approved deletion attempt" }, { userId: 7, role: "Admin" }),
    (error) => error.statusCode === 404
  );
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM")), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
});

test("rejects non-Admin actors before opening a database connection", async () => {
  await assert.rejects(
    personService.deletePerson(12, { reason: "Approved deletion attempt" }, { userId: 27, role: "User" }),
    (error) => error.statusCode === 403
  );
  assert.equal(calls.length, 0);
});

test("requires a meaningful deletion reason before opening a database connection", async () => {
  await assert.rejects(
    personService.deletePerson(12, { reason: "  " }, { userId: 7, role: "Admin" }),
    (error) => error.statusCode === 400
  );
  assert.equal(calls.length, 0);
});

test("blocks deletion when a linked account is missing or is not an ordinary User", async () => {
  scenario.accountRows = [{ user_id: 27, role: "Admin" }];

  await assert.rejects(
    personService.deletePerson(12, { reason: "Approved deletion attempt" }, { userId: 7, role: "Admin" }),
    (error) => error.statusCode === 409 && /linked account/i.test(error.message)
  );
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO user_person_link_revocation")), false);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person")), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
});

test("rolls back all work if relationship audit insertion fails", async () => {
  scenario.failRelationAudit = true;

  await assert.rejects(
    personService.deletePerson(12, { reason: "Approved deletion attempt" }, { userId: 7, role: "Admin" }),
    /simulated relation audit insert failure/
  );
  assert.equal(calls.some((call) => call.type === "commit"), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person")), false);
});

test("blocks deletion of the final member even when the family head is unset", async () => {
  scenario.familyRows = [{ Family_Id: 3, Head_Person_Id: null }];
  scenario.memberCount = 1;

  await assert.rejects(
    personService.deletePerson(12, { reason: "Approved deletion attempt" }, { userId: 7, role: "Admin" }),
    (error) => error.statusCode === 409 && /last person in the family/i.test(error.message)
  );
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person")), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
});

test("rolls back if the person-deletion audit cannot be written", async () => {
  scenario.failPersonAudit = true;

  await assert.rejects(
    personService.deletePerson(12, { reason: "Approved deletion attempt" }, { userId: 7, role: "Admin" }),
    /simulated person audit insert failure/
  );
  assert.equal(calls.some((call) => call.type === "commit"), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person")), false);
});
