"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");
const path = require("node:path");

const BACKEND = path.resolve(__dirname, "..");
const JWT_SECRET = "phase5b-rate-limit-route-test-secret-at-least-32-bytes";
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

const fakeDb = {
  async execute(_sql, params = []) {
    const row = accounts.get(Number(params[0]));
    return [row ? [row] : [], []];
  },
};

mockModule("src/config/db.js", fakeDb);
mockModule("src/controllers/auth.controller.js", controllerProxy("auth"));
mockModule("src/controllers/admin.controller.js", controllerProxy("admin"));
mockModule("src/controllers/adminFamilyLink.controller.js", controllerProxy("adminFamilyLink"));
mockModule("src/controllers/contactInbox.controller.js", controllerProxy("contactInbox"));
mockModule("src/controllers/user.controller.js", controllerProxy("user"));
mockModule("src/controllers/contact.controller.js", controllerProxy("contact"));
mockModule("src/validators/auth.validator.js", validatorProxy);
mockModule("src/validators/admin.validator.js", validatorProxy);
mockModule("src/validators/contactInbox.validator.js", validatorProxy);
mockModule("src/validators/user.validator.js", validatorProxy);
mockModule("src/validators/contact.validator.js", validatorProxy);

const authRoutes = require("../src/routes/auth.routes");
const adminRoutes = require("../src/routes/admin.routes");
const userRoutes = require("../src/routes/user.routes");
const contactRoutes = require("../src/routes/contact.routes");

const app = express();
app.use(express.json());
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/users", userRoutes);
app.use("/api/contact", contactRoutes);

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

function post(pathname, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${baseUrl}${pathname}`, {
    method: "POST",
    headers,
    body: "{}",
  });
}

async function verifyLimit({ pathname, method = "POST", limit, message, token }) {
  for (let index = 1; index <= limit; index += 1) {
    const response = method === "PATCH"
      ? await fetch(`${baseUrl}${pathname}`, {
          method,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: "{}",
        })
      : await post(pathname, token);

    assert.notEqual(
      response.status,
      429,
      `${pathname} was blocked before configured attempt ${limit}`
    );
  }

  const blocked = method === "PATCH"
    ? await fetch(`${baseUrl}${pathname}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: "{}",
      })
    : await post(pathname, token);

  assert.equal(blocked.status, 429, `${pathname} should block attempt ${limit + 1}`);
  const body = await blocked.json();
  assert.equal(body.success, false);
  assert.equal(body.message, message);
  assert.ok(
    blocked.headers.get("ratelimit") || blocked.headers.get("ratelimit-policy"),
    `${pathname} should return standard rate-limit headers`
  );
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

test("registration is limited to 5 requests per IP per hour", async () => {
  await verifyLimit({
    pathname: "/api/auth/register",
    limit: 5,
    message: "Too many registration attempts. Please try again later.",
  });
});

test("signup OTP verification is limited to 10 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/auth/verify-otp",
    limit: 10,
    message: "Too many OTP verification attempts. Please try again later.",
  });
});

test("signup OTP resend is limited to 3 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/auth/resend-otp",
    limit: 3,
    message: "Too many OTP resend requests. Please try again later.",
  });
});

test("User/Admin shared login is limited to 10 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/auth/login",
    limit: 10,
    message: "Too many login attempts. Please try again later.",
  });
});

test("forgot-password requests are limited to 5 per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/auth/forgot-password",
    limit: 5,
    message: "Too many password reset requests. Please try again later.",
  });
});

test("password-reset OTP verification is limited to 10 per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/auth/verify-reset-otp",
    limit: 10,
    message: "Too many password reset OTP attempts. Please try again later.",
  });
});

test("password-reset submission is limited to 5 per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/auth/reset-password",
    limit: 5,
    message: "Too many password reset attempts. Please try again later.",
  });
});

test("legacy Admin login is public but limited to 10 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/admin/login",
    limit: 10,
    message: "Too many Admin login attempts. Please try again later.",
  });
});

test("Admin creation is limited to 3 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/admin/create",
    limit: 3,
    message: "Too many Admin creation requests. Please try again later.",
    token: adminToken,
  });
});

test("Admin email-change request is limited to 3 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/admin/email-change/request",
    limit: 3,
    message: "Too many email change requests. Please try again later.",
    token: adminToken,
  });
});

test("Admin email-change OTP resend is limited to 3 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/admin/email-change/resend",
    limit: 3,
    message: "Too many OTP resend requests. Please try again later.",
    token: adminToken,
  });
});

test("Admin email-change OTP verification is limited to 5 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/admin/email-change/verify",
    limit: 5,
    message: "Too many OTP verification attempts. Please try again later.",
    token: adminToken,
  });
});

test("Admin password change is limited to 5 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/admin/change-password",
    method: "PATCH",
    limit: 5,
    message: "Too many password change attempts. Please try again later.",
    token: adminToken,
  });
});

test("User password change is limited to 5 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/users/change-password",
    method: "PATCH",
    limit: 5,
    message: "Too many password change attempts. Please try again after 15 minutes.",
    token: userToken,
  });
});

test("public contact submission is limited to 5 requests per IP per 15 minutes", async () => {
  await verifyLimit({
    pathname: "/api/contact",
    limit: 5,
    message: "Too many contact submissions. Please try again later.",
  });
});
