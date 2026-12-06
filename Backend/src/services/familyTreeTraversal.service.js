"use strict";

/**
 * Shared, database-agnostic relationship normalization and traversal.
 * Callers must pass only relationship rows that are safe for their scope.
 *
 * Stored direction follows relation.service.js:
 * - Father/Mother: Person_Id is the parent.
 * - Son/Daughter: Person_Id is the child.
 * - Sibling and spouse relationships are undirected for traversal.
 */

const RELATION_KINDS = Object.freeze({
  PARENT_CHILD: "parent-child",
  SIBLING: "sibling",
  MARRIAGE: "marriage",
});

const positiveIdOrNull = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const normalizeRelationType = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-");

const canonicalPairKey = (firstId, secondId) =>
  [firstId, secondId].sort((a, b) => a - b).join(":");

const normalizeRelationship = (row) => {
  if (!row || typeof row !== "object") return null;

  const sourceId = positiveIdOrNull(row.Person_Id);
  const targetId = positiveIdOrNull(row.Related_Person_Id);
  const relationType = normalizeRelationType(row.Relation_Type);

  if (!sourceId || !targetId || sourceId === targetId) return null;

  const relationId = positiveIdOrNull(row.Relation_Id);
  const base = { relationId, sourceId, targetId, relationType, row };

  if (["father", "mother", "parent"].includes(relationType)) {
    return {
      ...base,
      kind: RELATION_KINDS.PARENT_CHILD,
      parentId: sourceId,
      childId: targetId,
      pairKey: `${sourceId}:${targetId}`,
    };
  }

  if (["son", "daughter", "child"].includes(relationType)) {
    return {
      ...base,
      kind: RELATION_KINDS.PARENT_CHILD,
      parentId: targetId,
      childId: sourceId,
      pairKey: `${targetId}:${sourceId}`,
    };
  }

  if (["brother", "sister", "sibling"].includes(relationType)) {
    return {
      ...base,
      kind: RELATION_KINDS.SIBLING,
      pairKey: canonicalPairKey(sourceId, targetId),
    };
  }

  if (["husband-wife", "wife-husband", "spouse", "married"].includes(relationType)) {
    return {
      ...base,
      kind: RELATION_KINDS.MARRIAGE,
      pairKey: canonicalPairKey(sourceId, targetId),
    };
  }

  return null;
};

const addLink = (map, fromId, toId) => {
  if (!map.has(fromId)) map.set(fromId, new Set());
  map.get(fromId).add(toId);
};

const preferEarlierRelationship = (map, key, normalized) => {
  const current = map.get(key);
  if (
    !current ||
    (normalized.relationId !== null &&
      (current.relationId === null || normalized.relationId < current.relationId))
  ) {
    map.set(key, normalized);
  }
};

const createRelationshipIndex = () => ({
  seenRelationIds: new Set(),
  seenFallbackKeys: new Set(),
  parentChildEdges: new Map(),
  siblingEdges: new Map(),
  marriageEdges: new Map(),
  childrenByParent: new Map(),
  parentsByChild: new Map(),
  siblingsByPerson: new Map(),
  spousesByPerson: new Map(),
});

/** Add rows to an index. Safe to call repeatedly with overlapping batches. */
const addRelationshipsToIndex = (index, rows) => {
  if (!index || !Array.isArray(rows)) return index;

  for (const row of rows) {
    const normalized = normalizeRelationship(row);
    if (!normalized) continue;

    if (normalized.relationId !== null) {
      if (index.seenRelationIds.has(normalized.relationId)) continue;
      index.seenRelationIds.add(normalized.relationId);
    } else {
      const fallbackKey = `${normalized.kind}:${normalized.pairKey}:${normalized.relationType}`;
      if (index.seenFallbackKeys.has(fallbackKey)) continue;
      index.seenFallbackKeys.add(fallbackKey);
    }

    if (normalized.kind === RELATION_KINDS.PARENT_CHILD) {
      preferEarlierRelationship(index.parentChildEdges, normalized.pairKey, normalized);
      addLink(index.childrenByParent, normalized.parentId, normalized.childId);
      addLink(index.parentsByChild, normalized.childId, normalized.parentId);
      continue;
    }

    if (normalized.kind === RELATION_KINDS.SIBLING) {
      preferEarlierRelationship(index.siblingEdges, normalized.pairKey, normalized);
      addLink(index.siblingsByPerson, normalized.sourceId, normalized.targetId);
      addLink(index.siblingsByPerson, normalized.targetId, normalized.sourceId);
      continue;
    }

    if (normalized.kind === RELATION_KINDS.MARRIAGE) {
      preferEarlierRelationship(index.marriageEdges, normalized.pairKey, normalized);
      addLink(index.spousesByPerson, normalized.sourceId, normalized.targetId);
      addLink(index.spousesByPerson, normalized.targetId, normalized.sourceId);
    }
  }

  return index;
};

