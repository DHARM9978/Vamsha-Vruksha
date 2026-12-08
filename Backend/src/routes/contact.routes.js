"use strict";

const express = require("express");
const rateLimit = require("express-rate-limit");

const contactController = require("../controllers/contact.controller");
const { validateContactSubmission } = require("../validators/contact.validator");

const router = express.Router();

// Public contact submissions are limited by client IP to reduce spam.
// The app-level API limiter remains an additional global safeguard.
const contactSubmissionRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many contact submissions. Please try again later.",
  },
});

// Public endpoint: a visitor does not need to create an account to contact us.
router.post(
  "/",
  contactSubmissionRateLimiter,
  validateContactSubmission,
  contactController.submitContactMessage
);

module.exports = router;