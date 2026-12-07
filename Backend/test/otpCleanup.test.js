"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseArgs, runCleanup, DEFAULT_GRACE_HOURS } = require("../scripts/cleanupExpiredOtps");
const { runPendingAccountReport } = require("../scripts/reportPendingAccounts");

function fakeConnection({ eligibleCount = 0, databaseName = "vamsha_vruksha", deleteBatches = [] } = {}) {
  const calls = [];
  return {
    calls,
    batches: [...deleteBatches],
    async query(sql) {
      calls.push({ type: "query", sql });
      return [[{ database_name: databaseName }]];
    },
    async execute(sql) {
      calls.push({ type: "execute", sql });
      if (String(sql).includes("COUNT(*)")) return [[{ eligible_count: eligibleCount }]];
      const affectedRows = this.batches.length ? this.batches.shift() : 0;
      return [{ affectedRows }];
    },
    async beginTransaction() { calls.push({ type: "begin" }); },
    async commit() { calls.push({ type: "commit" }); },
    async rollback() { calls.push({ type: "rollback" }); },
  };
}

test("OTP cleanup and pending-account report", async (t) => {
  await t.test("cleanup defaults to dry-run with a 24-hour grace period", () => {
    const args = parseArgs([]);
    assert.equal(args.apply, false);
    assert.equal(args.graceHours, DEFAULT_GRACE_HOURS);
  });

  await t.test("cleanup rejects apply without explicit database confirmation", () => {
    assert.throws(() => parseArgs(["--apply"]), /requires --confirm-database/);
  });

  await t.test("cleanup requires explicit restorable-backup confirmation before apply", () => {
    assert.throws(
      () => parseArgs(["--apply", "--confirm-database", "vamsha_vruksha"]),
      /requires --confirm-backup verified/,
    );
  });

  await t.test("cleanup validates grace-period bounds", () => {
    assert.throws(() => parseArgs(["--grace-hours", "0"]), /integer between/);
    assert.throws(() => parseArgs(["--grace-hours", "abc"]), /integer between/);
  });

  await t.test("dry-run reports eligible count and issues no DELETE", async () => {
    const connection = fakeConnection({ eligibleCount: 4 });
    const result = await runCleanup({
      connection,
      databaseName: "vamsha_vruksha",
      options: parseArgs(["--dry-run"]),
    });
    assert.deepEqual(result, { mode: "DRY_RUN", eligibleCount: 4, deletedCount: 0, graceHours: 24 });
    assert.equal(connection.calls.some((call) => /DELETE FROM otp_verification/i.test(call.sql || "")), false);
    assert.equal(connection.calls.some((call) => call.type === "begin"), false);
  });

  await t.test("apply refuses a mismatched confirmation before issuing SQL", async () => {
    const connection = fakeConnection({ eligibleCount: 4 });
    await assert.rejects(
      runCleanup({
        connection,
        databaseName: "vamsha_vruksha",
        options: parseArgs(["--apply", "--confirm-database", "other_database", "--confirm-backup", "verified"]),
      }),
      /requires --confirm-database vamsha_vruksha/,
    );
    assert.equal(connection.calls.length, 0);
  });

  await t.test("apply deletes eligible rows in committed batches", async () => {
    const connection = fakeConnection({ eligibleCount: 501, deleteBatches: [500, 1] });
    const result = await runCleanup({
      connection,
      databaseName: "vamsha_vruksha",
      options: parseArgs(["--apply", "--confirm-database", "vamsha_vruksha", "--confirm-backup", "verified"]),
    });
    assert.equal(result.mode, "APPLIED");
    assert.equal(result.eligibleCount, 501);
    assert.equal(result.deletedCount, 501);
    assert.equal(connection.calls.filter((call) => call.type === "begin").length, 2);
    assert.equal(connection.calls.filter((call) => call.type === "commit").length, 2);
  });

  await t.test("cleanup rejects a connected database different from DB_NAME", async () => {
    const connection = fakeConnection({ databaseName: "other_database" });
    await assert.rejects(
      runCleanup({
        connection,
        databaseName: "vamsha_vruksha",
        options: parseArgs([]),
      }),
      /does not match DB_NAME/,
    );
  });

  await t.test("pending-account report returns aggregate counts without identity fields", async () => {
    const connection = {
      async query() { return [[{ database_name: "vamsha_vruksha" }]]; },
      async execute(sql) {
        assert.match(sql, /WHERE u\.is_verified = 0/);
        return [[
          { age_bucket: "pending_under_30_days", active_link: "no", account_count: 3 },
          { age_bucket: "manual_review_90_days_or_more", active_link: "no", account_count: 1 },
        ]];
      },
    };
    const rows = await runPendingAccountReport({ connection, databaseName: "vamsha_vruksha" });
    assert.equal(rows.length, 2);
    assert.equal(rows.reduce((sum, row) => sum + row.accountCount, 0), 4);
    assert.equal("email" in rows[0], false);
    assert.equal("userId" in rows[0], false);
  });
});
