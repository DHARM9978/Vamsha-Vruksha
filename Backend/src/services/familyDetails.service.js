const db = require("../config/db");
const {
  normalizeRelationship,
  createRelationshipIndex,
  addRelationshipsToIndex,
  getRelationshipIds,
  getBloodlineRootIds,
  resolveFamilyTreeRoot,
} = require("./familyTreeTraversal.service");

const MAX_GENERATIONS = 20;
const MAX_DESCENDANTS = 5000;

// ======================================================
// COMMON HELPERS
// ======================================================

const createError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const parsePositiveId = (value, fieldName = "ID") => {
  const id = Number(value);

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw createError(
      `${fieldName} must be a valid positive integer`,
      400
    );
  }

  return id;
};

// ======================================================
// PERSON QUERY
// ======================================================

const getPersonSelect = (includePrivate) => `
  SELECT
    p.Person_Id,
    p.Family_Id,
    p.First_Name,
    p.Last_Name,
    p.father_name,
    p.mother_name,
    p.Gender,
    p.DOB,
    ${includePrivate ? `
    p.Phone_Number,
    p.Mobile_Number,
    p.Email,
    p.Current_Address,` : ""}
    p.Original_Native,
    g.Gotra_Name,
    s.Sutra_Name,
    v.Vamsha_Name,
    kd.Kula_Devatha_Name,
    md.Mane_Devru_Name,
    ps.Panchang_Sudhi_Name,
    pv.Pooja_Vruksha_Name

  FROM person p

  LEFT JOIN gothra g
    ON g.Gotra_Id = p.Gotra_Id

  LEFT JOIN sutra s
    ON s.Sutra_Id = p.Sutra_Id

  LEFT JOIN vamsha v
    ON v.Vamsha_Id = p.Vamsha_Id

  LEFT JOIN kula_devatha kd
    ON kd.Kula_Devatha_Id = p.Kula_Devatha_Id

  LEFT JOIN mane_devru md
    ON md.Mane_Devru_Id = p.Mane_Devru_Id

  LEFT JOIN panchang_sudhi ps
    ON ps.Panchang_Sudhi_Id = p.Panchang_Sudhi_Id

  LEFT JOIN pooja_vruksha pv
    ON pv.Pooja_Vruksha_Id = p.Pooja_Vruksha_Id
`;

const PERSON_QUERY_BATCH_SIZE = 500;

const chunks = (values, size) => {
  const result = [];

  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }

  return result;
};

// Fetch only people belonging to the requested family and, for ordinary
// Users, only people explicitly present in the access context.
const fetchFamilyPersonRows = async (
  familyId,
  allowedPersonIds,
  includePrivate
) => {
  if (allowedPersonIds === null) {
    const [rows] = await db.execute(
      `${getPersonSelect(includePrivate)}
       WHERE p.Family_Id = ?
       ORDER BY p.Person_Id ASC`,
      [familyId]
    );

    return rows;
  }

  const authorizedIds = [...new Set(
    [...allowedPersonIds]
      .map(Number)
      .filter((id) => Number.isSafeInteger(id) && id > 0)
  )];

  if (authorizedIds.length === 0) {
    return [];
  }

  const rowsByPersonId = new Map();

  for (const batch of chunks(authorizedIds, PERSON_QUERY_BATCH_SIZE)) {
    const placeholders = batch.map(() => "?").join(",");

    const [rows] = await db.execute(
      `${getPersonSelect(includePrivate)}
       WHERE p.Family_Id = ?
         AND p.Person_Id IN (${placeholders})
       ORDER BY p.Person_Id ASC`,
      [familyId, ...batch]
    );

    for (const person of rows) {
      rowsByPersonId.set(Number(person.Person_Id), person);
    }
  }

  return [...rowsByPersonId.values()].sort(
    (a, b) => Number(a.Person_Id) - Number(b.Person_Id)
  );
};

// ======================================================
// MAP PERSON DATA
// ======================================================

const getFullName = (person) =>
  [person.First_Name, person.Last_Name]
    .filter(Boolean)
    .join(" ")
    .trim() || `Person ${person.Person_Id}`;

