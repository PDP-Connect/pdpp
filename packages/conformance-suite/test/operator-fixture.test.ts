// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The disposable producer fixture the suite builds from a kit's routes (`recordOperatorFixture`): a fresh connection of the
// operator source per call, an owner credential minted for it alone, a write through the kit's `ingest` route, and the
// producer's decision read from where the kit says it is.
//
// Protected risk: the append-only and mutable record rules (4.2-1a, 4.2-1b, 4.4-5, 4.4-6, 4.4-7, 4.6-6) stay "not run, bind
// seed" for a kit-described product; or a re-delivery that changed data is reported as a harmless duplicate, so the conflict
// rule passes without the product having reported one; or two cases share an instance and see each other's records.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { kitRecordOperatorFixture, ownerHandleOf, OPERATOR_SOURCE, producerDecision } from "../src/harness/seed/operator-fixture.ts";

const OWNER = "owner-token";
const RECEIPT = { outcome: "$.results[0].outcome", flag: "$.results[0].flag", accepted: "accepted", duplicate: "unchanged", conflict: "append_only_conflict" };

async function product() {
  // A restart makes the product stop honouring the credentials it issued before it: only the current generation is accepted.
  let generation = 0;
  const held = new Map<string, string>();
  const connections: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      const auth = request.headers.authorization ?? "";
      const url = decodeURIComponent(request.url ?? "");
      if (request.method === "PUT" && url.startsWith("/connections/") && auth === `Bearer ${OWNER}`) {
        connections.push(url.slice("/connections/".length));
        return void response.writeHead(201).end("{}");
      }
      if (url === "/owner-token" && auth === `Bearer ${OWNER}`) return void response.writeHead(200).end(JSON.stringify({ access_token: `scoped-${generation}-${JSON.parse(body).instance_id}` }));
      if (url.startsWith("/ingest/") && auth.startsWith(`Bearer scoped-${generation}-`)) {
        const sent = JSON.parse(body) as { instance: string; key: string; data: unknown }[];
        const [row] = sent;
        if (!row || typeof row.key !== "string" || row.key === "") return void response.writeHead(422).end("{}");
        const id = `${row.instance}/${url.split("/")[2]}/${row.key}`;
        const data = JSON.stringify(row.data);
        const previous = held.get(id);
        held.set(id, previous ?? data);
        const result = previous === undefined ? { outcome: "accepted" } : previous === data ? { outcome: "unchanged" } : { outcome: "unchanged", flag: "append_only_conflict" };
        return void response.writeHead(200).end(JSON.stringify({ results: [result] }));
      }
      response.writeHead(401).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, connections, restart: () => { generation += 1; }, close: () => { server.closeAllConnections(); return new Promise<void>((resolve) => server.close(() => resolve())); } };
}

const runFor = (origin: string, extra: Partial<KitRun["parameters"]> = {}): KitRun => ({
  bases: { as: origin, rs: origin },
  multiInstance: true,
  parameters: {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    identities: { owner: { credential: "${OWNER_TOKEN}" } },
    sourceAliases: { [OPERATOR_SOURCE.id]: "operator-alias" },
    passive: { instanceIdPrefix: "conn_" },
    producerReceipt: RECEIPT,
    routes: {
      instanceRegister: { method: "PUT", url: "{rs}/connections/{instanceId}", as: "owner", body: { source: "{sourceAlias}" } },
      ownerTokenMint: { method: "POST", url: "{rs}/owner-token", as: "owner", body: { instance_id: "{instanceId}" }, returns: { token: "$.access_token" } },
      ingest: { method: "POST", url: "{rs}/ingest/{stream}", as: "owner", body: { $each: "records", as: "record", body: { instance: "{instanceId}", key: "{record.key}", data: "{record.data}" } } },
    },
    ...extra,
  } as KitRun["parameters"],
  secrets: { OWNER_TOKEN: OWNER },
});

const SAMPLE = (label: string) => ({ stream: OPERATOR_SOURCE.streams.append_only, key: "original", emitted_at: "2026-01-03T00:00:00Z", data: { id: "original", label, event_at: "2026-01-02T00:00:00Z" } });

