"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  checksum,
  getMigrationFiles,
  assertSingleStatement,
  verifyTableSchema,
  createStatusRows,
  parseArguments,
  assertDatabaseConfirmation,
  runUp,
  runBaseline,
} = require("../scripts/dbMigrate");
const { MIGRATION_SPECS, LEDGER_SPEC } = require("../scripts/migrationSchema");

const migrationId = "202612060001_phase3e2_family_head_assignment_audit";
const spec = MIGRATION_SPECS[migrationId];

function makeSchemaConnection({ columns = null, indexes = null, tableRows = null } = {}) {
  const columnFixture = columns || spec.columns.map(([name, type, nullable, defaultValue, extra]) => ({
    COLUMN_NAME: name,
    COLUMN_TYPE: type,
    IS_NULLABLE: nullable,
    COLUMN_DEFAULT: defaultValue,
    EXTRA: extra,
  }));
  const indexFixture = indexes || Object.entries(spec.indexes).flatMap(([name, indexColumns]) =>
    indexColumns.map((column, index) => ({
      INDEX_NAME: name,
      SEQ_IN_INDEX: index + 1,
      COLUMN_NAME: column,
      NON_UNIQUE: name === "PRIMARY" ? 0 : 1,
    })));
  return {
    async query(sql) {
      if (sql.includes("information_schema.TABLES")) {
        return [tableRows || [{ ENGINE: "InnoDB", TABLE_COLLATION: "utf8mb4_unicode_ci" }], []];
      }
      if (sql.includes("information_schema.COLUMNS")) return [columnFixture, []];
      if (sql.includes("information_schema.STATISTICS")) return [indexFixture, []];
      throw new Error(`Unexpected query in test: ${sql}`);
    },
  };
}

test("checksum returns a stable SHA-256 hex digest", () => {
  const first = checksum("CREATE TABLE test (id INT);");
  const second = checksum("CREATE TABLE test (id INT);");
  assert.equal(first, second);
  assert.match(first, /^[a-f0-9]{64}$/);
});

