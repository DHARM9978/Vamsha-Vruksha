"use strict";

const db = require("../config/db");
const mysql = require("mysql2/promise");
const relationService = require("./relation.service");
const { getImmediateRelationshipGroup } = require("./familyTreeRelationshipGrouping");
const {
  createRelationshipIndex,
  addRelationshipsToIndex,
  traverseAncestors,
  traverseDescendants,
} = require("./familyTreeTraversal.service");

const RELATION_QUERY_BATCH_SIZE = 200;
const DEFAULT_MAX_DEPTH = 10;
const MAX_MAX_DEPTH = 50;
const DEFAULT_MAX_NODES = 2000;
const MAX_MAX_NODES = 5000;
const MAX_RELATIONSHIPS_PER_QUERY = 20000;

const createError = (message, statusCode = 400, code = "FAMILY_TREE_QUERY_ERROR") => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
};

const parsePositiveId = (value, label) => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw createError(`${label} must be a valid positive integer`, 400, "INVALID_ID");
  }
  return id;
};

const parseBoundedInteger = (value, fallback, min, max, label) => {
  if (value === undefined || value === null || value === "") return fallback;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) {
    throw createError(`${label} must be a whole number between ${min} and ${max}`, 400, "INVALID_TREE_LIMIT");
  }
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw createError(`${label} must be a whole number between ${min} and ${max}`, 400, "INVALID_TREE_LIMIT");
  }
  return parsed;
};

const uniquePositiveIds = (values) => [...new Set(
  (Array.isArray(values) ? values : [])
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0)
)];

const chunks = (values, size) => {
  const output = [];
  for (let i = 0; i < values.length; i += size) output.push(values.slice(i, i + size));
  return output;
};

const placeholders = (count) => Array.from({ length: count }, () => "?").join(",");

const personName = (person) =>
  [person.First_Name, person.Last_Name].filter(Boolean).join(" ").trim() || `Person ${person.Person_Id}`;

const mapPerson = (row, generation = undefined) => ({
  personId: Number(row.Person_Id),
  familyId: row.Family_Id == null ? null : Number(row.Family_Id),
  firstName: row.First_Name || "",
  lastName: row.Last_Name || "",
  fullName: personName(row),
  gender: row.Gender || null,
  dob: row.DOB || null,
  originalNative: row.Original_Native || null,
  gotraId: row.Gotra_Id == null ? null : Number(row.Gotra_Id),
  ...(generation === undefined ? {} : { generation }),
});

const validateAccessContext = (familyId, accessContext) => {
  if (!accessContext || typeof accessContext !== "object") {
    throw createError("Family access context is required", 500, "FAMILY_ACCESS_CONTEXT_MISSING");
  }

  if (accessContext.role === "Admin" && accessContext.isGlobal === true) {
    return { isGlobal: true, allowedPersonIds: null };
  }

  if (accessContext.role !== "User" || accessContext.isGlobal !== false) {
    throw createError("A valid family access context is required", 403, "INVALID_FAMILY_ACCESS_CONTEXT");
  }

  const bloodlineFamilyIds = uniquePositiveIds(accessContext.bloodlineFamilyIds);
  if (!bloodlineFamilyIds.includes(familyId)) {
    throw createError("Family resource not found", 404, "FAMILY_RESOURCE_NOT_FOUND");
  }

  const allowedPersonIds = new Set(uniquePositiveIds(accessContext.bloodlinePersonIds));
  if (allowedPersonIds.size === 0) {
    throw createError("No authorized bloodline is available", 404, "FAMILY_RESOURCE_NOT_FOUND");
  }

  return { isGlobal: false, allowedPersonIds };
};

