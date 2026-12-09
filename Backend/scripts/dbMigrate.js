"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { MIGRATION_SPECS, LEDGER_SPEC, BASELINE_MIGRATION_IDS } = require("./migrationSchema");

const RUNNER_VERSION = "1.0.0";
const LEDGER_TABLE = "schema_migrations";
const BASELINE_LOCK_NAME = "vamsha_schema_migrations_lock";
const BASELINED = "BASELINED";
const APPLIED = "APPLIED";

function checksum(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function getMigrationFiles(migrationsDirectory) {
  if (!fs.existsSync(migrationsDirectory)) {
    throw new Error(`Migration directory does not exist: ${migrationsDirectory}`);
  }

  const files = fs.readdirSync(migrationsDirectory)
    .filter((name) => name.toLowerCase().endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b, "en"));

  for (const file of files) {
    if (!/^\d{12}_[a-z0-9_]+\.sql$/i.test(file)) {
      throw new Error(`Invalid migration filename: ${file}. Expected YYYYMMDDNNNN_description.sql`);
    }
  }

  return files.map((file) => {
    const migrationId = file.slice(0, -4);
    if (!MIGRATION_SPECS[migrationId]) {
      throw new Error(`No schema verifier is registered for migration ${migrationId}. Add an explicit verifier before using it.`);
    }
    const fullPath = path.join(migrationsDirectory, file);
    const content = fs.readFileSync(fullPath, "utf8");
    assertSingleStatement(content, file);
    return {
      id: migrationId,
      file,
      path: fullPath,
      content,
      checksum: checksum(content),
      spec: MIGRATION_SPECS[migrationId],
    };
  });
}

function stripSqlComments(sql) {
  return String(sql)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*--.*$/gm, "")
    .replace(/^\s*#.*$/gm, "")
    .trim();
}

function assertSingleStatement(sql, fileName = "migration") {
  const normalized = stripSqlComments(sql);
  // These managed migrations are intentionally one DDL statement per file.
  // Semicolons inside quoted strings are not used by the current migration set.
  const statements = normalized.split(";").map((part) => part.trim()).filter(Boolean);
  if (statements.length !== 1) {
    throw new Error(`${fileName} must contain exactly one SQL statement.`);
  }
  if (/\bUSE\s+[a-z0-9_]+/i.test(normalized)) {
    throw new Error(`${fileName} must not select a database. The runner uses DB_NAME from Backend/.env.`);
  }
  return statements[0];
}

function normalizeDefault(value) {
  if (value === null || value === undefined) return null;
  return String(value).replace(/^CURRENT_TIMESTAMP\(\)$/i, "CURRENT_TIMESTAMP").toUpperCase();
}

