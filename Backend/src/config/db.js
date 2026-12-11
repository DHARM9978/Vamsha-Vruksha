
"use strict";

const mysql = require("mysql2/promise");
require("dotenv").config();

const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,

  // TiDB Cloud Starter requires TLS.
  ssl: {
    minVersion: "TLSv1.2",
  },

  dateStrings: ["DATE"],

  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,

  enableKeepAlive: true,
  connectTimeout: 10000,
});

module.exports = db;
