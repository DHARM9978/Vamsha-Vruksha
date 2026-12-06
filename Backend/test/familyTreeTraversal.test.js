"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RELATION_KINDS,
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
} = require("../src/services/familyTreeTraversal.service");

const { getImmediateRelationshipGroup } = require("../src/services/familyTreeRelationshipGrouping");

const relation = (id, personId, relatedPersonId, relationType) => ({
  Relation_Id: id,
  Person_Id: personId,
  Related_Person_Id: relatedPersonId,
  Relation_Type: relationType,
});

test("groups immediate relationships using the related person's role", () => {
  // The relation label is from the requested person's perspective.
  // If I am someone's father, that related person is my child.
  assert.equal(getImmediateRelationshipGroup("Father"), "children");
  assert.equal(getImmediateRelationshipGroup("Mother"), "children");
  // If I am someone's son/daughter, that related person is my parent.
  assert.equal(getImmediateRelationshipGroup("Son"), "parents");
  assert.equal(getImmediateRelationshipGroup("Daughter"), "parents");
  assert.equal(getImmediateRelationshipGroup("Brother"), "siblings");
  assert.equal(getImmediateRelationshipGroup("Sister"), "siblings");
  assert.equal(getImmediateRelationshipGroup("Husband-Wife"), "spouses");
  assert.equal(getImmediateRelationshipGroup("Wife-Husband"), "spouses");
  assert.equal(getImmediateRelationshipGroup("Unknown-Relation"), "other");
});

test("normalizes parent and reverse child labels into one direction", () => {
  const father = normalizeRelationship(relation(1, 10, 20, "Father"));
  const son = normalizeRelationship(relation(2, 20, 10, "Son"));
  const mother = normalizeRelationship(relation(3, 11, 20, "Mother"));
  const daughter = normalizeRelationship(relation(4, 21, 11, "Daughter"));

  assert.deepEqual(
    [father.parentId, father.childId, son.parentId, son.childId],
    [10, 20, 10, 20]
  );
  assert.deepEqual([mother.parentId, mother.childId], [11, 20]);
  assert.deepEqual([daughter.parentId, daughter.childId], [11, 21]);
  assert.equal(father.kind, RELATION_KINDS.PARENT_CHILD);
});

test("normalizes siblings and spouses as undirected pairs", () => {
  const sibling = normalizeRelationship(relation(1, 8, 3, "Brother"));
  const reverseSibling = normalizeRelationship(relation(2, 3, 8, "Sister"));
  const spouse = normalizeRelationship(relation(3, 9, 4, "Husband-Wife"));

  assert.equal(sibling.pairKey, reverseSibling.pairKey);
  assert.equal(sibling.kind, RELATION_KINDS.SIBLING);
  assert.equal(spouse.pairKey, "4:9");
  assert.equal(spouse.kind, RELATION_KINDS.MARRIAGE);
});

test("rejects malformed, self and unsupported relationships", () => {
  assert.equal(normalizeRelationship(null), null);
  assert.equal(normalizeRelationship(relation(1, 5, 5, "Brother")), null);
  assert.equal(normalizeRelationship(relation(2, 0, 6, "Father")), null);
  assert.equal(normalizeRelationship(relation(3, 5, 6, "Cousin")), null);
});

test("indexes reciprocal records once and exposes adjacency", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(10, 1, 2, "Father"),
    relation(11, 2, 1, "Son"),
    relation(12, 2, 3, "Brother"),
    relation(13, 3, 2, "Sister"),
    relation(14, 2, 4, "Husband-Wife"),
    relation(15, 4, 2, "Wife-Husband"),
  ]);

  assert.equal(index.parentChildEdges.size, 1);
  assert.equal(index.siblingEdges.size, 1);
  assert.equal(index.marriageEdges.size, 1);
  assert.deepEqual(getRelationshipIds(index, "children", 1), [2]);
  assert.deepEqual(getRelationshipIds(index, "parents", 2), [1]);
  assert.deepEqual(getRelationshipIds(index, "siblings", 2), [3]);
  assert.deepEqual(getRelationshipIds(index, "spouses", 2), [4]);
  assert.equal(
    getRelationshipEdges(index, RELATION_KINDS.PARENT_CHILD)[0].relationId,
    10
  );

  // Re-loading an overlapping query batch must not duplicate indexed links.
  addRelationshipsToIndex(index, [relation(10, 1, 2, "Father")]);
  assert.equal(index.parentChildEdges.size, 1);
});

