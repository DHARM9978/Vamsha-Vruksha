const db = require("../config/db");
const mysql = require("mysql2/promise");

// ==========================================
// MASTER TABLE CONFIGURATION
// ==========================================

const MASTER_TABLES = {
  gotraId: {
    table: "gothra",
    column: "Gotra_Id"
  },
  sutraId: {
    table: "sutra",
    column: "Sutra_Id"
  },
  panchangSudhiId: {
    table: "panchang_sudhi",
    column: "Panchang_Sudhi_Id"
  },
  vamshaId: {
    table: "vamsha",
    column: "Vamsha_Id"
  },
  maneDevruId: {
    table: "mane_devru",
    column: "Mane_Devru_Id"
  },
  kulaDevathaId: {
    table: "kula_devatha",
    column: "Kula_Devatha_Id"
  },
  poojaVrukshaId: {
    table: "pooja_vruksha",
    column: "Pooja_Vruksha_Id"
  }
};

// ==========================================
// PERSON FIELD MAPPING
// ==========================================

const PERSON_FIELDS = {
  firstName: "First_Name",
  lastName: "Last_Name",
  fatherName: "father_name",
  motherName: "mother_name",
  gender: "Gender",
  dob: "DOB",
  phoneNumber: "Phone_Number",
  mobileNumber: "Mobile_Number",
  email: "Email",
  originalNative: "Original_Native",
  currentAddress: "Current_Address",
  gotraId: "Gotra_Id",
  sutraId: "Sutra_Id",
  panchangSudhiId: "Panchang_Sudhi_Id",
  vamshaId: "Vamsha_Id",
  maneDevruId: "Mane_Devru_Id",
  kulaDevathaId: "Kula_Devatha_Id",
  poojaVrukshaId: "Pooja_Vruksha_Id"
};

// ==========================================
// COMMON HELPERS
// ==========================================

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

const normalizeText = (
  value,
  fieldName,
  maxLength = 255
) => {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return null;
  }

  if (typeof value !== "string") {
    throw createError(
      `${fieldName} must be a string`
    );
  }

  const normalized = value.trim();

  if (normalized.length > maxLength) {
    throw createError(
      `${fieldName} cannot exceed ${maxLength} characters`
    );
  }

  return normalized || null;
};

const normalizeDate = (value, fieldName) => {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return null;
  }

  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw createError(
      `${fieldName} must use YYYY-MM-DD format`
    );
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw createError(
      `${fieldName} is not a valid date`
    );
  }

  return value;
};

const normalizeMasterId = (value, fieldName) => {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return null;
  }

  return parsePositiveId(value, fieldName);
};

const rollbackSafely = async (connection) => {
  try {
    await connection.rollback();
  } catch (error) {
    // Preserve the original error.
  }
};

// A person's gender determines the semantic label of relationship rows.
// Every gender change must use the dedicated Admin correction endpoint, even
// when the person currently has no relationship rows, so all gender changes
// follow the same audited workflow.
const normalizeGenderForComparison = (value) => {
  const normalized = String(value ?? "").trim().toLowerCase();
  return normalized || null;
};

const preventGenderChangeWithExistingRelations = async (
  connection,
  personId,
  currentGender,
  nextGender
) => {
  if (
    normalizeGenderForComparison(currentGender) ===
    normalizeGenderForComparison(nextGender)
  ) {
    return;
  }

  const [relations] = await connection.execute(
    `SELECT Relation_Id
     FROM family_relation
     WHERE Person_Id = ?
        OR Related_Person_Id = ?
     LIMIT 1
     FOR UPDATE`,
    [personId, personId]
  );

  if (relations.length > 0) {
    throw createError(
      "This person has existing relationships. Use the Admin gender-correction workflow so reciprocal relationship labels and audit history are updated together.",
      409
    );
  }

  throw createError(
    "Gender changes must use the Admin gender-correction workflow so the change is recorded in audit history.",
    409
  );
};

