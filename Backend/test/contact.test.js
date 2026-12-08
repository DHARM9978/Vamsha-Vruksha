"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const path = require("node:path");

const dbPath = require.resolve("../src/config/db");
const dbCalls = [];
let nextMessageId = 9001;
let databaseError = null;

const dbStub = {
  async execute(sql, params = []) {
    dbCalls.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
    if (databaseError) throw databaseError;
    return [{ affectedRows: 1, insertId: nextMessageId++ }, []];
  },
};

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: dbStub,
};

const contactService = require("../src/services/contact.service");
const contactValidator = require("../src/validators/contact.validator");
const contactRoutes = require("../src/routes/contact.routes");
const {
  getMigrationFiles,
  assertSingleStatement,
} = require("../scripts/dbMigrate");

const validBody = (overrides = {}) => ({
  fullName: "Anita Rao",
  email: "anita@example.com",
  familyGothra: "Kashyapa",
  message: "Please help me update a family record.",
  ...overrides,
});

const makeResponse = () => ({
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
});

const runValidator = (body) => {
  const req = { body };
  const res = makeResponse();
  let nextCalled = false;
  contactValidator.validateContactSubmission(req, res, () => {
    nextCalled = true;
  });
  return { req, res, nextCalled };
};

test.beforeEach(() => {
  dbCalls.length = 0;
  nextMessageId = 9001;
  databaseError = null;
});

test("contact validator trims fields, lowercases email and maps an empty optional Gothra to NULL", () => {
  const { req, res, nextCalled } = runValidator({
    fullName: "  Anita Rao  ",
    email: " ANITA@EXAMPLE.COM ",
    familyGothra: "   ",
    message: "  Please contact me about my family record.  ",
  });

  assert.equal(nextCalled, true);
  assert.equal(res.body, null);
  assert.deepEqual(req.body, {
    fullName: "Anita Rao",
    email: "anita@example.com",
    familyGothra: null,
    message: "Please contact me about my family record.",
  });
});

test("contact validator rejects non-object request bodies", () => {
  const { res, nextCalled } = runValidator(["not", "an", "object"]);
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
});

test("contact validator rejects unexpected fields", () => {
  const { res, nextCalled } = runValidator(validBody({ role: "Admin" }));
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /unsupported field/i);
});

test("contact validator rejects invalid email addresses", () => {
  const { res, nextCalled } = runValidator(validBody({ email: "not-an-email" }));
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 400);
});

test("contact validator rejects names and optional Gothra values over their limits", () => {
  assert.equal(runValidator(validBody({ fullName: "A".repeat(101) })).nextCalled, false);
  assert.equal(runValidator(validBody({ familyGothra: "G".repeat(151) })).nextCalled, false);
});

test("contact validator enforces message length from 10 to 5000 characters", () => {
  assert.equal(runValidator(validBody({ message: "short" })).nextCalled, false);
  assert.equal(runValidator(validBody({ message: "M".repeat(5001) })).nextCalled, false);
  assert.equal(runValidator(validBody({ message: "M".repeat(5000) })).nextCalled, true);
});

test("contact service inserts values with placeholders and returns the stored message ID", async () => {
  const result = await contactService.createContactMessage({
    fullName: "Anita Rao",
    email: "anita@example.com",
    familyGothra: "Kashyapa",
    message: "Please help me update a family record.",
  });

  assert.deepEqual(result, { messageId: "9001" });
  assert.equal(dbCalls.length, 1);
  assert.match(dbCalls[0].sql, /^INSERT INTO contact_messages/);
  assert.match(dbCalls[0].sql, /VALUES \(\?, \?, \?, \?\)/);
  assert.deepEqual(dbCalls[0].params, [
    "Anita Rao",
    "anita@example.com",
    "Kashyapa",
    "Please help me update a family record.",
  ]);
});

test("contact service does not convert a database failure into a success result", async () => {
  databaseError = new Error("simulated database failure");

  await assert.rejects(
    contactService.createContactMessage({
      fullName: "Anita Rao",
      email: "anita@example.com",
      familyGothra: null,
      message: "Please help me update a family record.",
    }),
    /simulated database failure/
  );
});

test("public contact API stores the submission and returns HTTP 201 only after the insert succeeds", async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/api/contact", contactRoutes);
  app.use((error, req, res, next) => {
    res.status(500).json({ success: false, message: "Internal server error" });
  });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/contact`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(validBody()),
  });

  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.equal(body.data.messageId, "9001");
  assert.equal(dbCalls.length, 1);
});

test("public contact API rejects invalid input without inserting a row", async (t) => {
  // A new app uses the same module-level limiter; this test runs after one
  // request in the previous test, still well below the configured limit.
  const app = express();
  app.use(express.json());
  app.use("/api/contact", contactRoutes);
  app.use((error, req, res, next) => {
    res.status(500).json({ success: false, message: "Internal server error" });
  });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/contact`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(validBody({ message: "too short" })),
  });

  assert.equal(response.status, 400);
  assert.equal((await response.json()).success, false);
  assert.equal(dbCalls.length, 0);
});

test("public contact API rate-limits repeated submissions without creating rows for blocked requests", async (t) => {
  // Earlier route tests used two attempts from the same loopback address:
  // one valid submission and one invalid submission. Three more are allowed;
  // the next request must receive HTTP 429.
  const app = express();
  app.use(express.json());
  app.use("/api/contact", contactRoutes);
  app.use((error, req, res, next) => {
    res.status(500).json({ success: false, message: "Internal server error" });
  });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const url = `http://127.0.0.1:${address.port}/api/contact`;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validBody()),
    });
    assert.equal(response.status, 201);
  }

  const blockedResponse = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(validBody()),
  });

  assert.equal(blockedResponse.status, 429);
  assert.equal((await blockedResponse.json()).success, false);
  assert.equal(dbCalls.length, 3);
});

test("contact migration is registered with the migration verifier and contains one DDL statement", () => {
  const migrationDirectory = path.resolve(__dirname, "../sql/migrations");
  const migrations = getMigrationFiles(migrationDirectory);
  const migration = migrations.find(
    (item) => item.id === "202612080001_phase5a_contact_messages"
  );

  assert.ok(migration);
  assert.equal(migration.spec.table, "contact_messages");
  assert.equal(migration.spec.precondition.type, "TABLE_ABSENT");
  assert.match(assertSingleStatement(migration.content, migration.file), /^CREATE TABLE contact_messages/i);
  assert.deepEqual(migration.spec.indexes.PRIMARY, ["message_id"]);
});