async function verifyTableSchema(connection, databaseName, spec) {
  const [tableRows] = await connection.query(
    `SELECT ENGINE, TABLE_COLLATION
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [databaseName, spec.table],
  );

  if (!tableRows || tableRows.length !== 1) {
    throw new Error(`Required table ${spec.table} does not exist in database ${databaseName}.`);
  }
  if (String(tableRows[0].ENGINE).toUpperCase() !== "INNODB") {
    throw new Error(`Table ${spec.table} must use InnoDB.`);
  }
  const expectedCollation = String(spec.tableCollation || "utf8mb4_unicode_ci").toLowerCase();
  if (String(tableRows[0].TABLE_COLLATION).toLowerCase() !== expectedCollation) {
    throw new Error(`Table ${spec.table} must use ${expectedCollation} collation.`);
  }

  const [columnRows] = await connection.query(
    `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
      ORDER BY ORDINAL_POSITION`,
    [databaseName, spec.table],
  );

  if (columnRows.length !== spec.columns.length) {
    throw new Error(`Table ${spec.table} has ${columnRows.length} columns; expected ${spec.columns.length}.`);
  }

  const actualColumns = columnRows.map((row) => [
    String(row.COLUMN_NAME).toLowerCase(),
    String(row.COLUMN_TYPE).toLowerCase(),
    String(row.IS_NULLABLE).toUpperCase(),
    normalizeDefault(row.COLUMN_DEFAULT),
    String(row.EXTRA || "").toLowerCase().includes("auto_increment") ? "auto_increment" : "",
  ]);

  for (let index = 0; index < spec.columns.length; index += 1) {
    const expected = spec.columns[index];
    const actual = actualColumns[index];
    const comparableActual = [actual[0], actual[1], actual[2], actual[3], actual[4]];
    const comparableExpected = [expected[0], String(expected[1]).toLowerCase(), expected[2], normalizeDefault(expected[3]), expected[4]];
    if (JSON.stringify(comparableActual) !== JSON.stringify(comparableExpected)) {
      throw new Error(
        `Schema mismatch for ${spec.table}.${expected[0]}: expected ${JSON.stringify(comparableExpected)}, received ${JSON.stringify(comparableActual)}.`,
      );
    }
  }

  const [indexRows] = await connection.query(
    `SELECT INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE
       FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
      ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
    [databaseName, spec.table],
  );

  const actualIndexes = {};
  for (const row of indexRows) {
    const name = String(row.INDEX_NAME);
    if (!actualIndexes[name]) actualIndexes[name] = { columns: [], nonUnique: Number(row.NON_UNIQUE) };
    actualIndexes[name].columns.push(String(row.COLUMN_NAME).toLowerCase());
    if (Number(row.NON_UNIQUE) !== actualIndexes[name].nonUnique) {
      throw new Error(`Index ${name} on ${spec.table} has inconsistent uniqueness metadata.`);
    }
  }

  const actualNames = Object.keys(actualIndexes).sort();
  const expectedNames = Object.keys(spec.indexes).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    throw new Error(`Index names on ${spec.table} do not match the migration definition.`);
  }
  for (const indexName of expectedNames) {
    if (JSON.stringify(actualIndexes[indexName].columns) !== JSON.stringify(spec.indexes[indexName])) {
      throw new Error(`Index ${indexName} on ${spec.table} has unexpected columns or order.`);
    }
    const shouldBeUnique = (spec.uniqueIndexes || []).includes(indexName);
    if ((actualIndexes[indexName].nonUnique === 0) !== shouldBeUnique) {
      throw new Error(`Index ${indexName} on ${spec.table} has unexpected uniqueness.`);
    }
  }


  if (spec.foreignKeys) {
    const [foreignKeyRows] = await connection.query(
      `SELECT kcu.CONSTRAINT_NAME, kcu.COLUMN_NAME,
              kcu.REFERENCED_TABLE_NAME, kcu.REFERENCED_COLUMN_NAME,
              rc.UPDATE_RULE, rc.DELETE_RULE
         FROM information_schema.KEY_COLUMN_USAGE kcu
         JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
           ON rc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA
          AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
        WHERE kcu.TABLE_SCHEMA = ?
          AND kcu.TABLE_NAME = ?
          AND kcu.REFERENCED_TABLE_NAME IS NOT NULL
        ORDER BY kcu.CONSTRAINT_NAME, kcu.ORDINAL_POSITION`,
      [databaseName, spec.table],
    );

    const actualForeignKeys = {};

    for (const row of foreignKeyRows) {
      const name = String(row.CONSTRAINT_NAME);

      if (!actualForeignKeys[name]) {
        actualForeignKeys[name] = {
          columns: [],
          referencedTable: String(row.REFERENCED_TABLE_NAME),
          referencedColumns: [],
          onUpdate: String(row.UPDATE_RULE).toUpperCase(),
          onDelete: String(row.DELETE_RULE).toUpperCase(),
        };
      }

      actualForeignKeys[name].columns.push(
        String(row.COLUMN_NAME).toLowerCase()
      );

      actualForeignKeys[name].referencedColumns.push(
        String(row.REFERENCED_COLUMN_NAME).toLowerCase()
      );
    }

    const actualForeignKeyNames = Object.keys(actualForeignKeys).sort();
    const expectedForeignKeyNames = Object.keys(spec.foreignKeys).sort();

    if (
      JSON.stringify(actualForeignKeyNames) !==
      JSON.stringify(expectedForeignKeyNames)
    ) {
      throw new Error(
        `Foreign key names on ${spec.table} do not match the migration definition.`
      );
    }

    for (const name of expectedForeignKeyNames) {
      const expected = spec.foreignKeys[name];
      const actual = actualForeignKeys[name];

      if (
        JSON.stringify(actual.columns) !==
          JSON.stringify(expected.columns) ||
        actual.referencedTable !== expected.referencedTable ||
        JSON.stringify(actual.referencedColumns) !==
          JSON.stringify(expected.referencedColumns) ||
        actual.onUpdate !== expected.onUpdate ||
        actual.onDelete !== expected.onDelete
      ) {
        throw new Error(
          `Foreign key ${name} on ${spec.table} does not match the migration definition.`
        );
      }
    }
  }


  return true;
}

