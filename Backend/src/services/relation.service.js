const pool = require("../config/db");
const mysql = require("mysql2/promise");
const logger = require("../utils/logger");

const getSafeErrorName = (error) =>
  typeof error?.name === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.name)
    ? error.name
    : "Error";

const getSafeErrorCode = (error) =>
  typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/.test(error.code)
    ? error.code
    : undefined;

// ======================================================
// CONSTANTS
// ======================================================

const RELATION_TYPES = [
  "Father",
  "Mother",
  "Son",
  "Daughter",
  "Brother",
  "Sister",
  "Husband-Wife",
  "Wife-Husband",
];

const SPOUSE_RELATIONS = [
  "Husband-Wife",
  "Wife-Husband",
];

// Multiple spouse records are intentionally supported. The current schema
// has no marriage status, start/end dates, or divorce/deceased marker, so a
// hard one-spouse cap could reject valid historical or remarriage records.
// Duplicate links for the same pair are still blocked transactionally.

// ======================================================
// COMMON HELPERS
// ======================================================

const createError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const parsePositiveId = (value, fieldName) => {
  const id = Number(value);

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw createError(
      `${fieldName} must be a valid positive integer`
    );
  }

  return id;
};

const validateRelationType = (relationType) => {
  if (
    typeof relationType !== "string" ||
    !RELATION_TYPES.includes(relationType)
  ) {
    throw createError(
      `Invalid relationType. Allowed values: ${RELATION_TYPES.join(", ")}`
    );
  }

  return relationType;
};

const isSpouseRelation = (relationType) => {
  return SPOUSE_RELATIONS.includes(relationType);
};

const rollbackSafely = async (connection) => {
  try {
    await connection.rollback();
  } catch (error) {
    // Preserve the original error.
  }
};

const validateCorrectionReason = (reason) => {
  if (typeof reason !== "string") {
    throw createError("A correction reason is required");
  }

  const normalized = reason.trim();
  if (normalized.length < 5 || normalized.length > 500) {
    throw createError("Correction reason must be between 5 and 500 characters");
  }

  return normalized;
};

const validateAuditActor = (actor = {}) => {
  const actorUserId = parsePositiveId(actor.userId, "actorUserId");
  if (actor.role !== "Admin") {
    throw createError("Only an Admin can change a relationship", 403);
  }

  return {
    actorUserId,
    actorRole: actor.role,
  };
};

