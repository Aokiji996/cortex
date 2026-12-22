"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { once } = require("node:events");
const { mkdtemp, rm } = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const port = 18940;
const preload = path.join(__dirname, "loopback.cjs");
process.env.CORTEX_MCP_PORT = String(port);
require(preload);

function request(options) {
  return new Promise((resolve, reject) => {
    const req = http.get({ ...options, agent: false }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode));
    });
    req.on("error", reject);
  });
}

async function listen(server, address) {
  const ready = once(server, "listening");
  server.listen(address);
  await ready;
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

test("binds a hostless service listener and filters Host and Origin before dispatch", async () => {
  let dispatched = 0;
  const server = http.createServer((_req, res) => {
    dispatched++;
    res.end("MCP");
  });
  const get = (headers) => request({ host: "127.0.0.1", port, headers });

  await listen(server, port);
  try {
    assert.deepEqual(server.address(), { address: "127.0.0.1", family: "IPv4", port });
    assert.equal(await get(), 200);
    assert.equal(await get({ Host: `localhost:${port}`, Origin: `http://localhost:${port}` }), 200);
    assert.equal(await get({ Host: `foreign.invalid:${port}` }), 421);
    assert.equal(await get({ Host: "127.0.0.1:18941" }), 421);
    assert.equal(await get({ Origin: "https://foreign.invalid" }), 403);
    assert.equal(await get({ Origin: `http://localhost:${port}` }), 403);
    assert.equal(await get({ Origin: "" }), 403);
    assert.equal(dispatched, 2);
  } finally {
    await close(server);
  }
});

test("passes IPC path and path options through to Node without HTTP filtering", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cortex-mcp-"));
  const socketPath = process.platform === "win32" ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, "browser.sock");
  const server = http.createServer((_req, res) => res.end("local pipe"));
  try {
    for (const address of [socketPath, { path: socketPath }]) {
      await listen(server, address);
      try {
        assert.equal(server.address(), socketPath);
        assert.equal(await request({
          socketPath, headers: { Host: "pipe", Origin: "https://foreign.invalid" },
        }), 200);
      } finally {
        await close(server);
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("assigns port zero on loopback and guards the assigned Host on auxiliary HTTP listeners", async () => {
  const server = http.createServer((_req, res) => res.end("local auxiliary server"));
  await listen(server, { port: 0 });
  try {
    const address = server.address();
    assert.equal(address.address, "127.0.0.1");
    assert.notEqual(address.port, 0);
    const get = (headers) => request({ host: address.address, port: address.port, headers });
    assert.equal(await get(), 200);
    assert.equal(await get({ Host: `localhost:${address.port}`, Origin: "https://page.invalid" }), 200);
    assert.equal(await get({ Host: `localhost:${address.port}`, Origin: "null" }), 200);
    assert.equal(await get({ Host: `foreign.invalid:${address.port}` }), 421);
    assert.equal(await get({ Host: `127.0.0.1:${port}` }), 421);
  } finally {
    await close(server);
  }
});

test("exits with a diagnostic on another named TCP port or a non-loopback host", () => {
  for (const [args, message] of [
    ["18941", /refusing to listen on 18941; expected port 18940 or 0/],
    ["{ port: '18941' }", /refusing to listen on 18941; expected port 18940 or 0/],
    ["18940, '0.0.0.0'", /refusing to listen on 0\.0\.0\.0; expected 127\.0\.0\.1/],
    ["{ port: 0, host: '::' }", /refusing to listen on ::; expected 127\.0\.0\.1/],
  ]) {
    const result = spawnSync(process.execPath, [
      "--require", preload, "-e", `require("node:http").createServer().listen(${args})`,
    ], { encoding: "utf8", timeout: 5000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
});
