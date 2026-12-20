// A throwaway product for the run command's tests: answers /health on PORT and nothing else, and logs one line.
import { createServer } from "node:http";

const port = Number(process.env.PORT);
createServer((request, response) => {
  response.writeHead(request.url === "/health" ? 200 : 404, { "content-type": "application/json" });
  response.end(JSON.stringify({ ok: true }));
}).listen(port, "127.0.0.1", () => console.log(`listening ${port}`));
