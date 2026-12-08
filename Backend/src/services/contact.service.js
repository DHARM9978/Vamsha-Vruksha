"use strict";

const db = require("../config/db");

/**
 * Persist one public contact submission.
 *
 * A single parameterized INSERT is atomic in MySQL/InnoDB, so a separate
 * transaction is unnecessary. All user-controlled values are parameters;
 * no message contents or sender details are written to application logs.
 */
const createContactMessage = async ({
  fullName,
  email,
  familyGothra,
  message,
}) => {
  const [result] = await db.execute(
    `INSERT INTO contact_messages
      (full_name, email, family_gothra, message)
     VALUES (?, ?, ?, ?)`,
    [fullName, email, familyGothra || null, message]
  );

  if (!result || !result.insertId || Number(result.affectedRows) !== 1) {
    throw new Error("Contact message could not be saved");
  }

  // Return the identifier as a string to avoid JSON precision loss for
  // BIGINT UNSIGNED identifiers.
  return {
    messageId: String(result.insertId),
  };
};

module.exports = {
  createContactMessage,
};