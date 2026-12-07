"use strict";

const DEFAULT_GRACE_HOURS = 24;
const MAX_GRACE_HOURS = 24 * 365;
const BATCH_SIZE = 500;

function parseArgs(argv = []) {
  const result = {
    apply: false,
    confirmDatabase: null,
    confirmBackup: null,
    graceHours: DEFAULT_GRACE_HOURS,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === "--apply") {
      result.apply = true;
      continue;
    }

    if (argument === "--dry-run") {
      if (result.apply) {
        throw new Error("Use either --dry-run or --apply, not both.");
      }
      result.apply = false;
      continue;
    }

    if (argument === "--confirm-database") {
      result.confirmDatabase = argv[index + 1] || null;
      index += 1;
      continue;
    }

    if (argument === "--confirm-backup") {
      result.confirmBackup = argv[index + 1] || null;
      index += 1;
      continue;
    }

    if (argument === "--grace-hours") {
      const raw = argv[index + 1];
      const value = Number(raw);
      if (!Number.isSafeInteger(value) || value < 1 || value > MAX_GRACE_HOURS) {
        throw new Error(`--grace-hours must be an integer between 1 and ${MAX_GRACE_HOURS}.`);
      }
      result.graceHours = value;
      index += 1;
      continue;
    }

    throw new Error(`Unknown argument: ${argument}`);
  }

  if (result.apply && !result.confirmDatabase) {
    throw new Error("Applying OTP cleanup requires --confirm-database DB_NAME.");
  }
  if (result.apply && result.confirmBackup !== "verified") {
    throw new Error("Applying OTP cleanup requires --confirm-backup verified after you have confirmed a restorable database backup.");
  }

  return result;
}

function validateDatabaseName(databaseName) {
  if (typeof databaseName !== "string" || !/^[a-zA-Z0-9_$]+$/.test(databaseName)) {
    throw new Error("DB_NAME is missing or contains unsupported characters.");
  }
}

async function assertConnectedDatabase(connection, databaseName) {
  validateDatabaseName(databaseName);
  const [rows] = await connection.query("SELECT DATABASE() AS database_name");
  const connectedDatabase = rows?.[0]?.database_name;
  if (connectedDatabase !== databaseName) {
    throw new Error("Connected database does not match DB_NAME. No cleanup was run.");
  }
}

async function runCleanup({ connection, databaseName, options }) {
  if (!options || !Number.isSafeInteger(options.graceHours) || options.graceHours < 1 || options.graceHours > MAX_GRACE_HOURS) {
    throw new Error("A valid OTP cleanup grace period is required.");
  }

  if (options.apply && options.confirmDatabase !== databaseName) {
    throw new Error(`Database-changing cleanup requires --confirm-database ${databaseName}. No OTP records were deleted.`);
  }
  if (options.apply && options.confirmBackup !== "verified") {
    throw new Error("Database-changing cleanup requires --confirm-backup verified after a restorable backup has been checked. No OTP records were deleted.");
  }

  await assertConnectedDatabase(connection, databaseName);

  // graceHours is a validated integer, so embedding it in this interval
  // expression cannot introduce SQL injection.
  const cutoff = `DATE_SUB(NOW(), INTERVAL ${options.graceHours} HOUR)`;
  const [countRows] = await connection.execute(
    `SELECT COUNT(*) AS eligible_count
       FROM otp_verification
      WHERE expires_at <= ${cutoff}`,
  );
  const eligibleCount = Number(countRows?.[0]?.eligible_count || 0);

  if (!options.apply) {
    return {
      mode: "DRY_RUN",
      eligibleCount,
      deletedCount: 0,
      graceHours: options.graceHours,
    };
  }

  let deletedCount = 0;
  while (true) {
    await connection.beginTransaction();
    try {
      const [deleteResult] = await connection.execute(
        `DELETE FROM otp_verification
          WHERE expires_at <= ${cutoff}
          ORDER BY expires_at ASC, id ASC
          LIMIT ${BATCH_SIZE}`,
      );
      await connection.commit();

      const affectedRows = Number(deleteResult?.affectedRows || 0);
      deletedCount += affectedRows;
      if (affectedRows < BATCH_SIZE) break;
    } catch (error) {
      try {
        await connection.rollback();
      } catch (_) {
        // Preserve the original cleanup error.
      }
      throw error;
    }
  }

  return {
    mode: "APPLIED",
    eligibleCount,
    deletedCount,
    graceHours: options.graceHours,
  };
}

async function main(argv = process.argv.slice(2)) {
  const path = require("node:path");
  require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

  const databaseName = process.env.DB_NAME;
  validateDatabaseName(databaseName);
  const options = parseArgs(argv);

  const db = require("../src/config/db");
  const connection = await db.getConnection();
  try {
    const result = await runCleanup({ connection, databaseName, options });
    if (result.mode === "DRY_RUN") {
      console.log(`OTP cleanup dry run for '${databaseName}': ${result.eligibleCount} record(s) are older than the ${result.graceHours}-hour post-expiry grace period.`);
      console.log(`To apply only after verifying a restorable backup, rerun with --apply --confirm-database ${databaseName} --confirm-backup verified.`);
    } else {
      console.log(`OTP cleanup completed for '${databaseName}': ${result.deletedCount} expired record(s) deleted in batches.`);
    }
  } finally {
    connection.release();
    await db.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`OTP cleanup failed: ${String(error.message || "Unknown error")}`);
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_GRACE_HOURS,
  MAX_GRACE_HOURS,
  BATCH_SIZE,
  parseArgs,
  validateDatabaseName,
  assertConnectedDatabase,
  runCleanup,
};
