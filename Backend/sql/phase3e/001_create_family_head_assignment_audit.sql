-- Phase 3E-2: durable audit trail for Admin family-head reassignment.
-- Run once in the vamsha_vruksha database before enabling the endpoint.
-- No foreign keys are intentional: audit history should survive later removal
-- of a family, person, or user account.

CREATE TABLE IF NOT EXISTS family_head_assignment_audit (
  audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  family_id INT NOT NULL,
  previous_head_person_id INT NULL,
  new_head_person_id INT NOT NULL,
  actor_user_id BIGINT UNSIGNED NOT NULL,
  actor_role VARCHAR(32) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (audit_id),
  KEY idx_family_head_assignment_audit_family_created (family_id, created_at),
  KEY idx_family_head_assignment_audit_actor_created (actor_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
