// A version 3 throwaway product for the run command's tests: answers /health on PORT, writes one operator event line when
// asked to stop, and, with IGNORE_TERM=1, ignores SIGTERM so only SIGKILL ends it.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const port = Number(process.env.PORT);
const server = createServer((request, response) => {
  response.writeHead(request.url === "/health" ? 200 : 404, { "content-type": "application/json" });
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