const getRelationshipIds = (index, kind, personId) => {
  if (!index) return [];
  const id = positiveIdOrNull(personId);
  if (!id) return [];

  const maps = {
    parents: index.parentsByChild,
    children: index.childrenByParent,
    siblings: index.siblingsByPerson,
    spouses: index.spousesByPerson,
  };
  const map = maps[kind];
  return map ? [...(map.get(id) || [])].sort((a, b) => a - b) : [];
};

const getRelationshipEdges = (index, kind, includedPersonIds = null) => {
  if (!index) return [];

  const maps = {
    [RELATION_KINDS.PARENT_CHILD]: index.parentChildEdges,
    [RELATION_KINDS.SIBLING]: index.siblingEdges,
    [RELATION_KINDS.MARRIAGE]: index.marriageEdges,
  };
  const source = maps[kind];
  if (!source) return [];

  const allowed = includedPersonIds == null
    ? null
    : includedPersonIds instanceof Set
      ? includedPersonIds
      : new Set(includedPersonIds);

  return [...source.values()].filter((edge) => {
    if (!allowed) return true;
    if (edge.kind === RELATION_KINDS.PARENT_CHILD) {
      return allowed.has(edge.parentId) && allowed.has(edge.childId);
    }
    return allowed.has(edge.sourceId) && allowed.has(edge.targetId);
  });
};

/**
 * Build the complete graph selection from a caller-computed authorized
 * person set. For a normal User this is the bloodline returned by the access
 * service; for Admin it is every person assigned to the selected family.
 * This deliberately preserves ancestors above either the linked person or
 * the canonical family head. Spouses are handled separately as display-only
 * nodes and are never used to expand another family's bloodline.
 */
const selectAuthorizedBloodline = (
  index,
  authorizedPersonIds,
  { maxNodes = 10000 } = {}
) => {
  const personIds = [...new Set(
    [...(authorizedPersonIds || [])]
      .map(positiveIdOrNull)
      .filter(Boolean)
  )].sort((a, b) => a - b);

  if (personIds.length > maxNodes) {
    const error = new RangeError(
      `Authorized bloodline contains ${personIds.length} people; limit is ${maxNodes}`
    );
    error.code = "FAMILY_TREE_NODE_LIMIT_EXCEEDED";
    throw error;
  }

  const includedPersonIds = new Set(personIds);
  return {
    personIds,
    includedPersonIds,
    parentChildEdges: getRelationshipEdges(
      index,
      RELATION_KINDS.PARENT_CHILD,
      includedPersonIds
    ),
    siblingEdges: getRelationshipEdges(
      index,
      RELATION_KINDS.SIBLING,
      includedPersonIds
    ),
  };
};

/**
 * Find all top-level people in an authorized bloodline. These are people
 * without a recorded parent inside the authorized set. Returning every root
 * supports families with two recorded parents, disconnected sibling branches,
 * and incomplete ancestry without fabricating a single synthetic root.
 */
const getBloodlineRootIds = (
  index,
  authorizedPersonIds,
  preferredFallbackIds = []
) => {
  const allowedIds = [...new Set(
    [...(authorizedPersonIds || [])]
      .map(positiveIdOrNull)
      .filter(Boolean)
  )].sort((a, b) => a - b);
  const allowed = new Set(allowedIds);

  const roots = allowedIds.filter((personId) =>
    getRelationshipIds(index, "parents", personId)
      .every((parentId) => !allowed.has(parentId))
  );

  if (roots.length > 0) return roots;

  // A cycle may leave no natural root. Prefer the caller's configured family
  // head, then its linked person, but remain inside the authorized set.
  const fallback = [...new Set(
    [...preferredFallbackIds].map(positiveIdOrNull).filter(Boolean)
  )].find((personId) => allowed.has(personId));

  return fallback ? [fallback] : allowedIds.slice(0, 1);
};

/**
 * Breadth-first bloodline traversal. Siblings stay in the same generation;
 * children are one generation lower. Spouses are indexed separately and
 * are intentionally never traversed into their own family branches.
 */