// ==========================================
// NORMALIZE PERSON INPUT
// ==========================================

const normalizePersonInput = (input) => {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    throw createError(
      "A valid person object is required"
    );
  }

  const person = {
    firstName: normalizeText(
      input.firstName,
      "firstName",
      100
    ),

    lastName: normalizeText(
      input.lastName,
      "lastName",
      100
    ),

    fatherName: normalizeText(
      input.fatherName,
      "fatherName",
      150
    ),

    motherName: normalizeText(
      input.motherName,
      "motherName",
      150
    ),

    gender: normalizeText(
      input.gender,
      "gender",
      20
    ),

    dob: normalizeDate(
      input.dob,
      "dob"
    ),

    phoneNumber: normalizeText(
      input.phoneNumber,
      "phoneNumber",
      15
    ),

    mobileNumber: normalizeText(
      input.mobileNumber,
      "mobileNumber",
      15
    ),

    email: normalizeText(
      input.email,
      "email",
      150
    ),

    originalNative: normalizeText(
      input.originalNative,
      "originalNative"
    ),

    currentAddress: normalizeText(
      input.currentAddress,
      "currentAddress"
    ),

    gotraId: normalizeMasterId(
      input.gotraId,
      "gotraId"
    ),

    sutraId: normalizeMasterId(
      input.sutraId,
      "sutraId"
    ),

    panchangSudhiId: normalizeMasterId(
      input.panchangSudhiId,
      "panchangSudhiId"
    ),

    vamshaId: normalizeMasterId(
      input.vamshaId,
      "vamshaId"
    ),

    maneDevruId: normalizeMasterId(
      input.maneDevruId,
      "maneDevruId"
    ),

    kulaDevathaId: normalizeMasterId(
      input.kulaDevathaId,
      "kulaDevathaId"
    ),

    poojaVrukshaId: normalizeMasterId(
      input.poojaVrukshaId,
      "poojaVrukshaId"
    )
  };

  if (!person.firstName) {
    throw createError("firstName is required");
  }

  // Preserve the original PHP form options.
  if (
    person.gender &&
    !["Male", "Female"].includes(person.gender)
  ) {
    throw createError(
      "Gender must be Male or Female"
    );
  }

  if (
    person.email &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email)
  ) {
    throw createError(
      "Please provide a valid email address"
    );
  }

  return person;
};

// ==========================================
// VALIDATE FAMILY EXISTS
// ==========================================

const validateFamilyExists = async (
  connection,
  familyId
) => {
  const [rows] = await connection.execute(
    `SELECT Family_Id
     FROM family
     WHERE Family_Id = ?
     LIMIT 1
     FOR UPDATE`,
    [familyId]
  );

  if (rows.length === 0) {
    throw createError("Family not found", 404);
  }
};

// ==========================================
// VALIDATE MASTER REFERENCES
// ==========================================

const validateMasterReferences = async (
  connection,
  person
) => {
  for (const [field, config] of Object.entries(
    MASTER_TABLES
  )) {
    const id = person[field];

    if (id === null) {
      continue;
    }

    const [rows] = await connection.execute(
      `SELECT \`${config.column}\`
       FROM \`${config.table}\`
       WHERE \`${config.column}\` = ?
       LIMIT 1`,
      [id]
    );

    if (rows.length === 0) {
      throw createError(
        `Invalid ${field}: ${id}`
      );
    }
  }
};

// ==========================================
// PERSON READ ACCESS HELPERS
// ==========================================