const mapPerson = (person, includePrivate = true) => {
  if (!person) return null;

  const mapped = {
    personId: Number(person.Person_Id),
    familyId: Number(person.Family_Id),
    firstName: person.First_Name,
    lastName: person.Last_Name,
    fullName: getFullName(person),
    gender: person.Gender,
    dob: person.DOB,
    fatherName: person.father_name,
    motherName: person.mother_name,
    originalNative: person.Original_Native,
    culturalDetails: {
      gotra: person.Gotra_Name || null,
      sutra: person.Sutra_Name || null,
      vamsha: person.Vamsha_Name || null,
      kulaDevatha: person.Kula_Devatha_Name || null,
      maneDevru: person.Mane_Devru_Name || null,
      panchangSudhi: person.Panchang_Sudhi_Name || null,
      poojaVruksha: person.Pooja_Vruksha_Name || null,
    },
  };

  // Contact and residential information is selected and returned only
  // for Admin requests. Ordinary User SQL queries do not select these fields.
  if (includePrivate) {
    mapped.phoneNumber = person.Phone_Number;
    mapped.mobileNumber = person.Mobile_Number;
    mapped.email = person.Email;
    mapped.currentAddress = person.Current_Address;
  }

  return mapped;
};

// ======================================================
// NORMALIZE RELATIONSHIP TYPE
// ======================================================

const normalizeRelation = (relation) => {
  const normalized = normalizeRelationship(relation);
  if (!normalized) return null;

  if (normalized.kind === "parent-child") {
    return {
      type: "parent",
      parentId: normalized.parentId,
      childId: normalized.childId,
    };
  }

  if (normalized.kind === "marriage") {
    return {
      type: "spouse",
      personId: normalized.sourceId,
      relatedPersonId: normalized.targetId,
    };
  }

  if (normalized.kind === "sibling") {
    return {
      type: "sibling",
      personId: normalized.sourceId,
      relatedPersonId: normalized.targetId,
    };
  }

  return null;
};

const getIds = (index, kind, id) =>
  getRelationshipIds(index, kind, id);

// ======================================================
// FETCH SPOUSE FAMILY DETAILS
// ======================================================

const fetchFamilySummaries = async (familyIds, options = {}) => {
  const ids = [...new Set((familyIds || []).map(Number))].filter(
    (id) => Number.isSafeInteger(id) && id > 0
  );

  if (ids.length === 0) return new Map();

  const placeholders = ids.map(() => "?").join(",");

  const [rows] = await db.execute(
    `SELECT
       f.Family_Id,
       f.Family_Name,
       f.Reference_Id,
       f.Native_Place,
       f.Gotra_Id,
       g.Gotra_Name
     FROM family f
     LEFT JOIN gothra g ON g.Gotra_Id = f.Gotra_Id
     WHERE f.Family_Id IN (${placeholders})`,
    ids
  );

  const result = new Map(rows.map((row) => [
    Number(row.Family_Id),
    {
      familyId: Number(row.Family_Id),
      familyName: row.Family_Name,
      referenceId: row.Reference_Id,
      nativePlace: row.Native_Place,
      gotraId: row.Gotra_Id === null ? null : Number(row.Gotra_Id),
      gotraName: row.Gotra_Name || null,
    },
  ]));

  // For ordinary Users, attach the full NON-CONFIDENTIAL member records
  // of each directly connected spouse family. This is a single-hop family
  // expansion: marriages of collateral members are not traversed.
  if (options.includeMembers) {
    const allowedPersonIds = options.allowedPersonIds || null;
    const includePrivate = Boolean(options.includePrivate);

    for (const familyId of ids) {
      const familySummary = result.get(familyId);
      if (!familySummary) continue;

      const safeRows = await fetchFamilyPersonRows(
        familyId,
        allowedPersonIds,
        includePrivate
      );

      familySummary.members = safeRows.map((person) =>
        mapPerson(person, includePrivate)
      );
      familySummary.totalMembers = familySummary.members.length;
    }
  }

  return result;
};
// ======================================================
// GET COMPLETE FAMILY DETAILS
// ======================================================

