
"use strict";

// Exact schema expectations for every managed migration.
// These checks are used before adopting an existing database and after applying
// a migration. Do not weaken these checks merely to make a migration pass.

const MIGRATION_SPECS = {
  "202612060001_phase3e2_family_head_assignment_audit": {
    table: "family_head_assignment_audit",
    precondition: { type: "TABLE_ABSENT" },
    uniqueIndexes: ["PRIMARY"],
    columns: [
      ["audit_id", "bigint unsigned", "NO", null, "auto_increment"],
      ["family_id", "int", "NO", null, ""],
      ["previous_head_person_id", "int", "YES", null, ""],
      ["new_head_person_id", "int", "NO", null, ""],
      ["actor_user_id", "bigint unsigned", "NO", null, ""],
      ["actor_role", "varchar(32)", "NO", null, ""],
      ["reason", "varchar(500)", "NO", null, ""],
      ["created_at", "timestamp", "NO", "CURRENT_TIMESTAMP", ""],
    ],
    indexes: {
      PRIMARY: ["audit_id"],
      idx_family_head_assignment_audit_family_created: [
        "family_id",
        "created_at",
      ],
      idx_family_head_assignment_audit_actor_created: [
        "actor_user_id",
        "created_at",
      ],
    },
  },

  "202612060002_phase3e3_person_deletion_audit": {
    table: "person_deletion_audit",
    precondition: { type: "TABLE_ABSENT" },
    uniqueIndexes: ["PRIMARY"],
    columns: [
      ["audit_id", "bigint unsigned", "NO", null, "auto_increment"],
      ["person_id", "int", "NO", null, ""],
      ["family_id", "int", "YES", null, ""],
      ["person_snapshot", "json", "NO", null, ""],
      ["relationship_row_count", "int unsigned", "NO", "0", ""],
      ["relationship_pair_count", "int unsigned", "NO", "0", ""],
      ["revoked_user_count", "int unsigned", "NO", "0", ""],
      ["actor_user_id", "bigint unsigned", "NO", null, ""],
      ["actor_role", "varchar(32)", "NO", null, ""],
      ["reason", "varchar(500)", "NO", null, ""],
      ["created_at", "timestamp", "NO", "CURRENT_TIMESTAMP", ""],
    ],
    indexes: {
      PRIMARY: ["audit_id"],
      idx_person_deletion_audit_person_created: [
        "person_id",
        "created_at",
      ],
      idx_person_deletion_audit_family_created: [
        "family_id",
        "created_at",
      ],
      idx_person_deletion_audit_actor_created: [
        "actor_user_id",
        "created_at",
      ],
    },
  },

  "202612060003_phase3e4_family_deletion_audit": {
    table: "family_deletion_audit",
    precondition: { type: "TABLE_ABSENT" },
    uniqueIndexes: ["PRIMARY"],
    columns: [
      ["audit_id", "bigint unsigned", "NO", null, "auto_increment"],
      ["family_id", "int", "NO", null, ""],
      ["family_snapshot", "json", "NO", null, ""],
      ["person_snapshots", "json", "NO", null, ""],
      ["person_count", "int unsigned", "NO", "0", ""],
      ["relationship_row_count", "int unsigned", "NO", "0", ""],
      ["relationship_pair_count", "int unsigned", "NO", "0", ""],
      ["revoked_user_count", "int unsigned", "NO", "0", ""],
      ["actor_user_id", "bigint unsigned", "NO", null, ""],
      ["actor_role", "varchar(32)", "NO", null, ""],
      ["reason", "varchar(500)", "NO", null, ""],
      ["created_at", "timestamp", "NO", "CURRENT_TIMESTAMP", ""],
    ],
    indexes: {
      PRIMARY: ["audit_id"],
      idx_family_deletion_audit_family_created: [
        "family_id",
        "created_at",
      ],
      idx_family_deletion_audit_actor_created: [
        "actor_user_id",
        "created_at",
      ],
    },
  },

  "202612060004_phase4a3_3_relationship_endpoints_not_null": {
    table: "family_relation",
    tableCollation: "utf8mb4_general_ci",
    precondition: {
      type: "SCHEMA",
      spec: {
        table: "family_relation",
        tableCollation: "utf8mb4_general_ci",
        uniqueIndexes: ["PRIMARY", "uq_family_relation_person_pair"],
        columns: [
          ["relation_id", "int", "NO", null, "auto_increment"],
          ["person_id", "int", "YES", null, ""],
          ["related_person_id", "int", "YES", null, ""],
          ["relation_type", "varchar(50)", "NO", null, ""],
          ["created_at", "datetime", "NO", "CURRENT_TIMESTAMP", ""],
        ],
        indexes: {
          PRIMARY: ["relation_id"],
          Person_Id: ["person_id"],
          Related_Person_Id: ["related_person_id"],
          uq_family_relation_person_pair: [
            "person_id",
            "related_person_id",
          ],
        },
      },
    },
    uniqueIndexes: ["PRIMARY", "uq_family_relation_person_pair"],
    columns: [
      ["relation_id", "int", "NO", null, "auto_increment"],
      ["person_id", "int", "NO", null, ""],
      ["related_person_id", "int", "NO", null, ""],
      ["relation_type", "varchar(50)", "NO", null, ""],
      ["created_at", "datetime", "NO", "CURRENT_TIMESTAMP", ""],
    ],
    indexes: {
      PRIMARY: ["relation_id"],
      Person_Id: ["person_id"],
      Related_Person_Id: ["related_person_id"],
      uq_family_relation_person_pair: [
        "person_id",
        "related_person_id",
      ],
    },
  },

  "202612080001_phase5a_contact_messages": {
    table: "contact_messages",
    precondition: { type: "TABLE_ABSENT" },
    uniqueIndexes: ["PRIMARY"],
    columns: [
      ["message_id", "bigint unsigned", "NO", null, "auto_increment"],
      ["full_name", "varchar(100)", "NO", null, ""],
      ["email", "varchar(150)", "NO", null, ""],
      ["family_gothra", "varchar(150)", "YES", null, ""],
      ["message", "text", "NO", null, ""],
      ["created_at", "timestamp", "NO", "CURRENT_TIMESTAMP", ""],
    ],
    indexes: {
      PRIMARY: ["message_id"],
      idx_contact_messages_created_at: ["created_at"],
    },
  },

  // ======================================================
  // PHASE 5B — ADMIN CONTACT MESSAGE LIFECYCLE
  // ======================================================

  "202612090001_phase5b_contact_message_lifecycle": {
    table: "contact_message_status",
    precondition: { type: "TABLE_ABSENT" },
    uniqueIndexes: ["PRIMARY"],
    columns: [
      ["message_id", "bigint unsigned", "NO", null, ""],
      ["read_at", "timestamp", "YES", null, ""],
      ["archived_at", "timestamp", "YES", null, ""],
      ["updated_at", "timestamp", "NO", "CURRENT_TIMESTAMP", ""],
    ],
    indexes: {
      PRIMARY: ["message_id"],
      idx_contact_message_status_lifecycle: [
        "archived_at",
        "read_at",
        "message_id",
      ],
    },
    foreignKeys: {
      fk_contact_message_status_message: {
        columns: ["message_id"],
        referencedTable: "contact_messages",
        referencedColumns: ["message_id"],
        onUpdate: "RESTRICT",
        onDelete: "CASCADE",
      },
    },
  },
};

// ======================================================
// MIGRATION LEDGER SCHEMA
// ======================================================

const LEDGER_SPEC = {
  table: "schema_migrations",
  uniqueIndexes: ["PRIMARY"],
  columns: [
    ["migration_id", "varchar(190)", "NO", null, ""],
    ["checksum", "char(64)", "NO", null, ""],
    ["execution_type", "enum('APPLIED','BASELINED')", "NO", "APPLIED", ""],
    ["applied_at", "timestamp", "NO", "CURRENT_TIMESTAMP", ""],
  ],
  indexes: {
    PRIMARY: ["migration_id"],
    idx_schema_migrations_applied_at: ["applied_at"],
  },
};

// ======================================================
// BASELINE MIGRATION IDS
// ======================================================

const BASELINE_MIGRATION_IDS = [
  "202612060001_phase3e2_family_head_assignment_audit",
  "202612060002_phase3e3_person_deletion_audit",
  "202612060003_phase3e4_family_deletion_audit",
];

module.exports = {
  MIGRATION_SPECS,
  LEDGER_SPEC,
  BASELINE_MIGRATION_IDS,
};
