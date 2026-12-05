
"use strict";

const db = require("./src/config/db");

const PERSON_ID = 57;
const EXPECTED_NAME = "Phase2_Gotra_Valid_Bharadwaja";

const quoteIdentifier = (value) =>
  `\`${String(value).replace(/`/g, "``")}\``;

async function cleanupPerson() {
  let connection;
  let transactionStarted = false;

  try {
    connection = await db.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    // Verify the exact temporary record.
    const [people] = await connection.execute(
      `SELECT Person_Id, First_Name, Family_Id, Gotra_Id
       FROM person
       WHERE Person_Id = ?
       FOR UPDATE`,
      [PERSON_ID]
    );

    console.log("\n========== PERSON VERIFICATION ==========");
    console.table(people);

    if (
      people.length !== 1 ||
      people[0].First_Name !== EXPECTED_NAME ||
      Number(people[0].Family_Id) !== 3 ||
      Number(people[0].Gotra_Id) !== 4
    ) {
      throw new Error("Person verification failed. Deletion cancelled.");
    }

    // Discover every foreign key referencing person.Person_Id.
    const [foreignKeys] = await connection.execute(`
      SELECT TABLE_NAME, COLUMN_NAME
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
        AND REFERENCED_TABLE_SCHEMA = DATABASE()
        AND REFERENCED_TABLE_NAME = 'person'
        AND REFERENCED_COLUMN_NAME = 'Person_Id'
    `);

    const references = [];

    for (const fk of foreignKeys) {
      const table = quoteIdentifier(fk.TABLE_NAME);
      const column = quoteIdentifier(fk.COLUMN_NAME);

      const [rows] = await connection.execute(
        `SELECT COUNT(*) AS total
         FROM ${table}
         WHERE ${column} = ?`,
        [PERSON_ID]
      );

      references.push({
        table: fk.TABLE_NAME,
        column: fk.COLUMN_NAME,
        matching_rows: Number(rows[0].total)
      });
    }

    console.log("\n========== FOREIGN KEY REFERENCES ==========");
    console.table(references);

    if (references.some((item) => item.matching_rows > 0)) {
      throw new Error("Foreign-key references found. Deletion cancelled.");
    }

    // Delete only the verified test record.
    const [result] = await connection.execute(
      `DELETE FROM person
       WHERE Person_Id = ?
         AND First_Name = ?
         AND Family_Id = ?
         AND Gotra_Id = ?`,
      [PERSON_ID, EXPECTED_NAME, 3, 4]
    );

    if (result.affectedRows !== 1) {
      throw new Error("Expected exactly one record to be deleted.");
    }

    await connection.commit();
    transactionStarted = false;

    console.log("\nSUCCESS: Temporary Person 57 deleted.");

    const [remaining] = await connection.execute(
      `SELECT Person_Id, First_Name
       FROM person
       WHERE Person_Id = ?`,
      [PERSON_ID]
    );

    console.log("\n========== DELETION VERIFICATION ==========");
    console.log("Remaining records:", remaining.length);
    console.table(remaining);

  } catch (error) {
    if (connection && transactionStarted) {
      await connection.rollback();
      transactionStarted = false;
      console.log("\nTransaction rolled back.");
    }

    console.error("\nCLEANUP FAILED:");
    console.error(error.message);
    process.exitCode = 1;

  } finally {
    if (connection) connection.release();
    await db.end();
  }
}

cleanupPerson();
