const express = require("express");

const relationController = require("../controllers/relation.controller");
const authenticate = require("../middleware/auth.middleware");
const authorizeRoles = require("../middleware/role.middleware");
const { loadFamilyAccess } = require("../middleware/familyAccess.middleware");

const router = express.Router();

// Every relationship endpoint requires an authenticated account.
router.use(authenticate);

// Users can read only relationships within their authorized family network.
// The service also applies row-level filtering using the loaded access context.
router.get(
  "/persons/:personId/relations",
  loadFamilyAccess,
  relationController.getPersonRelations
);

// Relationship mutations are restricted to Admin accounts. The service
// validates person IDs, relationship types, reciprocal rows and graph integrity.
router.post(
  "/persons/:personId/relations",
  authorizeRoles("Admin"),
  relationController.addRelation
);

router.put(
  "/relations/:relationId",
  authorizeRoles("Admin"),
  relationController.updateRelation
);

router.delete(
  "/relations/:relationId",
  authorizeRoles("Admin"),
  relationController.deleteRelation
);

// Relationship correction history is Admin-only.
router.get(
  "/persons/:personId/relationship-history",
  authorizeRoles("Admin"),
  relationController.getPersonRelationHistory
);

module.exports = router;
