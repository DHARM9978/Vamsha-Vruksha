"use strict";

/**
 * Return family IDs that are appropriate to expose in a family-tree or
 * family-details picker. A normal User may have broader read permissions for
 * directly connected spouse families, but those are not selectable bloodline
 * trees. Admin remains unrestricted and is represented by null.
 */
const selectFamilyPickerIds = (access) => {
  if (!access || access.isGlobal) return null;

  return [...new Set(
    (Array.isArray(access.bloodlineFamilyIds) ? access.bloodlineFamilyIds : [])
      .map(Number)
      .filter((id) => Number.isSafeInteger(id) && id > 0)
  )].sort((a, b) => b - a);
};

module.exports = { selectFamilyPickerIds };
