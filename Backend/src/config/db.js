
const mysql = require("mysql2/promise");
// const fs = require("fs");
// const path = require("path");

require("dotenv").config();

// const caPath = path.join(__dirname, "../../certs/tidb-ca.pem");
// const caCertificate = fs.readFileSync(caPath, "utf8");

const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,

  // ssl: {
  //   ca: caCertificate,
  //   minVersion: "TLSv1.2",
  //   rejectUnauthorized: true,
  // },

  ssl:
    process.env.NODE_ENV === "production"
      ? {
          minVersion: "TLSv1.2",
          rejectUnauthorized: true,
        }
      : undefined,

  dateStrings: ["DATE"],
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  enableKeepAlive: true,
  connectTimeout: 10000,
});

module.exports = db;