const normalizePersonAccess = (accessContext) => {
  if (!accessContext || typeof accessContext !== "object") {
    throw createError(
      "Person access context is required for person reads.",
      500
    );
  }

  if (accessContext.role === "Admin" && accessContext.isGlobal === true) {
    return {
      isGlobal: true,
      personIds: null,
      familyIds: null,
    };
  }

  if (accessContext.role !== "User" || accessContext.isGlobal === true) {
    throw createError(
      "A valid family access context is required.",
      403
    );
  }

  const personIds = [
    ...new Set(
      (Array.isArray(accessContext.extendedPersonIds)
        ? accessContext.extendedPersonIds
        : [])
        .map(Number)
        .filter((id) => Number.isSafeInteger(id) && id > 0)
    ),
  ];

  const familyIds = [
    ...new Set(
      (Array.isArray(accessContext.familyIds)
        ? accessContext.familyIds
        : [])
        .map(Number)
        .filter((id) => Number.isSafeInteger(id) && id > 0)
    ),
  ];

  return {
    isGlobal: false,
    personIds,
    familyIds,
  };
};

const createPlaceholders = (count) =>
  Array.from({ length: count }, () => "?").join(",");

const PERSON_READ_BATCH_SIZE = 400;

const getPersonSelectColumns = (includePrivate) => {
  const columns = [
    "Person_Id AS personId",
    "Family_Id AS familyId",
    "First_Name AS firstName",
    "Last_Name AS lastName",
    "father_name AS fatherName",
    "mother_name AS motherName",
    "Gender AS gender",
    "DOB AS dob",
  ];

  if (includePrivate) {
    columns.push(
      "Phone_Number AS phoneNumber",
      "Mobile_Number AS mobileNumber",
      "Email AS email",
      "Current_Address AS currentAddress"
    );
  }

  columns.push(
    "Original_Native AS originalNative",
    "Gotra_Id AS gotraId",
    "Sutra_Id AS sutraId",
    "Panchang_Sudhi_Id AS panchangSudhiId",
    "Vamsha_Id AS vamshaId",
    "Mane_Devru_Id AS maneDevruId",
    "Kula_Devatha_Id AS kulaDevathaId",
    "Pooja_Vruksha_Id AS poojaVrukshaId"
  );

  return columns.join(",\n       ");
};

// Internal read used after Admin-only create/update operations.
// It is deliberately not exposed directly to ordinary User requests.
const getPersonByIdInternal = async (personId, includePrivate) => {
  const id = parsePositiveId(personId, "personId");

  const [rows] = await db.execute(
    `SELECT
       ${getPersonSelectColumns(includePrivate)}
     FROM person
     WHERE Person_Id = ?
     LIMIT 1`,
    [id]
  );

  if (rows.length === 0) {
    throw createError("Person not found", 404);
  }

  return rows[0];
};

// ==========================================
// 1. GET PERSON BY ID
// Admin: any person, including private fields.
// User: only authorized people, without private fields.
// ==========================================

const getPersonById = async (personId, { accessContext } = {}) => {
  const id = parsePositiveId(personId, "personId");
  const access = normalizePersonAccess(accessContext);

  if (!access.isGlobal && !access.personIds.includes(id)) {
    // Do not reveal whether an unrelated person record exists.
    throw createError("Person not found", 404);
  }

  return getPersonByIdInternal(id, access.isGlobal);
};

// ==========================================
// 2. ADD PERSON TO FAMILY
// ==========================================

const addPersonToFamily = async (
  familyId,
  input
) => {
  const id = parsePositiveId(
    familyId,
    "familyId"
  );

  const person = normalizePersonInput(input);

  // New family members must have a valid Gotra selection. Keep this rule
  // specific to addPersonToFamily so historical person records can still
  // be edited when their legacy Gotra_Id is NULL.
  if (person.gotraId === null) {
    throw createError(
      "Gotra is required when adding a new family member",
      400
    );
  }

  const connection = await db.getConnection();

  let personId;

  try {
    await connection.beginTransaction();

    // Verify family exists and lock its record.
    await validateFamilyExists(
      connection,
      id
    );

    // Validate all cultural master references.
    await validateMasterReferences(
      connection,
      person
    );

    const columns = [
      "Family_Id",
      ...Object.values(PERSON_FIELDS)
    ];

    const values = [
      id,
      ...Object.keys(PERSON_FIELDS).map(
        (key) => person[key]
      )
    ];

    const placeholders = columns
      .map(() => "?")
      .join(", ");

    const [result] = await connection.execute(
      `INSERT INTO person
       (${columns.join(", ")})
       VALUES (${placeholders})`,
      values
    );

    personId = result.insertId;

    await connection.commit();

  } catch (error) {
    await rollbackSafely(connection);
    throw error;

  } finally {
    connection.release();
  }

  return await getPersonByIdInternal(personId, true);
};

