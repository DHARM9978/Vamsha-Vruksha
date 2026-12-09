
"use strict";

const ALLOWED_STATUSES = new Set(["all", "unread", "read", "archived"]);
const ALLOWED_UPDATE_STATUSES = new Set(["read", "archived", "active"]);

const MAX_PAGE = 1000000;
const MAX_PAGE_SIZE = 100;
const MAX_SEARCH_LENGTH = 100;

const reject = (res, message) =>
  res.status(400).json({ success: false, message });

const parsePositiveInteger = (value, fallback, maximum) => {
  if (value === undefined) return fallback;

  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    return null;
  }

  return parsed;
};

const validateListContactMessages = (req, res, next) => {
  const allowed = new Set(["page", "pageSize", "status", "search"]);

  if (Object.keys(req.query).some((key) => !allowed.has(key))) {
    return reject(res, "Contact message query contains an unsupported parameter");
  }

  const page = parsePositiveInteger(req.query.page, 1, MAX_PAGE);
  const pageSize = parsePositiveInteger(req.query.pageSize, 20, MAX_PAGE_SIZE);
  const status = req.query.status === undefined ? "all" : req.query.status;
  const search = req.query.search === undefined ? "" : req.query.search;

  if (page === null || pageSize === null) {
    return reject(
      res,
      "Page and pageSize must be valid positive integers within the allowed limits"
    );
  }

  if (typeof status !== "string" || !ALLOWED_STATUSES.has(status)) {
    return reject(res, "Status must be all, unread, read or archived");
  }

  if (typeof search !== "string" || search.trim().length > MAX_SEARCH_LENGTH) {
    return reject(res, `Search must not exceed ${MAX_SEARCH_LENGTH} characters`);
  }

  req.contactMessageQuery = {
    page,
    pageSize,
    status,
    search: search.trim(),
  };

  return next();
};

const validateContactMessageId = (req, res, next) => {
  const { messageId } = req.params;

  if (
    typeof messageId !== "string" ||
    !/^[1-9]\d{0,19}$/.test(messageId) ||
    BigInt(messageId) > 18446744073709551615n
  ) {
    return reject(res, "Contact message ID must be a valid BIGINT UNSIGNED value");
  }

  req.contactMessageId = messageId;
  return next();
};

const validateContactMessageStatus = (req, res, next) => {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    return reject(res, "Request body must be a valid JSON object");
  }

  const keys = Object.keys(req.body);

  if (keys.length !== 1 || keys[0] !== "status") {
    return reject(res, "Request body must contain only the status field");
  }

  if (
    typeof req.body.status !== "string" ||
    !ALLOWED_UPDATE_STATUSES.has(req.body.status)
  ) {
    return reject(res, "Status must be read, archived or active");
  }

  req.contactMessageStatus = req.body.status;
  return next();
};

module.exports = {
  validateListContactMessages,
  validateContactMessageId,
  validateContactMessageStatus,
  MAX_PAGE,
  MAX_PAGE_SIZE,
  MAX_SEARCH_LENGTH,
};
