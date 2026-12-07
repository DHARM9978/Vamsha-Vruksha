
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const rateLimit = require("express-rate-limit");
const { once } = require("node:events");

test("authentication rate limiter", async (t) => {
  const app = express();

  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 3,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      success: false,
      message: "Too many login attempts. Please try again later.",
    },
  });

  app.post("/login", limiter, (req, res) => {
    res.status(200).json({
      success: true,
      message: "Request accepted",
    });
  });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");

  t.after(() => {
    server.close();
  });

  const address = server.address();
  const url = `http://127.0.0.1:${address.port}/login`;

  // First three requests should be accepted.
  for (let i = 1; i <= 3; i++) {
    const response = await fetch(url, { method: "POST" });

    assert.equal(response.status, 200);
  }

  // Fourth request should be rate-limited.
  const blockedResponse = await fetch(url, {
    method: "POST",
  });

  assert.equal(blockedResponse.status, 429);

  const body = await blockedResponse.json();

  assert.equal(body.success, false);
  assert.equal(
    body.message,
    "Too many login attempts. Please try again later."
  );
});
