"use strict";

const {
  STALE_AFTER_DAYS,
  MANUAL_REVIEW_AFTER_DAYS,
  lifecycleStageFromAgeBucket,
} = require("../src/utils/pendingAccountLifecyclePolicy");

function validateDatabaseName(databaseName) {
  if (typeof databaseName !== "string" || !/^[a-zA-Z0-9_$]+$/.test(databaseName)) {
    throw new Error("DB_NAME is missing or contains unsupported characters.");
  }
}

async function runPendingAccountReport({ connection, databaseName }) {
  validateDatabaseName(databaseName);
  const [dbRows] = await connection.query("SELECT DATABASE() AS database_name");
  if (dbRows?.[0]?.database_name !== databaseName) {
    throw new Error("Connected database does not match DB_NAME. No report was run.");
  }

  const [rows] = await connection.execute(
    `SELECT age_bucket,
            active_link,
            COUNT(*) AS account_count
       FROM (
         SELECT CASE
                  WHEN u.created_at <= NOW() - INTERVAL ${MANUAL_REVIEW_AFTER_DAYS} DAY
                    THEN 'manual_review_90_days_or_more'
                  WHEN u.created_at <= NOW() - INTERVAL ${STALE_AFTER_DAYS} DAY
                    THEN 'stale_30_to_89_days'
                  ELSE 'pending_under_30_days'
                END AS age_bucket,
                CASE WHEN upl.user_id IS NULL THEN 'no' ELSE 'yes' END AS active_link
           FROM user_login AS u
           LEFT JOIN user_person_link AS upl ON upl.user_id = u.user_id
          WHERE u.is_verified = 0
       ) AS pending_accounts
      GROUP BY age_bucket, active_link
      ORDER BY CASE age_bucket
                 WHEN 'pending_under_30_days' THEN 1
                 WHEN 'stale_30_to_89_days' THEN 2
                 ELSE 3
               END,
               active_link`,
  );

  return rows.map((row) => ({
    lifecycleStage: lifecycleStageFromAgeBucket(String(row.age_bucket)),
    ageBucket: String(row.age_bucket),
    activeLink: String(row.active_link),
    accountCount: Number(row.account_count),
  }));
}

async function main() {
  const path = require("node:path");
  require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
  const databaseName = process.env.DB_NAME;
  validateDatabaseName(databaseName);
  const db = require("../src/config/db");
  const connection = await db.getConnection();
  try {
    const rows = await runPendingAccountReport({ connection, databaseName });
    console.log(`Unverified account lifecycle report for '${databaseName}' (aggregate counts only):`);
    if (rows.length === 0) {
      console.log("No unverified accounts were found.");
    } else {
      console.table(rows);
    }
    console.log("Policy: under 30 days = pending; 30-89 days = stale review; 90+ days = manual review.");
    console.log("Verification and OTP resend remain available. No account is disabled or deleted by this report.");
  } finally {
    connection.release();
    await db.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Pending account report failed: ${String(error.message || "Unknown error")}`);
    process.exitCode = 1;
  });
}

module.exports = { validateDatabaseName, runPendingAccountReport };
