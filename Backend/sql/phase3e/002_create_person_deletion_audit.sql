-- Phase 3E-3: durable audit trail for Admin person deletion.
-- No foreign keys are intentional: audit history must survive later removal
-- of a person, family, or user account. The snapshot excludes contact details.
-- actor_user_id is BIGINT UNSIGNED to match user_login.user_id and the live DB.
CREATE TABLE IF NOT EXISTS person_deletion_audit (
  audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  person_id INT NOT NULL,
  family_id INT NULL,
  person_snapshot JSON NOT NULL,
  relationship_row_count INT UNSIGNED NOT NULL DEFAULT 0,
  relationship_pair_count INT UNSIGNED NOT NULL DEFAULT 0,
  revoked_user_count INT UNSIGNED NOT NULL DEFAULT 0,
  actor_user_id BIGINT UNSIGNED NOT NULL,
  actor_role VARCHAR(32) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (audit_id),
  KEY idx_person_deletion_audit_person_created (person_id, created_at),
  KEY idx_person_deletion_audit_family_created (family_id, created_at),
  KEY idx_person_deletion_audit_actor_created (actor_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
