
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const servicePath = require.resolve(
  "../src/services/auth.service"
);

const controllerPath = require.resolve(
  "../src/controllers/auth.controller"
);

const SECRET =
  "phase5b-controller-cookie-test-secret-32-bytes";

const service = {
  async loginUser() {
    throw new Error(
      "loginUser test mock was not configured"
    );
  },

  async revokeUserTokens() {
    throw new Error(
      "revokeUserTokens test mock was not configured"
    );
  },
};

const previousServiceCache = require.cache[servicePath];

require.cache[servicePath] = {
  id: servicePath,
  filename: servicePath,
  loaded: true,
  exports: service,
};

delete require.cache[controllerPath];

const authController = require(controllerPath);

if (previousServiceCache) {
  require.cache[servicePath] = previousServiceCache;
} else {
  delete require.cache[servicePath];
}

// ======================================================
// EXPRESS RESPONSE MOCK
// ======================================================

function createResponse() {
  return {
    statusCode: null,
    body: null,
    cookies: [],
    clearedCookies: [],
    headers: {},

    cookie(name, value, options) {
      this.cookies.push({
        name,
        value,
        options,
      });

      return this;
    },

    clearCookie(name, options) {
      this.clearedCookies.push({
        name,
        options,
      });

      return this;
    },

    set(name, value) {
      this.headers[name.toLowerCase()] = value;
      return this;
    },

    status(code) {
      this.statusCode = code;
      return this;
    },

    json(body) {
      this.body = body;
      return this;
    },
  };
}

// ======================================================
// JWT FIXTURE
// ======================================================

function makeToken() {
  return jwt.sign(
    {
      userId: 41,
      role: "Admin",
      tokenVersion: 8,
    },
    SECRET,
    {
      algorithm: "HS256",
      expiresIn: "1h",
    }
  );
}

// ======================================================
// CONTROLLER INVOCATION HELPER
// ======================================================

async function invoke(controller, req, res) {
  let forwardedError = null;

  await controller(req, res, (error) => {
    forwardedError = error || null;
  });

  return forwardedError;
}

// ======================================================
// TEST 1: PRODUCTION LOGIN COOKIE
// ======================================================

test(
  "login sets a secure HttpOnly cookie in production and excludes the JWT from JSON",
  async () => {
    const previousNodeEnv = process.env.NODE_ENV;

    process.env.NODE_ENV = "production";

    const token = makeToken();

    service.loginUser = async () => ({
      token,

      user: {
        userId: 41,
        userName: "Admin User",
        email: "admin@example.com",
        phone: "9876543210",
        role: "Admin",

        // Sensitive fields must not be returned.
        password: "must-not-be-returned",
        passwordHash: "must-not-be-returned",
        tokenVersion: 8,
        is_verified: 1,
      },
    });

    const res = createResponse();

    try {
      const error = await invoke(
        authController.login,
        {
          body: {
            identifier: "admin@example.com",
            password: "test-password",
          },
        },
        res
      );

      assert.equal(error, null);
      assert.equal(res.statusCode, 200);
      assert.equal(res.cookies.length, 1);

      const cookie = res.cookies[0];

      assert.equal(cookie.name, "vv_auth_token");
      assert.equal(cookie.value, token);

      assert.equal(cookie.options.httpOnly, true);
      assert.equal(cookie.options.secure, true);
      assert.equal(cookie.options.sameSite, "lax");
      assert.equal(cookie.options.path, "/api");

      assert.ok(cookie.options.maxAge > 0);

      assert.ok(
        cookie.options.maxAge <= 60 * 60 * 1000
      );

      assert.equal(
        res.headers["cache-control"],
        "no-store, no-cache, must-revalidate, private"
      );

      assert.equal(
        res.headers.pragma,
        "no-cache"
      );

      assert.equal(
        res.headers.expires,
        "0"
      );

      assert.deepEqual(res.body.data.user, {
        userId: 41,
        userName: "Admin User",
        email: "admin@example.com",
        phone: "9876543210",
        role: "Admin",
      });

      const responseJson = JSON.stringify(res.body);

      assert.equal(responseJson.includes(token), false);
      assert.equal(
        responseJson.includes("must-not-be-returned"),
        false
      );
      assert.equal(
        responseJson.includes("passwordHash"),
        false
      );
      assert.equal(
        responseJson.includes("tokenVersion"),
        false
      );
      assert.equal(
        responseJson.includes("is_verified"),
        false
      );
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
    }
  }
);