const writeRelationshipAudit = async (connection, event) => {
  await connection.execute(
    `INSERT INTO family_relation_audit
     (
       action,
       reference_relation_id,
       old_person_id,
       old_related_person_id,
       new_person_id,
       new_related_person_id,
       old_snapshot,
       new_snapshot,
       reason,
       actor_user_id,
       actor_role,
       created_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [
      event.action,
      event.referenceRelationId ?? null,
      event.oldPersonId ?? null,
      event.oldRelatedPersonId ?? null,
      event.newPersonId ?? null,
      event.newRelatedPersonId ?? null,
      event.oldSnapshot == null ? null : JSON.stringify(event.oldSnapshot),
      event.newSnapshot == null ? null : JSON.stringify(event.newSnapshot),
      event.reason,
      event.actorUserId,
      event.actorRole,
    ]
  );
};

const mapAuditSnapshot = (rows) =>
  rows.map((row) => ({
    relationId: Number(row.Relation_Id),
    personId: Number(row.Person_Id),
    relatedPersonId: Number(row.Related_Person_Id),
    relationType: row.Relation_Type,
  }));

// ======================================================
// REVERSE RELATIONSHIP LOGIC
// ======================================================

const getGenderLabel = (
  gender,
  maleLabel,
  femaleLabel
) => {
  const normalizedGender = String(gender || "")
    .trim()
    .toLowerCase();

  if (normalizedGender === "male") {
    return maleLabel;
  }

  if (normalizedGender === "female") {
    return femaleLabel;
  }

  throw createError(
    "Cannot determine reverse relationship because the person's gender is missing or unsupported"
  );
};

const getReverseRelationType = (
  relationType,
  relatedPersonGender
) => {
  switch (relationType) {
    case "Father":
    case "Mother":
      return getGenderLabel(
        relatedPersonGender,
        "Son",
        "Daughter"
      );

    case "Son":
    case "Daughter":
      return getGenderLabel(
        relatedPersonGender,
        "Father",
        "Mother"
      );

    case "Brother":
    case "Sister":
      return getGenderLabel(
        relatedPersonGender,
        "Brother",
        "Sister"
      );

    case "Husband-Wife":
      return "Wife-Husband";

    case "Wife-Husband":
      return "Husband-Wife";

    default:
      throw createError(
        "Unsupported relationship type"
      );
  }
};

// ======================================================
// FETCH AND LOCK TWO PEOPLE
// ======================================================

const getPeopleForRelation = async (
  connection,
  personId,
  relatedPersonId
) => {
  const [people] = await connection.execute(
    `SELECT
       Person_Id,
       Family_Id,
       Gender,
       First_Name,
       Last_Name
     FROM person
     WHERE Person_Id IN (?, ?)
     ORDER BY Person_Id ASC
     FOR UPDATE`,
    [personId, relatedPersonId]
  );

  if (people.length !== 2) {
    throw createError(
      "One or both people were not found",
      404
    );
  }

  const person = people.find(
    (item) => Number(item.Person_Id) === personId
  );

  const relatedPerson = people.find(
    (item) =>
      Number(item.Person_Id) === relatedPersonId
  );

  if (!person || !relatedPerson) {
    throw createError(
      "One or both people were not found",
      404
    );
  }

  return {
    person,
    relatedPerson,
  };
};

// ======================================================
// RELATIONSHIP SEMANTIC AND INTEGRITY VALIDATION
// ======================================================

const normalizeGender = (gender) => {
  const value = String(gender || "").trim().toLowerCase();
  if (value === "male" || value === "m") return "male";
  if (value === "female" || value === "f") return "female";
  return null;
};

const validateRelationGender = (person, relatedPerson, relationType) => {
  const sourceGender = normalizeGender(person.Gender);
  const targetGender = normalizeGender(relatedPerson.Gender);

  const expectedSourceGender = {
    Father: "male",
    Mother: "female",
    Son: "male",
    Daughter: "female",
    Brother: "male",
    Sister: "female",
    "Husband-Wife": "male",
    "Wife-Husband": "female",
  }[relationType];

  if (!sourceGender || !targetGender) {
    throw createError(
      "Both people must have a supported gender (Male or Female) before this relationship can be created"
    );
  }

  if (sourceGender !== expectedSourceGender) {
    throw createError(
      `${relationType} is not valid for a ${sourceGender} person`
    );
  }

  if (relationType === "Husband-Wife" && targetGender !== "female") {
    throw createError("Husband-Wife requires the related person to be Female");
  }

  if (relationType === "Wife-Husband" && targetGender !== "male") {
    throw createError("Wife-Husband requires the related person to be Male");
  }
};

const validateFamilyRelationship = (person, relatedPerson, relationType) => {
  if (isSpouseRelation(relationType)) {
    // Spouses may belong to different family records.
    return;
  }

  if (
    person.Family_Id === null || person.Family_Id === undefined ||
    relatedPerson.Family_Id === null || relatedPerson.Family_Id === undefined
  ) {
    throw createError(
      "Both people must belong to a family before adding a non-spouse relationship"
    );
  }

  if (Number(person.Family_Id) !== Number(relatedPerson.Family_Id)) {
    throw createError(
      "Non-spouse relationships must be between people in the same family"
    );
  }
};

const isParentChildRelation = (relationType) =>
  ["Father", "Mother", "Son", "Daughter"].includes(relationType);

const getParentChildEndpoints = (personId, relatedPersonId, relationType) => {
  if (relationType === "Father" || relationType === "Mother") {
    return { parentId: personId, childId: relatedPersonId };
  }
  if (relationType === "Son" || relationType === "Daughter") {
    return { parentId: relatedPersonId, childId: personId };
  }
  return null;
};

const makePairKey = (firstId, secondId) => {
  const low = Math.min(Number(firstId), Number(secondId));
  const high = Math.max(Number(firstId), Number(secondId));
  return `${low}:${high}`;
};

// Serialize parent/child graph mutations so two concurrent requests cannot
// independently pass the cycle test and then create a directed ancestry loop.
const PARENT_GRAPH_LOCK_NAME = "vv_parent_graph_integrity";

const acquireParentGraphLock = async (connection) => {
  const [rows] = await connection.execute(
    "SELECT GET_LOCK(?, 10) AS acquired",
    [PARENT_GRAPH_LOCK_NAME]
  );

  if (Number(rows[0]?.acquired) !== 1) {
    const error = createError(
      "Could not acquire the family relationship integrity lock. Please retry.",
      503
    );
    error.code = "RELATIONSHIP_LOCK_UNAVAILABLE";
    throw error;
  }
};

const releaseParentGraphLock = async (connection) => {
  try {
    const [rows] = await connection.execute(
      "SELECT RELEASE_LOCK(?) AS released",
      [PARENT_GRAPH_LOCK_NAME]
    );
    return Number(rows[0]?.released) === 1;
  } catch (error) {
    logger.error("Could not release parent graph advisory lock", {
      errorName: getSafeErrorName(error),
      errorCode: getSafeErrorCode(error),
    });
    return false;
  }
};

const getExistingParentsForChild = async (connection, childId) => {
  const [rows] = await connection.execute(
    `SELECT
       CASE
         WHEN fr.Relation_Type IN ('Father', 'Mother') THEN fr.Person_Id
         ELSE fr.Related_Person_Id
       END AS parentId,
       CASE
         WHEN fr.Relation_Type IN ('Father', 'Mother') THEN fr.Related_Person_Id
         ELSE fr.Person_Id
       END AS childId,
       parent.Gender AS parentGender
     FROM family_relation fr
     INNER JOIN person parent
       ON parent.Person_Id = CASE
         WHEN fr.Relation_Type IN ('Father', 'Mother') THEN fr.Person_Id
         ELSE fr.Related_Person_Id
       END
     WHERE
       (fr.Relation_Type IN ('Father', 'Mother') AND fr.Related_Person_Id = ?)
       OR
       (fr.Relation_Type IN ('Son', 'Daughter') AND fr.Person_Id = ?)
     ORDER BY fr.Relation_Id ASC
     FOR UPDATE`,
    [childId, childId]
  );

  return rows;
};

const PARENT_GRAPH_QUERY_BATCH_SIZE = 500;

const wouldCreateParentCycle = async (
  connection,
  parentId,
  childId,
  excludedPairKey = null
) => {
  const targetParentId = Number(parentId);
  const startingChildId = Number(childId);

  // Traverse only descendants reachable from the proposed child.
  // This avoids loading the entire application's parent-child graph.
  const visited = new Set([startingChildId]);
  let frontier = [startingChildId];

  while (frontier.length > 0) {
    const nextFrontier = [];

    // Keep each IN list bounded to avoid oversized SQL statements and
    // excessive placeholder counts on large family graphs.
    for (
      let offset = 0;
      offset < frontier.length;
      offset += PARENT_GRAPH_QUERY_BATCH_SIZE
    ) {
      const batch = frontier.slice(
        offset,
        offset + PARENT_GRAPH_QUERY_BATCH_SIZE
      );
      const placeholders = batch.map(() => "?").join(", ");
      const batchSet = new Set(batch);

      const [rows] = await connection.execute(
        `SELECT
           CASE
             WHEN Relation_Type IN ('Father', 'Mother')
               THEN Person_Id
             ELSE Related_Person_Id
           END AS parentId,
           CASE
             WHEN Relation_Type IN ('Father', 'Mother')
               THEN Related_Person_Id
             ELSE Person_Id
           END AS childId
         FROM family_relation
         WHERE
           (
             Relation_Type IN ('Father', 'Mother')
             AND Person_Id IN (${placeholders})
           )
           OR
           (
             Relation_Type IN ('Son', 'Daughter')
             AND Related_Person_Id IN (${placeholders})
           )`,
        [...batch, ...batch]
      );

      for (const row of rows) {
        const edgeParentId = Number(row.parentId);
        const edgeChildId = Number(row.childId);

        if (
          !Number.isSafeInteger(edgeParentId) ||
          edgeParentId <= 0 ||
          !Number.isSafeInteger(edgeChildId) ||
          edgeChildId <= 0 ||
          edgeParentId === edgeChildId
        ) {
          continue;
        }

        // Exclude the old relationship pair during updates so the edge
        // being replaced does not incorrectly participate in cycle checks.
        if (
          excludedPairKey &&
          makePairKey(edgeParentId, edgeChildId) === excludedPairKey
        ) {
          continue;
        }

        // The query returns only outgoing parent -> child edges for this
        // frontier. Keep this guard as defensive protection against malformed
        // or unexpected database results.
        if (!batchSet.has(edgeParentId)) {
          continue;
        }

        if (edgeChildId === targetParentId) {
          return true;
        }

        if (!visited.has(edgeChildId)) {
          visited.add(edgeChildId);
          nextFrontier.push(edgeChildId);
        }
      }
    }

    frontier = nextFrontier;
  }

  return false;
};

const validateParentChildIntegrity = async (
  connection,
  person,
  relatedPerson,
  relationType,
  excludedPair = null
) => {
  if (!isParentChildRelation(relationType)) return;

  const { parentId, childId } = getParentChildEndpoints(
    Number(person.Person_Id),
    Number(relatedPerson.Person_Id),
    relationType
  );

  const newParent = parentId === Number(person.Person_Id)
    ? person
    : relatedPerson;
  const newParentGender = normalizeGender(newParent.Gender);
  const excludedPairKey = excludedPair
    ? makePairKey(excludedPair[0], excludedPair[1])
    : null;

  const existingParents = await getExistingParentsForChild(connection, childId);
  const uniqueParents = new Map();

  for (const row of existingParents) {
    if (excludedPairKey && makePairKey(row.parentId, row.childId) === excludedPairKey) {
      continue;
    }
    uniqueParents.set(Number(row.parentId), row);
  }

  for (const existingParent of uniqueParents.values()) {
    const existingGender = normalizeGender(existingParent.parentGender);

    if (!existingGender) {
      throw createError(
        "An existing parent has missing or unsupported gender data. Correct that person's record before changing this parent relationship",
        409
      );
    }

    if (
      Number(existingParent.parentId) !== parentId &&
      existingGender === newParentGender
    ) {
      const role = newParentGender === "male" ? "father" : "mother";
      throw createError(
        `This child already has a recorded ${role}; only one recorded father and one recorded mother are supported`,
        409
      );
    }
  }

  const createsCycle = await wouldCreateParentCycle(
    connection,
    parentId,
    childId,
    excludedPairKey
  );

  if (createsCycle) {
    throw createError(
      "This parent-child relationship would create an ancestry cycle",
      409
    );
  }
};

// ======================================================
// 1. ADD RELATIONSHIP
// ======================================================

const addRelation = async (personId, input) => {
  const id = parsePositiveId(
    personId,
    "personId"
  );

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw createError(
      "Relationship details must be a JSON object"
    );
  }

  const relatedPersonId = parsePositiveId(
    input.relatedPersonId,
    "relatedPersonId"
  );

  const relationType = validateRelationType(
    input.relationType
  );

  if (id === relatedPersonId) {
    throw createError(
      "A person cannot be related to themselves"
    );
  }

  const connection = await pool.getConnection();
  let parentGraphLockAcquired = false;

  try {
    if (isParentChildRelation(relationType)) {
      await acquireParentGraphLock(connection);
      parentGraphLockAcquired = true;
    }

    await connection.beginTransaction();

    const { person, relatedPerson } =
      await getPeopleForRelation(
        connection,
        id,
        relatedPersonId
      );

    validateFamilyRelationship(person, relatedPerson, relationType);
    validateRelationGender(person, relatedPerson, relationType);
    await validateParentChildIntegrity(
      connection,
      person,
      relatedPerson,
      relationType
    );

    // The reverse row describes relatedPerson's relationship to person,
    // so derive its label from relatedPerson.Gender.
    const reverseRelationType = getReverseRelationType(
      relationType,
      relatedPerson.Gender
    );

    // Prevent duplicates in either direction.
    const [existingRelations] =
      await connection.execute(
        `SELECT Relation_Id
         FROM family_relation
         WHERE
           (Person_Id = ? AND Related_Person_Id = ?)
           OR
           (Person_Id = ? AND Related_Person_Id = ?)
         LIMIT 1
         FOR UPDATE`,
        [
          id,
          relatedPersonId,
          relatedPersonId,
          id,
        ]
      );

    if (existingRelations.length > 0) {
      throw createError(
        "A relationship between these two people already exists",
        409
      );
    }

    // Insert forward relationship.
    const [forwardResult] =
      await connection.execute(
        `INSERT INTO family_relation
         (
           Person_Id,
           Related_Person_Id,
           Relation_Type,
           Created_At
         )
         VALUES (?, ?, ?, NOW())`,
        [
          id,
          relatedPersonId,
          relationType,
        ]
      );

    // Insert reverse relationship.
    const [reverseResult] =
      await connection.execute(
        `INSERT INTO family_relation
         (
           Person_Id,
           Related_Person_Id,
           Relation_Type,
           Created_At
         )
         VALUES (?, ?, ?, NOW())`,
        [
          relatedPersonId,
          id,
          reverseRelationType,
        ]
      );

    await connection.commit();

    return {
      personId: id,
      relatedPersonId,

      relation: {
        relationId: forwardResult.insertId,
        relationType,
      },

      reverseRelation: {
        relationId: reverseResult.insertId,
        relationType: reverseRelationType,
      },

      message:
        "Relationship and reverse relationship created successfully",
    };
  } catch (error) {
    await rollbackSafely(connection);
    throw error;
  } finally {
    let reusable = true;
    if (parentGraphLockAcquired) {
      reusable = await releaseParentGraphLock(connection);
    }
    if (reusable) {
      connection.release();
    } else if (typeof connection.destroy === "function") {
      // Do not return a connection to the pool while it may still own
      // a MySQL advisory lock.
      connection.destroy();
    } else {
      connection.release();
    }
  }
};

// ======================================================
// 2. GET PERSON RELATIONSHIPS
// ======================================================

const getPersonRelations = async (
  personId,
  { accessContext } = {}
) => {
  const id = parsePositiveId(personId, "personId");

  if (!accessContext || typeof accessContext !== "object") {
    throw createError(
      "Family access context is required to read relationships",
      500
    );
  }

  const isGlobalAdmin =
    accessContext.role === "Admin" &&
    accessContext.isGlobal === true;

  let authorizedPersonIds = null;

  if (!isGlobalAdmin) {
    if (
      accessContext.role !== "User" ||
      accessContext.isGlobal === true
    ) {
      throw createError(
        "A valid family access context is required",
        403
      );
    }

    authorizedPersonIds = new Set(
      (Array.isArray(accessContext.extendedPersonIds)
        ? accessContext.extendedPersonIds
        : [])
        .map(Number)
        .filter(
          (value) =>
            Number.isSafeInteger(value) && value > 0
        )
    );

    // Do not reveal whether a person outside the user's permitted
    // family network exists.
    if (!authorizedPersonIds.has(id)) {
      throw createError("Person not found", 404);
    }
  }

  const [personRows] = await pool.execute(
    `SELECT
       Person_Id,
       Gender
     FROM person
     WHERE Person_Id = ?
     LIMIT 1`,
    [id]
  );

  if (personRows.length === 0) {
    throw createError("Person not found", 404);
  }

  const requestedPerson = personRows[0];

  let relatedPersonFilter = "";
  const queryParams = [id, id, id, id];

  if (!isGlobalAdmin) {
    const allowedIds = [...authorizedPersonIds];

    // The requested person must already be in the set, so this
    // list cannot be empty.
    const allowedPlaceholders = allowedIds
      .map(() => "?")
      .join(",");

    relatedPersonFilter = `
       AND other.Person_Id IN (${allowedPlaceholders})
    `;

    queryParams.push(...allowedIds);
  }

  const [rows] = await pool.execute(
    `SELECT
       fr.Relation_Id AS relationId,
       fr.Person_Id AS sourcePersonId,
       fr.Related_Person_Id AS targetPersonId,
       fr.Relation_Type AS storedRelationType,

       CASE
         WHEN fr.Person_Id = ? THEN 'OUTGOING'
         ELSE 'INCOMING'
       END AS direction,

       other.Person_Id AS relatedPersonId,
       other.First_Name AS relatedFirstName,
       other.Last_Name AS relatedLastName,
       other.Gender AS relatedGender,
       other.Family_Id AS relatedFamilyId

     FROM family_relation fr

     INNER JOIN person other
       ON other.Person_Id =
         CASE
           WHEN fr.Person_Id = ?
           THEN fr.Related_Person_Id
           ELSE fr.Person_Id
         END

     WHERE
       (
         fr.Person_Id = ?
         OR fr.Related_Person_Id = ?
       )
       ${relatedPersonFilter}

     ORDER BY fr.Relation_Id ASC`,
    queryParams
  );

  // The database can contain a missing reverse row or historical
  // inconsistencies. Reading both directions above allows the API
  // to return the relationship when at least one valid row exists.
  //
  // Do not insert, update, or delete relationship rows in this read path.

  const relationMap = new Map();

  for (const row of rows) {
    const relatedId = Number(row.relatedPersonId);

    if (
      !Number.isSafeInteger(relatedId) ||
      relatedId <= 0 ||
      relatedId === id
    ) {
      continue;
    }

    // Defensive second check. Do not rely only on the SQL IN clause.
    if (
      authorizedPersonIds &&
      !authorizedPersonIds.has(relatedId)
    ) {
      continue;
    }

    let relationType = row.storedRelationType;

    if (row.direction === "INCOMING") {
      /*
       * Convert the stored relationship to the requested person's
       * perspective. The requested person's gender determines whether
       * the reverse label is Father/Mother, Son/Daughter, Brother/Sister.
       */
      relationType = getReverseRelationType(
        row.storedRelationType,
        requestedPerson.Gender
      );
    }

    const relation = {
      relationId: Number(row.relationId),
      personId: id,
      relatedPersonId: relatedId,
      relationType,
      direction: row.direction,

      relatedPerson: {
        firstName: row.relatedFirstName,
        lastName: row.relatedLastName,
        gender: row.relatedGender,
        familyId:
          row.relatedFamilyId == null
            ? null
            : Number(row.relatedFamilyId),
      },
    };

    const existing = relationMap.get(relatedId);

    // When both stored directions exist, prefer the outgoing row.
    // When only one direction exists, retain that record.
    if (
      !existing ||
      row.direction === "OUTGOING"
    ) {
      relationMap.set(relatedId, relation);
    }
  }

  return [...relationMap.values()];
};


// ======================================================
// 3. UPDATE RELATIONSHIP
// ======================================================

const updateRelation = async (
  relationId,
  input,
  actor = {}
) => {
  const id = parsePositiveId(relationId, "relationId");

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw createError("Relationship details are required");
  }

  // The UI sends the person whose relationship list is being edited.
  // This is necessary because a displayed relationship can be backed by
  // either the forward row or the reverse row in family_relation.
  const personId = parsePositiveId(input.personId, "personId");
  const relatedPersonId = parsePositiveId(
    input.relatedPersonId,
    "relatedPersonId"
  );
  const relationType = validateRelationType(input.relationType);
  const reason = validateCorrectionReason(input.reason);
  const auditActor = validateAuditActor(actor);

  if (personId === relatedPersonId) {
    throw createError("A person cannot be related to themselves");
  }

  const connection = await pool.getConnection();
  let parentGraphLockAcquired = false;

  try {
    // Updates may change an existing relation into or out of a parent edge.
    // Acquire the graph lock before starting the transaction for consistent checks.
    await acquireParentGraphLock(connection);
    parentGraphLockAcquired = true;
    await connection.beginTransaction();

    // Lock the relationship selected by the frontend.
    const [relationRows] = await connection.execute(
      `SELECT
         Relation_Id,
         Person_Id,
         Related_Person_Id,
         Relation_Type
       FROM family_relation
       WHERE Relation_Id = ?
       LIMIT 1
       FOR UPDATE`,
      [id]
    );

    if (relationRows.length === 0) {
      throw createError("Relationship not found", 404);
    }

    const selectedRow = relationRows[0];
    const oldPersonId = Number(selectedRow.Person_Id);
    const oldRelatedPersonId = Number(selectedRow.Related_Person_Id);

    // A relation can be displayed from either endpoint. Reject an unrelated
    // personId rather than silently updating the wrong side of the relation.
    if (personId !== oldPersonId && personId !== oldRelatedPersonId) {
      throw createError(
        "personId must match one of the people in the selected relationship"
      );
    }

    // Lock both stored directions of the old relationship.
    const [oldPairRows] = await connection.execute(
      `SELECT
         Relation_Id,
         Person_Id,
         Related_Person_Id,
         Relation_Type
       FROM family_relation
       WHERE
         (Person_Id = ? AND Related_Person_Id = ?)
         OR
         (Person_Id = ? AND Related_Person_Id = ?)
       ORDER BY Relation_Id ASC
       FOR UPDATE`,
      [
        oldPersonId,
        oldRelatedPersonId,
        oldRelatedPersonId,
        oldPersonId,
      ]
    );

    if (!oldPairRows.some((row) => Number(row.Relation_Id) === id)) {
      throw createError("Relationship not found", 404);
    }

    const oldOtherPersonId =
      personId === oldPersonId ? oldRelatedPersonId : oldPersonId;
    const isSamePair = relatedPersonId === oldOtherPersonId;

    // Lock the requested endpoints in ascending Person_Id order before
    // checking for a duplicate pair. This serializes concurrent inserts and
    // updates involving the same two people.
    const { person, relatedPerson } = await getPeopleForRelation(
      connection,
      personId,
      relatedPersonId
    );

    validateFamilyRelationship(person, relatedPerson, relationType);
    validateRelationGender(person, relatedPerson, relationType);
    await validateParentChildIntegrity(
      connection,
      person,
      relatedPerson,
      relationType,
      [oldPersonId, oldRelatedPersonId]
    );

    // Do not silently merge two existing relationships when changing the
    // related person. The current pair is allowed when only its type changes.
    if (!isSamePair) {
      const [existingTargetPair] = await connection.execute(
        `SELECT Relation_Id
         FROM family_relation
         WHERE
           (Person_Id = ? AND Related_Person_Id = ?)
           OR
           (Person_Id = ? AND Related_Person_Id = ?)
         LIMIT 1
         FOR UPDATE`,
        [personId, relatedPersonId, relatedPersonId, personId]
      );

      if (existingTargetPair.length > 0) {
        throw createError(
          "A relationship between these two people already exists",
          409
        );
      }
    }

    // The reverse row describes relatedPerson's relationship to person.
    // Use the gender of the reverse row's source person.
    const reverseRelationType = getReverseRelationType(
      relationType,
      relatedPerson.Gender
    );

    if (isSamePair) {
      // Keep each row's stored direction unchanged. This matters when the
      // frontend selected an incoming row rather than an outgoing row.
      const forwardRows = oldPairRows.filter(
        (row) =>
          Number(row.Person_Id) === personId &&
          Number(row.Related_Person_Id) === relatedPersonId
      );
      const reverseRows = oldPairRows.filter(
        (row) =>
          Number(row.Person_Id) === relatedPersonId &&
          Number(row.Related_Person_Id) === personId
      );

      const forwardRow =
        forwardRows.find((row) => Number(row.Relation_Id) === id) ||
        forwardRows[0] ||
        null;
      const reverseRow =
        reverseRows.find((row) => Number(row.Relation_Id) === id) ||
        reverseRows[0] ||
        null;

      if (forwardRow) {
        await connection.execute(
          `UPDATE family_relation
           SET Relation_Type = ?
           WHERE Relation_Id = ?`,
          [relationType, forwardRow.Relation_Id]
        );
      } else {
        await connection.execute(
          `INSERT INTO family_relation
           (Person_Id, Related_Person_Id, Relation_Type, Created_At)
           VALUES (?, ?, ?, NOW())`,
          [personId, relatedPersonId, relationType]
        );
      }

      if (reverseRow) {
        await connection.execute(
          `UPDATE family_relation
           SET Relation_Type = ?
           WHERE Relation_Id = ?`,
          [reverseRelationType, reverseRow.Relation_Id]
        );
      } else {
        await connection.execute(
          `INSERT INTO family_relation
           (Person_Id, Related_Person_Id, Relation_Type, Created_At)
           VALUES (?, ?, ?, NOW())`,
          [relatedPersonId, personId, reverseRelationType]
        );
      }

      // Retain one row in each direction and remove any duplicate legacy rows.
      const keepIds = new Set(
        [forwardRow?.Relation_Id, reverseRow?.Relation_Id]
          .filter((value) => value !== undefined && value !== null)
          .map(Number)
      );
      const duplicateIds = oldPairRows
        .filter((row) => !keepIds.has(Number(row.Relation_Id)))
        .map((row) => row.Relation_Id);

      if (duplicateIds.length > 0) {
        const placeholders = duplicateIds.map(() => "?").join(", ");
        await connection.execute(
          `DELETE FROM family_relation
           WHERE Relation_Id IN (${placeholders})`,
          duplicateIds
        );
      }
    } else {
      // The selected row becomes the requested direction, regardless of the
      // direction in which it was originally stored.
      await connection.execute(
        `UPDATE family_relation
         SET Person_Id = ?,
             Related_Person_Id = ?,
             Relation_Type = ?
         WHERE Relation_Id = ?`,
        [personId, relatedPersonId, relationType, id]
      );

      const companionRows = oldPairRows.filter(
        (row) => Number(row.Relation_Id) !== id
      );
      const companionRow = companionRows[0] || null;

      if (companionRow) {
        await connection.execute(
          `UPDATE family_relation
           SET Person_Id = ?,
               Related_Person_Id = ?,
               Relation_Type = ?
           WHERE Relation_Id = ?`,
          [
            relatedPersonId,
            personId,
            reverseRelationType,
            companionRow.Relation_Id,
          ]
        );
      } else {
        await connection.execute(
          `INSERT INTO family_relation
           (Person_Id, Related_Person_Id, Relation_Type, Created_At)
           VALUES (?, ?, ?, NOW())`,
          [relatedPersonId, personId, reverseRelationType]
        );
      }

      // Clean up any extra records for the old pair, retaining the selected
      // row and at most one reverse row.
      const duplicateIds = companionRows
        .slice(1)
        .map((row) => row.Relation_Id);

      if (duplicateIds.length > 0) {
        const placeholders = duplicateIds.map(() => "?").join(", ");
        await connection.execute(
          `DELETE FROM family_relation
           WHERE Relation_Id IN (${placeholders})`,
          duplicateIds
        );
      }
    }

    const [newPairRows] = await connection.execute(
      `SELECT
         Relation_Id,
         Person_Id,
         Related_Person_Id,
         Relation_Type
       FROM family_relation
       WHERE
         (Person_Id = ? AND Related_Person_Id = ?)
         OR
         (Person_Id = ? AND Related_Person_Id = ?)
       ORDER BY Relation_Id ASC
       FOR UPDATE`,
      [personId, relatedPersonId, relatedPersonId, personId]
    );

    await writeRelationshipAudit(connection, {
      action: "UPDATE",
      referenceRelationId: id,
      oldPersonId: personId,
      oldRelatedPersonId: oldOtherPersonId,
      newPersonId: personId,
      newRelatedPersonId: relatedPersonId,
      oldSnapshot: mapAuditSnapshot(oldPairRows),
      newSnapshot: mapAuditSnapshot(newPairRows),
      reason,
      ...auditActor,
    });

    await connection.commit();

    logger.info("Relationship updated successfully", {
      relationId: id,
      actorUserId: auditActor.actorUserId,
    });

    return {
      relationId: id,
      personId,
      relatedPersonId,
      relationType,
      reverseRelationType,
      message: "Relationship updated successfully",
    };
  } catch (error) {
    await rollbackSafely(connection);
    throw error;
  } finally {
    let reusable = true;
    if (parentGraphLockAcquired) {
      reusable = await releaseParentGraphLock(connection);
    }
    if (reusable) {
      connection.release();
    } else if (typeof connection.destroy === "function") {
      // Do not return a connection to the pool while it may still own
      // a MySQL advisory lock.
      connection.destroy();
    } else {
      connection.release();
    }
  }
};

// ======================================================
// 4. DELETE RELATIONSHIP
// ======================================================

const deleteRelation = async (relationId, input = {}, actor = {}) => {
  const id = parsePositiveId(relationId, "relationId");
  const reason = validateCorrectionReason(input.reason);
  const auditActor = validateAuditActor(actor);

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [rows] = await connection.execute(
      `SELECT
         Relation_Id,
         Person_Id,
         Related_Person_Id
       FROM family_relation
       WHERE Relation_Id = ?
       LIMIT 1
       FOR UPDATE`,
      [id]
    );

    if (rows.length === 0) {
      throw createError(
        "Relationship not found",
        404
      );
    }

    const relation = rows[0];

    const personId = Number(relation.Person_Id);
    const relatedPersonId = Number(relation.Related_Person_Id);

    const [pairRows] = await connection.execute(
      `SELECT
         Relation_Id,
         Person_Id,
         Related_Person_Id,
         Relation_Type
       FROM family_relation
       WHERE
         (Person_Id = ? AND Related_Person_Id = ?)
         OR
         (Person_Id = ? AND Related_Person_Id = ?)
       ORDER BY Relation_Id ASC
       FOR UPDATE`,
      [personId, relatedPersonId, relatedPersonId, personId]
    );

    // Delete both directions of the relationship.
    await connection.execute(
      `DELETE FROM family_relation
       WHERE
         (Person_Id = ? AND Related_Person_Id = ?)
         OR
         (Person_Id = ? AND Related_Person_Id = ?)`,
      [
        personId,
        relatedPersonId,
        relatedPersonId,
        personId,
      ]
    );

    await writeRelationshipAudit(connection, {
      action: "DELETE",
      referenceRelationId: id,
      oldPersonId: personId,
      oldRelatedPersonId: relatedPersonId,
      newPersonId: null,
      newRelatedPersonId: null,
      oldSnapshot: mapAuditSnapshot(pairRows),
      newSnapshot: null,
      reason,
      ...auditActor,
    });

    await connection.commit();

    return {
      relationId: id,
      personId,
      relatedPersonId,
      message:
        "Relationship and reverse relationship deleted successfully",
    };
  } catch (error) {
    await rollbackSafely(connection);
    throw error;
  } finally {
    connection.release();
  }
};


// ======================================================
// ADMIN GENDER CORRECTION
// Recalculate all gender-dependent relationship labels atomically.
// ======================================================

const getGenderCorrectionCategory = (relationType) => {
  if (["Father", "Mother"].includes(relationType)) return "PARENT";
  if (["Son", "Daughter"].includes(relationType)) return "CHILD";
  if (["Brother", "Sister"].includes(relationType)) return "SIBLING";
  if (["Husband-Wife", "Wife-Husband"].includes(relationType)) return "SPOUSE";
  throw createError(`Unsupported existing relationship type: ${relationType}`, 409);
};

const areReverseGenderCorrectionCategories = (first, second) => {
  return (
    (first === "PARENT" && second === "CHILD") ||
    (first === "CHILD" && second === "PARENT") ||
    (first === "SIBLING" && second === "SIBLING") ||
    (first === "SPOUSE" && second === "SPOUSE")
  );
};

const getCorrectedRelationType = (category, sourceGender, targetGender) => {
  const source = normalizeGender(sourceGender);
  const target = normalizeGender(targetGender);

  if (!source || !target) {
    throw createError(
      "Both people must have a supported Male/Female gender before relationships can be corrected.",
      409
    );
  }

  switch (category) {
    case "PARENT":
      return source === "male" ? "Father" : "Mother";
    case "CHILD":
      return source === "male" ? "Son" : "Daughter";
    case "SIBLING":
      return source === "male" ? "Brother" : "Sister";
    case "SPOUSE":
      if (source === "male" && target === "female") return "Husband-Wife";
      if (source === "female" && target === "male") return "Wife-Husband";
      throw createError(
        "This gender correction would make an existing spouse relationship incompatible with the current Husband-Wife/Wife-Husband relationship model. Resolve that spouse relationship with Admin before correcting gender.",
        409
      );
    default:
      throw createError("Unsupported relationship category", 409);
  }
};

const correctPersonGender = async (personId, input = {}, actor = {}) => {
  const id = parsePositiveId(personId, "personId");
  const auditActor = validateAuditActor(actor);
  const reason = validateCorrectionReason(input.reason);

  const requestedGender =
    typeof input.gender === "string" ? input.gender.trim() : "";

  if (!["Male", "Female"].includes(requestedGender)) {
    throw createError("gender must be either Male or Female");
  }

  const connection = await pool.getConnection();
  let parentGraphLockAcquired = false;

  try {
    // Serialize gender corrections against parent/child graph mutations.
    await acquireParentGraphLock(connection);
    parentGraphLockAcquired = true;
    await connection.beginTransaction();

    const [personRows] = await connection.execute(
      `SELECT Person_Id, Family_Id, Gender, First_Name, Last_Name
       FROM person
       WHERE Person_Id = ?
       LIMIT 1
       FOR UPDATE`,
      [id]
    );

    if (personRows.length === 0) {
      throw createError("Person not found", 404);
    }

    const targetPerson = personRows[0];
    const oldGender = normalizeGender(targetPerson.Gender);
    const newGender = normalizeGender(requestedGender);

    if (!oldGender) {
      throw createError(
        "The existing gender is missing or unsupported. Correct the record manually before applying a gender correction.",
        409
      );
    }

    if (oldGender === newGender) {
      throw createError("The person already has the requested gender", 409);
    }

    const [oldRows] = await connection.execute(
      `SELECT
         Relation_Id,
         Person_Id,
         Related_Person_Id,
         Relation_Type
       FROM family_relation
       WHERE Person_Id = ?
          OR Related_Person_Id = ?
       ORDER BY Relation_Id ASC
       FOR UPDATE`,
      [id, id]
    );

    const otherPersonIds = [
      ...new Set(
        oldRows.map((row) =>
          Number(row.Person_Id) === id
            ? Number(row.Related_Person_Id)
            : Number(row.Person_Id)
        )
      ),
    ];

    const allPersonIds = [...new Set([id, ...otherPersonIds])];
    const placeholders = allPersonIds.map(() => "?").join(", ");

    const [relatedPeople] = await connection.execute(
      `SELECT Person_Id, Gender
       FROM person
       WHERE Person_Id IN (${placeholders})
       ORDER BY Person_Id ASC
       FOR UPDATE`,
      allPersonIds
    );

    const genderByPersonId = new Map(
      relatedPeople.map((row) => [
        Number(row.Person_Id),
        normalizeGender(row.Gender),
      ])
    );
    genderByPersonId.set(id, newGender);

    // Group all existing rows by the other endpoint. The normal application
    // invariant is exactly one row in each direction for every relationship.
    const rowsByOtherPerson = new Map();
    for (const row of oldRows) {
      const sourceId = Number(row.Person_Id);
      const relatedId = Number(row.Related_Person_Id);
      const otherId = sourceId === id ? relatedId : sourceId;

      if (!rowsByOtherPerson.has(otherId)) {
        rowsByOtherPerson.set(otherId, []);
      }
      rowsByOtherPerson.get(otherId).push(row);
    }

    const correctedRows = [];
    const impactedChildIds = new Set();

    for (const [otherId, pairRows] of rowsByOtherPerson.entries()) {
      const outgoingRows = pairRows.filter(
        (row) => Number(row.Person_Id) === id
      );
      const incomingRows = pairRows.filter(
        (row) => Number(row.Person_Id) === otherId
      );

      if (outgoingRows.length !== 1 || incomingRows.length !== 1) {
        throw createError(
          `The relationship between Person #${id} and Person #${otherId} is incomplete or duplicated. Repair that relationship pair before correcting gender.`,
          409
        );
      }

      const outgoing = outgoingRows[0];
      const incoming = incomingRows[0];
      const outgoingCategory = getGenderCorrectionCategory(outgoing.Relation_Type);
      const incomingCategory = getGenderCorrectionCategory(incoming.Relation_Type);

      if (!areReverseGenderCorrectionCategories(outgoingCategory, incomingCategory)) {
        throw createError(
          `The existing relationship pair between Person #${id} and Person #${otherId} is inconsistent. Correct that relationship before changing gender.`,
          409
        );
      }

      const otherGender = genderByPersonId.get(otherId);
      if (!otherGender) {
        throw createError(
          `The related person #${otherId} has a missing or unsupported gender.`,
          409
        );
      }

      const correctedOutgoingType = getCorrectedRelationType(
        outgoingCategory,
        newGender,
        otherGender
      );
      const correctedIncomingType = getCorrectedRelationType(
        incomingCategory,
        otherGender,
        newGender
      );

      correctedRows.push({
        relationId: Number(outgoing.Relation_Id),
        personId: id,
        relatedPersonId: otherId,
        relationType: correctedOutgoingType,
      });
      correctedRows.push({
        relationId: Number(incoming.Relation_Id),
        personId: otherId,
        relatedPersonId: id,
        relationType: correctedIncomingType,
      });

      if (outgoingCategory === "PARENT") {
        impactedChildIds.add(otherId);
      } else if (outgoingCategory === "CHILD") {
        impactedChildIds.add(id);
      }
    }

    // Update person and all reciprocal relationship labels in the same
    // transaction. Any later validation/audit failure rolls everything back.
    await connection.execute(
      `UPDATE person
       SET Gender = ?
       WHERE Person_Id = ?`,
      [requestedGender, id]
    );

    for (const row of correctedRows) {
      await connection.execute(
        `UPDATE family_relation
         SET Relation_Type = ?
         WHERE Relation_Id = ?`,
        [row.relationType, row.relationId]
      );
    }

    // Preserve the data model's one-Father/one-Mother rule after recalculation.
    if (impactedChildIds.size > 0) {
      const childIds = [...impactedChildIds];
      const childPlaceholders = childIds.map(() => "?").join(", ");

      const [parentRows] = await connection.execute(
        `SELECT DISTINCT
           CASE
             WHEN fr.Relation_Type IN ('Father', 'Mother') THEN fr.Person_Id
             ELSE fr.Related_Person_Id
           END AS parentId,
           CASE
             WHEN fr.Relation_Type IN ('Father', 'Mother') THEN fr.Related_Person_Id
             ELSE fr.Person_Id
           END AS childId,
           parent.Gender AS parentGender
         FROM family_relation fr
         INNER JOIN person parent
           ON parent.Person_Id = CASE
             WHEN fr.Relation_Type IN ('Father', 'Mother') THEN fr.Person_Id
             ELSE fr.Related_Person_Id
           END
         WHERE
           (
             fr.Relation_Type IN ('Father', 'Mother')
             AND fr.Related_Person_Id IN (${childPlaceholders})
           )
           OR
           (
             fr.Relation_Type IN ('Son', 'Daughter')
             AND fr.Person_Id IN (${childPlaceholders})
           )`,
        [...childIds, ...childIds]
      );

      const parentCounts = new Map();
      for (const row of parentRows) {
        const childId = Number(row.childId);
        const gender = normalizeGender(row.parentGender);
        if (!parentCounts.has(childId)) {
          parentCounts.set(childId, { male: new Set(), female: new Set() });
        }
        if (gender === "male") parentCounts.get(childId).male.add(Number(row.parentId));
        if (gender === "female") parentCounts.get(childId).female.add(Number(row.parentId));
      }

      for (const [childId, counts] of parentCounts.entries()) {
        if (counts.male.size > 1 || counts.female.size > 1) {
          throw createError(
            `This correction would create more than one Father or Mother for Person #${childId}. Resolve the parent records before correcting gender.`,
            409
          );
        }
      }
    }

    const [newRows] = await connection.execute(
      `SELECT
         Relation_Id,
         Person_Id,
         Related_Person_Id,
         Relation_Type
       FROM family_relation
       WHERE Person_Id = ?
          OR Related_Person_Id = ?
       ORDER BY Relation_Id ASC`,
      [id, id]
    );

    await writeRelationshipAudit(connection, {
      action: "GENDER_CORRECTION",
      referenceRelationId: null,
      oldPersonId: id,
      oldRelatedPersonId: null,
      newPersonId: id,
      newRelatedPersonId: null,
      oldSnapshot: {
        personId: id,
        gender: oldGender === "male" ? "Male" : "Female",
        relationships: mapAuditSnapshot(oldRows),
      },
      newSnapshot: {
        personId: id,
        gender: requestedGender,
        relationships: mapAuditSnapshot(newRows),
      },
      reason,
      ...auditActor,
    });

    await connection.commit();

    logger.info("Person gender corrected with relationship labels recalculated", {
      personId: id,
      actorUserId: auditActor.actorUserId,
      relationshipsAffected: correctedRows.length,
    });

    return {
      personId: id,
      previousGender: oldGender === "male" ? "Male" : "Female",
      gender: requestedGender,
      relationshipsAffected: correctedRows.length,
      message: "Person gender and related relationship labels corrected successfully",
    };
  } catch (error) {
    await rollbackSafely(connection);
    throw error;
  } finally {
    let reusable = true;
    if (parentGraphLockAcquired) {
      reusable = await releaseParentGraphLock(connection);
    }
    if (reusable) {
      connection.release();
    } else if (typeof connection.destroy === "function") {
      connection.destroy();
    } else {
      connection.release();
    }
  }
};

