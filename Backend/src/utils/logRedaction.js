const SENSITIVE_KEY_PARTS = [
  "password", "passwd", "pwd", "secret", "token", "authorization",
  "cookie", "otp", "email", "phone", "mobile", "address", "apikey",
  "jwt", "session", "stack", "credential", "refresh",
];

const normalizeKey = (key) => String(key).toLowerCase().replace(/[^a-z0-9]/g, "");

const isSensitiveKey = (key) => {
  const normalized = normalizeKey(key);
  return SENSITIVE_KEY_PARTS.some((part) => normalized.includes(part));
};

const redactMetadata = (value, seen = new WeakSet(), isRoot = true) => {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactMetadata(item, seen, false));
  }

  const safe = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    // Winston's top-level message is the static, authored log message.
    if (isRoot && ["level", "message", "timestamp"].includes(key)) {
      safe[key] = nestedValue;
    } else if (isSensitiveKey(key) || key.toLowerCase() === "message") {
      safe[key] = "[REDACTED]";
    } else {
      safe[key] = redactMetadata(nestedValue, seen, false);
    }
  }
  return safe;
};

module.exports = { redactMetadata };
