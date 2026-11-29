const winston = require("winston");
const fs = require("fs");
const path = require("path");

const logDirectory = path.join(__dirname, "../../logs");

// Create logs directory automatically
if (!fs.existsSync(logDirectory)) {
  fs.mkdirSync(logDirectory, { recursive: true });
}

const isProduction = process.env.NODE_ENV === "production";

const logLevel =
  process.env.LOG_LEVEL || (isProduction ? "info" : "debug");

// Redact sensitive metadata before it reaches any log transport.
// Keep log messages static; pass diagnostic context as metadata.
const SENSITIVE_KEY_PATTERN =
  /password|passwd|pwd|secret|token|authorization|cookie|otp|email|phone|mobile|address|api[_-]?key|jwt|session|stack|error|refresh|credential/i;

const redactValue = (value, seen = new WeakSet()) => {
  if (value === null || typeof value !== "object") {
    return value;
  }

  if (seen.has(value)) {
    return "[Circular]";
  }

  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }

  const safeObject = {};

  for (const [key, nestedValue] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key) || key.toLowerCase() === "message") {
      safeObject[key] = "[REDACTED]";
    } else {
      safeObject[key] = redactValue(nestedValue, seen);
    }
  }

  return safeObject;
};

const redactSensitiveMetadata = winston.format((info) => {
  const seen = new WeakSet();

  for (const key of Object.keys(info)) {
    // Preserve Winston's actual log message and core formatting fields.
    // All additional metadata is sanitized recursively.
    if (["level", "message", "timestamp"].includes(key)) {
      continue;
    }

    if (SENSITIVE_KEY_PATTERN.test(key) || key.toLowerCase() === "stack") {
      info[key] = "[REDACTED]";
    } else {
      info[key] = redactValue(info[key], seen);
    }
  }

  return info;
});

// Console format
const consoleFormat = winston.format.combine(
  winston.format.colorize(),
  winston.format.timestamp({
    format: "YYYY-MM-DD HH:mm:ss"
  }),
  redactSensitiveMetadata(),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const extra = Object.keys(meta).length
      ? JSON.stringify(meta)
      : "";

    return `${timestamp} [${level}]: ${message} ${extra}`;
  })
);

// File format
const fileFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  redactSensitiveMetadata(),
  winston.format.json()
);

const logger = winston.createLogger({
  level: logLevel,

  transports: [
    // Console output
    new winston.transports.Console({
      format: consoleFormat
    }),

    // Application log: info, warnings and errors
    new winston.transports.File({
      filename: path.join(logDirectory, "application.log"),
      level: "info",
      format: fileFormat,
      maxsize: 5 * 1024 * 1024,
      maxFiles: 5
    }),

    // Error-only log
    new winston.transports.File({
      filename: path.join(logDirectory, "error.log"),
      level: "error",
      format: fileFormat,
      maxsize: 5 * 1024 * 1024,
      maxFiles: 5
    }),

    // Detailed debug log
    new winston.transports.File({
      filename: path.join(logDirectory, "debug.log"),
      level: "debug",
      format: fileFormat,
      maxsize: 5 * 1024 * 1024,
      maxFiles: 5
    })
  ],

  exitOnError: false
});

module.exports = logger;