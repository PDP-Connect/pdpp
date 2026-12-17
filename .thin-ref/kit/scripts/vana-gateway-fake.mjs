// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The one Gateway answer Vana Account asks for: which Personal Server an owner has. Account's /pdpp/authorize page
// and its consent routes send `GET <gateway>/v1/servers?owner=<wallet address>` and read `active[].serverUrl`.
// This fake lists the server under test for any owner, and nothing else. It is not Account and not a Gateway: the
// run needs one answer, and a real Gateway would need a registered server and a network.
//
// A case that runs on a disposable server fronted by this Account adds that server's origin, one per line, to the
// optional origins file; the fake lists every origin in the file next to the server under test. The file is read on
// each request, so a server added or removed while the run goes on shows at once.
//
// A line `only <origin>` lists that origin alone while it stays in the file. Account's own page shows the owner a review on
// the one server it picks from the list, so a case that needs that page to show a disposable server's review lists the
// disposable server alone for as long as the case runs.
//
//   node vana-gateway-fake.mjs <port> <server origin> [origins file]

import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const [, , portArg, serverUrl, originsFile] = process.argv;
const port = Number(portArg);
if (!Number.isInteger(port) || port <= 0 || !serverUrl) {
  process.stderr.write("usage: vana-gateway-fake.mjs <port> <server origin>\n");
  process.exit(64);
}
const addedAt = new Date().toISOString();

function listedOrigins() {
  let more = [];
  if (originsFile) {
    try {
      more = readFileSync(originsFile, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
    } catch {
      // No file yet: only the server under test is listed.
    }
  }
  const alone = more.filter((line) => line.startsWith("only ")).map((line) => line.slice("only ".length).trim());
  return alone.length > 0 ? [...new Set(alone)] : [...new Set([serverUrl, ...more])];
}

createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://gateway.invalid");
  if (request.method === "GET" && url.pathname === "/v1/servers") {
    const ownerAddress = url.searchParams.get("owner") ?? "";
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ active: listedOrigins().map((origin) => ({ ownerAddress, serverUrl: origin, addedAt })) }));
    return;
  }
  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "not_found" }));
}).listen(port, "127.0.0.1");
