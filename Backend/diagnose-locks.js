
"use strict";

const db = require("./src/config/db");

async function diagnoseLocks() {
  try {
    // Show all currently active InnoDB transactions.
    const [transactions] = await db.query(`
      SELECT
        trx_id,
        trx_mysql_thread_id AS connection_id,
        trx_state,
        trx_started,
        trx_isolation_level,
        trx_rows_modified,
        trx_rows_locked,
        p.USER AS mysql_user,
        p.DB AS database_name,
        p.COMMAND AS command,
        p.TIME AS seconds_running,
        p.STATE AS process_state,
        p.INFO AS current_sql
      FROM information_schema.innodb_trx trx
      LEFT JOIN information_schema.processlist p
        ON p.ID = trx.trx_mysql_thread_id
      ORDER BY trx_started
    `);

    console.log("\n========== ACTIVE TRANSACTIONS ==========");
    console.table(transactions);

    // Show the locks currently held in our database.
    const [locks] = await db.query(`
      SELECT
        t.PROCESSLIST_ID AS connection_id,
        dl.ENGINE_TRANSACTION_ID AS transaction_id,
        dl.OBJECT_NAME AS table_name,
        dl.INDEX_NAME AS index_name,
        dl.LOCK_TYPE AS lock_type,
        dl.LOCK_MODE AS lock_mode,
        dl.LOCK_STATUS AS lock_status,
        dl.LOCK_DATA AS locked_data
      FROM performance_schema.data_locks dl
      LEFT JOIN performance_schema.threads t
        ON t.THREAD_ID = dl.THREAD_ID
      WHERE dl.OBJECT_SCHEMA = 'vamsha_vruksha'
      ORDER BY t.PROCESSLIST_ID, dl.OBJECT_NAME
    `);

    console.log("\n========== CURRENT DATABASE LOCKS ==========");
    console.table(locks);

  } catch (error) {
    console.error("\nLOCK DIAGNOSTIC FAILED:");
    console.error(error.message);
  } finally {
    await db.end();
  }
}

diagnoseLocks();
