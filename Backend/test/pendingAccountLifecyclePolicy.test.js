"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  STALE_AFTER_DAYS,
  MANUAL_REVIEW_AFTER_DAYS,
  LIFECYCLE_STAGE,
  classifyPendingAccountAge,
} = require("../src/utils/pendingAccountLifecyclePolicy");
const { runPendingAccountReport } = require("../scripts/reportPendingAccounts");

function makeConnection(rows, databaseName = "vamsha_vruksha") {
  const calls = [];
  return {
    calls,
    async query(sql) {
      calls.push({ type: "query", sql });
      return [[{ database_name: databaseName }], []];
    },
    async execute(sql) {
      calls.push({ type: "execute", sql });
      return [rows, []];
    },
  };
}

test("pending-account policy uses explicit 30-day and 90-day thresholds", () => {
  assert.equal(STALE_AFTER_DAYS, 30);
  assert.equal(MANUAL_REVIEW_AFTER_DAYS, 90);
  assert.equal(classifyPendingAccountAge(0), LIFECYCLE_STAGE.PENDING_VERIFICATION);
  assert.equal(classifyPendingAccountAge(29), LIFECYCLE_STAGE.PENDING_VERIFICATION);
  assert.equal(classifyPendingAccountAge(30), LIFECYCLE_STAGE.STALE_REVIEW);
  assert.equal(classifyPendingAccountAge(89), LIFECYCLE_STAGE.STALE_REVIEW);
  assert.equal(classifyPendingAccountAge(90), LIFECYCLE_STAGE.MANUAL_REVIEW_REQUIRED);
  assert.equal(classifyPendingAccountAge(365), LIFECYCLE_STAGE.MANUAL_REVIEW_REQUIRED);
});

test("pending-account age classifier rejects invalid input", () => {
  assert.throws(() => classifyPendingAccountAge(-1), /non-negative integer/);
  assert.throws(() => classifyPendingAccountAge(1.5), /non-negative integer/);
  assert.throws(() => classifyPendingAccountAge("30"), /non-negative integer/);
});

test("aggregate report maps age buckets to lifecycle stages without identity fields", async () => {
  const rows = [
    { age_bucket: "pending_under_30_days", active_link: "no", account_count: 3 },
    { age_bucket: "manual_review_90_days_or_more", active_link: "no", account_count: 1 },
  ];
  const connection = makeConnection(rows);
  const result = await runPendingAccountReport({ connection, databaseName: "vamsha_vruksha" });

  assert.deepEqual(result, [
    {
      lifecycleStage: LIFECYCLE_STAGE.PENDING_VERIFICATION,
      ageBucket: "pending_under_30_days",
      activeLink: "no",
      accountCount: 3,
    },
    {
      lifecycleStage: LIFECYCLE_STAGE.MANUAL_REVIEW_REQUIRED,
      ageBucket: "manual_review_90_days_or_more",
      activeLink: "no",
      accountCount: 1,
    },
  ]);
  assert.equal(Object.hasOwn(result[0], "user_id"), false);
  assert.equal(Object.hasOwn(result[0], "email"), false);
  assert.match(connection.calls[1].sql, /INTERVAL 90 DAY/);
  assert.match(connection.calls[1].sql, /INTERVAL 30 DAY/);
});

test("aggregate report refuses to query a database other than DB_NAME", async () => {
  const connection = makeConnection([], "other_database");
  await assert.rejects(
    runPendingAccountReport({ connection, databaseName: "vamsha_vruksha" }),
    /Connected database does not match DB_NAME/,
  );
  assert.equal(connection.calls.filter((call) => call.type === "execute").length, 0);
});

test("aggregate report returns an empty result for no pending accounts", async () => {
  const connection = makeConnection([]);
  const result = await runPendingAccountReport({ connection, databaseName: "vamsha_vruksha" });
  assert.deepEqual(result, []);
});
