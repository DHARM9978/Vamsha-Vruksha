
const familyTreeService = require("../services/familyTree.service");
const familyTreeQueryService = require("../services/familyTreeQuery.service");
const asyncHandler = require("../utils/asyncHandler");

const requireFamilyAccessContext = (req) => {
  if (!req.familyAccess) {
    const error = new Error(
      "Family access context is missing. Ensure loadFamilyAccess runs before this controller."
    );

    error.statusCode = 500;
    error.code = "FAMILY_ACCESS_CONTEXT_MISSING";

    throw error;
  }

  return req.familyAccess;
};

const setPrivateResponseHeaders = (res) => {
  res.set("Cache-Control", "no-store");
  res.set("Pragma", "no-cache");
};

// ======================================================
// GET FAMILY TREE
// GET /api/families/:familyId/tree
//
// Admin:
//   - Can request any family's tree.
//
// Ordinary User:
//   - Can request only a permitted bloodline family tree.
//   - Spouses appear beside bloodline members.
//   - Spouse-side parents/siblings are not expanded.
// ======================================================

const getFamilyTree = asyncHandler(async (req, res) => {
  const accessContext = requireFamilyAccessContext(req);

  const {
    headPersonId: legacyHeadPersonId,
    focusPersonId,
    maxDepth,
    maxNodes,
  } = req.query;

  if (
    legacyHeadPersonId !== undefined &&
    focusPersonId !== undefined &&
    String(legacyHeadPersonId) !== String(focusPersonId)
  ) {
    const error = new Error("Use either focusPersonId or headPersonId, not conflicting values.");
    error.statusCode = 400;
    error.code = "CONFLICTING_TREE_FOCUS_PERSON";
    throw error;
  }

  const selectedFocusPersonId = focusPersonId ?? legacyHeadPersonId;

  const result = await familyTreeService.getFamilyTree(
    req.params.familyId,
    {
      // focusPersonId is the preferred API name. headPersonId remains
      // supported as a backward-compatible alias for existing clients.
      headPersonId: selectedFocusPersonId,
      maxDepth,
      maxNodes,
      accessContext,
    }
  );

  setPrivateResponseHeaders(res);

  return res.status(200).json({
    success: true,
    message: "Family tree retrieved successfully",
    data: result,
  });
});

const getPersonAncestors = asyncHandler(async (req, res) => {
  const accessContext = requireFamilyAccessContext(req);
  const result = await familyTreeQueryService.getPersonAncestors(
    req.params.familyId,
    req.params.personId,
    {
      maxDepth: req.query.maxDepth,
      maxNodes: req.query.maxNodes,
      accessContext,
    }
  );

  setPrivateResponseHeaders(res);
  return res.status(200).json({
    success: true,
    message: "Person ancestors retrieved successfully",
    data: result,
  });
});

const getPersonDescendants = asyncHandler(async (req, res) => {
  const accessContext = requireFamilyAccessContext(req);
  const result = await familyTreeQueryService.getPersonDescendants(
    req.params.familyId,
    req.params.personId,
    {
      maxDepth: req.query.maxDepth,
      maxNodes: req.query.maxNodes,
      accessContext,
    }
  );

  setPrivateResponseHeaders(res);
  return res.status(200).json({
    success: true,
    message: "Person descendants retrieved successfully",
    data: result,
  });
});

const getPersonRelationships = asyncHandler(async (req, res) => {
  const accessContext = requireFamilyAccessContext(req);
  const result = await familyTreeQueryService.getPersonRelationships(
    req.params.familyId,
    req.params.personId,
    { accessContext }
  );

  setPrivateResponseHeaders(res);
  return res.status(200).json({
    success: true,
    message: "Person immediate relationships retrieved successfully",
    data: result,
  });
});

module.exports = {
  getFamilyTree,
  getPersonAncestors,
  getPersonDescendants,
  getPersonRelationships,
};
