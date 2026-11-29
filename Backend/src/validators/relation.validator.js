const validatePersonPayload = (req, res, next) => {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({
      success: false,
      message: "Request body must be a JSON object",
    });
  }

  if (
    typeof req.body.firstName !== "string" ||
    !req.body.firstName.trim()
  ) {
    return res.status(400).json({
      success: false,
      message: "firstName is required and must be a non-empty string",
    });
  }

  next();
};


const validateGenderCorrection = (req, res, next) => {
  const body = req.body;

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({
      success: false,
      message: "Request body must be a JSON object",
    });
  }

  const allowedFields = new Set(["gender", "reason"]);
  const unsupportedFields = Object.keys(body).filter(
    (field) => !allowedFields.has(field)
  );

  if (unsupportedFields.length > 0) {
    return res.status(400).json({
      success: false,
      message: "Request body contains unsupported fields",
      unsupportedFields,
    });
  }

  if (!["Male", "Female"].includes(body.gender)) {
    return res.status(400).json({
      success: false,
      message: "gender must be either Male or Female",
    });
  }

  if (
    typeof body.reason !== "string" ||
    body.reason.trim().length < 5 ||
    body.reason.trim().length > 500
  ) {
    return res.status(400).json({
      success: false,
      message: "Correction reason must be between 5 and 500 characters",
    });
  }

  return next();
};

module.exports = {
  validatePersonPayload,
  validateGenderCorrection,
};