// ======================================================
// RELATIONSHIP CORRECTION HISTORY (ADMIN ONLY)
// ======================================================

const getPersonRelationHistory = async (personId, { limit = 100 } = {}) => {
  const id = parsePositiveId(personId, "personId");
  const safeLimit = Math.min(Math.max(Math.floor(Number(limit) || 100), 1), 200);

  const [rows] = await pool.execute(
    `SELECT
       audit.audit_id AS auditId,
       audit.action,
       audit.reference_relation_id AS referenceRelationId,
       audit.old_person_id AS oldPersonId,
       audit.old_related_person_id AS oldRelatedPersonId,
       audit.new_person_id AS newPersonId,
       audit.new_related_person_id AS newRelatedPersonId,
       audit.old_snapshot AS oldSnapshot,
       audit.new_snapshot AS newSnapshot,
       audit.reason,
       audit.actor_user_id AS actorUserId,
       audit.actor_role AS actorRole,
       account.user_name AS actorName,
       audit.created_at AS createdAt
     FROM family_relation_audit audit
     LEFT JOIN user_login account
       ON account.user_id = audit.actor_user_id
     WHERE
       audit.old_person_id = ?
       OR audit.old_related_person_id = ?
       OR audit.new_person_id = ?
       OR audit.new_related_person_id = ?
     ORDER BY audit.created_at DESC, audit.audit_id DESC
     LIMIT ?`,
    [
      id,
      id,
      id,
      id,
      mysql.TypedParameter.LONGLONG(safeLimit),
    ]
  );

  return rows.map((row) => ({
    ...row,
    auditId: Number(row.auditId),
    referenceRelationId:
      row.referenceRelationId == null ? null : Number(row.referenceRelationId),
    oldPersonId: row.oldPersonId == null ? null : Number(row.oldPersonId),
    oldRelatedPersonId:
      row.oldRelatedPersonId == null ? null : Number(row.oldRelatedPersonId),
    newPersonId: row.newPersonId == null ? null : Number(row.newPersonId),
    newRelatedPersonId:
      row.newRelatedPersonId == null ? null : Number(row.newRelatedPersonId),
    actorUserId: Number(row.actorUserId),
    oldSnapshot:
      typeof row.oldSnapshot === "string"
        ? JSON.parse(row.oldSnapshot)
        : row.oldSnapshot,
    newSnapshot:
      typeof row.newSnapshot === "string"
        ? JSON.parse(row.newSnapshot)
        : row.newSnapshot,
  }));
};

// ======================================================
// EXPORT SERVICE FUNCTIONS
// ======================================================

module.exports = {
  addRelation,
  getPersonRelations,
  updateRelation,
  deleteRelation,
  correctPersonGender,
  getPersonRelationHistory,
};
