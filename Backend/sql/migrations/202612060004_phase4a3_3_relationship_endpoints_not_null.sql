-- Tighten the relationship endpoint columns to match the existing application contract.
-- Existing NOT NULL check constraint and indexes are intentionally retained.
ALTER TABLE family_relation
  MODIFY COLUMN Person_Id INT NOT NULL,
  MODIFY COLUMN Related_Person_Id INT NOT NULL;