const traverseBloodline = (
  index,
  { rootPersonId, maxDepth = 4, maxNodes = 2000, allowedPersonIds = null } = {}
) => {
  const rootId = positiveIdOrNull(rootPersonId);
  if (!rootId) throw new TypeError("rootPersonId must be a positive integer");
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) {
    throw new TypeError("maxDepth must be a non-negative integer");
  }
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 1) {
    throw new TypeError("maxNodes must be a positive integer");
  }

  const allowed = allowedPersonIds == null
    ? null
    : allowedPersonIds instanceof Set
      ? allowedPersonIds
      : new Set(allowedPersonIds);

  if (allowed && !allowed.has(rootId)) {
    throw new RangeError("rootPersonId is outside the allowed person scope");
  }

  const personIds = [rootId];
  const includedPersonIds = new Set(personIds);
  const generationByPersonId = new Map([[rootId, 0]]);
  const queue = [{ personId: rootId, generation: 0 }];
  let cursor = 0;
  let truncated = false;

  const addPerson = (personId, generation) => {
    if (includedPersonIds.has(personId)) return false;
    if (allowed && !allowed.has(personId)) return false;
    if (includedPersonIds.size >= maxNodes) {
      truncated = true;
      return false;
    }

    includedPersonIds.add(personId);
    personIds.push(personId);
    generationByPersonId.set(personId, generation);
    queue.push({ personId, generation });
    return true;
  };

  while (cursor < queue.length) {
    const current = queue[cursor++];

    for (const siblingId of getRelationshipIds(index, "siblings", current.personId)) {
      addPerson(siblingId, current.generation);
    }

    for (const childId of getRelationshipIds(index, "children", current.personId)) {
      if (includedPersonIds.has(childId) || (allowed && !allowed.has(childId))) continue;

      const childGeneration = current.generation + 1;
      if (childGeneration > maxDepth) {
        truncated = true;
        continue;
      }

      addPerson(childId, childGeneration);
    }
  }

  return {
    rootPersonId: rootId,
    personIds,
    includedPersonIds,
    generationByPersonId,
    parentChildEdges: getRelationshipEdges(
      index,
      RELATION_KINDS.PARENT_CHILD,
      includedPersonIds
    ),
    siblingEdges: getRelationshipEdges(index, RELATION_KINDS.SIBLING, includedPersonIds),
    truncated,
    deepestGeneration: Math.max(...generationByPersonId.values()),
  };
};


/**
 * Traverse only ancestors of a selected person (parents, grandparents, ...).
 * The selected person is generation 0; each parent generation moves upward.
 * Siblings and spouses are intentionally excluded from this traversal.
 */
const traverseAncestors = (
  index,
  { rootPersonId, maxDepth = 10, maxNodes = 2000, allowedPersonIds = null } = {}
) => traverseDirectionalBloodline(index, {
  rootPersonId,
  direction: "parents",
  maxDepth,
  maxNodes,
  allowedPersonIds,
});

/**
 * Traverse only descendants of a selected person (children, grandchildren, ...).
 * The selected person is generation 0; each child generation moves downward.
 * Siblings and spouses are intentionally excluded from this traversal.
 */
const traverseDescendants = (
  index,
  { rootPersonId, maxDepth = 10, maxNodes = 2000, allowedPersonIds = null } = {}
) => traverseDirectionalBloodline(index, {
  rootPersonId,
  direction: "children",
  maxDepth,
  maxNodes,
  allowedPersonIds,
});

const traverseDirectionalBloodline = (
  index,
  { rootPersonId, direction, maxDepth, maxNodes, allowedPersonIds }
) => {
  const rootId = positiveIdOrNull(rootPersonId);
  if (!rootId) throw new TypeError("rootPersonId must be a positive integer");
  if (!["parents", "children"].includes(direction)) {
    throw new TypeError("direction must be parents or children");
  }
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) {
    throw new TypeError("maxDepth must be a non-negative integer");
  }
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 1) {
    throw new TypeError("maxNodes must be a positive integer");
  }

  const allowed = allowedPersonIds == null
    ? null
    : allowedPersonIds instanceof Set
      ? allowedPersonIds
      : new Set(allowedPersonIds);

  if (allowed && !allowed.has(rootId)) {
    throw new RangeError("rootPersonId is outside the allowed person scope");
  }

  const personIds = [rootId];
  const includedPersonIds = new Set(personIds);
  const generationByPersonId = new Map([[rootId, 0]]);
  const queue = [{ personId: rootId, generation: 0 }];
  let cursor = 0;
  let truncated = false;

  while (cursor < queue.length) {
    const current = queue[cursor++];
    const neighbors = getRelationshipIds(index, direction, current.personId);

    for (const neighborId of neighbors) {
      if (allowed && !allowed.has(neighborId)) continue;
      if (includedPersonIds.has(neighborId)) continue;

      const nextGeneration = current.generation + 1;
      if (nextGeneration > maxDepth) {
        truncated = true;
        continue;
      }

      if (includedPersonIds.size >= maxNodes) {
        truncated = true;
        continue;
      }

      includedPersonIds.add(neighborId);
      personIds.push(neighborId);
      generationByPersonId.set(neighborId, nextGeneration);
      queue.push({ personId: neighborId, generation: nextGeneration });
    }
  }

  return {
    rootPersonId: rootId,
    direction,
    personIds,
    includedPersonIds,
    generationByPersonId,
    parentChildEdges: getRelationshipEdges(
      index,
      RELATION_KINDS.PARENT_CHILD,
      includedPersonIds
    ),
    truncated,
    deepestGeneration: Math.max(...generationByPersonId.values()),
  };
};

