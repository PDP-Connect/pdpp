// A version 3 throwaway product for the run command's tests: answers /health on PORT with a Date header the launcher's
// `clock` verb can move, writes one operator event line when asked to stop, and, with IGNORE_TERM=1, ignores SIGTERM so
// only SIGKILL ends it. It runs in its state folder.
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";

const port = Number(process.env.PORT);
// The clock the launcher's `clock` verb moves: seconds added to the real time, read from the state folder per request.
const offset = () => {
  try {
    return Number(readFileSync("clock-offset", "utf8").trim()) || 0;
  } catch {
    return 0;
  }
};
const server = createServer((request, response) => {
  if (request.method === "POST" && request.url === "/owner/token" && process.env.FIXTURE_OWNER_CREDENTIAL) {
    const current = request.headers.authorization === `Bearer ${process.env.FIXTURE_OWNER_CREDENTIAL}`;
    response.writeHead(current ? 200 : 401, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: current }));
    return;
  }
  response.sendDate = false;
  response.writeHead(request.url === "/health" ? 200 : 404, { "content-type": "application/json", date: new Date(Date.now() + offset() * 1000).toUTCString() });
  response.end(JSON.stringify({ ok: true }));
}).listen(port, "127.0.0.1", () => console.log(`listening ${port}`));
process.on("SIGTERM", () => {
  if (process.env.IGNORE_TERM === "1") {
    return;
  }
  if (process.env.PDPP_OPERATOR_EVENTS) {
    appendFileSync(process.env.PDPP_OPERATOR_EVENTS, `${JSON.stringify({ time: new Date().toISOString(), kind: "stopping", request_id: "0".repeat(32) })}\n`);
  }
  server.close(() => process.exit(0));
});
