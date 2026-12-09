
-- Store Admin inbox lifecycle metadata separately from immutable submissions.
-- Existing contact_messages rows remain unchanged and are unread until a status row exists.

CREATE TABLE contact_message_status (
    message_id BIGINT UNSIGNED NOT NULL,
    read_at TIMESTAMP NULL DEFAULT NULL,
    archived_at TIMESTAMP NULL DEFAULT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (message_id),
    KEY idx_contact_message_status_lifecycle (archived_at, read_at, message_id),
    CONSTRAINT fk_contact_message_status_message
        FOREIGN KEY (message_id)
        REFERENCES contact_messages (message_id)
        ON UPDATE RESTRICT
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
