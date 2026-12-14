
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const path = require("node:path");
const mysql = require("mysql2/promise");

const messages = [];
const statusRows = new Map();
const dbCalls = [];
let databaseError = null;

const getParameterValue = (parameter) =>
  parameter &&
  typeof parameter === "object" &&
  typeof parameter.value === "bigint"
    ? Number(parameter.value)
    : parameter;

const makeMessage = (messageId, fullName, email, message) => ({
  message_id: String(messageId),
  full_name: fullName,
  email,
  family_gothra: "Kashyapa",
  message,
  created_at: new Date(`2026-12-0${messageId}T10:00:00.000Z`),
});

const dbStub = {
  async execute(sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    dbCalls.push({ sql: normalized, params });

    if (databaseError) throw databaseError;

    if (/SELECT COUNT\(\*\) AS unread_count/i.test(normalized)) {
      return [[{
        unread_count: messages.filter((item) => {
          const state = statusRows.get(item.message_id);
          return !state || (!state.read_at && !state.archived_at);
        }).length,
      }], []];
    }

    if (/SELECT COUNT\(\*\) AS total FROM contact_messages cm/i.test(normalized)) {
      const filtered = filterMessages(normalized, params);
      return [[{ total: filtered.length }], []];
    }

    if (/SELECT cm\.message_id.*FROM contact_messages cm.*WHERE cm\.message_id = \?/i.test(normalized)) {
      const row = messages.find((item) => item.message_id === String(params[0]));
      return [row ? [mapRow(row)] : [], []];
    }

    if (/SELECT cm\.message_id.*FROM contact_messages cm/i.test(normalized)) {
      const filtered = filterMessages(normalized, params);
      const pageSize = getParameterValue(params[params.length - 2]);
      const offset = getParameterValue(params[params.length - 1]);
      return [filtered.slice(offset, offset + pageSize).map(mapRow), []];
    }

    if (/INSERT INTO contact_message_status/i.test(normalized)) {
      const id = String(params[0]);
      const row = messages.find((item) => item.message_id === id);

      if (!row) return [{ affectedRows: 0 }, []];

      const state = statusRows.get(id) || {
        read_at: null,
        archived_at: null,
      };

      if (/SELECT message_id, CURRENT_TIMESTAMP, NULL/i.test(normalized)) {
        state.read_at ||= new Date("2026-12-09T11:00:00.000Z");
      } else {
        state.archived_at ||= new Date("2026-12-09T11:00:00.000Z");
      }

      statusRows.set(id, state);
      return [{ affectedRows: 1 }, []];
    }

    if (/UPDATE contact_message_status/i.test(normalized)) {
      const state = statusRows.get(String(params[0]));
      if (state) state.archived_at = null;
      return [{ affectedRows: state ? 1 : 0 }, []];
    }

    throw new Error(`Unexpected SQL in contact inbox test: ${normalized}`);
  },
};

function mapRow(item) {
  const state = statusRows.get(item.message_id) || {};

  return {
    ...item,
    read_at: state.read_at || null,
    archived_at: state.archived_at || null,
    updated_at: state.updated_at || null,
  };
}

function filterMessages(sql, params) {
  let rows = [...messages];

  if (/cms\.message_id IS NULL OR \(cms\.archived_at IS NULL AND cms\.read_at IS NULL\)/i.test(sql)) {
    rows = rows.filter((item) => {
      const state = statusRows.get(item.message_id);
      return !state || (!state.archived_at && !state.read_at);
    });
  } else if (/cms\.archived_at IS NULL AND cms\.read_at IS NOT NULL/i.test(sql)) {
    rows = rows.filter((item) => {
      const state = statusRows.get(item.message_id);
      return state && !state.archived_at && state.read_at;
    });
  } else if (/cms\.archived_at IS NOT NULL/i.test(sql)) {
    rows = rows.filter((item) => statusRows.get(item.message_id)?.archived_at);
  }

  if (/cm\.full_name LIKE \?/i.test(sql)) {
    const term = String(params[0]).replace(/^%|%$/g, "").toLowerCase();

    rows = rows.filter((item) =>
      [item.full_name, item.email, item.family_gothra, item.message].some(
        (value) => String(value || "").toLowerCase().includes(term)
      )
    );
  }

  rows.sort(
    (a, b) =>
      b.created_at - a.created_at ||
      Number(b.message_id) - Number(a.message_id)
  );

  return rows;
}

