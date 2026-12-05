"use strict";

const db = require("./src/config/db");

async function checkDatabase() {
  try {
    // 1. Check database connection
    const [info] = await db.query(`
      SELECT
        CONNECTION_ID() AS connection_id,
        DATABASE() AS active_database,
        @@hostname AS server_host,
        @@port AS server_port,
        @@version AS mysql_version,
        CURRENT_USER() AS mysql_user
    `);

    console.log("\n========== BACKEND CONNECTION ==========");
    console.table(info);

    // 2. Verify temporary Person 56
    const [person] = await db.query(`
      SELECT
        Person_Id,
        First_Name,
        Family_Id,
        Gotra_Id
      FROM person
      WHERE Person_Id = 56
    `);

    console.log("\n========== PERSON 56 ==========");
    console.table(person);

    if (person.length === 0) {
      console.log("Person 56 was not found. Stopping reference checks.");
      return;
    }

    // 3. Check whether Person 56 is a family head
    const [familyReferences] = await db.query(
      `SELECT * FROM family WHERE Head_Person_Id = ?`,
      [56]
    );

    console.log("\n========== FAMILY HEAD REFERENCES ==========");
    console.log("Reference count:", familyReferences.length);
    console.table(familyReferences);

    // 4. Check family relationships
    const [relationshipReferences] = await db.query(
      `SELECT *
       FROM family_relation
       WHERE Person_Id = ?
          OR Related_Person_Id = ?`,
      [56, 56]
    );

    console.log("\n========== FAMILY RELATIONSHIP REFERENCES ==========");
    console.log("Reference count:", relationshipReferences.length);
    console.table(relationshipReferences);

    // 5. Check user-person mappings
    const [userReferences] = await db.query(
      `SELECT *
       FROM user_person_link
       WHERE person_id = ?`,
      [56]
    );

    console.log("\n========== USER-PERSON REFERENCES ==========");
    console.log("Reference count:", userReferences.length);
    console.table(userReferences);

    console.log("\n========== CHECK COMPLETED ==========");
  } catch (error) {
    console.error("\nDATABASE CHECK FAILED:");
    console.error(error.message);
  } finally {
    await db.end();
  }
}

checkDatabase();