const personService = require("../services/person.service");
const relationService = require("../services/relation.service");
const asyncHandler = require("../utils/asyncHandler");

// Family access must be loaded by the route middleware before
// calling any person-read controller.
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

// ADD PERSON TO FAMILY — Admin only

const addPersonToFamily = asyncHandler(async (req, res) => {
  const person = await personService.addPersonToFamily(
    req.params.familyId,
    req.body
  );

  setPrivateResponseHeaders(res);

  return res.status(201).json({
    success: true,
    message: "Person added to family successfully",
    data: { person },
  });
});

// GET PEOPLE BY FAMILY ID

const getPeopleByFamilyId = asyncHandler(async (req, res) => {
  const accessContext = requireFamilyAccessContext(req);

  const result = await personService.getPeopleByFamilyId(
    req.params.familyId,
    {
      accessContext,
      page: req.query.page === undefined ? 1 : req.query.page,
      limit: req.query.limit === undefined ? 50 : req.query.limit,
    }
  );

  setPrivateResponseHeaders(res);

  return res.status(200).json({
    success: true,
    message: "Family members retrieved successfully",
    data: {
      totalMembers: result.totalMembers,
      people: result.people,
      pagination: result.pagination,
    },
  });
});

// GET PERSON BY ID

const getPersonById = asyncHandler(async (req, res) => {
  const accessContext = requireFamilyAccessContext(req);

  const person = await personService.getPersonById(
    req.params.personId,
    {
      accessContext,
    }
  );

  setPrivateResponseHeaders(res);

  return res.status(200).json({
    success: true,
    message: "Person details retrieved successfully",
    data: { person },
  });
});

// UPDATE PERSON — Admin only

const updatePerson = asyncHandler(async (req, res) => {
  const person = await personService.updatePerson(
    req.params.personId,
    req.body
  );

  setPrivateResponseHeaders(res);

  return res.status(200).json({
    success: true,
    message: "Person updated successfully",
    data: { person },
  });
});


// ADMIN GENDER CORRECTION
// Recalculates both directions of all gender-dependent relationships.
const correctPersonGender = asyncHandler(async (req, res) => {
  const result = await relationService.correctPersonGender(
    req.params.personId,
    req.body,
    req.user
  );

  setPrivateResponseHeaders(res);

  return res.status(200).json({
    success: true,
    message: result.message,
    data: { correction: result },
  });
});

// DELETE PERSON — Admin only

const deletePerson = asyncHandler(async (req, res) => {
  const result = await personService.deletePerson(
    req.params.personId,
    req.body || {},
    req.user
  );

  setPrivateResponseHeaders(res);

  return res.status(200).json({
    success: true,
    message: result.message,
    data: {
      personId: result.personId,
      familyId: result.familyId,
      deletedRelationshipRows: result.deletedRelationshipRows,
      deletedRelationshipPairs: result.deletedRelationshipPairs,
      revokedUserCount: result.revokedUserCount,
    },
  });
});

module.exports = {
  addPersonToFamily,
  getPeopleByFamilyId,
  getPersonById,
  updatePerson,
  correctPersonGender,
  deletePerson,
};