test("migration discovery sorts SQL files and ignores non-SQL files", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "vamsha-migrations-"));
  try {
    fs.writeFileSync(path.join(directory, `${migrationId}.sql`), "-- test\nCREATE TABLE IF NOT EXISTS x (id INT);");
    fs.writeFileSync(path.join(directory, "README.md"), "not a migration");
    const migrations = getMigrationFiles(directory);
    assert.equal(migrations.length, 1);
    assert.equal(migrations[0].id, migrationId);
    assert.equal(migrations[0].checksum.length, 64);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("migration discovery rejects filenames without sortable IDs", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "vamsha-migrations-"));
  try {
    fs.writeFileSync(path.join(directory, "create_table.sql"), "CREATE TABLE x (id INT);");
    assert.throws(() => getMigrationFiles(directory), /Invalid migration filename/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("single-statement validator accepts comments and one DDL statement", () => {
  const statement = assertSingleStatement("-- header comment\nCREATE TABLE IF NOT EXISTS x (id INT);", "001.sql");
  assert.match(statement, /^CREATE TABLE IF NOT EXISTS/i);
});

test("single-statement validator rejects multi-statement files and USE", () => {
  assert.throws(() => assertSingleStatement("CREATE TABLE x (id INT); DROP TABLE x;"), /exactly one SQL statement/);
  assert.throws(() => assertSingleStatement("USE vamsha_vruksha; CREATE TABLE x (id INT);"), /exactly one SQL statement/);
  assert.throws(() => assertSingleStatement("USE vamsha_vruksha;"), /must not select a database/);
});

test("schema verifier accepts the expected audit table structure", async () => {
  await assert.doesNotReject(() => verifyTableSchema(makeSchemaConnection(), "vamsha_vruksha", spec));
});

test("schema verifier rejects missing or mismatched columns", async () => {
  const columns = spec.columns.slice(0, -1).map(([name, type, nullable, defaultValue, extra]) => ({
    COLUMN_NAME: name, COLUMN_TYPE: type, IS_NULLABLE: nullable, COLUMN_DEFAULT: defaultValue, EXTRA: extra,
  }));
  await assert.rejects(
    verifyTableSchema(makeSchemaConnection({ columns }), "vamsha_vruksha", spec),
    /columns; expected/,
  );
});

test("schema verifier rejects unexpected index order", async () => {
  const indexes = Object.entries(spec.indexes).flatMap(([name, indexColumns]) =>
    indexColumns.map((column, index) => ({ INDEX_NAME: name, SEQ_IN_INDEX: index + 1, COLUMN_NAME: column, NON_UNIQUE: name === "PRIMARY" ? 0 : 1 })));
  const bad = indexes.map((row) => ({ ...row }));
  const target = bad.find((row) => row.INDEX_NAME === "idx_family_head_assignment_audit_family_created" && row.SEQ_IN_INDEX === 1);
  target.COLUMN_NAME = "created_at";
  await assert.rejects(
    verifyTableSchema(makeSchemaConnection({ indexes: bad }), "vamsha_vruksha", spec),
    /unexpected columns or order/,
  );
});


test("schema verifier rejects unexpected unique indexes", async () => {
  const indexes = Object.entries(spec.indexes).flatMap(([name, indexColumns]) =>
    indexColumns.map((column, index) => ({
      INDEX_NAME: name,
      SEQ_IN_INDEX: index + 1,
      COLUMN_NAME: column,
      NON_UNIQUE: name === "PRIMARY" ? 0 : 1,
    })));
  const bad = indexes.map((row) => ({ ...row }));
  for (const secondary of bad.filter((row) => row.INDEX_NAME === "idx_family_head_assignment_audit_family_created")) {
    secondary.NON_UNIQUE = 0;
  }
  await assert.rejects(
    verifyTableSchema(makeSchemaConnection({ indexes: bad }), "vamsha_vruksha", spec),
    /unexpected uniqueness/,
  );
});

test("schema verifier rejects non-InnoDB tables", async () => {
  await assert.rejects(
    verifyTableSchema(makeSchemaConnection({ tableRows: [{ ENGINE: "MyISAM", TABLE_COLLATION: "utf8mb4_unicode_ci" }] }), "vamsha_vruksha", spec),
    /must use InnoDB/,
  );
});

test("migration status distinguishes unrecorded, recorded, and checksum mismatch", () => {
  const migrations = [{ id: "one", checksum: "a" }, { id: "two", checksum: "b" }, { id: "three", checksum: "c" }];
  const ledger = [
    { migration_id: "one", checksum: "a", execution_type: "BASELINED" },
    { migration_id: "two", checksum: "wrong", execution_type: "APPLIED" },
  ];
  assert.deepEqual(createStatusRows(migrations, ledger).map((row) => row.status), [
    "RECORDED", "CHECKSUM_MISMATCH", "NOT_RECORDED",
  ]);
});

test("argument parser requires a known command and accepts explicit database confirmation", () => {
  assert.deepEqual(parseArguments(["baseline", "--confirm-database", "vamsha_vruksha"]), {
    command: "baseline", confirmDatabase: "vamsha_vruksha",
  });
  assert.throws(() => parseArguments(["drop"]), /Usage:/);
  assert.throws(() => parseArguments(["status", "--force"]), /Unknown argument/);
});

test("database-changing commands require an exact DB_NAME confirmation", () => {
  assert.doesNotThrow(() => assertDatabaseConfirmation("vamsha_vruksha", "vamsha_vruksha"));
  assert.throws(() => assertDatabaseConfirmation("vamsha_vruksha", "other_db"), /No database changes were made/);
  assert.throws(() => assertDatabaseConfirmation("vamsha_vruksha", null), /No database changes were made/);
});


test("person-deletion migration definition uses the live BIGINT UNSIGNED actor ID convention", () => {
  const directory = path.resolve(__dirname, "../sql/migrations");
  const migration = getMigrationFiles(directory).find((item) => item.id.includes("person_deletion_audit"));
  assert.ok(migration);
  assert.match(migration.content, /actor_user_id BIGINT UNSIGNED NOT NULL/i);
  assert.doesNotMatch(migration.content, /actor_user_id INT NOT NULL/i);
});

test("up refuses to create a new empty ledger when managed audit tables already exist", async () => {
  const calls = [];
  const connection = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes("information_schema.TABLES")) {
        if (/SELECT COUNT\(\*\)/i.test(sql)) {
          return [[{ table_count: params[1] === "schema_migrations" ? 0 : 1 }], []];
        }
        return [[{ ENGINE: "InnoDB", TABLE_COLLATION: "utf8mb4_unicode_ci" }], []];
      }
      if (sql.includes("information_schema.COLUMNS")) {
        return [spec.columns.map(([name, type, nullable, defaultValue, extra]) => ({
          COLUMN_NAME: name, COLUMN_TYPE: type, IS_NULLABLE: nullable,
          COLUMN_DEFAULT: defaultValue, EXTRA: extra,
        })), []];
      }
      if (sql.includes("information_schema.STATISTICS")) {
        return [Object.entries(spec.indexes).flatMap(([name, cols]) => cols.map((column, index) => ({
          INDEX_NAME: name, SEQ_IN_INDEX: index + 1, COLUMN_NAME: column,
          NON_UNIQUE: name === "PRIMARY" ? 0 : 1,
        }))), []];
      }
      if (sql.includes("GET_LOCK")) return [[{ acquired: 1 }], []];
      if (sql.includes("RELEASE_LOCK")) return [[{ released: 1 }], []];
      throw new Error(`Unexpected query: ${sql}`);
    },
    async execute(sql, params = []) { calls.push({ sql, params }); return [{ affectedRows: 1 }, []]; },
  };
  const migration = {
    id: migrationId,
    file: `${migrationId}.sql`,
    content: "CREATE TABLE IF NOT EXISTS family_head_assignment_audit (audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT);",
    checksum: "a".repeat(64),
    spec,
  };
  await assert.rejects(
    runUp(connection, "vamsha_vruksha", [migration], "vamsha_vruksha"),
    /Run the explicit baseline command first; no migration ledger was created/,
  );
  assert.equal(calls.some((entry) => /CREATE TABLE IF NOT EXISTS schema_migrations/i.test(entry.sql)), false);
});


