
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const SECRET = "phase5b-jwt-validation-test-secret-32-bytes-minimum";
const middlewarePath = require.resolve("../src/middleware/auth.middleware");
const dbPath = require.resolve("../src/config/db");

let dbRows;
let dbCalls;

const fakeDb = {
  async execute(sql, params) {
    dbCalls.push({ sql: String(sql), params });
    return [[...dbRows], []];
  },
};

const previousDbCache = require.cache[dbPath];

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: fakeDb,
};

delete require.cache[middlewarePath];

const authenticate = require(middlewarePath);

if (previousDbCache) {
  require.cache[dbPath] = previousDbCache;
} else {
  delete require.cache[dbPath];
}

function makeClaims(overrides = {}) {
  return {
    userId: 7,
    role: "Admin",
    tokenVersion: 3,
    ...overrides,
  };
}

function signToken(
  claims = makeClaims(),
  secret = SECRET,
  options = {}
) {
  return jwt.sign(claims, secret, {
    algorithm: "HS256",
    expiresIn: "1h",
    ...options,
  });
}

function createResponse() {
  return {
    statusCode: null,
    body: null,
    clearedCookie: null,

    clearCookie(name, options) {
      this.clearedCookie = { name, options };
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

async function invokeAuthenticate(
  token,
  source = "cookie",
  options = {}
) {
  dbCalls = [];

  dbRows = options.dbRows === undefined
    ? [{
        user_id: 7,
        role: "Admin",
        token_version: 3,
        is_verified: 1,
      }]
    : options.dbRows;

  const req = { headers: {} };

  if (source === "cookie") {
    req.headers.cookie =
      `vv_auth_token=${encodeURIComponent(token)}`;
  } else if (source === "bearer") {
    req.headers.authorization = `Bearer ${token}`;
  }

  const res = createResponse();

  let nextCalled = false;
  let nextError = null;

  const previousNodeEnv = process.env.NODE_ENV;

  if (options.nodeEnv === undefined) {
    delete process.env.NODE_ENV;
  } else {
    process.env.NODE_ENV = options.nodeEnv;
  }

  const previousSecret = process.env.JWT_SECRET;

  if (options.secret === undefined) {
    process.env.JWT_SECRET = SECRET;
  } else {
    process.env.JWT_SECRET = options.secret;
  }

  try {
    authenticate(req, res, (error) => {
      nextCalled = true;
      nextError = error || null;
    });

    // auth.middleware is wrapped by asyncHandler, which forwards
    // its eventual result through next rather than returning its Promise.
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = previousNodeEnv;
    }

    if (previousSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousSecret;
    }
  }

  return {
    req,
    res,
    nextCalled,
    nextError,
    dbCalls,
  };
}

// ======================================================
// VALID JWT AND AUTHENTICATION COMPATIBILITY
// ======================================================

test(
  "real JWT validation accepts a correctly signed cookie token and attaches database role",
  async () => {
    const token = signToken();
    const result = await invokeAuthenticate(token);

    assert.equal(result.nextCalled, true);
    assert.equal(result.nextError, null);

    assert.deepEqual(result.req.user, {
      userId: 7,
      role: "Admin",
    });

    assert.equal(result.res.statusCode, null);
    assert.equal(result.res.clearedCookie, null);
    assert.equal(result.dbCalls.length, 1);
  }
);

test(
  "real JWT validation retains Bearer-token compatibility",
  async () => {
    const token = signToken();
    const result = await invokeAuthenticate(token, "bearer");

    assert.equal(result.nextCalled, true);

    assert.deepEqual(result.req.user, {
      userId: 7,
      role: "Admin",
    });
  }
);

// ======================================================
// JWT SIGNATURE, ALGORITHM AND TIME VALIDATION
// ======================================================

test(
  "rejects an expired JWT before querying the account database",
  async () => {
    const token = signToken(
      makeClaims(),
      SECRET,
      { expiresIn: -60 }
    );

    const result = await invokeAuthenticate(token);

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.nextCalled, false);
    assert.equal(result.dbCalls.length, 0);
  }
);

test(
  "rejects a JWT signed with the wrong secret",
  async () => {
    const token = signToken(
      makeClaims(),
      "different-secret-with-enough-bytes-for-hmac"
    );

    const result = await invokeAuthenticate(token);

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.dbCalls.length, 0);
  }
);

test(
  "rejects a JWT signed with an algorithm other than HS256",
  async () => {
    const token = jwt.sign(
      makeClaims(),
      SECRET,
      {
        algorithm: "HS384",
        expiresIn: "1h",
      }
    );

    const result = await invokeAuthenticate(token);

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.dbCalls.length, 0);
  }
);

test(
  "rejects a JWT without an expiration claim",
  async () => {
    const token = jwt.sign(
      makeClaims(),
      SECRET,
      { algorithm: "HS256" }
    );

    const result = await invokeAuthenticate(token);

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.dbCalls.length, 0);
  }
);

test(
  "rejects a JWT with a future not-before claim",
  async () => {
    const token = jwt.sign(
      makeClaims(),
      SECRET,
      {
        algorithm: "HS256",
        expiresIn: "1h",
        notBefore: "1h",
      }
    );

    const result = await invokeAuthenticate(token);

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.dbCalls.length, 0);
  }
);

// ======================================================
// JWT PAYLOAD VALIDATION
// ======================================================

