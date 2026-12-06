const db = require("../config/db");
const {
  RELATION_KINDS,
  createRelationshipIndex,
  addRelationshipsToIndex,
  getRelationshipEdges,
  selectAuthorizedBloodline,
  resolveFamilyTreeRoot,
} = require("./familyTreeTraversal.service");

const RELATION_BATCH_SIZE = 200;
const PERSON_BATCH_SIZE = 500;
const DEFAULT_MAX_DEPTH = 4;
const DEFAULT_MAX_NODES = 2000;
const HARD_MAX_NODES = 10000;

const createError = (
  message,
  statusCode = 400,
  code = "FAMILY_TREE_ERROR"
) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
};

const positiveId = (value, label) => {
  const id = Number(value);

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw createError(
      `${label} must be a valid positive integer`,
      400,
      "INVALID_ID"
    );
  }

  return id;
};

const parseBoundedInteger = (
  value,
  fallback,
  min,
  max,
  label
) => {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  const text = String(value).trim();

  if (!/^\d+$/.test(text)) {
    throw createError(
      `${label} must be a whole number between ${min} and ${max}`,
      400,
      "INVALID_TREE_LIMIT"
    );
  }

  const parsed = Number(text);

  if (
    !Number.isSafeInteger(parsed) ||
    parsed < min ||
    parsed > max
  ) {
    throw createError(
      `${label} must be a whole number between ${min} and ${max}`,
      400,
      "INVALID_TREE_LIMIT"
    );
  }

  return parsed;
};

const uniquePositiveIds = (values) =>
  [...new Set(
    (Array.isArray(values) ? values : [])
      .map(Number)
      .filter((id) => Number.isSafeInteger(id) && id > 0)
  )];

const chunks = (values, size) => {
  const result = [];

  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }

  return result;
};

const placeholders = (count) =>
  Array.from({ length: count }, () => "?").join(",");

const personName = (person) =>
  [person.First_Name, person.Last_Name]
    .filter(Boolean)
    .join(" ")
    .trim() || `Person ${person.Person_Id}`;

const toNode = (person, headId, bloodlineIds) => {
  const id = Number(person.Person_Id);

  return {
    data: {
      id: String(id),
      personId: id,
      familyId: Number(person.Family_Id),
      firstName: person.First_Name || "",
      lastName: person.Last_Name || "",
      fullName: personName(person),
      gender: person.Gender || "",
      dob: person.DOB || null,
      originalNative: person.Original_Native || null,
      isSelectedFamilyMember: bloodlineIds.has(id),
      isTreeRoot: id === headId,
    },
  };
};

const validateAccessContext = (accessContext, familyId) => {
  if (!accessContext || typeof accessContext !== "object") {
    throw createError(
      "Family access context is missing. Ensure loadFamilyAccess runs before the tree controller.",
      500,
      "FAMILY_ACCESS_CONTEXT_MISSING"
    );
  }

  if (accessContext.role === "Admin" && accessContext.isGlobal === true) {
    return {
      isGlobal: true,
      bloodlinePersonIds: null,
      spousePersonIds: null,
    };
  }

  if (accessContext.role !== "User" || accessContext.isGlobal === true) {
    throw createError(
      "A valid family access context is required.",
      403,
      "INVALID_FAMILY_ACCESS_CONTEXT"
    );
  }

  const permittedBloodlineFamilies = uniquePositiveIds(
    accessContext.bloodlineFamilyIds
  );

  if (!permittedBloodlineFamilies.includes(familyId)) {
    // Do not reveal whether a non-permitted family exists.
    throw createError("Family tree not found", 404, "FAMILY_TREE_NOT_FOUND");
  }

  return {
    isGlobal: false,
    bloodlinePersonIds: new Set(
      uniquePositiveIds(accessContext.bloodlinePersonIds)
    ),
    spousePersonIds: new Set(
      uniquePositiveIds(accessContext.spousePersonIds)
    ),
  };
};

const fetchRelationships = async (personIds) => {
  const rowsById = new Map();

  for (const batch of chunks(personIds, RELATION_BATCH_SIZE)) {
    if (batch.length === 0) continue;

    const marks = placeholders(batch.length);

    const [rows] = await db.execute(
      `SELECT
         Relation_Id,
         Person_Id,
         Related_Person_Id,
         Relation_Type
       FROM family_relation
       WHERE Person_Id IN (${marks})
          OR Related_Person_Id IN (${marks})
       ORDER BY Relation_Id ASC`,
      [...batch, ...batch]
    );

    for (const row of rows) {
      rowsById.set(Number(row.Relation_Id), row);
    }
  }

  return [...rowsById.values()];
};

