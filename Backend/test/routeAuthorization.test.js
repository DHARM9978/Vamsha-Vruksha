"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");
const path = require("node:path");

const BACKEND = path.resolve(__dirname, "..");
const JWT_SECRET = "phase5b-route-auth-test-secret-at-least-32-bytes";
process.env.JWT_SECRET = JWT_SECRET;

function mockModule(relativePath, exports) {
  const filename = path.resolve(BACKEND, relativePath);
  require.cache[filename] = {
    id: filename,
    filename,
    loaded: true,
    exports,
  };
}

function controllerProxy(name) {
  return new Proxy({}, {
    get(_target, property) {
      if (property === "then") return undefined;
      return function mockedController(_req, res) {
        return res.status(200).json({
          success: true,
          handler: `${name}.${String(property)}`,
        });
      };
    },
  });
}

const passValidator = (_req, _res, next) => next();
const validatorProxy = new Proxy({}, {
  get(_target, property) {
    if (property === "then") return undefined;
    return passValidator;
  },
});

const accounts = new Map([
  [1, { user_id: 1, role: "Admin", token_version: 0, is_verified: 1 }],
  [2, { user_id: 2, role: "User", token_version: 0, is_verified: 1 }],
]);

mockModule("src/config/db.js", {
  async execute(_sql, params = []) {
    const row = accounts.get(Number(params[0]));
    return [row ? [row] : [], []];
  },
});

mockModule("src/controllers/auth.controller.js", controllerProxy("auth"));
mockModule("src/controllers/admin.controller.js", controllerProxy("admin"));
mockModule("src/controllers/adminFamilyLink.controller.js", controllerProxy("adminFamilyLink"));
mockModule("src/controllers/contactInbox.controller.js", controllerProxy("contactInbox"));
mockModule("src/controllers/user.controller.js", controllerProxy("user"));
mockModule("src/controllers/contact.controller.js", controllerProxy("contact"));
mockModule("src/controllers/masterData.controller.js", controllerProxy("masterData"));
mockModule("src/controllers/person.controller.js", controllerProxy("person"));
mockModule("src/controllers/relation.controller.js", controllerProxy("relation"));

mockModule("src/validators/auth.validator.js", validatorProxy);
mockModule("src/validators/admin.validator.js", validatorProxy);
mockModule("src/validators/contactInbox.validator.js", validatorProxy);
mockModule("src/validators/user.validator.js", validatorProxy);
mockModule("src/validators/contact.validator.js", validatorProxy);
mockModule("src/validators/person.validator.js", validatorProxy);
mockModule("src/validators/personDeletion.validator.js", validatorProxy);
mockModule("src/validators/relation.validator.js", validatorProxy);

mockModule("src/middleware/familyAccess.middleware.js", {
  loadFamilyAccess: (_req, _res, next) => next(),
  requireFamilyIdAccess: (_req, _res, next) => next(),
  requirePersonIdAccess: (_req, _res, next) => next(),
  requireBloodlinePersonIdAccess: (_req, _res, next) => next(),
});

const authRoutes = require("../src/routes/auth.routes");
const adminRoutes = require("../src/routes/admin.routes");
const userRoutes = require("../src/routes/user.routes");
const contactRoutes = require("../src/routes/contact.routes");
const masterDataRoutes = require("../src/routes/masterData.routes");
const personRoutes = require("../src/routes/person.routes");
const relationRoutes = require("../src/routes/relation.routes");

const app = express();
app.use(express.json());
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/users", userRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api/masters", masterDataRoutes);
app.use("/api", personRoutes);
app.use("/api", relationRoutes);

let server;
let baseUrl;
const adminToken = jwt.sign(
  { userId: 1, role: "Admin", tokenVersion: 0 },
  JWT_SECRET,
  { algorithm: "HS256", expiresIn: "1h" }
);
const userToken = jwt.sign(
  { userId: 2, role: "User", tokenVersion: 0 },
  JWT_SECRET,
  { algorithm: "HS256", expiresIn: "1h" }
);

async function request(method, pathname, token, body = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: ["GET", "HEAD"].includes(method) ? undefined : JSON.stringify(body),
  });
}

async function expectStatus(method, pathname, token, expectedStatus) {
  const response = await request(method, pathname, token);
  assert.equal(response.status, expectedStatus, `${method} ${pathname}`);
  return response;
}

test.before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("Admin profile route rejects unauthenticated requests", async () => {
  await expectStatus("GET", "/api/admin/me", null, 401);
});

test("Admin profile route rejects an authenticated User", async () => {
  await expectStatus("GET", "/api/admin/me", userToken, 403);
});

