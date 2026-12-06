"use strict";

const validateFamilyDeletion = (req, res, next) => {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({
      success: false,
      message: "A JSON request body with a family-deletion reason is required",
    });
  }

  const reason = req.body.reason;
  if (typeof reason !== "string" || reason.trim().length < 5 || reason.trim().length > 500) {
    return res.status(400).json({
      success: false,
      message: "Family-deletion reason must be between 5 and 500 characters",
    });
  }

  return next();
};

module.exports = { validateFamilyDeletion };
