"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  getMigrationFiles,
  runAdopt,
  parseArguments,
} = require("../scripts/dbMigrate");
const { MIGRATION_SPECS, LEDGER_SPEC } = require("../scripts/migrationSchema");

const MIGRATIONS_DIRECTORY = path.resolve(__dirname, "../sql/migrations");
const TARGET_ID = "202612080001_phase5a_contact_messages";
const DATABASE = "vamsha_vruksha";

function createAdoptionFixture(options = {}) {
  const migrations = getMigrationFiles(MIGRATIONS_DIRECTORY);
  const targetIndex = migrations.findIndex((item) => item.id === TARGET_ID);
  assert.notEqual(targetIndex, -1, "contact migration must be discovered by the fixture");

  const preceding = migrations.slice(0, targetIndex);
  const target = migrations[targetIndex];
  const presentTables = new Set([
    "schema_migrations",
    ...preceding.map((item) => item.spec.table),
    ...(options.targetTablePresent === false ? [] : [target.spec.table]),
  ]);
  const specsByTable = new Map([
    ...Object.values(MIGRATION_SPECS).map((spec) => [spec.table, spec]),
    [LEDGER_SPEC.table, LEDGER_SPEC],
  ]);
  const ledgerRows = preceding
    .filter((item) => !options.missingPriorMigration || item.id !== options.missingPriorMigration)
    .map((item) => ({
      migration_id: item.id,
      checksum: options.badPriorChecksum === item.id ? "f".repeat(64) : item.checksum,
      execution_type: "APPLIED",
      applied_at: "2026-12-08 10:00:00",
    }));
  if (options.targetAlreadyRecorded) {
    ledgerRows.push({
      migration_id: target.id,
      checksum: options.targetChecksum || target.checksum,
      execution_type: "BASELINED",
      applied_at: "2026-12-08 10:00:00",
    });
  }

  const calls = [];
  const insertedRows = [];
  const transaction = [];
  const connection = {
    async query(sql, params = []) {
      calls.push({ type: "query", sql, params });
      if (sql.includes("GET_LOCK")) return [[{ acquired: 1 }], []];
      if (sql.includes("RELEASE_LOCK")) return [[{ released: 1 }], []];
      if (sql.includes("information_schema.TABLES")) {
        const tableName = params[1];
        if (/SELECT COUNT\(\*\)/i.test(sql)) {
          return [[{ table_count: presentTables.has(tableName) ? 1 : 0 }], []];
        }
        const spec = specsByTable.get(tableName);
        return [[{ ENGINE: "InnoDB", TABLE_COLLATION: spec?.tableCollation || "utf8mb4_unicode_ci" }], []];
      }
      if (sql.includes("information_schema.COLUMNS")) {
        const spec = specsByTable.get(params[1]);
        if (!spec) throw new Error(`No schema fixture for table ${params[1]}`);
        return [spec.columns.map(([name, type, nullable, defaultValue, extra]) => ({
          COLUMN_NAME: name,
          COLUMN_TYPE: type,
          IS_NULLABLE: nullable,
          COLUMN_DEFAULT: defaultValue,
          EXTRA: extra,
        })), []];
      }
      if (sql.includes("information_schema.STATISTICS")) {
        const spec = specsByTable.get(params[1]);
        if (!spec) throw new Error(`No index fixture for table ${params[1]}`);
        return [Object.entries(spec.indexes).flatMap(([name, columns]) =>
          columns.map((column, index) => ({
            INDEX_NAME: name,
            SEQ_IN_INDEX: index + 1,
            COLUMN_NAME: column,
            NON_UNIQUE: (spec.uniqueIndexes || []).includes(name) ? 0 : 1,
          }))), []];
      }
      if (sql.includes("SELECT migration_id, checksum, execution_type")) {
        return [ledgerRows, []];
      }
      throw new Error(`Unexpected query in adoption fixture: ${sql}`);
    },
    async execute(sql, params = []) {
      calls.push({ type: "execute", sql, params });
      insertedRows.push(params);
      return [{ affectedRows: 1 }, []];
    },
    async beginTransaction() { transaction.push("begin"); },
    async commit() { transaction.push("commit"); },
    async rollback() { transaction.push("rollback"); },
  };

  return { migrations, target, connection, calls, insertedRows, transaction, ledgerRows, presentTables };
}

