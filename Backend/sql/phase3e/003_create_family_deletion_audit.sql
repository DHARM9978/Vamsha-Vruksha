USE vamsha_vruksha;

-- Permanent family-level deletion ledger. Deliberately no foreign keys:
-- these snapshots must remain after the family and its people are removed.
CREATE TABLE IF NOT EXISTS family_deletion_audit (
    audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    family_id INT NOT NULL,
    family_snapshot JSON NOT NULL,
    person_snapshots JSON NOT NULL,
    person_count INT UNSIGNED NOT NULL DEFAULT 0,
    relationship_row_count INT UNSIGNED NOT NULL DEFAULT 0,
    relationship_pair_count INT UNSIGNED NOT NULL DEFAULT 0,
    revoked_user_count INT UNSIGNED NOT NULL DEFAULT 0,
    actor_user_id BIGINT UNSIGNED NOT NULL,
    actor_role VARCHAR(32) NOT NULL,
    reason VARCHAR(500) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (audit_id),
    KEY idx_family_deletion_audit_family_created (family_id, created_at),
    KEY idx_family_deletion_audit_actor_created (actor_user_id, created_at)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;
