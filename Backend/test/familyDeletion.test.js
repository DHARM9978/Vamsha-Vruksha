"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

// Replace the DB pool before loading family.service. These tests never connect
// to MySQL and cannot delete live family data.
const dbPath = require.resolve("../src/config/db");
const db = { getConnection: null };
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
const familyService = require("../src/services/family.service");

let calls;
let scenario;

const createConnection = () => ({
  async beginTransaction() { calls.push({ type: "begin" }); },
  async execute(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    calls.push({ type: "execute", sql: normalized, params });

    if (normalized.startsWith("SELECT") && /FROM family\b/.test(normalized)) {
      return [scenario.familyRows, []];
    }
    if (normalized.startsWith("SELECT") && /FROM person\b/.test(normalized)) {
      return [scenario.personRows, []];
    }
    if (normalized.startsWith("SELECT") && /FROM family_relation\b/.test(normalized)) {
      return [scenario.relationshipRows, []];
    }
    if (normalized.startsWith("SELECT") && /FROM user_person_link\b/.test(normalized)) {
      return [scenario.linkRows, []];
    }
    if (normalized.startsWith("SELECT") && /FROM user_login\b/.test(normalized)) {
      return [scenario.accountRows, []];
    }
    if (normalized.startsWith("INSERT INTO family_deletion_audit")) {
      if (scenario.failFamilyAudit) throw new Error("simulated family audit failure");
      return [{ insertId: 501 }, []];
    }
    if (normalized.startsWith("INSERT INTO family_relation_audit")) {
      if (scenario.failRelationAudit) throw new Error("simulated relation audit failure");
      return [{ insertId: calls.length }, []];
    }
    if (normalized.startsWith("INSERT INTO person_deletion_audit")) {
      if (scenario.failPersonAudit) throw new Error("simulated person audit failure");
      return [{ insertId: calls.length }, []];
    }
    if (normalized.startsWith("INSERT INTO user_person_link_revocation")) {
      return [{ affectedRows: 1 }, []];
    }
    if (normalized.startsWith("DELETE FROM family_relation")) {
      return [{ affectedRows: scenario.deleteRelationshipAffected ?? scenario.relationshipRows.length }, []];
    }
    if (normalized.startsWith("DELETE FROM user_person_link")) {
      return [{ affectedRows: scenario.deleteLinkAffected ?? scenario.linkRows.length }, []];
    }
    if (normalized.startsWith("UPDATE family SET Head_Person_Id = NULL")) {
      return [{ affectedRows: 1 }, []];
    }
    if (normalized.startsWith("DELETE FROM person")) {
      return [{ affectedRows: scenario.deletePersonAffected ?? scenario.personRows.length }, []];
    }
    if (normalized.startsWith("DELETE FROM family")) {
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
    familyRows: [{
      Family_Id: 14,
      Head_Person_Id: 1,
      Reference_Id: "F-14",
      Family_Name: "Test Family",
      Native_Place: "Test Native Place",
      Head_DOB: "1970-01-01",
      Gotra_Id: 3,
    }],
    personRows: [
      { Person_Id: 1, Family_Id: 14, First_Name: "Head", Last_Name: "Member", Gender: "Male" },
      { Person_Id: 2, Family_Id: 14, First_Name: "Second", Last_Name: "Member", Gender: "Female" },
    ],
    relationshipRows: [
      { Relation_Id: 11, Person_Id: 1, Related_Person_Id: 10, Relation_Type: "Husband-Wife", Created_At: "2022-01-01" },
      { Relation_Id: 12, Person_Id: 10, Related_Person_Id: 1, Relation_Type: "Wife-Husband", Created_At: "2022-01-01" },
      { Relation_Id: 13, Person_Id: 1, Related_Person_Id: 2, Relation_Type: "Father", Created_At: "2022-01-02" },
    ],
    linkRows: [{ user_id: 27, person_id: 1 }],
    accountRows: [{ user_id: 27, role: "User" }],
    failFamilyAudit: false,
    failRelationAudit: false,
    failPersonAudit: false,
  };
  const connection = createConnection();
  db.getConnection = async () => connection;
});

const request = (overrides = {}) => ({
  familyId: 14,
  input: { reason: "Approved archival of this family" },
  actor: { userId: 7, role: "Admin" },
  ...overrides,
});

test("deletes a family with snapshots, relation audits, account revocation, and per-person audits in one transaction", async () => {
  const { familyId, input, actor } = request();
  const result = await familyService.deleteFamily(familyId, input, actor);
  assert.deepEqual(result, {
    familyId: 14,
    deletedPersonCount: 2,
    deletedRelationshipRows: 3,
    deletedRelationshipPairs: 2,
    revokedUserCount: 1,
    message: "Family and associated people deleted successfully; relationship, account-revocation, person, and family audit records were committed",
  });

  const familyAudit = calls.find((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO family_deletion_audit"));
  assert.ok(familyAudit);
  assert.equal(JSON.parse(familyAudit.params[1]).headPersonId, 1);
  assert.equal(JSON.parse(familyAudit.params[2]).length, 2);

  const relationAudits = calls.filter((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO family_relation_audit"));
  assert.equal(relationAudits.length, 2);
  assert.equal(JSON.parse(relationAudits[0].params[3]).length, 2);

  const personAudits = calls.filter((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO person_deletion_audit"));
  assert.equal(personAudits.length, 2);
  assert.equal(personAudits[0].params[5], 1);
  assert.equal(personAudits[1].params[5], 0);

  const revocationIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO user_person_link_revocation"));
  const linkDeleteIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM user_person_link"));
  const relationDeleteIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM family_relation"));
  const headClearIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("UPDATE family SET Head_Person_Id = NULL"));
  const personDeleteIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person"));
  const familyDeleteIndex = calls.findIndex((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM family WHERE"));
  assert.ok(revocationIndex >= 0 && revocationIndex < linkDeleteIndex && linkDeleteIndex < personDeleteIndex);
  assert.ok(relationDeleteIndex >= 0 && relationDeleteIndex < personDeleteIndex);
  assert.ok(headClearIndex >= 0 && headClearIndex < personDeleteIndex);
  assert.ok(personDeleteIndex >= 0 && personDeleteIndex < familyDeleteIndex);
  assert.equal(calls.some((call) => call.type === "commit"), true);
  assert.equal(calls.some((call) => call.type === "rollback"), false);
});

test("rejects non-Admin actors before opening a database connection", async () => {
  await assert.rejects(
    familyService.deleteFamily(14, { reason: "Approved archival of this family" }, { userId: 27, role: "User" }),
    (error) => error.statusCode === 403
  );
  assert.equal(calls.length, 0);
});

test("requires a meaningful reason before opening a database connection", async () => {
  await assert.rejects(
    familyService.deleteFamily(14, { reason: "  " }, { userId: 7, role: "Admin" }),
    (error) => error.statusCode === 400
  );
  assert.equal(calls.length, 0);
});

test("returns not found without reading members when family is missing", async () => {
  scenario.familyRows = [];
  await assert.rejects(
    familyService.deleteFamily(14, { reason: "Approved archival of this family" }, { userId: 7, role: "Admin" }),
    (error) => error.statusCode === 404
  );
  assert.equal(calls.some((call) => call.type === "execute" && /FROM person\b/.test(call.sql)), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
});

test("stops when the stored canonical head is not among the family's members", async () => {
  scenario.familyRows[0].Head_Person_Id = 999;
  await assert.rejects(
    familyService.deleteFamily(14, { reason: "Approved archival of this family" }, { userId: 7, role: "Admin" }),
    (error) => error.statusCode === 409 && /assigned family head/i.test(error.message)
  );
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO family_deletion_audit")), false);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person")), false);
});

test("blocks deletion if a linked account is missing or is not an ordinary User", async () => {
  scenario.accountRows = [{ user_id: 27, role: "Admin" }];
  await assert.rejects(
    familyService.deleteFamily(14, { reason: "Approved archival of this family" }, { userId: 7, role: "Admin" }),
    (error) => error.statusCode === 409 && /linked account/i.test(error.message)
  );
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO family_deletion_audit")), false);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("INSERT INTO user_person_link_revocation")), false);
});

test("rolls back when family audit insertion fails", async () => {
  scenario.failFamilyAudit = true;
  await assert.rejects(
    familyService.deleteFamily(14, { reason: "Approved archival of this family" }, { userId: 7, role: "Admin" }),
    /simulated family audit failure/
  );
  assert.equal(calls.some((call) => call.type === "commit"), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person")), false);
});

test("rolls back when relationship audit insertion fails", async () => {
  scenario.failRelationAudit = true;
  await assert.rejects(
    familyService.deleteFamily(14, { reason: "Approved archival of this family" }, { userId: 7, role: "Admin" }),
    /simulated relation audit failure/
  );
  assert.equal(calls.some((call) => call.type === "commit"), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person")), false);
});

test("rolls back when an individual person audit insertion fails", async () => {
  scenario.failPersonAudit = true;
  await assert.rejects(
    familyService.deleteFamily(14, { reason: "Approved archival of this family" }, { userId: 7, role: "Admin" }),
    /simulated person audit failure/
  );
  assert.equal(calls.some((call) => call.type === "commit"), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM person")), false);
});

test("rolls back if locked family members changed before deletion", async () => {
  scenario.deletePersonAffected = 1;
  await assert.rejects(
    familyService.deleteFamily(14, { reason: "Approved archival of this family" }, { userId: 7, role: "Admin" }),
    (error) => error.statusCode === 409 && /Family members changed/i.test(error.message)
  );
  assert.equal(calls.some((call) => call.type === "commit"), false);
  assert.equal(calls.some((call) => call.type === "rollback"), true);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM family WHERE")), false);
});

test("supports deletion of an empty family only when its canonical head is unset", async () => {
  scenario.familyRows[0].Head_Person_Id = null;
  scenario.personRows = [];
  scenario.relationshipRows = [];
  scenario.linkRows = [];
  scenario.accountRows = [];
  const result = await familyService.deleteFamily(14, { reason: "Approved archival of this family" }, { userId: 7, role: "Admin" });
  assert.equal(result.deletedPersonCount, 0);
  assert.equal(result.deletedRelationshipRows, 0);
  assert.equal(result.revokedUserCount, 0);
  assert.equal(calls.some((call) => call.type === "execute" && call.sql.startsWith("DELETE FROM family WHERE")), true);
  assert.equal(calls.some((call) => call.type === "commit"), true);
});
