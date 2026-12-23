// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The fan-in fixtures the suite makes from a kit's routes on two disposable instances (Core 2336).
//
// Protected risk: 8.13-2 ends "not run, capability multi-instance" on every kit run; or a product that refuses a two-instance
// selection is not shown to, so the single-record rule is judged on a grant that cannot list two instances; or the owner scope
// is not the whole-source credential, so a delete test runs against a token that reaches one instance.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { RecordOperatorFixture } from "../src/harness/record-operator-fixture.ts";
import { OwnerPageRefusal } from "../src/harness/owner-page-notice.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { kitMultiInstance } from "../src/harness/seed/multi-instance.ts";
import { OPERATOR_SOURCE } from "../src/harness/seed/operator-fixture.ts";

async function product() {
  const grants = ["g0"];
  const mints: unknown[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.url === "/owner-token") {
        mints.push(JSON.parse(body || "{}"));
        return void response.writeHead(200).end(JSON.stringify({ access_token: "source-wide" }));
      }
      if (request.url === "/grants") return void response.writeHead(200).end(JSON.stringify({ grants: grants.map((grant_id) => ({ grant_id })) }));
      response.writeHead(404).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, mints, close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) };
}

const run = (origin: string): KitRun =>
  ({
    bases: { as: origin, rs: origin },
    multiInstance: true,
    parameters: {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" } },
      sourceAliases: { [OPERATOR_SOURCE.id]: "operator-alias" },
      routes: {
        instanceRegister: { method: "PUT", url: "{rs}/connections/{instanceId}", as: "owner" },
        ownerTokenMint: { method: "POST", url: "{rs}/owner-token", as: "owner", body: { source_id: "{sourceAlias}", instance_id: "{instance?}" }, returns: { token: "$.access_token" } },
        ownerGrants: { method: "GET", url: "{rs}/grants", as: "owner", returns: { grantIds: "$.grants[*].grant_id" } },
      },
    },
    secrets: { OWNER_TOKEN: "owner" },
  }) as unknown as KitRun;

let counter = 0;
const open = async (): Promise<RecordOperatorFixture> => {
  counter += 1;
  return { instanceId: `conn_${counter}`, ownerToken: "t", stream: "operator_mutable", write: async () => "accepted" };
};