const createRootError = (message, statusCode, code) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
};

/**
 * Resolve a tree's starting person using the approved project policy.
 * Admin always requires a valid canonical family head; an explicit person
 * may then be used as a focused view. Users start at their linked person, or
 * at the configured family head only when that head is inside their
 * authorized bloodline. `allowMissing` supports details-only responses for
 * another authorized bloodline family where no safe root is available.
 */
const resolveFamilyTreeRoot = ({
  familyHeadPersonId,
  requestedPersonId = null,
  peopleById,
  role,
  isGlobal,
  anchorPersonId = null,
  allowedRootPersonIds = null,
  allowMissing = false,
  preferFamilyHeadForUser = false,
} = {}) => {
  const isAdmin = role === "Admin" && isGlobal === true;
  const isUser = role === "User" && isGlobal === false;

  if (!isAdmin && !isUser) {
    throw createRootError(
      "A valid family-tree access context is required.",
      403,
      "INVALID_FAMILY_ACCESS_CONTEXT"
    );
  }

  if (!(peopleById instanceof Map)) {
    throw new TypeError("peopleById must be a Map keyed by Person_Id");
  }

  const canonicalHeadId = positiveIdOrNull(familyHeadPersonId);
  const requestedId = requestedPersonId == null || requestedPersonId === ""
    ? null
    : positiveIdOrNull(requestedPersonId);

  const rootAllowed = (id) =>
    !allowedRootPersonIds || allowedRootPersonIds.has(id);

  if (isAdmin) {
    if (canonicalHeadId === null) {
      throw createRootError(
        "This family does not have a configured family head. Assign family.Head_Person_Id before generating the Admin family tree.",
        409,
        "FAMILY_HEAD_NOT_CONFIGURED"
      );
    }

    if (!peopleById.has(canonicalHeadId)) {
      throw createRootError(
        "The configured family head is not a member of this family.",
        409,
        "INVALID_FAMILY_HEAD"
      );
    }

    if (requestedPersonId != null && requestedPersonId !== "") {
      if (requestedId === null) {
        throw createRootError(
          "Selected tree starting person must be a valid positive integer.",
          400,
          "INVALID_ID"
        );
      }
      const requestedPerson = peopleById.get(requestedId);
      if (!requestedPerson) {
        throw createRootError(
          "Selected tree starting person is not part of this authorized family tree.",
          404,
          "TREE_ROOT_NOT_FOUND"
        );
      }
      return requestedPerson;
    }

    return peopleById.get(canonicalHeadId);
  }

  if (requestedPersonId != null && requestedPersonId !== "") {
    if (requestedId === null) {
      throw createRootError(
        "Selected tree starting person must be a valid positive integer.",
        400,
        "INVALID_ID"
      );
    }
    const requestedPerson = peopleById.get(requestedId);
    if (!requestedPerson || !rootAllowed(requestedId)) {
      throw createRootError(
        "Selected tree starting person is not part of this authorized family tree.",
        404,
        "TREE_ROOT_NOT_FOUND"
      );
    }
    return requestedPerson;
  }

  // Family-wide details can prefer the canonical family head so a normal
  // User sees the generations above their linked person as well. The graph
  // endpoint can leave this false and keep the linked person as its focus.
  if (
    preferFamilyHeadForUser &&
    canonicalHeadId !== null &&
    rootAllowed(canonicalHeadId) &&
    peopleById.has(canonicalHeadId)
  ) {
    return peopleById.get(canonicalHeadId);
  }

  const anchorId = positiveIdOrNull(anchorPersonId);
  if (anchorId !== null && rootAllowed(anchorId) && peopleById.has(anchorId)) {
    return peopleById.get(anchorId);
  }

  if (
    canonicalHeadId !== null &&
    rootAllowed(canonicalHeadId) &&
    peopleById.has(canonicalHeadId)
  ) {
    return peopleById.get(canonicalHeadId);
  }

  if (allowMissing) return null;

  throw createRootError(
    "No authorized starting person is available for this family tree.",
    404,
    "TREE_ROOT_NOT_FOUND"
  );
};

module.exports = {
  RELATION_KINDS,
  normalizeRelationType,
  normalizeRelationship,
  createRelationshipIndex,
  addRelationshipsToIndex,
  getRelationshipIds,
  getRelationshipEdges,
  selectAuthorizedBloodline,
  getBloodlineRootIds,
  traverseBloodline,
  traverseAncestors,
  traverseDescendants,
  resolveFamilyTreeRoot,
};
