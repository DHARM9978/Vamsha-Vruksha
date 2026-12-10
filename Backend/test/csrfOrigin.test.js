
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const FRONTEND_ORIGIN = "http://localhost:8080";
const HOSTILE_ORIGIN = "https://attacker.example";

let server;
let baseUrl;
let loginHits = 0;

// ======================================================
// MODULE MOCKING
// ======================================================

function mockModule(relativePath, exports) {
  const modulePath = require.resolve(relativePath);

  require.cache[modulePath] = {
    id: modulePath,
    filename: modulePath,
    loaded: true,
    exports,
  };
}

function createEmptyRouter() {
  return express.Router();
}

// ======================================================
// APPLICATION DEPENDENCY MOCKS
// ======================================================

function installApplicationDependencyMocks() {
  const authRouter = express.Router();

  // Simulated public login endpoint.
  // If the CSRF guard rejects a request, this counter must not increase.
  authRouter.post("/login", (req, res) => {
    loginHits += 1;

    return res.status(200).json({
      success: true,
      message: "Login route reached",
    });
  });

  // Used to verify that safe GET requests are not rejected
  // by the CSRF Origin guard.
  authRouter.get("/login", (req, res) => {
    return res.status(200).json({
      success: true,
      message: "Safe request reached",
    });
  });

  mockModule("../src/config/db", {
    async query() {
      return [[{ database_connection: 1 }], []];
    },

    async execute() {
      return [[], []];
    },
  });

  mockModule(
    "../src/middleware/notFound.middleware",
    (req, res) => {
      return res.status(404).json({
        success: false,
        message: "Not found",
      });
    }
  );

  mockModule(
    "../src/middleware/error.middleware",
    (error, req, res, next) => {
      return res.status(500).json({
        success: false,
        message: "Test application error",
      });
    }
  );

  mockModule(
    "../src/middleware/requestLogger.middleware",
    (req, res, next) => {
      return next();
    }
  );

  mockModule("../src/utils/logger", {
    info() {},
    warn() {},
    error() {},
  });

  mockModule("../src/routes/auth.routes", authRouter);
  mockModule("../src/routes/admin.routes", createEmptyRouter());
  mockModule("../src/routes/user.routes", createEmptyRouter());
  mockModule("../src/routes/myFamily.routes", createEmptyRouter());
  mockModule("../src/routes/family.routes", createEmptyRouter());
  mockModule("../src/routes/person.routes", createEmptyRouter());
  mockModule("../src/routes/relation.routes", createEmptyRouter());
  mockModule("../src/routes/familyTree.routes", createEmptyRouter());
  mockModule("../src/routes/familyDetails.routes", createEmptyRouter());
  mockModule("../src/routes/masterData.routes", createEmptyRouter());
  mockModule("../src/routes/overview.routes", createEmptyRouter());
  mockModule("../src/routes/search.routes", createEmptyRouter());
  mockModule("../src/routes/contact.routes", createEmptyRouter());
}

// ======================================================
// HTTP REQUEST HELPER
// ======================================================

async function sendRequest({
  method = "POST",
  origin,
  cookie,
  pathName = "/api/auth/login",
} = {}) {
  const headers = {};

  if (origin !== undefined) {
    headers.Origin = origin;
  }

  if (cookie !== undefined) {
    headers.Cookie = cookie;
  }

  if (method === "POST") {
    headers["Content-Type"] =
      "application/x-www-form-urlencoded";
  }

  const response = await fetch(
    `${baseUrl}${pathName}`,
    {
      method,
      headers,

      body:
        method === "POST"
          ? "identifier=user%40example.com&password=test"
          : undefined,
    }
  );

  return response;
}

// ======================================================
// TEST SERVER SETUP
// ======================================================