test("traverses descendants and sibling branches breadth-first", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 2, "Father"),
    relation(2, 2, 3, "Brother"),
    relation(3, 2, 4, "Father"),
    relation(4, 3, 5, "Father"),
    relation(5, 2, 6, "Husband-Wife"),
  ]);

  const result = traverseBloodline(index, {
    rootPersonId: 1,
    maxDepth: 2,
    maxNodes: 20,
    allowedPersonIds: new Set([1, 2, 3, 4, 5, 6]),
  });

  assert.deepEqual(result.personIds, [1, 2, 3, 4, 5]);
  assert.equal(result.generationByPersonId.get(1), 0);
  assert.equal(result.generationByPersonId.get(2), 1);
  assert.equal(result.generationByPersonId.get(3), 1);
  assert.equal(result.generationByPersonId.get(4), 2);
  assert.equal(result.generationByPersonId.get(5), 2);
  assert.equal(result.includedPersonIds.has(6), false);
  assert.equal(result.truncated, false);
});

test("prevents ancestry cycles and duplicate traversal", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 2, "Father"),
    relation(2, 2, 3, "Father"),
    relation(3, 3, 1, "Father"),
    relation(4, 2, 1, "Son"),
  ]);

  const result = traverseBloodline(index, {
    rootPersonId: 1,
    maxDepth: 10,
    maxNodes: 10,
  });

  assert.deepEqual(result.personIds, [1, 2, 3]);
  assert.equal(new Set(result.personIds).size, result.personIds.length);
});

test("marks output truncated at generation and node limits", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 2, "Father"),
    relation(2, 1, 3, "Father"),
    relation(3, 2, 4, "Father"),
  ]);

  const depthLimited = traverseBloodline(index, {
    rootPersonId: 1,
    maxDepth: 0,
    maxNodes: 10,
  });
  assert.deepEqual(depthLimited.personIds, [1]);
  assert.equal(depthLimited.truncated, true);

  const nodeLimited = traverseBloodline(index, {
    rootPersonId: 1,
    maxDepth: 10,
    maxNodes: 2,
  });
  assert.equal(nodeLimited.personIds.length, 2);
  assert.equal(nodeLimited.truncated, true);
});

test("enforces the authorized person boundary", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [relation(1, 1, 2, "Father")]);

  const result = traverseBloodline(index, {
    rootPersonId: 1,
    allowedPersonIds: new Set([1]),
  });

  assert.deepEqual(result.personIds, [1]);
  assert.throws(
    () => traverseBloodline(index, {
      rootPersonId: 2,
      allowedPersonIds: new Set([1]),
    }),
    /outside the allowed person scope/
  );
});

test("resolves Admin default root from family.Head_Person_Id, not first map entry", () => {
  const firstInserted = { Person_Id: 3, First_Name: "Later record" };
  const canonicalHead = { Person_Id: 12, First_Name: "Configured head" };
  const peopleById = new Map([[3, firstInserted], [12, canonicalHead]]);

  const root = require("../src/services/familyTreeTraversal.service")
    .resolveFamilyTreeRoot({
      familyHeadPersonId: 12,
      peopleById,
      role: "Admin",
      isGlobal: true,
    });

  assert.equal(root, canonicalHead);
});

test("requires a configured and present family head for Admin", () => {
  const peopleById = new Map([[3, { Person_Id: 3 }]]);
  const { resolveFamilyTreeRoot } = require("../src/services/familyTreeTraversal.service");

  assert.throws(
    () => resolveFamilyTreeRoot({
      familyHeadPersonId: null,
      peopleById,
      role: "Admin",
      isGlobal: true,
    }),
    (error) => error.code === "FAMILY_HEAD_NOT_CONFIGURED" && error.statusCode === 409
  );

  assert.throws(
    () => resolveFamilyTreeRoot({
      familyHeadPersonId: 99,
      peopleById,
      role: "Admin",
      isGlobal: true,
    }),
    (error) => error.code === "INVALID_FAMILY_HEAD" && error.statusCode === 409
  );
});

test("resolves a normal User from linked person first", () => {
  const familyHead = { Person_Id: 10, First_Name: "Family head" };
  const linkedPerson = { Person_Id: 25, First_Name: "Linked user" };
  const peopleById = new Map([[10, familyHead], [25, linkedPerson]]);
  const { resolveFamilyTreeRoot } = require("../src/services/familyTreeTraversal.service");

  const root = resolveFamilyTreeRoot({
    familyHeadPersonId: 10,
    peopleById,
    role: "User",
    isGlobal: false,
    anchorPersonId: 25,
    allowedRootPersonIds: new Set([10, 25]),
  });

  assert.equal(root, linkedPerson);
});

