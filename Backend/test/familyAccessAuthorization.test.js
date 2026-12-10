
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

// Mock the family-access service so these tests do not require MySQL.
const servicePath = require.resolve(
  "../src/services/familyAccess.service"
);

const serviceCalls = {
  getFamilyAccessContext: [],
  hasFamilyAccess: [],
  hasPersonAccess: [],
  hasBloodlinePersonAccess: [],
};

const familyAccessContext = {
  isGlobal: false,
  familyIds: [5],
  bloodlineFamilyIds: [5],
  spouseFamilyIds: [],
  bloodlinePersonIds: [42],
  spousePersonIds: [43],
  extendedPersonIds: [42, 43],
};

const familyAccessServiceMock = {
  async getFamilyAccessContext(userId) {
    serviceCalls.getFamilyAccessContext.push(userId);
    return familyAccessContext;
  },

  hasFamilyAccess(context, familyId) {
    serviceCalls.hasFamilyAccess.push({ context, familyId });
    return Boolean(
      context?.isGlobal || context?.familyIds?.includes(familyId)
    );
  },

  hasPersonAccess(context, personId) {
    serviceCalls.hasPersonAccess.push({ context, personId });
    return Boolean(
      context?.isGlobal ||
      context?.extendedPersonIds?.includes(personId)
    );
  },

  hasBloodlinePersonAccess(context, personId) {
    serviceCalls.hasBloodlinePersonAccess.push({
      context,
      personId,
    });

    return Boolean(
      context?.isGlobal ||
      context?.bloodlinePersonIds?.includes(personId)
    );
  },
};

require.cache[servicePath] = {
  id: servicePath,
  filename: servicePath,
  loaded: true,
  exports: familyAccessServiceMock,
};

const {
  loadFamilyAccess,
  requireFamilyIdAccess,
  requirePersonIdAccess,
  requireBloodlinePersonIdAccess,
  requireFamilyQueryAccess,
} = require("../src/middleware/familyAccess.middleware");

const authorizeRoles = require("../src/middleware/role.middleware");

const createResponse = () => {
  const res = {
    statusCode: null,
    body: null,

    status(code) {
      this.statusCode = code;
      return this;
    },

    json(body) {
      this.body = body;
      return this;
    },
  };

  return res;
};

const createNext = () => {
  const calls = [];

  const next = (error) => {
    calls.push(error || null);
  };

  next.calls = calls;
  return next;
};

// asyncHandler does not return its Promise, so wait for its
// scheduled continuation before checking the result.
const waitForAsyncMiddleware = () =>
  new Promise((resolve) => setImmediate(resolve));

test.beforeEach(() => {
  Object.values(serviceCalls).forEach((calls) => {
    calls.length = 0;
  });
});

// ======================================================
// ROLE AUTHORIZATION
// ======================================================

test("role middleware returns 401 when req.user is missing", () => {
  const req = {};
  const res = createResponse();
  const next = createNext();

  authorizeRoles("Admin")(req, res, next);

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.success, false);
  assert.equal(next.calls.length, 0);
});

test("role middleware returns 403 when the user's role is not allowed", () => {
  const req = {
    user: {
      userId: 7,
      role: "User",
    },
  };

  const res = createResponse();
  const next = createNext();

  authorizeRoles("Admin")(req, res, next);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.success, false);
  assert.equal(next.calls.length, 0);
});

test("role middleware allows an Admin when Admin is permitted", () => {
  const req = {
    user: {
      userId: 1,
      role: "Admin",
    },
  };

  const res = createResponse();
  const next = createNext();

  authorizeRoles("Admin")(req, res, next);

  assert.equal(next.calls.length, 1);
  assert.equal(next.calls[0], null);
  assert.equal(res.statusCode, null);
});

test("role middleware allows a User when User is permitted", () => {
  const req = {
    user: {
      userId: 7,
      role: "User",
    },
  };

  const res = createResponse();
  const next = createNext();

  authorizeRoles("User")(req, res, next);

  assert.equal(next.calls.length, 1);
  assert.equal(next.calls[0], null);
  assert.equal(res.statusCode, null);
});

// ======================================================
// LOAD FAMILY ACCESS CONTEXT
// ======================================================

test("loadFamilyAccess returns 401 when authenticated user is missing", async () => {
  const req = {};
  const res = createResponse();
  const next = createNext();

  loadFamilyAccess(req, res, next);
  await waitForAsyncMiddleware();

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.success, false);
  assert.equal(next.calls.length, 0);
  assert.equal(
    serviceCalls.getFamilyAccessContext.length,
    0
  );
});

test("loadFamilyAccess returns 401 when userId is missing", async () => {
  const req = {
    user: {
      role: "User",
    },
  };

  const res = createResponse();
  const next = createNext();

  loadFamilyAccess(req, res, next);
  await waitForAsyncMiddleware();

  assert.equal(res.statusCode, 401);
  assert.equal(next.calls.length, 0);
});

test("loadFamilyAccess attaches the access context and calls next", async () => {
  const req = {
    user: {
      userId: 7,
      role: "User",
    },
  };

  const res = createResponse();
  const next = createNext();

  loadFamilyAccess(req, res, next);
  await waitForAsyncMiddleware();

  assert.equal(req.familyAccess, familyAccessContext);
  assert.deepEqual(
    serviceCalls.getFamilyAccessContext,
    [7]
  );
  assert.equal(next.calls.length, 1);
  assert.equal(next.calls[0], null);
});

