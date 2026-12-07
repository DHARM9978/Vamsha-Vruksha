"use strict";

const STALE_AFTER_DAYS = 30;
const MANUAL_REVIEW_AFTER_DAYS = 90;

const LIFECYCLE_STAGE = Object.freeze({
  PENDING_VERIFICATION: "PENDING_VERIFICATION",
  STALE_REVIEW: "STALE_REVIEW",
  MANUAL_REVIEW_REQUIRED: "MANUAL_REVIEW_REQUIRED",
});

function classifyPendingAccountAge(ageDays) {
  if (!Number.isInteger(ageDays) || ageDays < 0) {
    throw new TypeError("ageDays must be a non-negative integer");
  }

  if (ageDays >= MANUAL_REVIEW_AFTER_DAYS) {
    return LIFECYCLE_STAGE.MANUAL_REVIEW_REQUIRED;
  }

  if (ageDays >= STALE_AFTER_DAYS) {
    return LIFECYCLE_STAGE.STALE_REVIEW;
  }

  return LIFECYCLE_STAGE.PENDING_VERIFICATION;
}

function lifecycleStageFromAgeBucket(ageBucket) {
  switch (ageBucket) {
    case "pending_under_30_days":
      return LIFECYCLE_STAGE.PENDING_VERIFICATION;
    case "stale_30_to_89_days":
      return LIFECYCLE_STAGE.STALE_REVIEW;
    case "manual_review_90_days_or_more":
      return LIFECYCLE_STAGE.MANUAL_REVIEW_REQUIRED;
    default:
      throw new Error(`Unknown pending-account age bucket: ${ageBucket}`);
  }
}

module.exports = {
  STALE_AFTER_DAYS,
  MANUAL_REVIEW_AFTER_DAYS,
  LIFECYCLE_STAGE,
  classifyPendingAccountAge,
  lifecycleStageFromAgeBucket,
};
