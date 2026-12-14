
"use strict";

const db = require("../config/db");
const mysql = require("mysql2/promise");

const STATUS_FILTERS = {
  all: "",
  unread: "(cms.message_id IS NULL OR (cms.archived_at IS NULL AND cms.read_at IS NULL))",
  read: "cms.archived_at IS NULL AND cms.read_at IS NOT NULL",
  archived: "cms.archived_at IS NOT NULL",
};

const mapMessage = (row) => {
  const archived = row.archived_at !== null && row.archived_at !== undefined;
  const read = row.read_at !== null && row.read_at !== undefined;

  return {
    messageId: String(row.message_id),
    fullName: row.full_name,
    email: row.email,
    familyGothra: row.family_gothra,
    message: row.message,
    createdAt: row.created_at,
    readAt: row.read_at,
    archivedAt: row.archived_at,
    updatedAt: row.updated_at || null,
    status: archived ? "archived" : read ? "read" : "unread",
  };
};

const buildWhere = ({ status, search }) => {
  const clauses = [];
  const params = [];
  const statusClause = STATUS_FILTERS[status];

  if (statusClause) clauses.push(statusClause);

  if (search) {
    const term = `%${search}%`;
    clauses.push(
      "(cm.full_name LIKE ? OR cm.email LIKE ? OR cm.family_gothra LIKE ? OR cm.message LIKE ?)"
    );
    params.push(term, term, term, term);
  }

  return {
    sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "",
    params,
  };
};

const JOIN_STATUS =
  "LEFT JOIN contact_message_status cms ON cms.message_id = cm.message_id";

const SELECT_FIELDS = `
  cm.message_id,
  cm.full_name,
  cm.email,
  cm.family_gothra,
  cm.message,
  cm.created_at,
  cms.read_at,
  cms.archived_at,
  cms.updated_at
`;

const listContactMessages = async ({ page, pageSize, status, search }) => {
  const where = buildWhere({ status, search });
  const offset = (page - 1) * pageSize;

  const [[countRows], [messageRows], [unreadRows]] = await Promise.all([
    db.execute(
      `SELECT COUNT(*) AS total
         FROM contact_messages cm
         ${JOIN_STATUS}
         ${where.sql}`,
      where.params
    ),

    db.execute(
      `SELECT ${SELECT_FIELDS}
         FROM contact_messages cm
         ${JOIN_STATUS}
         ${where.sql}
        ORDER BY cm.created_at DESC, cm.message_id DESC
        LIMIT ? OFFSET ?`,
      [
        ...where.params,
        mysql.TypedParameter.LONGLONG(pageSize),
        mysql.TypedParameter.LONGLONG(offset),
      ]
    ),

    db.execute(
      `SELECT COUNT(*) AS unread_count
         FROM contact_messages cm
         ${JOIN_STATUS}
        WHERE cms.message_id IS NULL
           OR (cms.read_at IS NULL AND cms.archived_at IS NULL)`
    ),
  ]);

  const total = Number(countRows?.[0]?.total || 0);

  return {
    messages: (messageRows || []).map(mapMessage),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    },
    unreadCount: Number(unreadRows?.[0]?.unread_count || 0),
  };
};

const getContactMessageById = async (messageId) => {
  const [rows] = await db.execute(
    `SELECT ${SELECT_FIELDS}
       FROM contact_messages cm
       ${JOIN_STATUS}
      WHERE cm.message_id = ?
      LIMIT 1`,
    [messageId]
  );

  return rows?.[0] ? mapMessage(rows[0]) : null;
};

const updateContactMessageStatus = async (messageId, status) => {
  if (status === "read") {
    await db.execute(
      `INSERT INTO contact_message_status (message_id, read_at, archived_at)
       SELECT message_id, CURRENT_TIMESTAMP, NULL
         FROM contact_messages
        WHERE message_id = ?
       ON DUPLICATE KEY UPDATE
         read_at = COALESCE(read_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP`,
      [messageId]
    );
  } else if (status === "archived") {
    await db.execute(
      `INSERT INTO contact_message_status (message_id, read_at, archived_at)
       SELECT message_id, NULL, CURRENT_TIMESTAMP
         FROM contact_messages
        WHERE message_id = ?
       ON DUPLICATE KEY UPDATE
         archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP`,
      [messageId]
    );
  } else {
    await db.execute(
      `UPDATE contact_message_status
          SET archived_at = NULL,
              updated_at = CURRENT_TIMESTAMP
        WHERE message_id = ?
          AND archived_at IS NOT NULL`,
      [messageId]
    );
  }

  // The final lookup also distinguishes a missing message from a no-op update.
  return getContactMessageById(messageId);
};

const getUnreadContactMessageCount = async () => {
  const [rows] = await db.execute(
    `SELECT COUNT(*) AS unread_count
       FROM contact_messages cm
       ${JOIN_STATUS}
      WHERE cms.message_id IS NULL
         OR (cms.read_at IS NULL AND cms.archived_at IS NULL)`
  );

  return Number(rows?.[0]?.unread_count || 0);
};

module.exports = {
  listContactMessages,
  getContactMessageById,
  updateContactMessageStatus,
  getUnreadContactMessageCount,
};