test("baseline verifies existing audit tables and records BASELINED rows without executing their DDL", async () => {
  const directory = path.resolve(__dirname, "../sql/migrations");
  const migrations = getMigrationFiles(directory);
  const specsByTable = new Map([
    ...Object.values(MIGRATION_SPECS).map((item) => [item.table, item]),
    [LEDGER_SPEC.table, LEDGER_SPEC],
  ]);
  const recorded = [];
  const calls = [];
  const connection = {
    async query(sql, params = []) {
      calls.push({ type: "query", sql, params });
      if (sql.includes("GET_LOCK")) return [[{ acquired: 1 }], []];
      if (sql.includes("RELEASE_LOCK")) return [[{ released: 1 }], []];
      if (sql.includes("information_schema.TABLES")) {
        const table = params[1];
        if (/SELECT COUNT\(\*\)/i.test(sql)) return [[{ table_count: 1 }], []];
        return [[{ ENGINE: "InnoDB", TABLE_COLLATION: "utf8mb4_unicode_ci" }], []];
      }
      if (sql.includes("information_schema.COLUMNS")) {
        const tableSpec = specsByTable.get(params[1]);
        return [tableSpec.columns.map(([name, type, nullable, defaultValue, extra]) => ({
          COLUMN_NAME: name, COLUMN_TYPE: type, IS_NULLABLE: nullable,
          COLUMN_DEFAULT: defaultValue, EXTRA: extra,
        })), []];
      }
      if (sql.includes("information_schema.STATISTICS")) {
        const tableSpec = specsByTable.get(params[1]);
        return [Object.entries(tableSpec.indexes).flatMap(([name, cols]) => cols.map((column, index) => ({
          INDEX_NAME: name, SEQ_IN_INDEX: index + 1, COLUMN_NAME: column,
          NON_UNIQUE: name === "PRIMARY" ? 0 : 1,
        }))), []];
      }
      if (sql.includes("SELECT migration_id, checksum")) return [[], []];
      if (/CREATE TABLE IF NOT EXISTS schema_migrations/i.test(sql)) return [{ affectedRows: 0 }, []];
      throw new Error(`Unexpected query in baseline test: ${sql}`);
    },
    async execute(sql, params = []) {
      calls.push({ type: "execute", sql, params });
      recorded.push(params);
      return [{ affectedRows: 1 }, []];
    },
    async beginTransaction() { calls.push({ type: "begin" }); },
    async commit() { calls.push({ type: "commit" }); },
    async rollback() { calls.push({ type: "rollback" }); },
  };

  await runBaseline(connection, "vamsha_vruksha", migrations, "vamsha_vruksha");
  assert.equal(recorded.length, 3);
  assert.equal(recorded.every((row) => row[2] === "BASELINED"), true);
  assert.equal(calls.some((call) => call.type === "query" && /CREATE TABLE IF NOT EXISTS (family_head_assignment_audit|person_deletion_audit|family_deletion_audit)/i.test(call.sql)), false);
  assert.equal(calls.some((call) => call.type === "commit"), true);
  assert.equal(calls.some((call) => call.type === "rollback"), false);
});

