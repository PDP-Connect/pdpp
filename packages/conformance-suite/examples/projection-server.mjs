// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { once } from "node:events";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import config from "./projection-target.json" with { type: "json" };

const [grant] = config.grants.preprovisioned;
const query = "/v1/streams/notes/records";
const seededNote = { id: "note-1", title: "A synthetic note" };

export async function startProjectionTarget({ projectFields, port = 0 }) {
  const server = createServer((request, response) => {
    if (
      request.method !== "GET" ||
      request.url !== query ||
      request.headers.authorization !== `Bearer ${grant.accessToken}`
    ) {
      response.writeHead(404).end();
      return;
    }
    const data = projectFields(seededNote, grant.rawGrant.streams[0].fields);
    response.writeHead(200, { "Content-Type": "application/json", "PDPP-Version": "0.1" });
    response.end(
      JSON.stringify({
        object: "list",
        url: query,
        has_more: false,
        data: [{ object: "record", id: seededNote.id, instance_id: "exercise-instance", stream: "notes", data }],
      })
    );
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
}

export function projectApprovedFields(record, fields) {
  return Object.fromEntries(Object.entries(record).filter(([field]) => fields.includes(field)));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  // Change the projection here after inspecting the failing case.
  const projectFields = (record) => record;
  const server = await startProjectionTarget({ projectFields, port: Number(new URL(config.baseUrl).port) });
  console.log(`Synthetic Resource Server listening at ${config.baseUrl}. Press Ctrl+C to stop it.`);
  process.once("SIGINT", () => server.close());
  process.once("SIGTERM", () => server.close());
}