test("normal User may use canonical family head only when it is authorized", () => {
  const familyHead = { Person_Id: 10, First_Name: "Family head" };
  const peopleById = new Map([[10, familyHead]]);
  const { resolveFamilyTreeRoot } = require("../src/services/familyTreeTraversal.service");

  const root = resolveFamilyTreeRoot({
    familyHeadPersonId: 10,
    peopleById,
    role: "User",
    isGlobal: false,
    anchorPersonId: 99,
    allowedRootPersonIds: new Set([10]),
  });

  assert.equal(root, familyHead);
  assert.equal(
    resolveFamilyTreeRoot({
      familyHeadPersonId: 10,
      peopleById,
      role: "User",
      isGlobal: false,
      anchorPersonId: 99,
      allowedRootPersonIds: new Set([99]),
      allowMissing: true,
    }),
    null
  );
});

test("explicit focus person must be within the caller's allowed people", () => {
  const peopleById = new Map([
    [10, { Person_Id: 10 }],
    [25, { Person_Id: 25 }],
  ]);
  const { resolveFamilyTreeRoot } = require("../src/services/familyTreeTraversal.service");

  assert.throws(
    () => resolveFamilyTreeRoot({
      familyHeadPersonId: 10,
      requestedPersonId: 25,
      peopleById,
      role: "User",
      isGlobal: false,
      anchorPersonId: 10,
      allowedRootPersonIds: new Set([10]),
    }),
    (error) => error.code === "TREE_ROOT_NOT_FOUND" && error.statusCode === 404
  );
});


test("Family Details can prefer the canonical family head for a normal User's full bloodline view", () => {
  const familyHead = { Person_Id: 10, First_Name: "Configured family head" };
  const linkedPerson = { Person_Id: 25, First_Name: "Linked user" };
  const peopleById = new Map([[10, familyHead], [25, linkedPerson]]);
  const { resolveFamilyTreeRoot } = require("../src/services/familyTreeTraversal.service");

  const root = resolveFamilyTreeRoot({
    familyHeadPersonId: 10,
    peopleById,
    role: "User",
    isGlobal: false,
    anchorPersonId: 25,
    allowedRootPersonIds: new Set([10, 25]),
    preferFamilyHeadForUser: true,
  });

  assert.equal(root, familyHead);
});


test("selects every authorized User bloodline generation, including ancestors above the linked person", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 2, "Father"),       // older ancestor -> parent
    relation(2, 2, 3, "Father"),       // parent -> linked person
    relation(3, 3, 4, "Father"),       // linked person -> child
    relation(4, 4, 5, "Father"),       // child -> grandchild
    relation(5, 3, 6, "Husband-Wife"), // spouse must not be traversed
    relation(6, 6, 7, "Father"),       // spouse-side child must not leak
  ]);

  const selected = selectAuthorizedBloodline(index, [1, 2, 3, 4, 5]);

  assert.deepEqual(selected.personIds, [1, 2, 3, 4, 5]);
  assert.deepEqual(
    selected.parentChildEdges.map((edge) => edge.pairKey).sort(),
    ["1:2", "2:3", "3:4", "4:5"]
  );
  assert.equal(selected.includedPersonIds.has(1), true);
  assert.equal(selected.includedPersonIds.has(2), true);
  assert.equal(selected.includedPersonIds.has(3), true);
  assert.equal(selected.includedPersonIds.has(6), false);
  assert.equal(selected.includedPersonIds.has(7), false);
});

test("rejects a complete authorized bloodline when it exceeds the requested node limit", () => {
  const index = createRelationshipIndex();
  assert.throws(
    () => selectAuthorizedBloodline(index, [1, 2, 3], { maxNodes: 2 }),
    (error) => error.code === "FAMILY_TREE_NODE_LIMIT_EXCEEDED"
  );
});


test("finds all top-level authorized ancestors for the Family Details forest", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 3, "Father"),
    relation(2, 2, 3, "Mother"),
    relation(3, 3, 4, "Father"),
    relation(4, 4, 5, "Father"),
  ]);

  assert.deepEqual(getBloodlineRootIds(index, [1, 2, 3, 4, 5]), [1, 2]);
  assert.deepEqual(getBloodlineRootIds(index, [1, 2, 3], [3]), [1, 2]);
});

test("uses an authorized fallback root if malformed ancestry has no natural root", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 2, "Father"),
    relation(2, 2, 1, "Father"),
  ]);

  assert.deepEqual(getBloodlineRootIds(index, [1, 2], [2, 1]), [2]);
  assert.deepEqual(getBloodlineRootIds(index, [1, 2], [99]), [1]);
});