const dbPath = require.resolve("../src/config/db");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: dbStub,
};

const authPath = require.resolve("../src/middleware/auth.middleware");
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: (req, res, next) => {
    const role = req.headers["x-test-role"];

    if (!role) {
      return res.status(401).json({
        success: false,
        message: "Authentication token is required",
      });
    }

    req.user = { userId: 1, role };
    return next();
  },
};

const adminRoutes = require("../src/routes/admin.routes");
const {
  getMigrationFiles,
  assertSingleStatement,
  verifyTableSchema,
} = require("../scripts/dbMigrate");

const createApp = () => {
  const app = express();

  app.use(express.json());
  app.use("/api/admin", adminRoutes);

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  });

  return app;
};

const withServer = async (t, callback) => {
  const server = createApp().listen(0, "127.0.0.1");

  await once(server, "listening");

  t.after(() => new Promise((resolve) => server.close(resolve)));

  return callback(`http://127.0.0.1:${server.address().port}`);
};

const request = (baseUrl, endpoint, options = {}) =>
  fetch(`${baseUrl}${endpoint}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.role ? { "x-test-role": options.role } : {}),
      ...options.headers,
    },
  });

test.beforeEach(() => {
  messages.length = 0;
  statusRows.clear();
  dbCalls.length = 0;
  databaseError = null;

  messages.push(
    makeMessage(3, "Anita Rao", "anita@example.com", "Please help with a family record."),
    makeMessage(2, "Bharat Shah", "bharat@example.com", "I have a question about the family tree."),
    makeMessage(1, "Chitra Patel", "chitra@example.com", "Please contact me about my account.")
  );

  statusRows.set("2", {
    read_at: new Date("2026-12-08T10:00:00.000Z"),
    archived_at: null,
  });

  statusRows.set("1", {
    read_at: null,
    archived_at: new Date("2026-12-07T10:00:00.000Z"),
  });
});

test("contact inbox requires authentication and rejects User role", async (t) => {
  await withServer(t, async (url) => {
    const unauthenticated = await request(url, "/api/admin/contact-messages");
    assert.equal(unauthenticated.status, 401);

    const user = await request(url, "/api/admin/contact-messages", {
      role: "User",
    });
    assert.equal(user.status, 403);
    assert.equal(dbCalls.length, 0);
  });
});

test("Admin listing returns paginated messages, deterministic order and unread count", async (t) => {
  await withServer(t, async (url) => {
    const response = await request(
      url,
      "/api/admin/contact-messages?page=1&pageSize=2",
      { role: "Admin" }
    );

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.deepEqual(
      body.data.messages.map((item) => item.messageId),
      ["3", "2"]
    );

    assert.deepEqual(body.data.pagination, {
      page: 1,
      pageSize: 2,
      total: 3,
      totalPages: 2,
    });

    assert.equal(body.data.unreadCount, 1);

    assert.match(
      dbCalls.find((item) =>
        /ORDER BY cm\.created_at DESC, cm\.message_id DESC/.test(item.sql)
      ).sql,
      /LIMIT \? OFFSET \?/
    );
  });
});

test("Admin listing filters unread messages and searches sender/message fields with parameters", async (t) => {
  await withServer(t, async (url) => {
    const response = await request(
      url,
      "/api/admin/contact-messages?status=unread&search=Anita",
      { role: "Admin" }
    );

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.deepEqual(
      body.data.messages.map((item) => item.fullName),
      ["Anita Rao"]
    );

    const listQuery = dbCalls.find((item) =>
      /ORDER BY cm\.created_at DESC/.test(item.sql)
    );

    assert.deepEqual(listQuery.params, [
      "%Anita%",
      "%Anita%",
      "%Anita%",
      "%Anita%",
      mysql.TypedParameter.LONGLONG(20),
      mysql.TypedParameter.LONGLONG(0),
    ]);

    assert.match(
      listQuery.sql,
      /cms\.archived_at IS NULL AND cms\.read_at IS NULL/
    );
  });
});

test("Admin can retrieve an individual message and receives 404 for an unknown ID", async (t) => {
  await withServer(t, async (url) => {
    const found = await request(
      url,
      "/api/admin/contact-messages/3",
      { role: "Admin" }
    );

    assert.equal(found.status, 200);
    assert.equal(
      (await found.json()).data.contactMessage.email,
      "anita@example.com"
    );

    const missing = await request(
      url,
      "/api/admin/contact-messages/999",
      { role: "Admin" }
    );

    assert.equal(missing.status, 404);

    const missingUpdate = await request(
      url,
      "/api/admin/contact-messages/999/status",
      {
        role: "Admin",
        method: "PATCH",
        body: JSON.stringify({ status: "read" }),
      }
    );

    assert.equal(missingUpdate.status, 404);
  });
});

test("Admin can filter read and archived messages independently", async (t) => {
  await withServer(t, async (url) => {
    const read = await request(
      url,
      "/api/admin/contact-messages?status=read",
      { role: "Admin" }
    );

    assert.equal(read.status, 200);

    assert.deepEqual(
      (await read.json()).data.messages.map((item) => item.messageId),
      ["2"]
    );

    const archived = await request(
      url,
      "/api/admin/contact-messages?status=archived",
      { role: "Admin" }
    );

    assert.equal(archived.status, 200);

    assert.deepEqual(
      (await archived.json()).data.messages.map((item) => item.messageId),
      ["1"]
    );
  });
});

test("Admin can mark a message as read, archive it and restore it", async (t) => {
  await withServer(t, async (url) => {
    const markRead = await request(
      url,
      "/api/admin/contact-messages/3/status",
      {
        role: "Admin",
        method: "PATCH",
        body: JSON.stringify({ status: "read" }),
      }
    );

    assert.equal(markRead.status, 200);
    assert.equal(
      (await markRead.json()).data.contactMessage.status,
      "read"
    );

    const archive = await request(
      url,
      "/api/admin/contact-messages/3/status",
      {
        role: "Admin",
        method: "PATCH",
        body: JSON.stringify({ status: "archived" }),
      }
    );

    assert.equal(archive.status, 200);
    assert.equal(
      (await archive.json()).data.contactMessage.status,
      "archived"
    );

    const restore = await request(
      url,
      "/api/admin/contact-messages/3/status",
      {
        role: "Admin",
        method: "PATCH",
        body: JSON.stringify({ status: "active" }),
      }
    );

    assert.equal(restore.status, 200);
    assert.equal(
      (await restore.json()).data.contactMessage.status,
      "read"
    );
  });
});

test("contact inbox validates IDs, query parameters and status updates", async (t) => {
  await withServer(t, async (url) => {
    assert.equal(
      (await request(url, "/api/admin/contact-messages/0", {
        role: "Admin",
      })).status,
      400
    );

    assert.equal(
      (await request(url, "/api/admin/contact-messages?page=0", {
        role: "Admin",
      })).status,
      400
    );

    assert.equal(
      (await request(url, "/api/admin/contact-messages?status=deleted", {
        role: "Admin",
      })).status,
      400
    );

    const invalid = await request(
      url,
      "/api/admin/contact-messages/3/status",
      {
        role: "Admin",
        method: "PATCH",
        body: JSON.stringify({ status: "deleted" }),
      }
    );

    assert.equal(invalid.status, 400);
  });
});

test("contact inbox reports database errors through centralized error handling", async (t) => {
  await withServer(t, async (url) => {
    databaseError = new Error("private database detail");

    const response = await request(
      url,
      "/api/admin/contact-messages",
      { role: "Admin" }
    );

    assert.equal(response.status, 500);

    const body = await response.json();

    assert.equal(body.message, "Internal server error");
    assert.doesNotMatch(
      JSON.stringify(body),
      /private database detail/
    );
  });
});

test("Admin unread-count endpoint returns only active unread messages", async (t) => {
  await withServer(t, async (url) => {
    const response = await request(
      url,
      "/api/admin/contact-messages/unread-count",
      { role: "Admin" }
    );

    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.unreadCount, 1);
  });
});

test("contact lifecycle migration is registered with an exact additive schema and one DDL statement", () => {
  const directory = path.resolve(__dirname, "../sql/migrations");

  const migration = getMigrationFiles(directory).find(
    (item) =>
      item.id === "202612090001_phase5b_contact_message_lifecycle"
  );

  assert.ok(migration);
  assert.equal(migration.spec.table, "contact_message_status");
  assert.equal(migration.spec.precondition.type, "TABLE_ABSENT");
  assert.equal(migration.spec.columns.length, 4);

  assert.deepEqual(
    migration.spec.indexes.idx_contact_message_status_lifecycle,
    ["archived_at", "read_at", "message_id"]
  );

  assert.equal(
    migration.spec.foreignKeys.fk_contact_message_status_message.referencedTable,
    "contact_messages"
  );

  assert.match(
    assertSingleStatement(migration.content, migration.file),
    /^CREATE TABLE contact_message_status/i
  );
});

test("contact lifecycle schema verifier checks its foreign-key target and delete/update rules", async () => {
  const migration = getMigrationFiles(
    path.resolve(__dirname, "../sql/migrations")
  ).find(
    (item) =>
      item.id === "202612090001_phase5b_contact_message_lifecycle"
  );

  const spec = migration.spec;
  let deleteRule = "CASCADE";

  const connection = {
    async query(sql) {
      if (/information_schema.TABLES/.test(sql)) {
        return [[{
          ENGINE: "InnoDB",
          TABLE_COLLATION: "utf8mb4_unicode_ci",
        }], []];
      }

      if (/information_schema.COLUMNS/.test(sql)) {
        return [
          spec.columns.map(([name, type, nullable, defaultValue, extra]) => ({
            COLUMN_NAME: name,
            COLUMN_TYPE: type,
            IS_NULLABLE: nullable,
            COLUMN_DEFAULT: defaultValue,
            EXTRA: extra,
          })),
          [],
        ];
      }

      if (/information_schema.STATISTICS/.test(sql)) {
        return [
          Object.entries(spec.indexes).flatMap(([name, columns]) =>
            columns.map((column, index) => ({
              INDEX_NAME: name,
              SEQ_IN_INDEX: index + 1,
              COLUMN_NAME: column,
              NON_UNIQUE: (spec.uniqueIndexes || []).includes(name) ? 0 : 1,
            }))
          ),
          [],
        ];
      }

      if (/information_schema.KEY_COLUMN_USAGE/.test(sql)) {
        return [[{
          CONSTRAINT_NAME: "fk_contact_message_status_message",
          COLUMN_NAME: "message_id",
          REFERENCED_TABLE_NAME: "contact_messages",
          REFERENCED_COLUMN_NAME: "message_id",
          UPDATE_RULE: "RESTRICT",
          DELETE_RULE: deleteRule,
        }], []];
      }

      throw new Error(`Unexpected schema query: ${sql}`);
    },
  };

  assert.equal(
    await verifyTableSchema(connection, "vamsha_vruksha", spec),
    true
  );

  deleteRule = "SET NULL";

  await assert.rejects(
    verifyTableSchema(connection, "vamsha_vruksha", spec),
    /Foreign key fk_contact_message_status_message/
  );
});