test("up applies a pending new-table migration, verifies it, then records APPLIED", async () => {
  const migrationTableSpec = spec;
  const recorded = [];
  const statements = [];
  const presentTables = new Set(["schema_migrations"]);
  const specsByTable = new Map([
    [migrationTableSpec.table, migrationTableSpec],
    [LEDGER_SPEC.table, LEDGER_SPEC],
  ]);
  const connection = {
    async query(sql, params = []) {
      if (sql.includes("GET_LOCK")) return [[{ acquired: 1 }], []];
      if (sql.includes("RELEASE_LOCK")) return [[{ released: 1 }], []];
      if (sql.includes("information_schema.TABLES")) {
        const table = params[1];
        if (/SELECT COUNT\(\*\)/i.test(sql)) return [[{ table_count: presentTables.has(table) ? 1 : 0 }], []];
        return [[{ ENGINE: "InnoDB", TABLE_COLLATION: "utf8mb4_unicode_ci" }], []];
      }
      if (sql.includes("information_schema.COLUMNS")) {
        const tableSpec = specsByTable.get(params[1]);
        return [tableSpec.columns.map(([name, type, nullable, defaultValue, extra]) => ({
          COLUMN_NAME: name, COLUMN_TYPE: type, IS_NULLABLE: nullable,
          COLUMN_DEFAULT: defaultValue, EXTRA: extra,
        })), []];
      }
      if (sql.includes("information_schema.STATISTICS")) {
        const tableSpec = specsByTable.get(params[1]);
        return [Object.entries(tableSpec.indexes).flatMap(([name, cols]) => cols.map((column, index) => ({
          INDEX_NAME: name, SEQ_IN_INDEX: index + 1, COLUMN_NAME: column,
          NON_UNIQUE: name === "PRIMARY" ? 0 : 1,
        }))), []];
      }
      if (/CREATE TABLE IF NOT EXISTS schema_migrations/i.test(sql)) return [{ affectedRows: 0 }, []];
      if (/CREATE TABLE IF NOT EXISTS family_head_assignment_audit/i.test(sql)) {
        statements.push(sql);
        presentTables.add("family_head_assignment_audit");
        return [{ affectedRows: 0 }, []];
      }
      if (sql.includes("SELECT migration_id, checksum")) return [[], []];
      throw new Error(`Unexpected query in up test: ${sql}`);
    },
    async execute(sql, params = []) {
      recorded.push({ sql, params });
      return [{ affectedRows: 1 }, []];
    },
  };
  const migration = {
    id: migrationId,
    file: `${migrationId}.sql`,
    content: "CREATE TABLE IF NOT EXISTS family_head_assignment_audit (audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT);",
    checksum: "b".repeat(64),
    spec: migrationTableSpec,
  };
  await runUp(connection, "vamsha_vruksha", [migration], "vamsha_vruksha");
  assert.equal(statements.length, 1);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].params[2], "APPLIED");
});


