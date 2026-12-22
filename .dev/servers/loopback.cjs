// Loaded before either MCP server on Node opens its HTTP listener: it keeps the server on this
// machine, and refuses what a page of another site would send.
"use strict";

const { writeSync } = require("node:fs");
const { Server: HTTPServer, STATUS_CODES } = require("node:http");
const { Server: TCPServer } = require("node:net");

const loopback = "127.0.0.1";
const port = Number(process.env.CORTEX_MCP_PORT);

function stop(message) {
  writeSync(2, `cortex-mcp loopback: ${message}\n`);
  process.exit(1);
}

if (!Number.isInteger(port) || port < 1 || port > 65535)
  stop("CORTEX_MCP_PORT must name the service's TCP port");

const listen = TCPServer.prototype.listen;
TCPServer.prototype.listen = function (...args) {
  const [address, host] = args;
  let options;
  if (address && typeof address === "object") {
    // Node uses existing handles and descriptors before considering options.port.
    if (address._handle || address.handle || (typeof address.fd === "number" && address.fd >= 0) ||
        !("port" in address))
      return listen.apply(this, args);
    options = { ...address, port: address.port ?? 0 };
    args[0] = options;
  } else if (typeof address === "function") {
    options = { port: 0 };
    args.unshift(options);
  } else if (address == null || typeof address === "number" ||
             (typeof address === "string" && Number(address) >= 0)) {
    // Node treats numeric strings as ports and other strings as IPC paths.
    options = { port: address ?? 0, host: typeof host === "string" ? host : undefined };
    args[0] = options;
  } else {
    return listen.apply(this, args);
  }
  const requestedPort = Number(options.port);
  if (requestedPort !== port && requestedPort !== 0)
    stop(`refusing to listen on ${options.port}; expected port ${port} or 0`);
  if (options.host && options.host !== loopback)
    stop(`refusing to listen on ${options.host}; expected ${loopback}`);
  options.host = loopback;
  return listen.apply(this, args);
};

const emit = HTTPServer.prototype.emit;
HTTPServer.prototype.emit = function (event, ...args) {
  if (event === "request" || event === "checkContinue" || event === "checkExpectation" ||
      event === "upgrade" || event === "connect") {
    const [request, response] = args;
    const localPort = request.socket.localPort;
    if (localPort === undefined)
      return emit.call(this, event, ...args);
    const hosts = request.headersDistinct.host ?? [];
    const origins = request.headersDistinct.origin ?? [];
    let status;
    if (hosts.length !== 1 || (hosts[0] !== `${loopback}:${localPort}` && hosts[0] !== `localhost:${localPort}`))
      status = 421;
    // Auxiliary servers own their Origin policy. Playwright's WebKit dialog bridge,
    // for example, makes a cross-origin POST from inside the page.
    else if (localPort === port && origins.length && (origins.length !== 1 || origins[0] !== `http://${hosts[0]}`))
      status = 403;
    if (status) {
      if (event === "upgrade" || event === "connect") {
        response.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      } else {
        response.writeHead(status, { Connection: "close" });
        response.end();
      }
      return true;
    }
  }
  return emit.call(this, event, ...args);
};