async function tableExists(connection, databaseName, tableName) {
  const [rows] = await connection.query(
    `SELECT COUNT(*) AS table_count
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [databaseName, tableName],
  );
  return Number(rows?.[0]?.table_count || 0) > 0;
}

async function ensureLedger(connection, databaseName) {
  await connection.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      migration_id VARCHAR(190) NOT NULL,
      checksum CHAR(64) NOT NULL,
      execution_type ENUM('APPLIED','BASELINED') NOT NULL DEFAULT 'APPLIED',
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (migration_id),
      KEY idx_schema_migrations_applied_at (applied_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await verifyTableSchema(connection, databaseName, LEDGER_SPEC);
}

async function readLedger(connection) {
  const [rows] = await connection.query(
    `SELECT migration_id, checksum, execution_type, applied_at
       FROM schema_migrations
      ORDER BY migration_id`,
  );
  return rows;
}

async function acquireLock(connection) {
  const [rows] = await connection.query("SELECT GET_LOCK(?, 30) AS acquired", [BASELINE_LOCK_NAME]);
  if (Number(rows?.[0]?.acquired) !== 1) {
    throw new Error("Could not acquire the database migration lock. Another migration command may be running.");
  }
}

async function releaseLock(connection) {
  try {
    await connection.query("SELECT RELEASE_LOCK(?) AS released", [BASELINE_LOCK_NAME]);
  } catch (_) {
    // Preserve the original migration outcome. Connection close also releases locks.
  }
}

function assertDatabaseConfirmation(databaseName, suppliedName) {
  if (!suppliedName || suppliedName !== databaseName) {
    throw new Error(`Database-changing commands require --confirm-database ${databaseName}. No database changes were made.`);
  }
}

function createStatusRows(migrations, ledgerRows) {
  const ledger = new Map(ledgerRows.map((row) => [row.migration_id, row]));
  return migrations.map((migration) => {
    const recorded = ledger.get(migration.id);
    if (!recorded) return { migration: migration.id, status: "NOT_RECORDED", executionType: "", checksum: "" };
    if (recorded.checksum !== migration.checksum) {
      return { migration: migration.id, status: "CHECKSUM_MISMATCH", executionType: recorded.execution_type, checksum: "mismatch" };
    }
    return { migration: migration.id, status: "RECORDED", executionType: recorded.execution_type, checksum: "ok" };
  });
}

async function runStatus(connection, databaseName, migrations) {
  const exists = await tableExists(connection, databaseName, LEDGER_TABLE);
  if (!exists) {
    console.log(`Migration ledger is not initialized in database '${databaseName}'.`);
    console.log("For an existing database, first run: npm run db:migrate:baseline -- --confirm-database " + databaseName);
    console.log("For an untracked database that needs the managed migrations applied, run db:migrate:up with explicit database confirmation.");
    return;
  }

  await verifyTableSchema(connection, databaseName, LEDGER_SPEC);
  const ledgerRows = await readLedger(connection);
  const statusRows = createStatusRows(migrations, ledgerRows);

  for (const row of statusRows) {
    const migration = migrations.find((item) => item.id === row.migration);
    if (row.status === "RECORDED") {
      await verifyTableSchema(connection, databaseName, migration.spec);
    } else if (row.status === "NOT_RECORDED") {
      const exists = await tableExists(connection, databaseName, migration.spec.table);
      if (exists) {
        try {
          await verifyTableSchema(connection, databaseName, migration.spec);
          row.status = "EXISTING_UNTRACKED (BASELINE REQUIRED)";
        } catch (targetError) {
          const precondition = migration.spec.precondition;
          if (precondition?.type === "SCHEMA" && precondition.spec) {
            try {
              await verifyTableSchema(connection, databaseName, precondition.spec);
              row.status = "PENDING (PRECONDITION VERIFIED)";
              row.checksum = "ready";
            } catch (preconditionError) {
              row.status = "SCHEMA_DRIFT";
              row.checksum = preconditionError.message;
            }
          } else {
            row.status = "SCHEMA_DRIFT";
            row.checksum = targetError.message;
          }
        }
      } else if (migration.spec.precondition?.type === "SCHEMA") {
        row.status = "SCHEMA_DRIFT (PRECONDITION TABLE MISSING)";
      } else {
        row.status = "PENDING";
      }
    }
  }
  console.table(statusRows);

  const known = new Set(migrations.map((item) => item.id));
  const unknown = ledgerRows.filter((row) => !known.has(row.migration_id));
  if (unknown.length) {
    throw new Error(`Ledger contains migration IDs not present in this source tree: ${unknown.map((row) => row.migration_id).join(", ")}`);
  }
}

async function runBaseline(connection, databaseName, migrations, suppliedName) {
  assertDatabaseConfirmation(databaseName, suppliedName);
  await acquireLock(connection);
  try {
    // Only the three original Phase 3E audit-table migrations are adopted by
    // this baseline. Later migrations must be applied or adopted individually.
    const migrationMap = new Map(migrations.map((item) => [item.id, item]));
    const baselineMigrations = BASELINE_MIGRATION_IDS.map((id) => migrationMap.get(id));
    if (baselineMigrations.some((item) => !item)) {
      throw new Error("The source tree is missing one or more Phase 3E baseline migrations.");
    }

    // Verify every Phase 3E audit table that already exists before creating
    // the ledger. Missing tables remain pending and can later be created by `up`.
    // This adoption-only operation never executes SQL migration statements.
    const existingBaselineMigrations = [];
    for (const migration of baselineMigrations) {
      if (await tableExists(connection, databaseName, migration.spec.table)) {
        await verifyTableSchema(connection, databaseName, migration.spec);
        existingBaselineMigrations.push(migration);
      }
    }
    if (existingBaselineMigrations.length === 0) {
      throw new Error("No existing Phase 3E audit tables were found to adopt. Use the migration up command for an uninitialized schema.");
    }

    await ensureLedger(connection, databaseName);
    const ledgerRows = await readLedger(connection);
    const knownIds = new Set(migrations.map((item) => item.id));
    const unknown = ledgerRows.filter((row) => !knownIds.has(row.migration_id));
    if (unknown.length) {
      throw new Error(`Ledger contains unknown migration IDs: ${unknown.map((row) => row.migration_id).join(", ")}`);
    }
    const ledger = new Map(ledgerRows.map((row) => [row.migration_id, row]));

    for (const migration of baselineMigrations) {
      const existing = ledger.get(migration.id);
      if (existing && existing.checksum !== migration.checksum) {
        throw new Error(`Checksum mismatch for already recorded migration ${migration.id}. No history was overwritten.`);
      }
      if (existing && !(await tableExists(connection, databaseName, migration.spec.table))) {
        throw new Error(`Migration ${migration.id} is recorded but table ${migration.spec.table} is missing.`);
      }
    }

    await connection.beginTransaction();
    try {
      for (const migration of existingBaselineMigrations) {
        if (ledger.has(migration.id)) continue;
        await connection.execute(
          `INSERT INTO schema_migrations (migration_id, checksum, execution_type)
           VALUES (?, ?, ?)`,
          [migration.id, migration.checksum, BASELINED],
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    }

    console.log(`Baseline complete for database '${databaseName}'.`);
    console.log("Existing Phase 3E audit tables were schema-verified and recorded as BASELINED.");
    console.log("No application tables or family records were created, altered, or deleted by the baseline operation.");
  } finally {
    await releaseLock(connection);
  }
}


async function runAdopt(connection, databaseName, migrations, migrationId, suppliedName) {
  assertDatabaseConfirmation(databaseName, suppliedName);
  if (!migrationId || typeof migrationId !== "string") {
    throw new Error("The adopt command requires --migration-id <migration_id>.");
  }

  const targetIndex = migrations.findIndex((migration) => migration.id === migrationId);
  if (targetIndex < 0) {
    throw new Error(`Unknown migration ID ${migrationId}. No database changes were made.`);
  }

  await acquireLock(connection);
  try {
    // Adoption changes only the migration ledger. It must never create the
    // ledger implicitly or execute the migration's DDL statement.
    const ledgerExists = await tableExists(connection, databaseName, LEDGER_TABLE);
    if (!ledgerExists) {
      throw new Error("Migration ledger is not initialized. Run the approved existing-database baseline procedure first.");
    }
    await verifyTableSchema(connection, databaseName, LEDGER_SPEC);

    const ledgerRows = await readLedger(connection);
    const knownIds = new Set(migrations.map((item) => item.id));
    const unknown = ledgerRows.filter((row) => !knownIds.has(row.migration_id));
    if (unknown.length) {
      throw new Error(`Ledger contains migration IDs not present in this source tree: ${unknown.map((row) => row.migration_id).join(", ")}`);
    }
    const ledger = new Map(ledgerRows.map((row) => [row.migration_id, row]));

    // Do not adopt a later migration while any earlier source migration is
    // missing, checksum-mismatched, or structurally unverified.
    for (const migration of migrations.slice(0, targetIndex)) {
      const recorded = ledger.get(migration.id);
      if (!recorded) {
        throw new Error(`Cannot adopt ${migrationId}: earlier migration ${migration.id} is not recorded.`);
      }
      if (recorded.checksum !== migration.checksum) {
        throw new Error(`Cannot adopt ${migrationId}: checksum mismatch for earlier migration ${migration.id}.`);
      }
      await verifyTableSchema(connection, databaseName, migration.spec);
    }

    const existingRecord = ledger.get(migrationId);
    const targetMigration = migrations[targetIndex];
    if (existingRecord) {
      if (existingRecord.checksum !== targetMigration.checksum) {
        throw new Error(`Checksum mismatch for recorded migration ${migrationId}. No history was overwritten.`);
      }
      await verifyTableSchema(connection, databaseName, targetMigration.spec);
      console.log(`Already recorded and verified: ${migrationId} (${existingRecord.execution_type}).`);
      return;
    }

    const targetExists = await tableExists(connection, databaseName, targetMigration.spec.table);
    if (!targetExists) {
      throw new Error(`Cannot adopt ${migrationId}: table ${targetMigration.spec.table} does not exist. Use the normal up command after review.`);
    }

    // Exact target verification is mandatory before recording adoption.
    // This detects column, type, nullability, default, index, engine, and
    // collation differences. No CREATE/ALTER/DROP statement is executed.
    await verifyTableSchema(connection, databaseName, targetMigration.spec);

    await connection.beginTransaction();
    try {
      await connection.execute(
        `INSERT INTO schema_migrations (migration_id, checksum, execution_type)
         VALUES (?, ?, ?)`,
        [targetMigration.id, targetMigration.checksum, BASELINED],
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    }

    console.log(`Adopted existing table ${targetMigration.spec.table} and recorded ${migrationId} as ${BASELINED}.`);
    console.log("No application table DDL was executed; only the schema_migrations ledger was updated.");
  } finally {
    await releaseLock(connection);
  }
}

async function runUp(connection, databaseName, migrations, suppliedName) {
  assertDatabaseConfirmation(databaseName, suppliedName);
  await acquireLock(connection);
  try {
    const ledgerAlreadyExists = await tableExists(connection, databaseName, LEDGER_TABLE);
    if (!ledgerAlreadyExists) {
      const existingUntracked = [];
      const migrationMap = new Map(migrations.map((item) => [item.id, item]));
      const baselineMigrations = BASELINE_MIGRATION_IDS.map((id) => migrationMap.get(id)).filter(Boolean);
      for (const migration of baselineMigrations) {
        if (await tableExists(connection, databaseName, migration.spec.table)) {
          // Report the first pre-existing managed table and require explicit adoption.
          await verifyTableSchema(connection, databaseName, migration.spec);
          existingUntracked.push(migration.spec.table);
        }
      }
      if (existingUntracked.length) {
        throw new Error(
          `Existing managed tables are not tracked (${existingUntracked.join(", ")}). Run the explicit baseline command first; no migration ledger was created.`,
        );
      }
    }

    await ensureLedger(connection, databaseName);
    const ledgerRows = await readLedger(connection);
    const knownIds = new Set(migrations.map((item) => item.id));
    const unknown = ledgerRows.filter((row) => !knownIds.has(row.migration_id));
    if (unknown.length) {
      throw new Error(`Ledger contains unknown migration IDs: ${unknown.map((row) => row.migration_id).join(", ")}`);
    }
    const ledger = new Map(ledgerRows.map((row) => [row.migration_id, row]));

    for (const migration of migrations) {
      const existing = ledger.get(migration.id);
      if (existing) {
        if (existing.checksum !== migration.checksum) {
          throw new Error(`Checksum mismatch for recorded migration ${migration.id}. Create a new migration; do not edit an applied migration.`);
        }
        await verifyTableSchema(connection, databaseName, migration.spec);
        console.log(`Already recorded and verified: ${migration.id} (${existing.execution_type}).`);
        continue;
      }

      const exists = await tableExists(connection, databaseName, migration.spec.table);
      const precondition = migration.spec.precondition;
      if (exists) {
        let targetAlreadyPresent = false;
        try {
          await verifyTableSchema(connection, databaseName, migration.spec);
          targetAlreadyPresent = true;
        } catch (_) {
          targetAlreadyPresent = false;
        }

        if (targetAlreadyPresent) {
          throw new Error(`Table ${migration.spec.table} already matches migration ${migration.id} but is not recorded. Use explicit baseline adoption rather than silently recording it.`);
        }
        if (precondition?.type !== "SCHEMA" || !precondition.spec) {
          throw new Error(`Table ${migration.spec.table} exists but matches neither the target schema nor a declared precondition for ${migration.id}.`);
        }
        await verifyTableSchema(connection, databaseName, precondition.spec);
      } else if (precondition?.type !== "TABLE_ABSENT") {
        throw new Error(`Migration ${migration.id} requires a pre-existing table schema, but ${migration.spec.table} is missing.`);
      }

      const statement = assertSingleStatement(migration.content, migration.file);
      await connection.query(statement);
      await verifyTableSchema(connection, databaseName, migration.spec);
      await connection.execute(
        `INSERT INTO schema_migrations (migration_id, checksum, execution_type)
         VALUES (?, ?, ?)`,
        [migration.id, migration.checksum, APPLIED],
      );
      console.log(`Applied and verified: ${migration.id}.`);
    }

    console.log(`Migration run complete for database '${databaseName}'.`);
  } finally {
    await releaseLock(connection);
  }
}

function parseArguments(argv) {
  const [command, ...rest] = argv;
  let confirmDatabase = null;
  let migrationId = null;
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] === "--confirm-database") {
      confirmDatabase = rest[index + 1] || null;
      index += 1;
    } else if (rest[index] === "--migration-id") {
      migrationId = rest[index + 1] || null;
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${rest[index]}`);
    }
  }
  if (!["status", "baseline", "up", "adopt"].includes(command)) {
    throw new Error("Usage: node scripts/dbMigrate.js <status|baseline|up|adopt> [--migration-id MIGRATION_ID] [--confirm-database DB_NAME]");
  }
  if (command === "adopt" && !/^\d{12}_[a-z0-9_]+$/i.test(migrationId || "")) {
    throw new Error("The adopt command requires a valid --migration-id MIGRATION_ID.");
  }
  if (command !== "adopt" && migrationId !== null) {
    throw new Error("--migration-id is only valid with the adopt command.");
  }
  const result = { command, confirmDatabase };
  if (migrationId !== null) result.migrationId = migrationId;
  return result;
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArguments(argv);
  const backendRoot = path.resolve(__dirname, "..");
  require("dotenv").config({ path: path.join(backendRoot, ".env") });

  const databaseName = process.env.DB_NAME;
  const missingConfig = ["DB_HOST", "DB_USER", "DB_NAME"].filter((key) => !process.env[key]);
  if (missingConfig.length) throw new Error(`Missing database configuration: ${missingConfig.join(", ")}.`);
  if (!/^[a-zA-Z0-9_$]+$/.test(databaseName)) throw new Error("DB_NAME contains unsupported characters.");

  const migrationsDirectory = path.join(backendRoot, "sql", "migrations");
  const migrations = getMigrationFiles(migrationsDirectory);
  const mysql = require("mysql2/promise");
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: databaseName,
    connectTimeout: 10000,
    charset: "utf8mb4",
  });

  try {
    const [dbRows] = await connection.query("SELECT DATABASE() AS database_name");
    const connectedDatabase = dbRows?.[0]?.database_name;
    if (connectedDatabase !== databaseName) {
      throw new Error("Connected database does not match DB_NAME. No migration command was run.");
    }

    if (args.command === "status") {
      await runStatus(connection, databaseName, migrations);
    } else if (args.command === "baseline") {
      await runBaseline(connection, databaseName, migrations, args.confirmDatabase);
    } else if (args.command === "up") {
      await runUp(connection, databaseName, migrations, args.confirmDatabase);
    } else if (args.command === "adopt") {
      await runAdopt(connection, databaseName, migrations, args.migrationId, args.confirmDatabase);
    }
  } finally {
    await connection.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    // Avoid printing connection strings, SQL parameters, or environment values.
    const safeMessage = String(error.message || "Migration command failed").replace(/(password|secret|token)\s*[:=]\s*\S+/ig, "$1=[redacted]");
    console.error(`Database migration command failed: ${safeMessage}`);
    if (error.code) console.error(`MySQL/Node error code: ${error.code}`);
    process.exitCode = 1;
  });
}

module.exports = {
  checksum,
  getMigrationFiles,
  assertSingleStatement,
  verifyTableSchema,
  tableExists,
  createStatusRows,
  parseArguments,
  assertDatabaseConfirmation,
  runUp,
  runBaseline,
  runAdopt,
  RUNNER_VERSION,
  LEDGER_TABLE,
  BASELINE_MIGRATION_IDS,
};