test("relationship endpoint migration declares the live general_ci precondition and NOT NULL target", () => {
  const directory = path.resolve(__dirname, "../sql/migrations");
  const migration = getMigrationFiles(directory).find((item) => item.id === "202612060004_phase4a3_3_relationship_endpoints_not_null");
  assert.ok(migration);
  assert.equal(migration.spec.table, "family_relation");
  assert.equal(migration.spec.tableCollation, "utf8mb4_general_ci");
  assert.equal(migration.spec.precondition.type, "SCHEMA");
  const precondition = migration.spec.precondition.spec;
  const personBefore = precondition.columns.find(([name]) => name === "person_id");
  const relatedBefore = precondition.columns.find(([name]) => name === "related_person_id");
  const personAfter = migration.spec.columns.find(([name]) => name === "person_id");
  const relatedAfter = migration.spec.columns.find(([name]) => name === "related_person_id");
  assert.equal(personBefore[2], "YES");
  assert.equal(relatedBefore[2], "YES");
  assert.equal(personAfter[2], "NO");
  assert.equal(relatedAfter[2], "NO");
  assert.deepEqual(migration.spec.indexes, precondition.indexes);
  assert.deepEqual(Object.keys(precondition.indexes).sort(), [
    "PRIMARY",
    "Person_Id",
    "Related_Person_Id",
    "uq_family_relation_person_pair",
  ].sort());
  assert.match(migration.content, /MODIFY COLUMN Person_Id INT NOT NULL/i);
  assert.match(migration.content, /MODIFY COLUMN Related_Person_Id INT NOT NULL/i);
  assert.doesNotThrow(() => assertSingleStatement(migration.content, migration.file));
});

test("relationship endpoint precondition matches exact live index names from MySQL metadata", async () => {
  const directory = path.resolve(__dirname, "../sql/migrations");
  const migration = getMigrationFiles(directory).find(
    (item) => item.id === "202612060004_phase4a3_3_relationship_endpoints_not_null",
  );
  assert.ok(migration);
  const spec = migration.spec.precondition.spec;
  assert.deepEqual(Object.keys(spec.indexes).sort(), [
    "PRIMARY",
    "Person_Id",
    "Related_Person_Id",
    "uq_family_relation_person_pair",
  ].sort());

  const columns = spec.columns.map(([name, type, nullable, defaultValue, extra]) => ({
    COLUMN_NAME: name,
    COLUMN_TYPE: type,
    IS_NULLABLE: nullable,
    COLUMN_DEFAULT: defaultValue,
    EXTRA: extra,
  }));
  const indexes = [
    { INDEX_NAME: "PRIMARY", SEQ_IN_INDEX: 1, COLUMN_NAME: "Relation_Id", NON_UNIQUE: 0 },
    { INDEX_NAME: "Person_Id", SEQ_IN_INDEX: 1, COLUMN_NAME: "Person_Id", NON_UNIQUE: 1 },
    { INDEX_NAME: "Related_Person_Id", SEQ_IN_INDEX: 1, COLUMN_NAME: "Related_Person_Id", NON_UNIQUE: 1 },
    { INDEX_NAME: "uq_family_relation_person_pair", SEQ_IN_INDEX: 1, COLUMN_NAME: "Person_Id", NON_UNIQUE: 0 },
    { INDEX_NAME: "uq_family_relation_person_pair", SEQ_IN_INDEX: 2, COLUMN_NAME: "Related_Person_Id", NON_UNIQUE: 0 },
  ];
  const connection = {
    async query(sql) {
      if (sql.includes("information_schema.TABLES")) {
        return [[{ ENGINE: "InnoDB", TABLE_COLLATION: "utf8mb4_general_ci" }], []];
      }
      if (sql.includes("information_schema.COLUMNS")) return [columns, []];
      if (sql.includes("information_schema.STATISTICS")) return [indexes, []];
      throw new Error(`Unexpected query in live-index fixture: ${sql}`);
    },
  };

  await assert.doesNotReject(() => verifyTableSchema(connection, "vamsha_vruksha", spec));
});