// ==========================================
// 3. GET ALL PEOPLE BY FAMILY ID
// Admin: all people in the family, including private fields.
// User: only authorized people, without private fields.
// ==========================================

const getPeopleByFamilyId = async (
  familyId,
  { accessContext, page = 1, limit = 50 } = {}
) => {
  const id = parsePositiveId(familyId, "familyId");
  const access = normalizePersonAccess(accessContext);
  const parsePaginationInteger = (value, fieldName, maximum = Number.MAX_SAFE_INTEGER) => {
    let parsed;

    if (typeof value === "number") {
      parsed = value;
    } else if (typeof value === "string" && /^\d+$/.test(value)) {
      parsed = Number(value);
    } else {
      throw createError(`${fieldName} must be a positive integer`, 400);
    }

    if (
      !Number.isSafeInteger(parsed) ||
      parsed < 1 ||
      parsed > maximum
    ) {
      if (fieldName === "limit") {
        throw createError("Limit must be an integer between 1 and 100", 400);
      }

      throw createError("Page must be a positive integer", 400);
    }

    return parsed;
  };

  const validPage = parsePaginationInteger(page, "page");
  const validLimit = parsePaginationInteger(limit, "limit", 100);

  const offset = (validPage - 1) * validLimit;
  if (!Number.isSafeInteger(offset)) {
    throw createError("Requested page is too large", 400);
  }

  // Users may request only families in their server-derived access scope.
  if (!access.isGlobal && !access.familyIds.includes(id)) {
    throw createError("Family not found", 404);
  }

  const [familyRows] = await db.execute(
    `SELECT Family_Id
     FROM family
     WHERE Family_Id = ?
     LIMIT 1`,
    [id]
  );

  if (familyRows.length === 0) {
    throw createError("Family not found", 404);
  }

  let totalMembers = 0;
  let people = [];

  if (access.isGlobal) {
    // Admin can read every member, including private fields.
    const [countRows] = await db.execute(
      `SELECT COUNT(*) AS totalMembers
       FROM person
       WHERE Family_Id = ?`,
      [id]
    );

    totalMembers = Number(countRows[0]?.totalMembers || 0);

    const [rows] = await db.execute(
      `SELECT
         ${getPersonSelectColumns(true)}
       FROM person
       WHERE Family_Id = ?
       ORDER BY Person_Id ASC
       LIMIT ? OFFSET ?`,
      [
        id,
        mysql.TypedParameter.LONGLONG(validLimit),
        mysql.TypedParameter.LONGLONG(offset),
      ]
    );

    people = rows;
  } else {
    // Resolve only IDs inside the already-authorized person scope. Fetching
    // IDs in bounded batches avoids an oversized IN clause. Full person rows
    // are fetched only for the requested page.
    if (access.personIds.length > 0) {
      const authorizedIds = [...new Set(access.personIds)].sort((a, b) => a - b);
      const matchingIds = [];

      for (let index = 0; index < authorizedIds.length; index += PERSON_READ_BATCH_SIZE) {
        const batch = authorizedIds.slice(index, index + PERSON_READ_BATCH_SIZE);
        const [rows] = await db.execute(
          `SELECT Person_Id
           FROM person
           WHERE Family_Id = ?
             AND Person_Id IN (${createPlaceholders(batch.length)})`,
          [id, ...batch]
        );

        for (const row of rows) matchingIds.push(Number(row.Person_Id));
      }

      matchingIds.sort((a, b) => a - b);
      totalMembers = matchingIds.length;
      const pageIds = matchingIds.slice(offset, offset + validLimit);

      if (pageIds.length > 0) {
        const [rows] = await db.execute(
          `SELECT
             ${getPersonSelectColumns(false)}
           FROM person
           WHERE Family_Id = ?
             AND Person_Id IN (${createPlaceholders(pageIds.length)})
           ORDER BY Person_Id ASC`,
          [id, ...pageIds]
        );
        people = rows;
      }
    }
  }

  const totalPages = Math.ceil(totalMembers / validLimit);

  return {
    people,
    totalMembers,
    pagination: {
      page: validPage,
      limit: validLimit,
      totalPages,
      hasNextPage: validPage < totalPages,
      hasPreviousPage: validPage > 1 && totalPages > 0,
    },
  };
};