const getFamilyDetails = async (familyId, options = {}) => {
  const validFamilyId = parsePositiveId(familyId, "Family ID");
  const accessContext = options.accessContext || null;

  // The access context is generated by familyAccess.service.js from the
  // current database account. Never grant global access from the isGlobal
  // flag alone: the role and scope flag must agree exactly.
  if (
    !accessContext ||
    (accessContext.role !== "Admin" && accessContext.role !== "User")
  ) {
    throw createError("A valid family access context is required", 403);
  }

  const isAdmin = accessContext.role === "Admin";
  const hasGlobalScope = accessContext.isGlobal === true;

  if (isAdmin !== hasGlobalScope) {
    throw createError("Invalid family access context", 403);
  }

  const isGlobal = isAdmin;
  const includePrivate = isGlobal;

  if (!isGlobal) {
    const permittedFamilyIds = new Set(
      (accessContext.familyIds || []).map(Number)
    );

    if (!permittedFamilyIds.has(validFamilyId)) {
      // Use 404 to avoid confirming that another family exists.
      throw createError("Family not found", 404);
    }
  }

  const allowedPersonIds = isGlobal
    ? null
    : new Set((accessContext.extendedPersonIds || []).map(Number));

  const bloodlinePersonIds = isGlobal
    ? null
    : new Set((accessContext.bloodlinePersonIds || []).map(Number));

  const allowedSpouseIds = isGlobal
    ? null
    : new Set((accessContext.spousePersonIds || []).map(Number));

  const permittedBloodlineFamilyIds = isGlobal
    ? null
    : new Set((accessContext.bloodlineFamilyIds || []).map(Number));

  // ====================================================
  // STEP 1: FETCH SELECTED FAMILY
  // ====================================================

  const [familyRows] = await db.execute(
    `SELECT
       f.Family_Id,
       f.Head_Person_Id,
       f.Reference_Id,
       f.Family_Name,
       f.Native_Place,
       f.Head_DOB,
       f.Gotra_Id,
       f.Created_At,
       g.Gotra_Name

     FROM family f

     LEFT JOIN gothra g
       ON g.Gotra_Id = f.Gotra_Id

     WHERE f.Family_Id = ?

     LIMIT 1`,
    [validFamilyId]
  );

  if (familyRows.length === 0) {
    throw createError("Family not found", 404);
  }

  const family = familyRows[0];

  const mappedFamily = {
    familyId: Number(family.Family_Id),

    headPersonId:
      family.Head_Person_Id == null
        ? null
        : Number(family.Head_Person_Id),

    referenceId: family.Reference_Id,

    familyName: family.Family_Name,

    nativePlace: family.Native_Place,

    headDob: family.Head_DOB,

    gotraId:
      family.Gotra_Id === null
        ? null
        : Number(family.Gotra_Id),

    gotraName: family.Gotra_Name || null,

    createdAt: family.Created_At,
  };

  // ====================================================
  // STEP 2: FETCH FAMILY MEMBERS
  // ====================================================

  // Apply relationship-based authorization in SQL. Ordinary Users never
  // retrieve unapproved member rows and then discard them in JavaScript.
  const memberRows = await fetchFamilyPersonRows(
    validFamilyId,
    allowedPersonIds,
    includePrivate
  );

  // Handle an empty family.

  if (memberRows.length === 0) {
    return {
      family: mappedFamily,

      headPerson: null,

      spouse: null,

      spouses: [],

      spouseFamily: null,

      spouseFamilies: [],

      children: [],

      siblingBranches: [],

      members: [],
      extendedFamilyOnly: !isGlobal && !permittedBloodlineFamilyIds.has(validFamilyId),
      familyAccess: isGlobal
        ? { scope: "global", isGlobal: true }
        : {
            scope: "relationship_based",
            isGlobal: false,
            anchorPersonId: Number(accessContext.anchorPersonId),
          },

      meta: {
        totalMembers: 0,
        totalChildren: 0,
        totalSiblings: 0,
        generationsProcessed: 0,
        truncated: false,
        treeAvailable: isGlobal || permittedBloodlineFamilyIds.has(validFamilyId),
      },
    };
  }

  // A spouse-side family is authorized for non-confidential Family Details,
  // but it must not become a new bloodline tree root for this User.
  const isBloodlineFamily = isGlobal || permittedBloodlineFamilyIds.has(validFamilyId);

  if (!isBloodlineFamily) {
    return {
      family: mappedFamily,
      headPerson: null,
      spouse: null,
      spouses: [],
      spouseFamily: null,
      spouseFamilies: [],
      children: [],
      siblingBranches: [],
      members: memberRows.map((person) => mapPerson(person, false)),
      extendedFamilyOnly: true,
      meta: {
        totalMembers: memberRows.length,
        totalChildren: 0,
        totalSiblings: 0,
        generationsProcessed: 0,
        truncated: false,
        treeAvailable: false,
      },
    };
  }

  // ====================================================
  // STEP 3: IDENTIFY FAMILY HEAD
  // ====================================================

  // Use the canonical family.Head_Person_Id for Admin family-wide details.
  // A normal User starts from their linked person if it is in this selected
  // bloodline family; otherwise the configured family head is usable only
  // when that person is already in the User's authorized bloodline.
  const peopleById = new Map(
    memberRows.map((person) => [Number(person.Person_Id), person])
  );

  const headRow = resolveFamilyTreeRoot({
    familyHeadPersonId: family.Head_Person_Id,
    peopleById,
    role: accessContext.role,
    isGlobal,
    anchorPersonId: accessContext.anchorPersonId,
    allowedRootPersonIds: isGlobal ? null : bloodlinePersonIds,
    allowMissing: !isGlobal,
    // For a normal user's own bloodline, start the hierarchy at the
    // configured family head when that person is part of the authorized
    // bloodline. This makes the full ancestor generations visible instead
    // of showing descendants from the linked account person only.
    preferFamilyHeadForUser: !isGlobal,
  });

  if (!headRow) {
    if (isGlobal && canonicalHeadId !== null) {
      throw createError(
        "The configured family head is not a member of this family.",
        409
      );
    }

    return {
      family: mappedFamily,
      headPerson: null,
      spouse: null,
      spouses: [],
      spouseFamily: null,
      spouseFamilies: [],
      children: [],
      siblingBranches: [],
      members: memberRows.map((person) => mapPerson(person, includePrivate)),
      extendedFamilyOnly: false,
      familyAccess: isGlobal
        ? { scope: "global", isGlobal: true }
        : {
            scope: "relationship_based",
            isGlobal: false,
            anchorPersonId: Number(accessContext.anchorPersonId),
          },
      meta: {
        totalMembers: memberRows.length,
        totalChildren: 0,
        totalSiblings: 0,
        generationsProcessed: 0,
        truncated: false,
        treeAvailable: false,
      },
    };
  }

  const headId = Number(headRow.Person_Id);

  // ====================================================
  // STEP 4: INITIALIZE PERSON CACHE
  // ====================================================

  const peopleCache = new Map(
    memberRows.map((person) => [
      Number(person.Person_Id),
      person,
    ])
  );

  // Relationship maps.

  const relationshipIndex = createRelationshipIndex();

  // Avoid repeatedly fetching the same relationships.

  const relationsLoadedFor = new Set();

  // ====================================================
  // STEP 5: FETCH PEOPLE WHEN REQUIRED
  // ====================================================

  const ensurePeople = async (personIds) => {
    const ids = [
      ...new Set(personIds.map(Number)),
    ].filter(
      (id) => Number.isSafeInteger(id) && id > 0
    );

    const missingIds = ids.filter(
      (id) => !peopleCache.has(id) &&
        (isGlobal || allowedPersonIds.has(id))
    );

    if (missingIds.length === 0) {
      return;
    }

    const placeholders = missingIds
      .map(() => "?")
      .join(",");

    const [rows] = await db.execute(
      `${getPersonSelect(includePrivate)}
       WHERE p.Person_Id IN (${placeholders})`,
      missingIds
    );

    for (const person of rows) {
      peopleCache.set(
        Number(person.Person_Id),
        person
      );
    }
  };

  // ====================================================
  // STEP 6: LOAD ALL RELATIONSHIPS FOR PEOPLE
  // ====================================================

  const loadRelationsFor = async (personIds) => {
    const ids = [
      ...new Set(personIds.map(Number)),
    ].filter(
      (id) => Number.isSafeInteger(id) && id > 0
    );

    const freshIds = ids.filter(
      (id) => !relationsLoadedFor.has(id)
    );

    if (freshIds.length === 0) {
      return;
    }

    const placeholders = freshIds
      .map(() => "?")
      .join(",");

    freshIds.forEach((id) =>
      relationsLoadedFor.add(id)
    );

    const [relations] = await db.execute(
      `SELECT
         Relation_Id,
         Person_Id,
         Related_Person_Id,
         Relation_Type

       FROM family_relation

       WHERE Person_Id IN (${placeholders})
          OR Related_Person_Id IN (${placeholders})

       ORDER BY Relation_Id ASC`,
      [...freshIds, ...freshIds]
    );

    const acceptedRelations = [];

    for (const relation of relations) {
      const sourceId = Number(relation.Person_Id);
      const targetId = Number(relation.Related_Person_Id);

      if (!isGlobal) {
        if (!allowedPersonIds.has(sourceId) || !allowedPersonIds.has(targetId)) {
          continue;
        }
      }

      const normalized = normalizeRelation(relation);
      if (!normalized) continue;

      if (!isGlobal) {
        if (normalized.type === "spouse") {
          const permittedSpousePair =
            (bloodlinePersonIds.has(sourceId) && bloodlinePersonIds.has(targetId)) ||
            (bloodlinePersonIds.has(sourceId) && allowedSpouseIds.has(targetId)) ||
            (bloodlinePersonIds.has(targetId) && allowedSpouseIds.has(sourceId));

          if (!permittedSpousePair) continue;
        } else if (normalized.type === "sibling") {
          if (
            !bloodlinePersonIds.has(sourceId) ||
            !bloodlinePersonIds.has(targetId)
          ) continue;
        } else if (normalized.type === "parent") {
          if (
            !bloodlinePersonIds.has(normalized.parentId) ||
            !bloodlinePersonIds.has(normalized.childId)
          ) continue;
        }
      }

      acceptedRelations.push(relation);
    }

    addRelationshipsToIndex(relationshipIndex, acceptedRelations);
  };

  // ====================================================
  // STEP 7: LOAD FAMILY HEAD RELATIONSHIPS
  // ====================================================

  await loadRelationsFor([headId]);

  // Get family head spouses.

  const headSpouseIds = getIds(relationshipIndex, "spouses", headId)
    .filter((id) => isGlobal || bloodlinePersonIds.has(id) || allowedSpouseIds.has(id))
    .sort((a, b) => a - b);

  // Get family head siblings.

  const headSiblingIds = getIds(relationshipIndex, "siblings", headId)
    .filter((id) => id !== headId && (isGlobal || bloodlinePersonIds.has(id)))
    .sort((a, b) => a - b);

  await ensurePeople([
    ...headSpouseIds,
    ...headSiblingIds,
  ]);

  // Load spouse relationships.
  // Their children may be linked to either parent.

  await loadRelationsFor(headSpouseIds);

  const validHeadSpouseIds = headSpouseIds.filter(
    (id) => peopleCache.has(id)
  );

  // ====================================================
  // STEP 8: INITIALIZE HIERARCHY TRACKING
  // ====================================================

  /*
    The visited set prevents:
    - Duplicate people.
    - Duplicate reverse relationships.
    - Infinite recursion.
    - Circular family relationships.
  */

  const visitedBloodline = new Set(isGlobal ? [headId] : []);

  const descendantsCount = {
    value: 0,
  };

  const deepestGeneration = {
    value: 0,
  };

  const truncated = {
    value: false,
  };

  // ====================================================
  // STEP 9: RECURSIVELY BUILD PERSON AND DESCENDANTS
  // ====================================================

  const buildPersonNode = async (
    personId,
    generation,
    path,
    countAsDescendant = true
  ) => {
    const id = Number(personId);

    // Prevent duplicate people and cycles.

    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      path.has(id) ||
      visitedBloodline.has(id)
    ) {
      return null;
    }

    const personRow = peopleCache.get(id);

    if (!personRow) {
      return null;
    }

    // Maximum descendant limit.

    if (
      countAsDescendant &&
      descendantsCount.value >= MAX_DESCENDANTS
    ) {
      truncated.value = true;
      return null;
    }

    visitedBloodline.add(id);

    if (countAsDescendant) {
      descendantsCount.value += 1;
    }

    // Maximum generation limit.

    if (generation > MAX_GENERATIONS) {
      truncated.value = true;

      return {
        ...mapPerson(personRow, includePrivate),

        spouse: null,
        spouses: [],
        spousePersonId: null,
        children: [],
      };
    }

    deepestGeneration.value = Math.max(
      deepestGeneration.value,
      generation
    );

    // ----------------------------------------------
    // LOAD PERSON RELATIONSHIPS
    // ----------------------------------------------

    await loadRelationsFor([id]);

    // ----------------------------------------------
    // GET PERSON'S SPOUSE(S)
    // ----------------------------------------------

    const spouseIds = getIds(relationshipIndex, "spouses", id)
      .filter((spouseId) =>
        spouseId !== id &&
        (isGlobal || bloodlinePersonIds.has(spouseId) || allowedSpouseIds.has(spouseId))
      )
      .sort((a, b) => a - b);

    await ensurePeople(spouseIds);

    // Load spouse relationships as well.
    // Their children must be considered.

    await loadRelationsFor(spouseIds);

    // ----------------------------------------------
    // GET CHILDREN OF PERSON AND SPOUSE(S)
    // ----------------------------------------------

    const parentIds = [
      id,
      ...spouseIds,
    ];

    const childIds = new Set();

    for (const parentId of parentIds) {
      const relatedChildren =
        getIds(relationshipIndex, "children", parentId);

      if (!relatedChildren) continue;

      for (const childId of relatedChildren) {
        const child = Number(childId);

        if (
          child !== id &&
          !path.has(child) &&
          !spouseIds.includes(child) &&
          (isGlobal || bloodlinePersonIds.has(child))
        ) {
          childIds.add(child);
        }
      }
    }

    const orderedChildIds = [
      ...childIds,
    ].sort((a, b) => a - b);

    await ensurePeople(orderedChildIds);

    // ----------------------------------------------
    // PREPARE NEXT GENERATION PATH
    // ----------------------------------------------

    const nextPath = new Set(path);

    nextPath.add(id);

    for (const spouseId of spouseIds) {
      nextPath.add(spouseId);
      if (!isGlobal && bloodlinePersonIds.has(spouseId)) {
        visitedBloodline.add(spouseId);
      }
    }

    // ----------------------------------------------
    // RECURSIVELY BUILD CHILDREN
    // ----------------------------------------------

    const children = [];

    for (const childId of orderedChildIds) {
      if (
        !peopleCache.has(childId) ||
        nextPath.has(childId) ||
        visitedBloodline.has(childId)
      ) {
        continue;
      }

      if (
        descendantsCount.value >= MAX_DESCENDANTS
      ) {
        truncated.value = true;
        break;
      }

      const childNode = await buildPersonNode(
        childId,
        generation + 1,
        nextPath,
        true
      );

      if (childNode) {
        children.push(childNode);
      }
    }

    return {
      ...mapPerson(personRow, includePrivate),

      spouse: null,
      spouses: [],

      spousePersonId: spouseIds[0] || null,

      children,
    };
  };

  // ====================================================
  // STEP 10: BUILD THE VISIBLE BLOODLINE HIERARCHY
  // ====================================================

  const children = [];
  const siblingBranches = [];
  const bloodlineRootNodes = [];

  if (isGlobal) {
    // Admin keeps the canonical family-head hierarchy.
    const headParentIds = [
      headId,
      ...validHeadSpouseIds,
    ];

    await loadRelationsFor(headParentIds);

    const directChildIds = new Set();

    for (const parentId of headParentIds) {
      const relatedChildren = getIds(relationshipIndex, "children", parentId);

      for (const childId of relatedChildren) {
        const id = Number(childId);
        if (
          id !== headId &&
          !validHeadSpouseIds.includes(id)
        ) {
          directChildIds.add(id);
        }
      }
    }

    const orderedDirectChildIds = [...directChildIds].sort((a, b) => a - b);
    await ensurePeople(orderedDirectChildIds);

    for (const childId of orderedDirectChildIds) {
      if (!peopleCache.has(childId) || visitedBloodline.has(childId)) continue;
      if (descendantsCount.value >= MAX_DESCENDANTS) {
        truncated.value = true;
        break;
      }

      const childNode = await buildPersonNode(
        childId,
        1,
        new Set([headId]),
        true
      );
      if (childNode) children.push(childNode);
    }

    // Siblings of the canonical family head remain at the same root level.
    for (const siblingId of headSiblingIds) {
      if (
        !peopleCache.has(siblingId) ||
        visitedBloodline.has(siblingId) ||
        validHeadSpouseIds.includes(siblingId)
      ) continue;

      const siblingNode = await buildPersonNode(
        siblingId,
        0,
        new Set([headId]),
        false
      );
      if (!siblingNode) continue;

      siblingBranches.push({
        person: mapPerson(peopleCache.get(siblingId), includePrivate),
        spouse: null,
        spouses: [],
        spousePersonId: siblingNode.spousePersonId,
        children: siblingNode.children,
      });
    }
  } else {
    // A normal User's access context already contains the full connected
    // bloodline discovered in both directions from the linked person. Build
    // a forest from every top-level authorized ancestor instead of anchoring
    // the hierarchy at the linked person and only following descendants.
    const authorizedBloodlineIds = new Set(
      [...bloodlinePersonIds]
        .map(Number)
        .filter((id) => Number.isSafeInteger(id) && id > 0)
    );
    const orderedBloodlineIds = [...authorizedBloodlineIds].sort((a, b) => a - b);

    await ensurePeople(orderedBloodlineIds);
    await loadRelationsFor(orderedBloodlineIds);

    // A root is a bloodline member with no recorded parent inside this
    // caller's authorized bloodline. Parents outside that scope are not
    // expanded, so spouse-side or unrelated family branches cannot leak in.
    const rootIds = getBloodlineRootIds(
      relationshipIndex,
      orderedBloodlineIds,
      [headId, accessContext.anchorPersonId]
    );

    // Build every independent root branch. The visited set prevents duplicate
    // people when two parents point to the same child or a malformed cycle exists.
    for (const rootId of rootIds) {
      if (visitedBloodline.has(rootId) || !peopleCache.has(rootId)) continue;

      const rootNode = await buildPersonNode(
        rootId,
        0,
        new Set(),
        false
      );
      if (rootNode) bloodlineRootNodes.push(rootNode);
    }

    // A disconnected/cyclic component may not have a zero-parent root. Add
    // any still-unvisited authorized member as a separate visible root rather
    // than silently omitting that person from Family Details.
    for (const personId of orderedBloodlineIds) {
      if (visitedBloodline.has(personId) || !peopleCache.has(personId)) continue;

      const rootNode = await buildPersonNode(
        personId,
        0,
        new Set(),
        false
      );
      if (rootNode) bloodlineRootNodes.push(rootNode);
    }

    if (visitedBloodline.size < orderedBloodlineIds.length) {
      truncated.value = true;
    }
  }

  // ====================================================
  // STEP 12: COLLECT ALL SPOUSE IDS
  // ====================================================

  /*
    Spouse details are fetched for:
    - Family head
    - Head's children
    - Grandchildren
    - Sibling branches
    - All further generations
  */

  const allSpouseIds = new Set();

  for (const personId of visitedBloodline) {
    const spouseIds = getIds(
      relationshipIndex,
      "spouses",
      personId
    ).filter((spouseId) =>
      isGlobal || bloodlinePersonIds.has(spouseId) || allowedSpouseIds.has(spouseId)
    );

    for (const spouseId of spouseIds) {
      if (peopleCache.has(spouseId)) {
        allSpouseIds.add(spouseId);
      }
    }
  }

  await ensurePeople([...allSpouseIds]);

  // ====================================================
  // STEP 13: FETCH SPOUSE FAMILY DETAILS
  // ====================================================

  const spouseFamilyIds = [...new Set(
    [...allSpouseIds]
      .map((id) => peopleCache.get(id))
      .filter(Boolean)
      .map((person) => Number(person.Family_Id))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
      .filter((id) => isGlobal || (accessContext.spouseFamilyIds || []).includes(id))
      .filter((id) => isGlobal || !permittedBloodlineFamilyIds.has(id))
  )];

  const spouseFamilyMap = await fetchFamilySummaries(
    spouseFamilyIds,
    {
      includeMembers: true,
      includePrivate,
      allowedPersonIds,
    }
  );

  const mapSpouse = (person) => {
    if (!person) return null;

    return {
      ...mapPerson(person, includePrivate),

      family:
        spouseFamilyMap.get(
          Number(person.Family_Id)
        ) || null,
    };
  };

  // ====================================================
  // STEP 14: MAP ALL SPOUSES
  // ====================================================

  const getMappedSpouses = (personId) =>
    getIds(relationshipIndex, "spouses", personId)
      .map((id) => peopleCache.get(id))
      .filter(Boolean)
      .map(mapSpouse);

  // ====================================================
  // STEP 15: ATTACH SPOUSE AND FAMILY DETAILS
  // ====================================================

  const attachSpouseDetails = (personNode) => {
    const spouses = getMappedSpouses(
      personNode.personId
    );

    return {
      ...personNode,

      spouse: spouses[0] || null,

      spouses,

      spousePersonId:
        spouses[0]?.personId || null,

      children: (
        personNode.children || []
      ).map(attachSpouseDetails),
    };
  };

  // Attach spouse details to the head's children.

  const mappedChildren = children.map(
    attachSpouseDetails
  );

  // Attach spouse details to the head.

  const mappedHeadSpouses = getMappedSpouses(
    headId
  );

  const mappedHeadSpouse =
    mappedHeadSpouses[0] || null;

  // Attach spouse details to each sibling branch.

  const mappedSiblingBranches = siblingBranches.map(
    (branch) => {
      const siblingId = branch.person.personId;

      const spouses = getMappedSpouses(
        siblingId
      );

      return {
        ...branch,

        spouse: spouses[0] || null,

        spouses,

        spousePersonId:
          spouses[0]?.personId || null,

        children: branch.children.map(
          attachSpouseDetails
        ),
      };
    }
  );

  const mappedBloodlineRoots = bloodlineRootNodes.map((rootNode) => {
    const rootPersonId = Number(rootNode.personId);
    const spouses = getMappedSpouses(rootPersonId);

    return {
      person: mapPerson(peopleCache.get(rootPersonId), includePrivate),
      spouse: spouses[0] || null,
      spouses,
      spousePersonId: spouses[0]?.personId || null,
      children: (rootNode.children || []).map(attachSpouseDetails),
    };
  });

  // ====================================================
  // STEP 16: FINAL FAMILY DETAILS RESPONSE
  // ====================================================

  return {
    family: mappedFamily,

    headPerson: mapPerson(headRow, includePrivate),

    spouse: mappedHeadSpouse,

    spouses: mappedHeadSpouses,

    spouseFamily:
      mappedHeadSpouse?.family || null,

    spouseFamilies: [...new Map(
      [...allSpouseIds]
        .map((id) => peopleCache.get(id))
        .filter(Boolean)
        .map((person) => spouseFamilyMap.get(Number(person.Family_Id)))
        .filter(Boolean)
        .map((family) => [family.familyId, family])
    ).values()],

    extendedFamilyOnly: false,

    familyAccess: isGlobal
      ? { scope: "global", isGlobal: true }
      : {
          scope: "relationship_based",
          isGlobal: false,
          anchorPersonId: Number(accessContext.anchorPersonId),
        },

    // Main family head descendants.

    children: mappedChildren,

    // Brothers and sisters at the same root level (Admin hierarchy).

    siblingBranches: mappedSiblingBranches,

    // Ordinary Users receive a forest rooted at the highest recorded
    // ancestors in their authorized bloodline, including generations above
    // the linked account person. Admin continues to use the canonical head.
    ...(!isGlobal ? { bloodlineRoots: mappedBloodlineRoots } : {}),

    // Preserve every person assigned to this family,
    // including people without relationship records.

    members: memberRows.map((person) => mapPerson(person, includePrivate)),

    meta: {
      totalMembers: memberRows.length,

      totalChildren: descendantsCount.value,

      totalSiblings: mappedSiblingBranches.length,

      generationsProcessed:
        deepestGeneration.value,

      truncated: truncated.value,
      treeAvailable: true,
    },
  };
};

// ======================================================
// EXPORT SERVICE
// ======================================================

module.exports = {
  getFamilyDetails,
};