const fetchPeopleByIds = async (personIds) => {
  const peopleById = new Map();

  for (const batch of chunks(personIds, PERSON_BATCH_SIZE)) {
    if (batch.length === 0) continue;

    const [rows] = await db.execute(
      `SELECT
         Person_Id,
         Family_Id,
         First_Name,
         Last_Name,
         Gender,
         DOB,
         Original_Native,
         Gotra_Id
       FROM person
       WHERE Person_Id IN (${placeholders(batch.length)})`,
      batch
    );

    for (const person of rows) {
      peopleById.set(Number(person.Person_Id), person);
    }
  }

  return peopleById;
};

const makeEdge = (row, kind, parentChild = null) => ({
  data: {
    id: `relation-${Number(row.Relation_Id)}`,
    source: String(Number(row.Person_Id)),
    target: String(Number(row.Related_Person_Id)),
    relationType: String(row.Relation_Type || "").trim(),
    label:
      String(row.Relation_Type || "").trim() ||
      (kind === "marriage"
        ? "Spouse"
        : kind === "sibling"
          ? "Sibling"
          : "Parent/Child"),
    isMarriage: kind === "marriage",
    kind,
    ...(parentChild
      ? {
          parentId: String(parentChild.parentId),
          childId: String(parentChild.childId),
        }
      : {}),
  },
});

const getEmptyTree = (family, maxDepth, familyMembers = 0, truncated = false) => ({
  family,
  headPerson: null,
  focusPerson: null,
  nodes: [],
  edges: [],
  meta: {
    totalNodes: 0,
    totalEdges: 0,
    familyMembers,
    connectedMembers: 0,
    spouseCount: 0,
    maxDepth,
    canonicalFamilyHeadPersonId: family.Head_Person_Id == null
      ? null
      : Number(family.Head_Person_Id),
    focusPersonId: null,
    truncated,
  },
});