test("Admin profile route permits an authenticated Admin", async () => {
  const response = await expectStatus("GET", "/api/admin/me", adminToken, 200);
  const body = await response.json();
  assert.equal(body.handler, "admin.getAdminProfile");
});

test("Admin login route remains public", async () => {
  const response = await expectStatus("POST", "/api/admin/login", null, 200);
  const body = await response.json();
  assert.equal(body.handler, "admin.loginAdmin");
});

test("User profile route rejects unauthenticated requests", async () => {
  await expectStatus("GET", "/api/users/me", null, 401);
});

test("User profile route rejects an authenticated Admin", async () => {
  await expectStatus("GET", "/api/users/me", adminToken, 403);
});

test("User profile route permits an authenticated User", async () => {
  const response = await expectStatus("GET", "/api/users/me", userToken, 200);
  const body = await response.json();
  assert.equal(body.handler, "user.getUserProfile");
});

test("shared auth current-user endpoint permits either authenticated role", async () => {
  const adminResponse = await expectStatus("GET", "/api/auth/me", adminToken, 200);
  const userResponse = await expectStatus("GET", "/api/auth/me", userToken, 200);
  assert.equal((await adminResponse.json()).handler, "auth.getCurrentUser");
  assert.equal((await userResponse.json()).handler, "auth.getCurrentUser");
});

test("master-data endpoints require authentication", async () => {
  await expectStatus("GET", "/api/masters/gender", null, 401);
});

test("both Admin and User can read master data", async () => {
  await expectStatus("GET", "/api/masters/gender", adminToken, 200);
  await expectStatus("GET", "/api/masters/gender", userToken, 200);
});

test("User cannot create master data", async () => {
  await expectStatus("POST", "/api/masters/gender", userToken, 403);
});

test("Admin can create master data", async () => {
  const response = await expectStatus("POST", "/api/masters/gender", adminToken, 200);
  assert.equal((await response.json()).handler, "masterData.createMasterData");
});

test("User cannot create a person even with a valid token", async () => {
  await expectStatus("POST", "/api/families/5/persons", userToken, 403);
});

test("Admin can reach the person-creation controller", async () => {
  const response = await expectStatus("POST", "/api/families/5/persons", adminToken, 200);
  assert.equal((await response.json()).handler, "person.addPersonToFamily");
});

test("User cannot create family relationships", async () => {
  await expectStatus("POST", "/api/persons/42/relations", userToken, 403);
});

test("Admin can create family relationships", async () => {
  const response = await expectStatus("POST", "/api/persons/42/relations", adminToken, 200);
  assert.equal((await response.json()).handler, "relation.addRelation");
});

test("relationship read routes require authentication", async () => {
  await expectStatus("GET", "/api/persons/42/relations", null, 401);
});

test("authenticated Admin and User can reach relationship reads", async () => {
  const adminResponse = await expectStatus(
    "GET",
    "/api/persons/42/relations",
    adminToken,
    200,
  );
  const userResponse = await expectStatus(
    "GET",
    "/api/persons/42/relations",
    userToken,
    200,
  );

  assert.equal((await adminResponse.json()).handler, "relation.getPersonRelations");
  assert.equal((await userResponse.json()).handler, "relation.getPersonRelations");
});

test("User cannot update a family relationship", async () => {
  await expectStatus("PUT", "/api/relations/100", userToken, 403);
});

test("Admin can update a family relationship", async () => {
  const response = await expectStatus("PUT", "/api/relations/100", adminToken, 200);
  assert.equal((await response.json()).handler, "relation.updateRelation");
});

test("User cannot delete a family relationship", async () => {
  await expectStatus("DELETE", "/api/relations/100", userToken, 403);
});

test("Admin can delete a family relationship", async () => {
  const response = await expectStatus("DELETE", "/api/relations/100", adminToken, 200);
  assert.equal((await response.json()).handler, "relation.deleteRelation");
});

test("relationship correction history is Admin-only", async () => {
  await expectStatus(
    "GET",
    "/api/persons/42/relationship-history",
    userToken,
    403,
  );
  const response = await expectStatus(
    "GET",
    "/api/persons/42/relationship-history",
    adminToken,
    200,
  );
  assert.equal((await response.json()).handler, "relation.getPersonRelationHistory");
});

test("contact submission remains public", async () => {
  const response = await expectStatus("POST", "/api/contact", null, 200);
  assert.equal((await response.json()).handler, "contact.submitContactMessage");
});

test("Admin contact inbox rejects a User", async () => {
  await expectStatus("GET", "/api/admin/contact-messages", userToken, 403);
});

test("Admin contact inbox permits an Admin", async () => {
  const response = await expectStatus("GET", "/api/admin/contact-messages", adminToken, 200);
  assert.equal((await response.json()).handler, "contactInbox.listContactMessages");
});
