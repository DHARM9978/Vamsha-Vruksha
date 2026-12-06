"use strict";
const reject = (res, message) => res.status(400).json({ success: false, message });
const isPositiveInteger = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0;
};
const validateFamilyHeadAssignment = (req, res, next) => {
  if (!isPositiveInteger(req.params?.familyId)) return reject(res, "A valid family ID is required");
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) return reject(res, "Request body must be a valid JSON object");
  if (!isPositiveInteger(req.body.headPersonId)) return reject(res, "headPersonId must be a positive integer");
  if (typeof req.body.reason !== "string" || !req.body.reason.trim() || req.body.reason.trim().length > 500) {
    return reject(res, "A reassignment reason is required and cannot exceed 500 characters");
  }
  // Actor identity and role are taken from authentication, never client input.
  return next();
};
module.exports = { validateFamilyHeadAssignment };
