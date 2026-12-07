const test = require("node:test");
const assert = require("node:assert/strict");
const { redactMetadata } = require("../src/utils/logRedaction");

test("preserves safe diagnostic fields such as errorName and errorCode", () => {
  const result = redactMetadata({ errorName: "DatabaseError", errorCode: "ER_LOCK_WAIT_TIMEOUT", requestId: "req-123" });
  assert.equal(result.errorName, "DatabaseError");
  assert.equal(result.errorCode, "ER_LOCK_WAIT_TIMEOUT");
  assert.equal(result.requestId, "req-123");
});

test("redacts sensitive keys at every nesting level", () => {
  const result = redactMetadata({ accessToken: "secret-token", user: { emailAddress: "person@example.com", phone: "123" } });
  assert.equal(result.accessToken, "[REDACTED]");
  assert.equal(result.user.emailAddress, "[REDACTED]");
  assert.equal(result.user.phone, "[REDACTED]");
});

test("redacts nested message fields but preserves Winston's root message", () => {
  const result = redactMetadata({ level: "error", message: "Static safe log event", context: { message: "raw database error" } });
  assert.equal(result.message, "Static safe log event");
  assert.equal(result.context.message, "[REDACTED]");
});

test("handles circular references without throwing", () => {
  const input = { requestId: "req-1" };
  input.self = input;
  const result = redactMetadata(input);
  assert.equal(result.self, "[Circular]");
});

test("does not mutate the original metadata", () => {
  const input = { password: "do-not-log", errorCode: "ER_TEST" };
  redactMetadata(input);
  assert.equal(input.password, "do-not-log");
});
