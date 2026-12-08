"use strict";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 150;
const MAX_FAMILY_GOTHRA_LENGTH = 150;
const MIN_MESSAGE_LENGTH = 10;
const MAX_MESSAGE_LENGTH = 5000;

const isPlainObject = (value) => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const reject = (res, message) =>
  res.status(400).json({ success: false, message });

const validateContactSubmission = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return reject(res, "Request body must be a valid JSON object");
  }

  const allowedFields = new Set([
    "fullName",
    "email",
    "familyGothra",
    "message",
  ]);

  const unexpectedField = Object.keys(req.body).find(
    (field) => !allowedFields.has(field)
  );

  if (unexpectedField) {
    return reject(res, "Contact request contains an unsupported field");
  }

  const { fullName, email, familyGothra, message } = req.body;

  if (
    typeof fullName !== "string" ||
    fullName.trim().length < 2 ||
    fullName.trim().length > MAX_NAME_LENGTH
  ) {
    return reject(
      res,
      `Name must contain between 2 and ${MAX_NAME_LENGTH} characters`
    );
  }

  if (
    typeof email !== "string" ||
    email.trim().length === 0 ||
    email.trim().length > MAX_EMAIL_LENGTH ||
    !EMAIL_REGEX.test(email.trim())
  ) {
    return reject(res, "Please provide a valid email address (maximum 150 characters)");
  }

  let normalizedFamilyGothra = null;
  if (familyGothra !== undefined && familyGothra !== null) {
    if (typeof familyGothra !== "string") {
      return reject(res, "Family / Gothra must be text");
    }

    const trimmedFamilyGothra = familyGothra.trim();
    if (trimmedFamilyGothra.length > MAX_FAMILY_GOTHRA_LENGTH) {
      return reject(
        res,
        `Family / Gothra must not exceed ${MAX_FAMILY_GOTHRA_LENGTH} characters`
      );
    }

    normalizedFamilyGothra = trimmedFamilyGothra || null;
  }

  if (
    typeof message !== "string" ||
    message.trim().length < MIN_MESSAGE_LENGTH ||
    message.trim().length > MAX_MESSAGE_LENGTH
  ) {
    return reject(
      res,
      `Message must contain between ${MIN_MESSAGE_LENGTH} and ${MAX_MESSAGE_LENGTH} characters`
    );
  }

  // Store normalized non-secret input. The message body is intentionally
  // not logged by the controller, route, or request logger.
  req.body = {
    fullName: fullName.trim(),
    email: email.trim().toLowerCase(),
    familyGothra: normalizedFamilyGothra,
    message: message.trim(),
  };

  return next();
};

module.exports = {
  validateContactSubmission,
  MAX_NAME_LENGTH,
  MAX_EMAIL_LENGTH,
  MAX_FAMILY_GOTHRA_LENGTH,
  MIN_MESSAGE_LENGTH,
  MAX_MESSAGE_LENGTH,
};