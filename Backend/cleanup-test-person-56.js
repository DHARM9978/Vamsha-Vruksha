
"use strict";

const db = require("./src/config/db");

async function verifyPerson() {
  try {
    const [person] = await db.query(
      `SELECT Person_Id, First_Name, Family_Id, Father_Name,
              Mother_Name, Gotra_Id
       FROM person
       WHERE Person_Id = ?`,
      [57]
    );

    console.log("\n========== PERSON 57 ==========");
    console.table(person);

    if (
      person.length !== 1 ||
      person[0].First_Name !== "Phase2_Gotra_Valid_Bharadwaja" ||
      Number(person[0].Gotra_Id) !== 4
    ) {
      throw new Error("Person 57 verification failed.");
    }

    const checks = [
      {
        label: "Family head",
        sql: "SELECT COUNT(*) AS total FROM family WHERE Head_Person_Id = ?",
      },
      {
        label: "Family relationships",
        sql: `SELECT COUNT(*) AS total FROM family_relation
              WHERE Person_Id = ? OR Related_Person_Id = ?`,
        params: [57, 57],
      },
      {
        label: "User-person links",
        sql: "SELECT COUNT(*) AS total FROM user_person_link WHERE person_id = ?",
      },
    ];

    console.log("\n========== REFERENCE CHECKS ==========");

    for (const check of checks) {
      const params = check.params || [57];
      const [rows] = await db.query(check.sql, params);

      console.log(`${check.label}: ${rows[0].total}`);
    }
  } catch (error) {
    console.error("Verification failed:", error.message);
  } finally {
    await db.end();
  }
}

verifyPerson();
