"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const BACKEND = path.resolve(__dirname, "..");
process.env.CLIENT_URL = "http://localhost:8080";
process.env.NODE_ENV = "test";

function mockModule(relativePath, exports) {
  const filename = path.resolve(BACKEND, relativePath);
  require.cache[filename] = {
    id: filename,
    filename,
    loaded: true,
    exports,
  };
}

mockModule("src/config/db.js", {
  async query() { return [[{ database_connection: 1 }], []]; },
  async execute() { return [[], []]; },
});

mockModule("src/utils/logger.js", {
  info() {},
  warn() {},
  error() {},
});

const app = require("../src/app");
let server;
let baseUrl;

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

test("global API limiter permits 200 requests and returns HTTP 429 on request 201", async () => {
  const pathName = "/api";

  for (let index = 1; index <= 200; index += 1) {
    const response = await fetch(`${baseUrl}${pathName}`);
    assert.equal(response.status, 200, `request ${index} should pass the global limiter and reach the public API root`);
  }

  const blocked = await fetch(`${baseUrl}${pathName}`);
  assert.equal(blocked.status, 429);

  const body = await blocked.json();
  assert.equal(body.success, false);
  assert.equal(body.message, "Too many requests. Please try again later.");
});
