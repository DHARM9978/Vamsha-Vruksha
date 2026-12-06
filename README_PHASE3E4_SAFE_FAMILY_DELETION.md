# Vamsha Vruksha — Phase 3E-4 Safe Family Deletion

## Scope

This patch replaces the previous Admin family-delete implementation with a reason-required, fully audited transaction.

Endpoint:

`DELETE /api/families/:familyId`

The request must include a JSON body:

```json
{
  "reason": "Approved family archival or deletion reason"
}
```

Only an authenticated Admin is allowed to call it.

## Safeguards

- Validates the family ID, Admin actor, and a 5–500 character reason.
- Locks the family first, then all members, affected relationships, and account links.
- Validates that a non-NULL `family.Head_Person_Id` actually belongs to the family.
- Captures a family snapshot and minimal per-person snapshots. Contact numbers, email, and addresses are deliberately excluded.
- Writes one `family_deletion_audit` summary record.
- Writes existing `family_relation_audit` DELETE entries, grouped by undirected relationship pair. This includes cross-family links such as spouse relationships.
- Writes one `person_deletion_audit` entry per deleted person.
- Verifies linked accounts exist and are ordinary `User` accounts.
- Writes/upserts `user_person_link_revocation` markers before deleting account links.
- Removes affected relationship rows, then account links, clears the canonical head pointer, deletes family members, and deletes the family row.
- Checks affected-row counts and rolls back the complete transaction on any mismatch or audit failure.
- The new family audit table intentionally has no FK to source records, so deletion history persists.

An empty family can be deleted only if its canonical head is NULL. If the stored head is not among the locked members, deletion stops with HTTP 409 for data-integrity review.

## Files in this patch

- `Backend/src/services/family.service.js`
- `Backend/src/controllers/family.controller.js`
- `Backend/src/routes/family.routes.js`
- `Backend/src/validators/familyDeletion.validator.js` (new)
- `Backend/test/familyDeletion.test.js` (new)
- `Backend/sql/phase3e/003_create_family_deletion_audit.sql` (new)

## Installation

1. Stop the backend server.
2. Run the GUI installer and choose this ZIP and the project root folder containing `Backend` and `Frontend`.
3. Confirm the installer created a timestamped backup under `backups/phase3e4_...`.
4. In MySQL Workbench, select the `vamsha_vruksha` schema and execute:
   `Backend/sql/phase3e/003_create_family_deletion_audit.sql`
5. Verify the migration:

```sql
SHOW COLUMNS FROM family_deletion_audit;
SHOW INDEX FROM family_deletion_audit;
```

6. Run tests from the `Backend` directory:

```powershell
node --test test/familyDeletion.test.js
node --test test/familyHeadAssignment.test.js test/personDeletion.test.js test/familyDeletion.test.js test/familyTreeTraversal.test.js
```

7. Restart the backend.

## API verification

Use a non-production/test family with a database backup, not a real family. Safe live checks can verify only that a Normal User receives HTTP 403 and that an Admin request with a missing family ID receives HTTP 404. Do not perform a successful deletion against production family data.

Normal User test:

`DELETE /api/families/:familyId` with a valid family ID and a body reason. Expected: HTTP 403, no data changes.

Admin not-found test:

`DELETE /api/families/2147483647` with a body reason (only after confirming this ID is not used). Expected: HTTP 404, no data changes.

## Expected success response shape

```json
{
  "success": true,
  "message": "Family and associated people deleted successfully; relationship, account-revocation, person, and family audit records were committed",
  "data": {
    "familyId": 123,
    "deletedPersonCount": 4,
    "deletedRelationshipRows": 6,
    "deletedRelationshipPairs": 4,
    "revokedUserCount": 1
  }
}
```

Counts are examples only; the endpoint returns actual affected counts.

## Important

Installation copies code and SQL only. The SQL migration must be run separately in MySQL Workbench. No existing database records are deleted by the installer or migration.