test(
  "rejects a JWT with a missing userId claim",
  async () => {
    const { userId, ...claims } = makeClaims();
    const result = await invokeAuthenticate(signToken(claims));

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.dbCalls.length, 0);
  }
);

test(
  "rejects a JWT with a non-positive or unsafe userId",
  async (t) => {
    for (const userId of [
      0,
      -1,
      Number.MAX_SAFE_INTEGER + 1,
      "not-a-number",
    ]) {
      await t.test(
        `userId=${String(userId)}`,
        async () => {
          const result = await invokeAuthenticate(
            signToken(makeClaims({ userId }))
          );

          assert.equal(result.res.statusCode, 401);
          assert.equal(result.dbCalls.length, 0);
        }
      );
    }
  }
);

test(
  "rejects a JWT without a tokenVersion claim",
  async () => {
    const { tokenVersion, ...claims } = makeClaims();
    const result = await invokeAuthenticate(signToken(claims));

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.dbCalls.length, 0);
  }
);

test(
  "rejects a negative or non-integer tokenVersion",
  async (t) => {
    for (const tokenVersion of [-1, 1.5, "3"]) {
      await t.test(
        `tokenVersion=${String(tokenVersion)}`,
        async () => {
          const result = await invokeAuthenticate(
            signToken(makeClaims({ tokenVersion }))
          );

          assert.equal(result.res.statusCode, 401);
          assert.equal(result.dbCalls.length, 0);
        }
      );
    }
  }
);

test(
  "rejects an unsupported role claim",
  async () => {
    const result = await invokeAuthenticate(
      signToken(makeClaims({ role: "SuperAdmin" }))
    );

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.dbCalls.length, 0);
  }
);

// ======================================================
// CURRENT DATABASE ACCOUNT VALIDATION
// ======================================================

test(
  "rejects a token when the account no longer exists",
  async () => {
    const result = await invokeAuthenticate(
      signToken(),
      "cookie",
      { dbRows: [] }
    );

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.dbCalls.length, 1);
    assert.equal(
      result.res.clearedCookie.name,
      "vv_auth_token"
    );
  }
);

test(
  "rejects a token when the account is unverified",
  async () => {
    const result = await invokeAuthenticate(
      signToken(),
      "cookie",
      {
        dbRows: [{
          user_id: 7,
          role: "Admin",
          token_version: 3,
          is_verified: 0,
        }],
      }
    );

    assert.equal(result.res.statusCode, 401);
    assert.equal(
      result.res.clearedCookie.name,
      "vv_auth_token"
    );
  }
);

test(
  "rejects a token when the database role differs from the JWT role",
  async () => {
    const result = await invokeAuthenticate(
      signToken(),
      "cookie",
      {
        dbRows: [{
          user_id: 7,
          role: "User",
          token_version: 3,
          is_verified: 1,
        }],
      }
    );

    assert.equal(result.res.statusCode, 401);
    assert.equal(
      result.res.clearedCookie.name,
      "vv_auth_token"
    );
  }
);

test(
  "rejects a token when the database token_version differs",
  async () => {
    const result = await invokeAuthenticate(
      signToken(),
      "cookie",
      {
        dbRows: [{
          user_id: 7,
          role: "Admin",
          token_version: 4,
          is_verified: 1,
        }],
      }
    );

    assert.equal(result.res.statusCode, 401);
    assert.equal(
      result.res.clearedCookie.name,
      "vv_auth_token"
    );
  }
);

// ======================================================
// MALFORMED AND OVERSIZED TOKENS
// ======================================================

test(
  "rejects an oversized token without querying the database",
  async () => {
    const result = await invokeAuthenticate("a".repeat(8193));

    assert.equal(result.res.statusCode, 401);
    assert.equal(result.dbCalls.length, 0);
  }
);

test(
  "rejects a malformed encoded auth cookie without querying the database",
  async () => {
    dbRows = [{
      user_id: 7,
      role: "Admin",
      token_version: 3,
      is_verified: 1,
    }];

    dbCalls = [];

    const req = {
      headers: {
        cookie: "vv_auth_token=%E0%A4%A",
      },
    };

    const res = createResponse();
    let nextCalled = false;

    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = SECRET;

    try {
      authenticate(req, res, () => {
        nextCalled = true;
      });

      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      if (previousSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = previousSecret;
      }
    }

    assert.equal(res.statusCode, 401);
    assert.equal(nextCalled, false);
    assert.equal(dbCalls.length, 0);
  }
);

// ======================================================
// COOKIE CLEARING AND SERVER CONFIGURATION
// ======================================================

test(
  "clears invalid cookies with matching production security attributes",
  async () => {
    const result = await invokeAuthenticate(
      "invalid-token",
      "cookie",
      { nodeEnv: "production" }
    );

    assert.equal(result.res.statusCode, 401);

    assert.deepEqual(result.res.clearedCookie, {
      name: "vv_auth_token",
      options: {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/api",
      },
    });
  }
);

test(
  "reports a missing JWT_SECRET as a server configuration error",
  async () => {
    const result = await invokeAuthenticate(
      signToken(),
      "cookie",
      { secret: "" }
    );

    assert.equal(result.nextCalled, true);
    assert.equal(result.nextError.statusCode, 500);

    assert.match(
      result.nextError.message,
      /JWT_SECRET/
    );

    assert.equal(result.res.statusCode, null);
    assert.equal(result.dbCalls.length, 0);
  }
);