test.before(async () => {
  const previousClientUrl = process.env.CLIENT_URL;
  const previousFrontendUrl = process.env.FRONTEND_URL;
  const previousNodeEnv = process.env.NODE_ENV;

  // Configure the allow-list before loading app.js because
  // the Express application reads environment configuration at startup.
  process.env.CLIENT_URL = FRONTEND_ORIGIN;

  delete process.env.FRONTEND_URL;

  process.env.NODE_ENV = "test";

  installApplicationDependencyMocks();

  const app = require("../src/app");

  server = app.listen(0, "127.0.0.1");

  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  const address = server.address();

  assert.ok(address && typeof address === "object");

  baseUrl = `http://127.0.0.1:${address.port}`;

  // Restore the test process environment after the app has loaded.
  if (previousClientUrl === undefined) {
    delete process.env.CLIENT_URL;
  } else {
    process.env.CLIENT_URL = previousClientUrl;
  }

  if (previousFrontendUrl === undefined) {
    delete process.env.FRONTEND_URL;
  } else {
    process.env.FRONTEND_URL = previousFrontendUrl;
  }

  if (previousNodeEnv === undefined) {
    delete process.env.NODE_ENV;
  } else {
    process.env.NODE_ENV = previousNodeEnv;
  }
});

test.after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }
});

test.beforeEach(() => {
  loginHits = 0;
});

// ======================================================
// TEST 1: ALLOWED ORIGIN WITHOUT AUTH COOKIE
// ======================================================

test("allows an unsafe request from the configured Origin without an auth cookie", async () => {
  const response = await sendRequest({
    origin: FRONTEND_ORIGIN,
  });

  assert.equal(response.status, 200);
  assert.equal(loginHits, 1);
});

// ======================================================
// TEST 2: ALLOWED ORIGIN WITH AUTH COOKIE
// ======================================================

test("allows an unsafe request from the configured Origin with an auth cookie", async () => {
  const response = await sendRequest({
    origin: FRONTEND_ORIGIN,
    cookie: "vv_auth_token=test-token",
  });

  assert.equal(response.status, 200);
  assert.equal(loginHits, 1);
});

// ======================================================
// TEST 3: HOSTILE ORIGIN WITHOUT AUTH COOKIE
// ======================================================

test("rejects a hostile Origin on an unsafe request without an auth cookie", async () => {
  const response = await sendRequest({
    origin: HOSTILE_ORIGIN,
  });

  assert.equal(response.status, 403);

  // The simulated login endpoint must not be reached.
  assert.equal(loginHits, 0);

  const body = await response.json();

  assert.equal(body.success, false);

  assert.equal(
    body.message,
    "Request origin is not allowed"
  );
});

// ======================================================
// TEST 4: HOSTILE ORIGIN WITH AUTH COOKIE
// ======================================================

test("rejects a hostile Origin on an unsafe request with an auth cookie", async () => {
  const response = await sendRequest({
    origin: HOSTILE_ORIGIN,
    cookie: "vv_auth_token=test-token",
  });

  assert.equal(response.status, 403);
  assert.equal(loginHits, 0);
});

// ======================================================
// TEST 5: MISSING ORIGIN WITH AUTH COOKIE
// ======================================================

test("rejects a cookie-authenticated unsafe request when Origin is missing", async () => {
  const response = await sendRequest({
    cookie: "vv_auth_token=test-token",
  });

  assert.equal(response.status, 403);
  assert.equal(loginHits, 0);
});

// ======================================================
// TEST 6: NON-BROWSER REQUEST WITHOUT ORIGIN OR COOKIE
// ======================================================

test("allows a non-browser unsafe request when both Origin and auth cookie are absent", async () => {
  const response = await sendRequest();

  assert.equal(response.status, 200);
  assert.equal(loginHits, 1);
});

// ======================================================
// TEST 7: SAFE GET REQUEST
// ======================================================

test("does not reject safe GET requests solely because their Origin is not allowed", async () => {
  const response = await sendRequest({
    method: "GET",
    origin: HOSTILE_ORIGIN,
  });

  assert.equal(response.status, 200);

  // GET does not invoke the simulated POST login handler.
  assert.equal(loginHits, 0);
});