test("adopt argument requires an explicit migration ID and database confirmation", () => {
  assert.deepEqual(
    parseArguments(["adopt", "--migration-id", TARGET_ID, "--confirm-database", DATABASE]),
    { command: "adopt", confirmDatabase: DATABASE, migrationId: TARGET_ID },
  );
  assert.throws(() => parseArguments(["adopt", "--confirm-database", DATABASE]), /requires a valid --migration-id/);
  assert.throws(() => parseArguments(["adopt", "--migration-id", "contact", "--confirm-database", DATABASE]), /requires a valid --migration-id/);
  assert.throws(() => parseArguments(["status", "--migration-id", TARGET_ID]), /only valid with the adopt command/);
});

test("adopts only an existing exactly verified Contact table and inserts a BASELINED ledger row", async () => {
  const fixture = createAdoptionFixture();

  await runAdopt(
    fixture.connection,
    DATABASE,
    fixture.migrations,
    TARGET_ID,
    DATABASE,
  );

  assert.equal(fixture.insertedRows.length, 1);
  assert.deepEqual(fixture.insertedRows[0], [
    TARGET_ID,
    fixture.target.checksum,
    "BASELINED",
  ]);
  assert.deepEqual(fixture.transaction, ["begin", "commit"]);
  assert.equal(
    fixture.calls.some((call) => /\b(CREATE|ALTER|DROP)\s+TABLE\b/i.test(call.sql)),
    false,
    "adoption must not execute table DDL",
  );
  assert.equal(
    fixture.calls.some((call) => call.type === "execute" && /INSERT INTO schema_migrations/i.test(call.sql)),
    true,
  );
});

test("does not adopt if the target table is absent", async () => {
  const fixture = createAdoptionFixture({ targetTablePresent: false });

  await assert.rejects(
    runAdopt(fixture.connection, DATABASE, fixture.migrations, TARGET_ID, DATABASE),
    /does not exist/,
  );
  assert.equal(fixture.insertedRows.length, 0);
  assert.equal(fixture.transaction.length, 0);
});

test("does not adopt when any earlier migration is unrecorded", async () => {
  const fixture = createAdoptionFixture({
    missingPriorMigration: fixturePriorMigrationId(),
  });

  await assert.rejects(
    runAdopt(fixture.connection, DATABASE, fixture.migrations, TARGET_ID, DATABASE),
    /earlier migration .* is not recorded/,
  );
  assert.equal(fixture.insertedRows.length, 0);
  assert.equal(fixture.transaction.length, 0);
});

function fixturePriorMigrationId() {
  return "202612060002_phase3e3_person_deletion_audit";
}

test("does not adopt when an earlier migration checksum differs", async () => {
  const fixture = createAdoptionFixture({
    badPriorChecksum: "202612060002_phase3e3_person_deletion_audit",
  });

  await assert.rejects(
    runAdopt(fixture.connection, DATABASE, fixture.migrations, TARGET_ID, DATABASE),
    /checksum mismatch for earlier migration/,
  );
  assert.equal(fixture.insertedRows.length, 0);
});

test("does not adopt a table unless the exact schema verifier accepts it", async () => {
  const fixture = createAdoptionFixture();
  const originalQuery = fixture.connection.query;
  fixture.connection.query = async (sql, params = []) => {
    if (sql.includes("information_schema.COLUMNS") && params[1] === "contact_messages") {
      return [[], []];
    }
    return originalQuery(sql, params);
  };

  await assert.rejects(
    runAdopt(fixture.connection, DATABASE, fixture.migrations, TARGET_ID, DATABASE),
    /columns; expected/,
  );
  assert.equal(fixture.insertedRows.length, 0);
  assert.deepEqual(fixture.transaction, []);
});

test("adopt requires exact database confirmation before acquiring the lock", async () => {
  const fixture = createAdoptionFixture();

  await assert.rejects(
    runAdopt(fixture.connection, DATABASE, fixture.migrations, TARGET_ID, "other_database"),
    /No database changes were made/,
  );
  assert.equal(fixture.calls.length, 0);
});

test("adopt is idempotent when the exact migration checksum is already recorded", async () => {
  const fixture = createAdoptionFixture({ targetAlreadyRecorded: true });

  await runAdopt(
    fixture.connection,
    DATABASE,
    fixture.migrations,
    TARGET_ID,
    DATABASE,
  );

  assert.equal(fixture.insertedRows.length, 0);
  assert.deepEqual(fixture.transaction, []);
});

test("adopt refuses to overwrite an existing target migration checksum", async () => {
  const fixture = createAdoptionFixture({
    targetAlreadyRecorded: true,
    targetChecksum: "f".repeat(64),
  });

  await assert.rejects(
    runAdopt(fixture.connection, DATABASE, fixture.migrations, TARGET_ID, DATABASE),
    /Checksum mismatch for recorded migration/,
  );
  assert.equal(fixture.insertedRows.length, 0);
});