// ==========================================
// 4. UPDATE PERSON
// ==========================================

const updatePerson = async (
  personId,
  input
) => {
  const id = parsePositiveId(
    personId,
    "personId"
  );

  const person = normalizePersonInput(input);

  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    // Lock and verify person record.
    const [existingRows] = await connection.execute(
      `SELECT Person_Id, Gender
       FROM person
       WHERE Person_Id = ?
       LIMIT 1
       FOR UPDATE`,
      [id]
    );

    if (existingRows.length === 0) {
      throw createError("Person not found", 404);
    }

    // Changing Gender without rebuilding the relationship pair can leave
    // invalid labels such as a female person recorded as "Father".
    await preventGenderChangeWithExistingRelations(
      connection,
      id,
      existingRows[0].Gender,
      person.gender
    );

    // Validate master-data references.
    await validateMasterReferences(
      connection,
      person
    );

    const entries = Object.entries(
      PERSON_FIELDS
    );

    const setClause = entries
      .map(([, column]) => `${column} = ?`)
      .join(", ");

    const values = entries.map(
      ([field]) => person[field]
    );

    await connection.execute(
      `UPDATE person
       SET ${setClause}
       WHERE Person_Id = ?`,
      [...values, id]
    );

    await connection.commit();

  } catch (error) {
    await rollbackSafely(connection);
    throw error;

  } finally {
    connection.release();
  }

  return await getPersonByIdInternal(id, true);
};

// ==========================================
// 5. DELETE PERSON — ADMIN ONLY, FULLY AUDITED
// ==========================================

const validatePersonDeletionReason = (reason) => {
  if (typeof reason !== "string") {
    throw createError("A person-deletion reason is required");
  }

  const normalized = reason.trim();
  if (normalized.length < 5 || normalized.length > 500) {
    throw createError(
      "Person-deletion reason must be between 5 and 500 characters"
    );
  }

  return normalized;
};

const validatePersonDeletionActor = (actor = {}) => {
  const actorUserId = parsePositiveId(actor.userId, "actorUserId");
  if (actor.role !== "Admin") {
    throw createError("Only an Admin can delete a person", 403);
  }

  return { actorUserId, actorRole: actor.role };
};

const groupDeletionRelationshipRows = (rows) => {
  const groups = new Map();

  for (const row of rows) {
    const personId = Number(row.Person_Id);
    const relatedPersonId = Number(row.Related_Person_Id);
    const key = [personId, relatedPersonId].sort((a, b) => a - b).join(":");

    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      relationId: Number(row.Relation_Id),
      personId,
      relatedPersonId,
      relationType: row.Relation_Type,
      createdAt: row.Created_At ?? null,
    });
  }

  return [...groups.values()];
};