describe("fan-in fixtures from a kit's routes", () => {
  it("gives the owner scope over both instances with a whole-source credential, and one instance's grant when the product refuses fan-in", async () => {
    const live = await product();
    try {
      const members = kitMultiInstance({
        run: run(live.origin),
        session: async () => undefined,
        open,
        submit: async () => undefined,
        grant: async (selection) => {
          if (selection[0]?.instanceIds.length === 2) throw new Error("unsupported_instance_fan_in");
          return { grantId: "g1", token: "client-token", issuedGrant: { streams: [] } };
        },
      });
      const fixture = await members?.issueMultiInstanceGrant?.();
      assert.equal(fixture?.fanInRefused, true);
      assert.equal(fixture?.instanceIds.length, 1);
      assert.equal(fixture?.ownerScope?.token, "source-wide");
      assert.equal(fixture?.ownerScope?.disposable, true);
      assert.equal(new Set(fixture?.ownerScope?.instanceIds).size, 2);
      assert.deepEqual(live.mints.at(-1), { source_id: "operator-alias" });
      // A key held by exactly one of the two instances exists, as the single-record case needs.
      const keys = fixture?.ownerScope?.records.map(({ id }) => id) ?? [];
      assert.equal(new Set(keys).size, keys.length);
    } finally {
      await live.close();
    }
  });

  it("records the product's refusal of a two-instance selection beside the owner's grant list before and after it", async () => {
    const live = await product();
    try {
      const sent: unknown[] = [];
      const members = kitMultiInstance({
        run: run(live.origin),
        session: async () => undefined,
        open,
        grant: async () => ({ grantId: "g", token: "t" }),
        submit: async () => async (details) => {
          sent.push(details);
          return { outcome: { status: 400, body: { error: "unsupported_instance_fan_in" }, request: { method: "POST", url: `${live.origin}/par` } } };
        },
      });
      const attempt = await members?.fanInSelectionAttempt?.();
      assert.equal(attempt?.refusal.response.status, 400);
      assert.deepEqual(attempt?.grantsBefore.grantIds, ["g0"]);
      assert.deepEqual(attempt?.grantsAfter.grantIds, ["g0"]);
      assert.equal(new Set(attempt?.instanceIds).size, 2);
      const detail = (sent[0] as { streams: { instance_ids: string[] }[] }[])[0];
      assert.deepEqual(detail?.streams[0]?.instance_ids, attempt?.instanceIds);
    } finally {
      await live.close();
    }
  });

  it("reports the answer at the owner's review when the product takes a two-instance request and refuses it there", async () => {
    const live = await product();
    const url = `${live.origin}/review/s1`;
    const attemptWith = (grant: Parameters<typeof kitMultiInstance>[0]["grant"]) =>
      kitMultiInstance({
        run: run(live.origin),
        session: async () => undefined,
        open,
        grant,
        submit: async () => async () => ({ outcome: { status: 201, body: { request_uri: "urn:x" }, request: { method: "POST", url: `${live.origin}/par` } } }),
      })?.fanInSelectionAttempt?.();
    try {
      const attempt = await attemptWith(async () => {
        throw new ProductAnswer("issueGrant", { status: 400, body: { error: "unsupported_instance_fan_in" }, request: { method: "GET", url } });
      });
      assert.equal(attempt?.refusal.response.status, 400);
      assert.equal(attempt?.refusal.request.method, "GET");
      // A refusal the owner's page alone showed is reported as that, beside the exchange that took the request.
      const shown = await attemptWith(async () => {
        throw new OwnerPageRefusal("issueGrant", { stage: "review", kind: "http", status: 400, code: "invalid_request" });
      });
      assert.equal(shown?.refusal.response.status, 201);
      assert.equal(shown?.refusedOnPage?.status, 400);
      // A refusal sent to the app by redirect is kept with the error it carried.
      const sentBack = await attemptWith(async () => {
        throw new ProductAnswer("issueGrant", { status: 302, body: { error: "unsupported_instance_fan_in" } });
      });
      assert.equal(sentBack?.refusedWith, "unsupported_instance_fan_in");
      await assert.rejects(async () => attemptWith(async () => { throw new ProductAnswer("issueGrant", { status: 302, body: { error: "no_code" } }); }));
      // A product that issues the grant refused nothing, and an answer that is no refusal is not one.
      assert.equal(await attemptWith(async () => ({ grantId: "g", token: "t" })), null);
      await assert.rejects(async () => attemptWith(async () => { throw new ProductAnswer("issueGrant", { status: 302, body: { error: "access_denied" } }); }));
    } finally {
      await live.close();
    }
  });

  it("arranges the owner's scope over both instances without asking for a client grant", async () => {
    const live = await product();
    try {
      const scope = await kitMultiInstance({ run: run(live.origin), session: async () => undefined, open, submit: async () => undefined, grant: async () => { throw new Error("no grant is needed"); } })?.multiInstanceOwnerScope();
      assert.equal(scope?.token, "source-wide");
      assert.equal(scope?.stream, OPERATOR_SOURCE.streams.mutable_state);
      assert.equal(new Set(scope?.records.map(({ instanceId }) => instanceId)).size, 2);
    } finally {
      await live.close();
    }
  });

  it("is not offered when the kit has no owner grant list", () => {
    const base = run("http://127.0.0.1:9");
    const { ownerGrants: _gone, ...routes } = base.parameters.routes ?? {};
    assert.equal(kitMultiInstance({ run: { ...base, parameters: { ...base.parameters, routes } } as KitRun, session: async () => undefined, open, grant: async () => ({ grantId: "g", token: "t" }), submit: async () => undefined }), undefined);
  });
});
