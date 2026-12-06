"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

// Replace the DB pool before loading the service: these tests never connect to MySQL.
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
    if (normalized.startsWith("SELECT") && normalized.includes("FROM family")) return [scenario.familyRows, []];
    if (normalized.startsWith("SELECT") && normalized.includes("FROM person")) return [scenario.personRows, []];
    if (normalized.startsWith("UPDATE family")) return [{ affectedRows: 1 }, []];
    if (normalized.startsWith("INSERT INTO family_head_assignment_audit")) return [{ insertId: 1 }, []];
    throw new Error(`Unexpected SQL in test: ${normalized}`);
  },
  async commit() { calls.push({ type: "commit" }); },
  async rollback() { calls.push({ type: "rollback" }); },
  release() { calls.push({ type: "release" }); },
});

test.beforeEach(() => {
  calls = [];
  scenario = {
    familyRows: [{ Family_Id: 3, Head_Person_Id: 12 }],
    personRows: [{ Person_Id: 18, Family_Id: 3 }],
  };
  const connection = createConnection();
  db.getConnection = async () => connection;
});

const input = (overrides = {}) => ({
  familyId: 3,
  headPersonId: 18,
  actorUserId: 7,
  actorRole: "Admin",
  reason: "Verified family records and approved reassignment",
  ...overrides,
});

test("reassigns a same-family member and writes an audit row in the transaction", async () => {
  const result = await familyService.assignFamilyHead(input());
  assert.deepEqual(result, { familyId: 3, previousHeadPersonId: 12, headPersonId: 18, changed: true });
  const update = calls.find((c) => c.type === "execute" && c.sql.startsWith("UPDATE family"));
  const audit = calls.find((c) => c.type === "execute" && c.sql.startsWith("INSERT INTO family_head_assignment_audit"));
  assert.deepEqual(update.params, [18, 3]);
  assert.deepEqual(audit.params, [3, 12, 18, 7, "Admin", "Verified family records and approved reassignment"]);
  assert.equal(calls.some((c) => c.type === "commit"), true);
  assert.equal(calls.some((c) => c.type === "rollback"), false);
});

test("rejects a person from another family without updating or auditing", async () => {
  scenario.personRows = [];
  await assert.rejects(familyService.assignFamilyHead(input()), (error) => error.statusCode === 404);
  assert.equal(calls.some((c) => c.type === "execute" && c.sql.startsWith("UPDATE family")), false);
  assert.equal(calls.some((c) => c.type === "execute" && c.sql.startsWith("INSERT INTO family_head_assignment_audit")), false);
  assert.equal(calls.some((c) => c.type === "rollback"), true);
});

test("returns not found for a missing family", async () => {
  scenario.familyRows = [];
  await assert.rejects(familyService.assignFamilyHead(input()), (error) => error.statusCode === 404);
  assert.equal(calls.some((c) => c.type === "execute" && c.sql.includes("FROM person")), false);
  assert.equal(calls.some((c) => c.type === "rollback"), true);
});

test("treats assignment of the existing head as an idempotent no-op", async () => {
  scenario.personRows = [{ Person_Id: 12, Family_Id: 3 }];
  const result = await familyService.assignFamilyHead(input({ headPersonId: 12 }));
  assert.equal(result.changed, false);
  assert.equal(calls.some((c) => c.type === "execute" && c.sql.startsWith("UPDATE family")), false);
  assert.equal(calls.some((c) => c.type === "execute" && c.sql.startsWith("INSERT INTO family_head_assignment_audit")), false);
  assert.equal(calls.some((c) => c.type === "commit"), true);
});

test("rejects non-Admin actors before opening a transaction", async () => {
  await assert.rejects(familyService.assignFamilyHead(input({ actorRole: "User" })), (error) => error.statusCode === 403);
  assert.equal(calls.length, 0);
});

test("requires an audit reason before opening a transaction", async () => {
  await assert.rejects(familyService.assignFamilyHead(input({ reason: " " })), (error) => error.statusCode === 400);
  assert.equal(calls.length, 0);
});
