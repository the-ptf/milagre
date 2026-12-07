// `opencode serve --stdio` for opencode-server.test.cjs: the same readiness line, Basic auth, info, error shape and event stream.
const http = require("node:http");

const expected = `Basic ${Buffer.from(`opencode:${process.env.OPENCODE_PASSWORD}`, "utf8").toString("base64")}`;
const streams = new Set();

const server = http.createServer((request, response) => {
  if (request.headers.authorization !== expected) {
    response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ _tag: "Unauthorized", message: "Unauthorized" }));
    return;
  }
  if (request.url === "/api/info") {
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: "2.4.3", env: process.env.OPENCODE_CLIENT }));
    return;
  }
  if (request.url === "/api/event") {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(`data: ${JSON.stringify({ type: "server.connected", data: {} })}\n\n`);
    streams.add(response);
    request.on("close", () => streams.delete(response));
    return;
  }
  if (request.url === "/api/emit" && request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      for (const stream of streams) stream.write(`data: ${body}\n\n`);
      response.writeHead(204).end();
    });
    return;
  }
  if (request.url === "/api/drop") {
    for (const stream of streams) stream.destroy();
    response.writeHead(204).end();
    return;
  }
  response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ _tag: "NotFound", message: `No route ${request.url}` }));
});

server.listen(0, "127.0.0.1", () => {
  process.stdout.write(`${JSON.stringify({ url: `http://127.0.0.1:${server.address().port}` })}\n`);
});

process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