const deletePerson = async (personId, input = {}, actor = {}) => {
  const id = parsePositiveId(personId, "personId");
  const reason = validatePersonDeletionReason(input?.reason);
  const { actorUserId, actorRole } = validatePersonDeletionActor(actor);

  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    // First read the family identifier without a row lock. Lock order is
    // family -> person, matching assignFamilyHead and avoiding a head-change
    // race while the deletion is being evaluated.
    const [preliminaryRows] = await connection.execute(
      `SELECT Person_Id, Family_Id
       FROM person
       WHERE Person_Id = ?
       LIMIT 1`,
      [id]
    );

    if (preliminaryRows.length === 0) {
      throw createError("Person not found", 404);
    }

    const initialFamilyId = preliminaryRows[0].Family_Id == null
      ? null
      : Number(preliminaryRows[0].Family_Id);

    let familyRow = null;
    if (initialFamilyId !== null) {
      const [familyRows] = await connection.execute(
        `SELECT Family_Id, Head_Person_Id
         FROM family
         WHERE Family_Id = ?
         LIMIT 1
         FOR UPDATE`,
        [initialFamilyId]
      );

      if (familyRows.length === 0) {
        throw createError(
          "The person's family record is missing; deletion was stopped for data-integrity review",
          409
        );
      }
      familyRow = familyRows[0];
    }

    // Lock and capture only the minimum personal details needed for audit.
    // Contact numbers, email, and address are deliberately not copied.
    const [people] = await connection.execute(
      `SELECT
         Person_Id,
         Family_Id,
         First_Name,
         Last_Name,
         Gender
       FROM person
       WHERE Person_Id = ?
       LIMIT 1
       FOR UPDATE`,
      [id]
    );

    if (people.length === 0) {
      throw createError("Person not found", 404);
    }

    const person = people[0];
    const familyId = person.Family_Id == null ? null : Number(person.Family_Id);
    if (familyId !== initialFamilyId) {
      throw createError(
        "The person's family assignment changed during deletion. Refresh and try again.",
        409
      );
    }

    const assignedHeadId = familyRow?.Head_Person_Id == null
      ? null
      : Number(familyRow.Head_Person_Id);

    // The canonical head is family.Head_Person_Id. Never infer it from the
    // earliest Person_Id. Even a sole-member head must be removed through the
    // separate family-deletion workflow, not this person-deletion endpoint.
    if (assignedHeadId === id) {
      throw createError(
        "This person is the assigned family head. Reassign the family head to another member before deleting this person. If this is the only member, use the family-deletion workflow.",
        409
      );
    }

    if (familyId !== null) {
      const [memberCountRows] = await connection.execute(
        `SELECT COUNT(*) AS totalMembers
         FROM person
         WHERE Family_Id = ?`,
        [familyId]
      );
      if (Number(memberCountRows[0]?.totalMembers || 0) <= 1) {
        throw createError(
          "This is the last person in the family. Use the family-deletion workflow instead of leaving an empty family.",
          409
        );
      }
    }

    const [relationshipRows] = await connection.execute(
      `SELECT
         Relation_Id,
         Person_Id,
         Related_Person_Id,
         Relation_Type,
         Created_At
       FROM family_relation
       WHERE Person_Id = ? OR Related_Person_Id = ?
       ORDER BY Relation_Id ASC
       FOR UPDATE`,
      [id, id]
    );

    const relationshipGroups = groupDeletionRelationshipRows(relationshipRows);

    // The link table is explicitly cleared only after its revocation marker
    // has been persisted in this same transaction. The person FK is also
    // ON DELETE CASCADE, but the explicit delete lets us verify the count.
    const [linkRows] = await connection.execute(
      `SELECT user_id, person_id
       FROM user_person_link
       WHERE person_id = ?
       ORDER BY user_id ASC
       FOR UPDATE`,
      [id]
    );

    if (linkRows.length > 0) {
      const linkedUserIds = linkRows.map((row) => Number(row.user_id));
      const placeholders = linkedUserIds.map(() => "?").join(",");
      const [accountRows] = await connection.execute(
        `SELECT user_id, role
         FROM user_login
         WHERE user_id IN (${placeholders})`,
        linkedUserIds
      );

      if (
        accountRows.length !== linkedUserIds.length ||
        accountRows.some((row) => row.role !== "User")
      ) {
        throw createError(
          "A linked account is missing or is not an ordinary User account. Review the account link before deleting this person.",
          409
        );
      }
    }

    // Preserve the complete affected relationship pair(s) before deleting
    // them. One audit row is written per undirected pair, including any
    // stored reciprocal row(s), using the existing DELETE audit convention.
    for (const group of relationshipGroups) {
      const representative = group[0];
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
         VALUES ('DELETE', ?, ?, ?, NULL, NULL, ?, NULL, ?, ?, ?, NOW())`,
        [
          representative.relationId,
          representative.personId,
          representative.relatedPersonId,
          JSON.stringify(group),
          reason,
          actorUserId,
          actorRole,
        ]
      );
    }

    // user_person_link_revocation is keyed by user_id and intentionally holds
    // the latest revocation state. This matches the existing Admin unlink
    // workflow and prevents verified-email auto-linking after deletion.
    for (const link of linkRows) {
      await connection.execute(
        `INSERT INTO user_person_link_revocation
         (user_id, previous_person_id, revoked_by_user_id, revoked_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON DUPLICATE KEY UPDATE
           previous_person_id = VALUES(previous_person_id),
           revoked_by_user_id = VALUES(revoked_by_user_id),
           revoked_at = CURRENT_TIMESTAMP`,
        [Number(link.user_id), id, actorUserId]
      );
    }

    const personSnapshot = {
      personId: id,
      familyId,
      firstName: person.First_Name ?? null,
      lastName: person.Last_Name ?? null,
      gender: person.Gender ?? null,
    };

    await connection.execute(
      `INSERT INTO person_deletion_audit
       (
         person_id,
         family_id,
         person_snapshot,
         relationship_row_count,
         relationship_pair_count,
         revoked_user_count,
         actor_user_id,
         actor_role,
         reason,
         created_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        id,
        familyId,
        JSON.stringify(personSnapshot),
        relationshipRows.length,
        relationshipGroups.length,
        linkRows.length,
        actorUserId,
        actorRole,
        reason,
      ]
    );

    const [relationshipDeleteResult] = await connection.execute(
      `DELETE FROM family_relation
       WHERE Person_Id = ? OR Related_Person_Id = ?`,
      [id, id]
    );

    if (Number(relationshipDeleteResult.affectedRows) !== relationshipRows.length) {
      throw createError(
        "Relationship records changed during deletion. All changes were rolled back; refresh and try again.",
        409
      );
    }

    const [linkDeleteResult] = await connection.execute(
      `DELETE FROM user_person_link WHERE person_id = ?`,
      [id]
    );

    if (Number(linkDeleteResult.affectedRows) !== linkRows.length) {
      throw createError(
        "The linked account changed during deletion. All changes were rolled back; refresh and try again.",
        409
      );
    }

    const [personDeleteResult] = await connection.execute(
      `DELETE FROM person
       WHERE Person_Id = ?
         AND Family_Id <=> ?`,
      [id, familyId]
    );

    if (Number(personDeleteResult.affectedRows) !== 1) {
      throw createError(
        "The person record changed before deletion could complete. All changes were rolled back; refresh and try again.",
        409
      );
    }

    await connection.commit();

    return {
      personId: id,
      familyId,
      deletedRelationshipRows: relationshipRows.length,
      deletedRelationshipPairs: relationshipGroups.length,
      revokedUserCount: linkRows.length,
      message: "Person deleted successfully; relationship, account-revocation, and deletion audit records were committed",
    };
  } catch (error) {
    await rollbackSafely(connection);
    throw error;
  } finally {
    connection.release();
  }
};

// ==========================================
// EXPORT PERSON SERVICES
// ==========================================

module.exports = {
  addPersonToFamily,
  getPeopleByFamilyId,
  getPersonById,
  updatePerson,
  deletePerson
};