test("schema verifier respects an explicitly declared legacy table collation", async () => {
  const legacySpec = {
    table: "family_relation",
    tableCollation: "utf8mb4_general_ci",
    columns: [
      ["relation_id", "int", "NO", null, "auto_increment"],
    ],
    indexes: { PRIMARY: ["relation_id"] },
    uniqueIndexes: ["PRIMARY"],
  };
  const connection = {
    async query(sql) {
      if (sql.includes("information_schema.TABLES")) return [[{ ENGINE: "InnoDB", TABLE_COLLATION: "utf8mb4_general_ci" }], []];
      if (sql.includes("information_schema.COLUMNS")) return [[{ COLUMN_NAME: "relation_id", COLUMN_TYPE: "int", IS_NULLABLE: "NO", COLUMN_DEFAULT: null, EXTRA: "auto_increment" }], []];
      if (sql.includes("information_schema.STATISTICS")) return [[{ INDEX_NAME: "PRIMARY", SEQ_IN_INDEX: 1, COLUMN_NAME: "relation_id", NON_UNIQUE: 0 }], []];
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  await assert.doesNotReject(() => verifyTableSchema(connection, "vamsha_vruksha", legacySpec));
});

test("up verifies the live nullable family_relation precondition before applying and verifying NOT NULL endpoints", async () => {
  const migration = getMigrationFiles(path.resolve(__dirname, "../sql/migrations"))
    .find((item) => item.id === "202612060004_phase4a3_3_relationship_endpoints_not_null");
  assert.ok(migration);
  let targetSchema = false;
  const calls = [];
  const migrationLedgerRows = [];

  const buildColumns = (tableSpec) => tableSpec.columns.map(([name, type, nullable, defaultValue, extra]) => ({
    COLUMN_NAME: name,
    COLUMN_TYPE: type,
    IS_NULLABLE: nullable,
    COLUMN_DEFAULT: defaultValue,
    EXTRA: extra,
  }));
  const buildIndexes = (tableSpec) => Object.entries(tableSpec.indexes).flatMap(([name, columns]) =>
    columns.map((column, index) => ({
      INDEX_NAME: name,
      SEQ_IN_INDEX: index + 1,
      COLUMN_NAME: column,
      NON_UNIQUE: (tableSpec.uniqueIndexes || []).includes(name) ? 0 : 1,
    })));

  const connection = {
    async query(sql, params = []) {
      calls.push({ kind: "query", sql, params });
      if (sql.includes("GET_LOCK")) return [[{ acquired: 1 }], []];
      if (sql.includes("RELEASE_LOCK")) return [[{ released: 1 }], []];
      if (sql.includes("information_schema.TABLES")) {
        const tableName = params[1];
        if (/SELECT COUNT\(\*\)/i.test(sql)) {
          return [[{ table_count: ["schema_migrations", "family_relation"].includes(tableName) ? 1 : 0 }], []];
        }
        const tableSpec = tableName === "schema_migrations"
          ? LEDGER_SPEC
          : (targetSchema ? migration.spec : migration.spec.precondition.spec);
        return [[{ ENGINE: "InnoDB", TABLE_COLLATION: tableSpec.tableCollation || "utf8mb4_unicode_ci" }], []];
      }
      if (sql.includes("information_schema.COLUMNS")) {
        const tableName = params[1];
        const tableSpec = tableName === "schema_migrations"
          ? LEDGER_SPEC
          : (targetSchema ? migration.spec : migration.spec.precondition.spec);
        return [buildColumns(tableSpec), []];
      }
      if (sql.includes("information_schema.STATISTICS")) {
        const tableName = params[1];
        const tableSpec = tableName === "schema_migrations"
          ? LEDGER_SPEC
          : (targetSchema ? migration.spec : migration.spec.precondition.spec);
        return [buildIndexes(tableSpec), []];
      }
      if (sql.includes("CREATE TABLE IF NOT EXISTS schema_migrations")) return [[], []];
      if (sql.includes("SELECT migration_id, checksum, execution_type, applied_at")) return [migrationLedgerRows, []];
      if (/^ALTER TABLE family_relation/i.test(sql.trim())) {
        targetSchema = true;
        return [[], []];
      }
      throw new Error(`Unexpected query in test: ${sql}`);
    },
    async execute(sql, params = []) {
      calls.push({ kind: "execute", sql, params });
      if (/INSERT INTO schema_migrations/i.test(sql)) {
        migrationLedgerRows.push({ migration_id: params[0], checksum: params[1], execution_type: params[2] });
      }
      return [{ affectedRows: 1 }, []];
    },
    async beginTransaction() { calls.push({ kind: "begin" }); },
    async commit() { calls.push({ kind: "commit" }); },
    async rollback() { calls.push({ kind: "rollback" }); },
  };

  await runUp(connection, "vamsha_vruksha", [migration], "vamsha_vruksha");
  assert.equal(targetSchema, true);
  assert.equal(migrationLedgerRows.length, 1);
  assert.equal(migrationLedgerRows[0].migration_id, migration.id);
  assert.equal(migrationLedgerRows[0].execution_type, "APPLIED");
  assert.ok(calls.some((call) => call.kind === "query" && /ALTER TABLE family_relation/i.test(call.sql)));
  assert.ok(calls.some((call) => call.kind === "execute" && /INSERT INTO schema_migrations/i.test(call.sql)));
});