describe("recordOperatorFixture from a kit's routes", () => {
  it("opens a fresh instance per call, scoped to it, on the stream of the semantics asked for", async () => {
    const live = await product();
    try {
      const open = kitRecordOperatorFixture({ run: runFor(live.origin), session: async () => undefined });
      assert.ok(open);
      const [first, second] = [await open("append_only"), await open("mutable_state")];
      assert.equal(first?.stream, "operator_append");
      assert.equal(second?.stream, "operator_mutable");
      assert.notEqual(first?.instanceId, second?.instanceId);
      assert.match(first?.instanceId ?? "", /^conn_[0-9a-f-]{36}$/u);
      assert.equal(first?.ownerToken, `scoped-0-${first?.instanceId}`);
      assert.deepEqual(live.connections.sort(), [first?.instanceId, second?.instanceId].sort());
    } finally {
      await live.close();
    }
  });

  it("reports the producer's own decision: accepted, duplicate, conflict, rejected", async () => {
    const live = await product();
    try {
      const fixture = await kitRecordOperatorFixture({ run: runFor(live.origin), session: async () => undefined })?.("append_only");
      assert.ok(fixture);
      assert.equal(await fixture.write(SAMPLE("original")), "accepted");
      assert.equal(await fixture.write(SAMPLE("original")), "duplicate");
      assert.equal(await fixture.write(SAMPLE("different")), "conflict");
      assert.equal(await fixture.write({ ...SAMPLE("x"), key: "" }), "rejected");
    } finally {
      await live.close();
    }
  });

  it("is not offered unless the kit says where the producer's decision is", () => {
    const run = runFor("http://127.0.0.1:9");
    const { producerReceipt: _gone, ...rest } = run.parameters;
    assert.equal(kitRecordOperatorFixture({ run: { ...run, parameters: rest }, session: async () => undefined }), undefined);
    assert.equal(kitRecordOperatorFixture({ run: { ...run, parameters: { ...run.parameters, sourceAliases: {} } }, session: async () => undefined }), undefined);
  });
});