test("full Admin family selection retains ancestors above the canonical family head", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 2, "Father"),
    relation(2, 2, 3, "Father"),
    relation(3, 3, 4, "Father"),
    relation(4, 4, 5, "Father"),
  ]);

  // Person 3 is the configured family head. Admin passes every person in the
  // selected family to the common selection function, so parents above 3
  // remain in the result instead of being cut off at the head.
  const selected = selectAuthorizedBloodline(index, [1, 2, 3, 4, 5]);
  assert.deepEqual(selected.personIds, [1, 2, 3, 4, 5]);
  assert.deepEqual(
    selected.parentChildEdges.map((edge) => edge.pairKey).sort(),
    ["1:2", "2:3", "3:4", "4:5"]
  );
});

test("normal User family picker excludes spouse-side relative families", () => {
  const { selectFamilyPickerIds } = require("../src/services/familyPickerScope.service");
  const selected = selectFamilyPickerIds({
    isGlobal: false,
    familyIds: [1, 2, 3], // broad access context includes spouse-side families
    bloodlineFamilyIds: [1],
  });

  assert.deepEqual(selected, [1]);
});

test("Admin family picker remains unrestricted", () => {
  const { selectFamilyPickerIds } = require("../src/services/familyPickerScope.service");
  assert.equal(selectFamilyPickerIds({ isGlobal: true }), null);
});


test("ancestor API traversal returns parents and earlier generations only", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 2, "Father"),
    relation(2, 3, 2, "Mother"),
    relation(3, 4, 1, "Father"),
    relation(4, 5, 3, "Mother"),
    relation(5, 2, 6, "Brother"),
    relation(6, 2, 7, "Husband-Wife"),
  ]);

  const result = traverseAncestors(index, {
    rootPersonId: 2,
    maxDepth: 2,
    maxNodes: 20,
    allowedPersonIds: new Set([1, 2, 3, 4, 5, 6, 7]),
  });

  assert.deepEqual(result.personIds, [2, 1, 3, 4, 5]);
  assert.equal(result.generationByPersonId.get(1), 1);
  assert.equal(result.generationByPersonId.get(3), 1);
  assert.equal(result.generationByPersonId.get(4), 2);
  assert.equal(result.generationByPersonId.get(5), 2);
  assert.equal(result.includedPersonIds.has(6), false);
  assert.equal(result.includedPersonIds.has(7), false);
});

test("descendant API traversal returns children and grandchildren only", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 2, "Father"),
    relation(2, 1, 3, "Mother"),
    relation(3, 2, 4, "Father"),
    relation(4, 3, 5, "Mother"),
    relation(5, 6, 1, "Father"),
    relation(6, 1, 7, "Brother"),
  ]);

  const result = traverseDescendants(index, {
    rootPersonId: 1,
    maxDepth: 2,
    maxNodes: 20,
    allowedPersonIds: new Set([1, 2, 3, 4, 5, 6, 7]),
  });

  assert.deepEqual(result.personIds, [1, 2, 3, 4, 5]);
  assert.equal(result.generationByPersonId.get(2), 1);
  assert.equal(result.generationByPersonId.get(3), 1);
  assert.equal(result.generationByPersonId.get(4), 2);
  assert.equal(result.generationByPersonId.get(5), 2);
  assert.equal(result.includedPersonIds.has(6), false);
  assert.equal(result.includedPersonIds.has(7), false);
});

test("directional traversal respects authorization and prevents cycles", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 2, "Father"),
    relation(2, 2, 3, "Father"),
    relation(3, 3, 1, "Father"),
  ]);

  const ancestors = traverseAncestors(index, {
    rootPersonId: 3,
    maxDepth: 10,
    maxNodes: 10,
    allowedPersonIds: new Set([1, 2, 3]),
  });

  assert.deepEqual(ancestors.personIds, [3, 2, 1]);
  assert.equal(new Set(ancestors.personIds).size, ancestors.personIds.length);

  assert.throws(
    () => traverseDescendants(index, {
      rootPersonId: 3,
      allowedPersonIds: new Set([1, 2]),
    }),
    /outside the allowed person scope/
  );
});

test("directional traversal reports depth and node truncation", () => {
  const index = createRelationshipIndex();
  addRelationshipsToIndex(index, [
    relation(1, 1, 2, "Father"),
    relation(2, 1, 3, "Father"),
    relation(3, 2, 4, "Father"),
  ]);

  const depthLimited = traverseDescendants(index, {
    rootPersonId: 1,
    maxDepth: 0,
    maxNodes: 10,
  });
  assert.deepEqual(depthLimited.personIds, [1]);
  assert.equal(depthLimited.truncated, true);

  const nodeLimited = traverseDescendants(index, {
    rootPersonId: 1,
    maxDepth: 10,
    maxNodes: 2,
  });
  assert.equal(nodeLimited.personIds.length, 2);
  assert.equal(nodeLimited.truncated, true);
});