const fetchScope = async (familyIdValue, personIdValue, accessContext) => {
  const familyId = parsePositiveId(familyIdValue, "familyId");
  const personId = parsePositiveId(personIdValue, "personId");
  const access = validateAccessContext(familyId, accessContext);

  const [familyRows] = await db.execute(
    `SELECT Family_Id, Head_Person_Id, Family_Name, Reference_Id
     FROM family
     WHERE Family_Id = ?
     LIMIT 1`,
    [familyId]
  );

  if (familyRows.length === 0) {
    throw createError("Family resource not found", 404, "FAMILY_RESOURCE_NOT_FOUND");
  }

  const [allPeople] = await db.execute(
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
     WHERE Family_Id = ?
     ORDER BY Person_Id ASC`,
    [familyId]
  );

  const people = access.isGlobal
    ? allPeople
    : allPeople.filter((person) => access.allowedPersonIds.has(Number(person.Person_Id)));

  const peopleById = new Map(people.map((person) => [Number(person.Person_Id), person]));
  const targetPerson = peopleById.get(personId);

  if (!targetPerson) {
    // Do not disclose whether a person outside the requested scope exists.
    throw createError("Person resource not found", 404, "PERSON_RESOURCE_NOT_FOUND");
  }

  return {
    family: familyRows[0],
    familyId,
    personId,
    targetPerson,
    people,
    peopleById,
    allowedPersonIds: new Set(peopleById.keys()),
    access,
  };
};

const fetchRelationships = async (personIds) => {
  const rowsById = new Map();
  for (const batch of chunks(personIds, RELATION_QUERY_BATCH_SIZE)) {
    if (batch.length === 0) continue;
    const marks = placeholders(batch.length);
    const [rows] = await db.execute(
      `SELECT Relation_Id, Person_Id, Related_Person_Id, Relation_Type
       FROM family_relation
       WHERE Person_Id IN (${marks})
          OR Related_Person_Id IN (${marks})
       ORDER BY Relation_Id ASC
       LIMIT ?`,
      [
        ...batch,
        ...batch,
        mysql.TypedParameter.LONGLONG(MAX_RELATIONSHIPS_PER_QUERY + 1),
      ]
    );
    if (rows.length > MAX_RELATIONSHIPS_PER_QUERY) {
      throw createError(
        `The requested family relationship network exceeds ${MAX_RELATIONSHIPS_PER_QUERY} rows. Ask an Admin to review the data or use a narrower family scope.`,
        413,
        "FAMILY_RELATIONSHIP_LIMIT_EXCEEDED"
      );
    }
    for (const row of rows) rowsById.set(Number(row.Relation_Id), row);
    if (rowsById.size > MAX_RELATIONSHIPS_PER_QUERY) {
      throw createError(
        `The requested family relationship network exceeds ${MAX_RELATIONSHIPS_PER_QUERY} rows.`,
        413,
        "FAMILY_RELATIONSHIP_LIMIT_EXCEEDED"
      );
    }
  }
  return [...rowsById.values()];
};

const buildTraversalResponse = (scope, traversal, direction, maxDepth, maxNodes) => {
  const relatedPeople = traversal.personIds
    .filter((id) => id !== scope.personId)
    .map((id) => mapPerson(
      scope.peopleById.get(id),
      traversal.generationByPersonId.get(id)
    ));

  const relationships = traversal.parentChildEdges.map((edge) => ({
    relationId: edge.relationId,
    parentId: edge.parentId,
    childId: edge.childId,
    storedRelationType: edge.row?.Relation_Type || null,
  }));

  return {
    family: {
      familyId: scope.familyId,
      familyName: scope.family.Family_Name || "",
      referenceId: scope.family.Reference_Id == null ? null : Number(scope.family.Reference_Id),
    },
    person: mapPerson(scope.targetPerson, 0),
    direction,
    people: relatedPeople,
    relationships,
    meta: {
      targetPersonId: scope.personId,
      totalPeople: relatedPeople.length,
      totalRelationships: relationships.length,
      maxDepth,
      maxNodes,
      deepestGeneration: traversal.deepestGeneration,
      truncated: traversal.truncated,
      scope: scope.access.isGlobal ? "family" : "authorized_bloodline",
    },
  };
};

const getDirectionalTraversal = async (familyId, personId, options, direction) => {
  const maxDepth = parseBoundedInteger(
    options.maxDepth,
    DEFAULT_MAX_DEPTH,
    0,
    MAX_MAX_DEPTH,
    "maxDepth"
  );
  const maxNodes = parseBoundedInteger(
    options.maxNodes,
    DEFAULT_MAX_NODES,
    1,
    MAX_MAX_NODES,
    "maxNodes"
  );

  const scope = await fetchScope(familyId, personId, options.accessContext);
  const personIds = [...scope.allowedPersonIds];
  const relationRows = await fetchRelationships(personIds);

  // Only relationship edges whose two people are in the current authorized
  // family/bloodline scope are indexed. Direct spouses are not traversed.
  const scopedRows = relationRows.filter((row) =>
    scope.allowedPersonIds.has(Number(row.Person_Id)) &&
    scope.allowedPersonIds.has(Number(row.Related_Person_Id))
  );
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, scopedRows);

  const traversalOptions = {
    rootPersonId: scope.personId,
    maxDepth,
    maxNodes,
    allowedPersonIds: scope.allowedPersonIds,
  };
  const traversal = direction === "ancestors"
    ? traverseAncestors(index, traversalOptions)
    : traverseDescendants(index, traversalOptions);

  return buildTraversalResponse(scope, traversal, direction, maxDepth, maxNodes);
};

const getPersonAncestors = (familyId, personId, options = {}) =>
  getDirectionalTraversal(familyId, personId, options, "ancestors");

const getPersonDescendants = (familyId, personId, options = {}) =>
  getDirectionalTraversal(familyId, personId, options, "descendants");

const getPersonRelationships = async (familyId, personId, options = {}) => {
  const scope = await fetchScope(familyId, personId, options.accessContext);
  const relations = await relationService.getPersonRelations(scope.personId, {
    accessContext: options.accessContext,
  });

  const groups = {
    parents: [],
    children: [],
    siblings: [],
    spouses: [],
    other: [],
  };
  let visibleRelationshipCount = 0;

  const bloodlineIds = new Set(
    uniquePositiveIds(options.accessContext?.bloodlinePersonIds)
  );
  const spouseIds = new Set(
    uniquePositiveIds(options.accessContext?.spousePersonIds)
  );

  for (const relation of relations) {
    const type = String(relation.relationType || "").trim().toLowerCase();
    const isSpouse = ["husband-wife", "wife-husband", "spouse", "married"].includes(type);
    const relatedId = Number(relation.relatedPersonId);
    const relatedFamilyId = relation.relatedPerson?.familyId == null
      ? null
      : Number(relation.relatedPerson.familyId);

    // A normal User sees direct spouse records only for spouses explicitly
    // discovered from their bloodline. Non-spouse links must stay inside the
    // bloodline and within the target person's same family record. This is a
    // second, response-layer check in addition to relation.service filtering.
    if (!scope.access.isGlobal) {
      if (isSpouse) {
        if (!spouseIds.has(relatedId) && !bloodlineIds.has(relatedId)) continue;
      } else if (
        !bloodlineIds.has(relatedId) ||
        relatedFamilyId !== Number(scope.targetPerson.Family_Id)
      ) {
        continue;
      }
    }

    visibleRelationshipCount += 1;
    const output = {
      relationId: relation.relationId,
      personId: relation.personId,
      relatedPersonId: relation.relatedPersonId,
      relationType: relation.relationType,
      direction: relation.direction,
      relatedPerson: relation.relatedPerson,
    };

    // relationType is from the requested person's perspective. Group the
    // related person by their role relative to the requested person; therefore
    // Father/Mother labels mean the related person is a child, while
    // Son/Daughter labels mean the related person is a parent.
    groups[getImmediateRelationshipGroup(type)].push(output);
  }

  return {
    family: {
      familyId: scope.familyId,
      familyName: scope.family.Family_Name || "",
      referenceId: scope.family.Reference_Id == null ? null : Number(scope.family.Reference_Id),
    },
    person: mapPerson(scope.targetPerson),
    groups,
    meta: {
      totalRelationships: visibleRelationshipCount,
      scope: scope.access.isGlobal ? "family" : "authorized_relationship_network",
    },
  };
};

module.exports = {
  getPersonAncestors,
  getPersonDescendants,
  getPersonRelationships,
};