// ======================================================
// TEST 2: DEVELOPMENT COOKIE CONFIGURATION
// ======================================================

test(
  "login keeps HttpOnly, SameSite and API path attributes outside production",
  async () => {
    const previousNodeEnv = process.env.NODE_ENV;

    process.env.NODE_ENV = "test";

    const token = makeToken();

    service.loginUser = async () => ({
      token,

      user: {
        userId: 41,
        userName: "Admin User",
        email: "admin@example.com",
        phone: null,
        role: "Admin",
      },
    });

    const res = createResponse();

    try {
      const error = await invoke(
        authController.login,
        { body: {} },
        res
      );

      assert.equal(error, null);

      assert.equal(
        res.cookies[0].options.httpOnly,
        true
      );

      assert.equal(
        res.cookies[0].options.secure,
        false
      );

      assert.equal(
        res.cookies[0].options.sameSite,
        "lax"
      );

      assert.equal(
        res.cookies[0].options.path,
        "/api"
      );
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
    }
  }
);

// ======================================================
// TEST 3: INVALID LOGIN SERVICE RESULT
// ======================================================

test(
  "login forwards an invalid authentication-service result without setting a cookie",
  async () => {
    service.loginUser = async () => ({
      user: {
        userId: 41,
        role: "Admin",
      },
    });

    const res = createResponse();

    const error = await invoke(
      authController.login,
      { body: {} },
      res
    );

    assert.ok(error);
    assert.equal(error.statusCode, 500);
    assert.equal(res.cookies.length, 0);
    assert.equal(res.statusCode, null);
  }
);

// ======================================================
// TEST 4: LOGOUT COOKIE CLEARING AND TOKEN REVOCATION
// ======================================================

test(
  "logout clears the cookie with matching production attributes and revokes account tokens",
  async () => {
    const previousNodeEnv = process.env.NODE_ENV;

    process.env.NODE_ENV = "production";

    const revokedUserIds = [];

    service.revokeUserTokens = async (userId) => {
      revokedUserIds.push(userId);

      return {
        message: "Logout successful",
      };
    };

    const res = createResponse();

    try {
      const error = await invoke(
        authController.logout,
        {
          user: {
            userId: 41,
            role: "Admin",
          },
        },
        res
      );

      assert.equal(error, null);
      assert.equal(res.statusCode, 200);

      assert.deepEqual(
        revokedUserIds,
        [41]
      );

      assert.deepEqual(
        res.clearedCookies,
        [
          {
            name: "vv_auth_token",
            options: {
              httpOnly: true,
              secure: true,
              sameSite: "lax",
              path: "/api",
            },
          },
        ]
      );
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
    }
  }
);

// ======================================================
// TEST 5: COOKIE CLEARING WHEN REVOCATION FAILS
// ======================================================

test(
  "logout still clears the browser cookie when server-side revocation fails",
  async () => {
    service.revokeUserTokens = async () => {
      throw new Error("simulated database failure");
    };

    const res = createResponse();

    const error = await invoke(
      authController.logout,
      {
        user: {
          userId: 41,
          role: "Admin",
        },
      },
      res
    );

    assert.match(
      error.message,
      /simulated database failure/
    );

    assert.equal(
      res.clearedCookies.length,
      1
    );

    assert.equal(
      res.clearedCookies[0].name,
      "vv_auth_token"
    );
  }
);
