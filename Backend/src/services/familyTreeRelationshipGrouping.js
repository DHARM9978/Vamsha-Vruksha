"use strict";

/**
 * relation.service.getPersonRelations() expresses relationType from the
 * requested person's perspective (for example, "Son" means the related
 * person is the requested person's parent).
 *
 * The API groups the RELATED person by their role relative to the requested
 * person, so parent/child groups are the inverse of the returned label:
 *   requested person's "Father" / "Mother" -> related person is a child
 *   requested person's "Son" / "Daughter" -> related person is a parent
 */
const getImmediateRelationshipGroup = (relationType) => {
  const type = String(relationType || "")
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-");

  if (["father", "mother", "parent"].includes(type)) return "children";
  if (["son", "daughter", "child"].includes(type)) return "parents";
  if (["brother", "sister", "sibling"].includes(type)) return "siblings";
  if (["husband-wife", "wife-husband", "spouse", "married"].includes(type)) {
    return "spouses";
  }
  return "other";
};

module.exports = { getImmediateRelationshipGroup };