test("loadFamilyAccess forwards service errors to next", async () => {
  const expectedError = new Error("Access context unavailable");

  const originalMethod =
    familyAccessServiceMock.getFamilyAccessContext;

  familyAccessServiceMock.getFamilyAccessContext =
    async () => {
      throw expectedError;
    };

  try {
    const req = {
      user: {
        userId: 7,
        role: "User",
      },
    };

    const res = createResponse();
    const next = createNext();

    loadFamilyAccess(req, res, next);
    await waitForAsyncMiddleware();

    assert.equal(next.calls.length, 1);
    assert.equal(next.calls[0], expectedError);
  } finally {
    familyAccessServiceMock.getFamilyAccessContext =
      originalMethod;
  }
});

// ======================================================
// FAMILY ID ACCESS
// ======================================================

test("family ID middleware allows an authorized family", () => {
  const req = {
    params: {
      familyId: "5",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requireFamilyIdAccess(req, res, next);

  assert.equal(next.calls.length, 1);
  assert.equal(next.calls[0], null);
  assert.equal(res.statusCode, null);

  assert.equal(
    serviceCalls.hasFamilyAccess[0].familyId,
    5
  );
});

test("family ID middleware returns 404 for an unauthorized family", () => {
  const req = {
    params: {
      familyId: "99",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requireFamilyIdAccess(req, res, next);

  assert.equal(res.statusCode, 404);
  assert.equal(res.body.success, false);
  assert.equal(next.calls.length, 0);
});

test("family ID middleware returns 400 for an invalid family ID", () => {
  const req = {
    params: {
      familyId: "invalid",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requireFamilyIdAccess(req, res, next);

  assert.equal(res.statusCode, 400);
  assert.equal(next.calls.length, 0);
  assert.equal(serviceCalls.hasFamilyAccess.length, 0);
});

// ======================================================
// EXTENDED PERSON ACCESS
// ======================================================

test("person middleware allows a person in the extended scope", () => {
  const req = {
    params: {
      personId: "43",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requirePersonIdAccess(req, res, next);

  assert.equal(next.calls.length, 1);
  assert.equal(next.calls[0], null);

  assert.equal(
    serviceCalls.hasPersonAccess[0].personId,
    43
  );
});

test("person middleware returns 404 for a person outside the extended scope", () => {
  const req = {
    params: {
      personId: "99",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requirePersonIdAccess(req, res, next);

  assert.equal(res.statusCode, 404);
  assert.equal(next.calls.length, 0);
});

test("person middleware returns 400 for an invalid person ID", () => {
  const req = {
    params: {
      personId: "0",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requirePersonIdAccess(req, res, next);

  assert.equal(res.statusCode, 400);
  assert.equal(next.calls.length, 0);
  assert.equal(serviceCalls.hasPersonAccess.length, 0);
});

// ======================================================
// BLOODLINE PERSON ACCESS
// ======================================================

test("bloodline middleware allows a person in the bloodline scope", () => {
  const req = {
    params: {
      personId: "42",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requireBloodlinePersonIdAccess(req, res, next);

  assert.equal(next.calls.length, 1);
  assert.equal(next.calls[0], null);

  assert.equal(
    serviceCalls.hasBloodlinePersonAccess[0].personId,
    42
  );
});

test("bloodline middleware rejects a spouse-only person", () => {
  // Person 43 belongs to the extended scope but not the bloodline.
  assert.equal(
    familyAccessContext.extendedPersonIds.includes(43),
    true
  );

  assert.equal(
    familyAccessContext.bloodlinePersonIds.includes(43),
    false
  );

  const req = {
    params: {
      personId: "43",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requireBloodlinePersonIdAccess(req, res, next);

  assert.equal(res.statusCode, 404);
  assert.equal(res.body.success, false);
  assert.equal(next.calls.length, 0);
});

test("bloodline middleware returns 400 for an invalid person ID", () => {
  const req = {
    params: {
      personId: "-1",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requireBloodlinePersonIdAccess(req, res, next);

  assert.equal(res.statusCode, 400);
  assert.equal(next.calls.length, 0);
  assert.equal(
    serviceCalls.hasBloodlinePersonAccess.length,
    0
  );
});

// ======================================================
// FAMILY QUERY PARAMETER ACCESS
// ======================================================

test("family query middleware allows a request without familyId", () => {
  const req = {
    query: {},
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requireFamilyQueryAccess(req, res, next);

  assert.equal(next.calls.length, 1);
  assert.equal(next.calls[0], null);
  assert.equal(res.statusCode, null);
  assert.equal(serviceCalls.hasFamilyAccess.length, 0);
});

test("family query middleware allows an authorized familyId", () => {
  const req = {
    query: {
      familyId: "5",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requireFamilyQueryAccess(req, res, next);

  assert.equal(next.calls.length, 1);
  assert.equal(next.calls[0], null);

  assert.equal(
    serviceCalls.hasFamilyAccess[0].familyId,
    5
  );
});

test("family query middleware returns 404 for an unauthorized familyId", () => {
  const req = {
    query: {
      familyId: "99",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requireFamilyQueryAccess(req, res, next);

  assert.equal(res.statusCode, 404);
  assert.equal(next.calls.length, 0);
});

test("family query middleware returns 400 for an invalid familyId", () => {
  const req = {
    query: {
      familyId: "abc",
    },
    familyAccess: familyAccessContext,
  };

  const res = createResponse();
  const next = createNext();

  requireFamilyQueryAccess(req, res, next);

  assert.equal(res.statusCode, 400);
  assert.equal(next.calls.length, 0);
  assert.equal(serviceCalls.hasFamilyAccess.length, 0);
});