describe("a product that chooses a connection's id itself", () => {
  it("creates one connection per fixture, takes the id from the reply and scopes each owner read to it", async () => {
    let made = 0;
    const stored: string[] = [];
    const emptied: string[] = [];
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        response.setHeader("content-type", "application/json");
        if (request.headers.authorization !== `Bearer ${OWNER}`) return void response.writeHead(401).end("{}");
        if (request.url === "/connectors/operator-alias/connections") {
          made += 1;
          return void response.writeHead(201).end(JSON.stringify({ connection_id: `chosen-${made}` }));
        }
        if (body.includes("never-written")) emptied.push(request.url ?? "");
        else stored.push(request.url ?? "");
        const outcome = ["stored", "unchanged", "conflict"][stored.length - 1];
        response.writeHead(200).end(JSON.stringify({ outcomes: [outcome] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const base = runFor(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      const { ingest } = base.parameters.routes ?? {};
      assert.ok(ingest);
      const run = runFor(base.bases.rs as string, {
        producerReceipt: { outcome: "$.outcomes[0]", accepted: "stored", duplicate: "unchanged", conflict: "conflict" },
        routes: {
          instanceCreate: { method: "POST", url: "{as}/connectors/{sourceAlias}/connections", as: "owner", body: { name: "{instance}" }, returns: { connectionId: "$.connection_id" } },
          ingest: { ...ingest, url: "{rs}/ingest/{instanceId}/{stream}" },
        },
      });
      const open = kitRecordOperatorFixture({ run, session: async () => undefined });
      assert.ok(open);
      const [first, second] = [await open("append_only"), await open("mutable_state")];
      assert.equal(first?.instanceId, "chosen-1");
      assert.equal(second?.instanceId, "chosen-2");
      assert.equal(first?.ownerToken, OWNER);
      assert.equal(await first?.write(SAMPLE("original")), "accepted");
      assert.equal(await first?.write(SAMPLE("original")), "duplicate");
      assert.equal(await first?.write(SAMPLE("different")), "conflict");
      assert.deepEqual(new Set(stored), new Set(["/ingest/chosen-1/operator_append"]));
      // Each new connection is written to once with a delete of a key nothing wrote, before the suite reads it.
      assert.deepEqual(emptied, ["/ingest/chosen-1/operator_append", "/ingest/chosen-2/operator_mutable"]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("producerDecision", () => {
  it("never reads a refusal as stored, and reads a re-delivery as a duplicate unless the product flagged a conflict", () => {
    const receipt = { ...RECEIPT };
    assert.equal(producerDecision(receipt, { status: 500, json: { results: [{ outcome: "accepted" }] } }), "rejected");
    assert.equal(producerDecision(receipt, { status: 200, json: { results: [{ outcome: "something-else" }] } }), "rejected");
    assert.equal(producerDecision(receipt, { status: 200, json: { results: [{ outcome: "unchanged" }] } }), "duplicate");
    assert.equal(producerDecision(receipt, { status: 200, json: {} }), "rejected");
    const { flag: _flag, ...noFlag } = receipt;
    assert.equal(producerDecision({ ...noFlag, conflict: "unchanged" }, { status: 200, json: { results: [{ outcome: "unchanged" }] } }), "conflict");
  });
});

describe("a product that does not honour its earlier credentials after it starts again", () => {
  it("writes and reads under credentials minted again after the whole-store copy, not the ones from before it (Core 315)", async () => {
    const live = await product();
    try {
      const store = { capture: async () => { live.restart(); return "c"; }, restore: async () => { live.restart(); } };
      const fixture = await kitRecordOperatorFixture({ run: runFor(live.origin), session: async () => undefined, wholeStore: () => store })?.("mutable_state");
      assert.ok(fixture?.wholeStore);
      const before = fixture.ownerToken;
      const handle = await fixture.wholeStore.capture();
      assert.notEqual(fixture.ownerToken, before);
      assert.equal(await fixture.write({ ...SAMPLE("original"), stream: fixture.stream }), "accepted");
      await fixture.wholeStore.restore(handle);
      assert.equal(await fixture.write({ ...SAMPLE("original"), stream: fixture.stream, key: "later" }), "accepted");
    } finally {
      await live.close();
    }
  });
});

describe("what the record fixture carries for the history and time-window rules", () => {
  it("offers the run's whole-store copy, and a time-bounded grant on the mutable stream only", async () => {
    const live = await product();
    try {
      const store = { capture: async () => "c", restore: async () => undefined };
      const asked: unknown[] = [];
      const open = kitRecordOperatorFixture({
        run: runFor(live.origin),
        session: async () => undefined,
        wholeStore: () => store,
        grant: async (selection, options) => { asked.push([selection, options]); return { grantId: "g", token: "tok", issuedGrant: { streams: [] }, handles: {} }; },
      });
      const mutable = await open?.("mutable_state");
      const append = await open?.("append_only");
      assert.ok(mutable?.wholeStore);
      assert.ok(mutable?.issueTimeBoundGrant);
      assert.equal(append?.issueTimeBoundGrant, undefined);
      const issued = await mutable?.issueTimeBoundGrant?.({ streams: [{ name: "operator_mutable", fields: ["id", "label", "event_at"] }], timeConstraint: { field: "event_at", from: "2026-01-01T00:00:00Z" } });
      assert.equal(issued?.accessToken, "tok");
      assert.equal(issued?.clientInstanceId, mutable?.instanceId);
      assert.deepEqual(asked[0], [[{ name: "operator_mutable", fields: ["id", "label", "event_at"], instanceIds: [mutable?.instanceId], timeRange: { since: "2026-01-01T00:00:00Z" } }], { sourceId: OPERATOR_SOURCE.id }]);
      assert.equal(await mutable?.issueTimeBoundGrant?.({ streams: [{ name: "other", fields: ["id"] }], timeConstraint: { field: "event_at", from: "x" } }), null);
    } finally {
      await live.close();
    }
  });
});

describe("ownerHandleOf", () => {
  it("takes the handle bound to the stored connection, and none for another or for an answer without bindings", () => {
    const answer = { pdpp_instance_bindings: [{ rs_instance: "stored-2", instance_id: "handle-2" }, { rs_instance: "stored-1", instance_id: "handle-1" }] };
    assert.equal(ownerHandleOf(answer, "stored-1"), "handle-1");
    assert.equal(ownerHandleOf(answer, "stored-3"), undefined);
    assert.equal(ownerHandleOf({ active: true }, "stored-1"), undefined);
  });
});