async function getFamilyTree(familyId, options = {}) {
  const validFamilyId = positiveId(familyId, "Family ID");

  const maxDepth = parseBoundedInteger(
    options.maxDepth,
    DEFAULT_MAX_DEPTH,
    1,
    100,
    "maxDepth"
  );

  const maxNodes = parseBoundedInteger(
    options.maxNodes,
    DEFAULT_MAX_NODES,
    1,
    HARD_MAX_NODES,
    "maxNodes"
  );

  const access = validateAccessContext(
    options.accessContext,
    validFamilyId
  );

  const [familyRows] = await db.execute(
    `SELECT
       f.Family_Id,
       f.Head_Person_Id,
       f.Family_Name,
       f.Reference_Id,
       f.Native_Place,
       f.Gotra_Id
     FROM family f
     WHERE f.Family_Id = ?
     LIMIT 1`,
    [validFamilyId]
  );

  if (familyRows.length === 0) {
    throw createError("Family tree not found", 404, "FAMILY_TREE_NOT_FOUND");
  }

  const family = familyRows[0];

  // Select only the non-confidential fields required by the graph.
  const [allFamilyMembers] = await db.execute(
    `SELECT
       p.Person_Id,
       p.Family_Id,
       p.First_Name,
       p.Last_Name,
       p.Gender,
       p.DOB,
       p.Original_Native,
       p.Gotra_Id
     FROM person p
     WHERE p.Family_Id = ?
     ORDER BY p.Person_Id ASC`,
    [validFamilyId]
  );

  // For ordinary Users, familyAccess.service has already calculated the
  // permitted bloodline. Use that complete authorized set as the graph's
  // membership boundary. Do not shrink it based only on links reachable
  // downward from the selected person.
  const authorizedMembers = access.isGlobal
    ? allFamilyMembers
    : allFamilyMembers.filter((person) =>
        access.bloodlinePersonIds.has(Number(person.Person_Id))
      );

  if (authorizedMembers.length === 0) {
    return getEmptyTree(family, maxDepth, 0, false);
  }

  const authorizedPeopleById = new Map(
    authorizedMembers.map((person) => [
      Number(person.Person_Id),
      person,
    ])
  );

  const requestedHeadId =
    options.headPersonId === undefined ||
    options.headPersonId === null ||
    options.headPersonId === ""
      ? null
      : options.headPersonId;

  const head = resolveFamilyTreeRoot({
    familyHeadPersonId: family.Head_Person_Id,
    requestedPersonId: requestedHeadId,
    peopleById: authorizedPeopleById,
    role: options.accessContext.role,
    isGlobal: access.isGlobal,
    anchorPersonId: options.accessContext.anchorPersonId,
  });

  const headId = Number(head.Person_Id);
  const bloodlineIds = new Set(
    authorizedMembers.map((person) => Number(person.Person_Id))
  );

  // Load relationship rows only for the already-authorized bloodline person
  // set. The shared index canonicalizes direction and deduplicates reciprocal
  // rows; authorization remains owned by the calling service.
  const bloodlineRelations = await fetchRelationships([...bloodlineIds]);
  const relationshipIndex = createRelationshipIndex();
  addRelationshipsToIndex(relationshipIndex, bloodlineRelations);

  let includedBloodlineIds;
  let parentChildEdges;
  let siblingEdges;
  let truncated = false;

  if (access.isGlobal) {
    // Admin receives the complete selected family graph, including recorded
    // ancestors above family.Head_Person_Id and all other family branches.
    // The canonical head remains the highlighted/focus person, not a cutoff
    // that removes their parents or earlier generations.
    let selection;
    try {
      selection = selectAuthorizedBloodline(
        relationshipIndex,
        bloodlineIds,
        { maxNodes }
      );
    } catch (error) {
      if (error?.code === "FAMILY_TREE_NODE_LIMIT_EXCEEDED") {
        throw createError(
          `This family's complete tree exceeds the configured node limit of ${maxNodes}. Increase maxNodes or review the family size.`,
          413,
          "FAMILY_TREE_NODE_LIMIT_EXCEEDED"
        );
      }
      throw error;
    }

    includedBloodlineIds = selection.includedPersonIds;
    parentChildEdges = selection.parentChildEdges;
    siblingEdges = selection.siblingEdges;
  } else {
    // A normal User's access context is already the complete connected
    // bloodline discovered from the linked person in BOTH directions
    // (parents/ancestors and children/descendants), plus siblings. Do not
    // traverse downward from the linked person again: that would discard
    // every generation above them.
    let selection;
    try {
      selection = selectAuthorizedBloodline(
        relationshipIndex,
        bloodlineIds,
        { maxNodes }
      );
    } catch (error) {
      if (error?.code === "FAMILY_TREE_NODE_LIMIT_EXCEEDED") {
        throw createError(
          `Your authorized bloodline exceeds the requested tree limit of ${maxNodes}. Increase maxNodes to load the complete tree.`,
          413,
          "FAMILY_TREE_NODE_LIMIT_EXCEEDED"
        );
      }
      throw error;
    }

    includedBloodlineIds = selection.includedPersonIds;
    parentChildEdges = selection.parentChildEdges;
    siblingEdges = selection.siblingEdges;
  }

  const parentChildEdgeRows = new Map(
    parentChildEdges.map((edge) => [
      edge.pairKey,
      {
        row: edge.row,
        parentChild: {
          parentId: edge.parentId,
          childId: edge.childId,
        },
      },
    ])
  );

  const siblingEdgeRows = new Map(
    siblingEdges.map((edge) => [edge.pairKey, edge.row])
  );

  const spouseEdgeRows = new Map();
  const spouseIds = new Set();

  // Spouses are displayed beside included bloodline members but are never
  // traversed into their own parents, siblings or descendants. Ordinary
  // Users may see only spouse IDs already granted by familyAccess.service.
  const marriageEdges = getRelationshipEdges(
    relationshipIndex,
    RELATION_KINDS.MARRIAGE
  );

  for (const edge of marriageEdges) {
    const sourceId = edge.sourceId;
    const targetId = edge.targetId;
    const sourceIsBloodline = includedBloodlineIds.has(sourceId);
    const targetIsBloodline = includedBloodlineIds.has(targetId);

    if (!sourceIsBloodline && !targetIsBloodline) continue;

    const pairKey = edge.pairKey;
    spouseEdgeRows.set(pairKey, edge.row);

    if (sourceIsBloodline !== targetIsBloodline) {
      const spouseId = sourceIsBloodline ? targetId : sourceId;

      if (
        !access.isGlobal &&
        !access.spousePersonIds.has(spouseId)
      ) {
        spouseEdgeRows.delete(pairKey);
        continue;
      }

      spouseIds.add(spouseId);
    }
  }

  // Reserve node capacity for bloodline members first, then directly
  // connected spouses. Any omission is reflected in meta.truncated.
  const remainingNodeCapacity = Math.max(
    0,
    maxNodes - includedBloodlineIds.size
  );
  const allSpouseIds = [...spouseIds].sort((a, b) => a - b);
  const includedSpouseIds = new Set(
    allSpouseIds.slice(0, remainingNodeCapacity)
  );

  if (includedSpouseIds.size < allSpouseIds.length) {
    truncated = true;
  }

  const representedFamilyMemberIds = new Set([
    ...includedBloodlineIds,
    ...includedSpouseIds,
  ]);

  if (
    authorizedMembers.some(
      (person) => !representedFamilyMemberIds.has(Number(person.Person_Id))
    )
  ) {
    truncated = true;
  }

  for (const [pairKey, row] of [...spouseEdgeRows.entries()]) {
    const sourceId = Number(row.Person_Id);
    const targetId = Number(row.Related_Person_Id);
    const sourceAllowed =
      includedBloodlineIds.has(sourceId) || includedSpouseIds.has(sourceId);
    const targetAllowed =
      includedBloodlineIds.has(targetId) || includedSpouseIds.has(targetId);

    if (!sourceAllowed || !targetAllowed) {
      spouseEdgeRows.delete(pairKey);
    }
  }

  const spousePeopleById = await fetchPeopleByIds([
    ...includedSpouseIds,
  ]);

  const nodes = [];

  const includedBloodlineMembers = [...includedBloodlineIds]
    .map((personId) => authorizedPeopleById.get(personId))
    .filter(Boolean);

  for (const person of includedBloodlineMembers) {
    nodes.push(toNode(person, headId, includedBloodlineIds));
  }

  for (const spouseId of includedSpouseIds) {
    const spouse = spousePeopleById.get(spouseId);

    if (spouse && !includedBloodlineIds.has(spouseId)) {
      nodes.push(toNode(spouse, headId, includedBloodlineIds));
    }
  }

  const nodeIds = new Set(
    nodes.map((node) => node.data.id)
  );

  const edges = [];
  const includedEdgeKeys = new Set();

  const addEdgeOnce = (edge, key) => {
    if (includedEdgeKeys.has(key)) return;

    if (
      !nodeIds.has(edge.data.source) ||
      !nodeIds.has(edge.data.target)
    ) {
      return;
    }

    includedEdgeKeys.add(key);
    edges.push(edge);
  };

  for (const [pairKey, row] of siblingEdgeRows.entries()) {
    addEdgeOnce(
      makeEdge(row, "sibling"),
      `sibling:${pairKey}`
    );
  }

  for (const [relationshipKey, item] of parentChildEdgeRows.entries()) {
    addEdgeOnce(
      makeEdge(item.row, "parent-child", item.parentChild),
      `parent-child:${relationshipKey}`
    );
  }

  for (const [pairKey, row] of spouseEdgeRows.entries()) {
    addEdgeOnce(
      makeEdge(row, "marriage"),
      `marriage:${pairKey}`
    );
  }

  return {
    family,

    headPerson: {
      personId: headId,
      fullName: personName(head),
      gender: head.Gender || "",
      dob: head.DOB || null,
    },

    nodes,
    edges,

    focusPerson: {
      personId: headId,
      fullName: personName(head),
      gender: head.Gender || "",
      dob: head.DOB || null,
    },

    meta: {
      totalNodes: nodes.length,
      totalEdges: edges.length,
      familyMembers: authorizedMembers.length,
      connectedMembers: Math.max(0, includedBloodlineIds.size - 1),
      spouseCount: includedSpouseIds.size,
      maxDepth,
      traversalScope: access.isGlobal ? "family" : "authorized_bloodline",
      rootPersonId: headId,
      canonicalFamilyHeadPersonId: family.Head_Person_Id == null
        ? null
        : Number(family.Head_Person_Id),
      focusPersonId: headId,
      truncated,
    },
  };
}

module.exports = {
  getFamilyTree,
};
// check
