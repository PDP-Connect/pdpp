// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The generic target probes what a version 3 declaration says is absent, in setup(), before any case runs: the product is
// seeded and granted, the suite sends the request the contract names, and a record is Not applicable only when the
// product's own answer shows the feature missing. A product that says "absent" and answers with the feature gets none.
//
// Protected risk: a declaration answer excuses a duty the product's own answer shows it performs, or setup() runs no probe.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import { OWNER_TOKEN, parametersFor, runFor, standIn, type StandIn } from "./fixtures/kit-stand-in.ts";

let before: string | undefined;
beforeEach(() => {
  before = process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
  process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = "suite";
});
afterEach(() => {
  if (before === undefined) delete process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
  else process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = before;
});

const FILES: Readonly<Record<string, string>> = { "src/evidence.ts": "export const none = 1;\n", "src/blank.ts": "a\n\nb\n" };
const declaration = (source: string, item = "evidence-profiles") => ({
  contract: "pdpp-conformance-controls/3",
  kind: "declaration",
  roles: ["resource-server"],
  items: { [item]: { answer: false, source } },
});

async function setupFor(product: StandIn, declared: unknown, readRepoFile = (path: string) => FILES[path]) {
  const adapter = new HttpTargetAdapter({
    targetId: "stand-in",
    targetVersion: "0",
    baseUrl: product.origin,
    queryBase: "/v1",
    roles: ["resource-server"],
    capabilities: { separatedDeployment: false, ownerTokens: false, selfExport: false, incrementalSync: false, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
    streams: [],
    ownerToken: OWNER_TOKEN,
    kit: runFor(product.origin, false),
    ...(declared !== undefined && { declaration: declared as Record<string, unknown>, readRepoFile }),
  });
  await adapter.setup();
  return adapter;
}

describe("setup() probes what the declaration says is absent", () => {
  it("a product that answers as the declaration says gets Not applicable records, with its answer as evidence", async () => {
    const product = await standIn();
    product.flags.clientReads = true;
    try {
      const adapter = await setupFor(product, declaration("repo:src/evidence.ts#L1"));
      try {
        const rows = adapter.absenceProbes?.() ?? [];
        assert.ok(rows.length > 0, "a probe row was sent");
        assert.ok(rows.every((row) => row.kind === "request" && row.request.credential === "client"));
        const entries = adapter.declarations?.inapplicable ?? [];
        assert.ok(entries.length > 0, "records are Not applicable");
        assert.ok(entries.every((entry) => entry.evidence.some((e) => e.origin === "product-capture")));
        assert.deepEqual(adapter.absenceDecision?.contradictions, []);
      } finally {
        await adapter.teardown();
      }
    } finally {
      await product.close();
    }
  });

  it("a product that says evidence is absent and serves it gets none, and the claim is contradicted", async () => {
    const product = await standIn();
    product.flags.clientReads = true;
    product.flags.servesEvidence = true;
    try {
      const adapter = await setupFor(product, declaration("repo:src/evidence.ts#L1"));
      try {
        assert.deepEqual(adapter.declarations?.inapplicable ?? [], []);
        assert.equal(adapter.absenceDecision?.contradictions.length, 1);
        assert.ok((adapter.absenceProbes?.() ?? []).length > 0);
      } finally {
        await adapter.teardown();
      }
    } finally {
      await product.close();
    }
  });

  it("a citation to a blank line fails the declaration and sends no probe", async () => {
    const product = await standIn();
    product.flags.clientReads = true;
    try {
      const adapter = await setupFor(product, declaration("repo:src/blank.ts#L2"));
      try {
        assert.equal(adapter.absenceDecision?.declarationFailures.length, 1);
        assert.deepEqual(adapter.declarations?.inapplicable ?? [], []);
        assert.deepEqual(adapter.absenceProbes?.() ?? [], []);
      } finally {
        await adapter.teardown();
      }
    } finally {
      await product.close();
    }
  });

  it("a client the product refuses shows nothing: no Not applicable, records not-run", async () => {
    const product = await standIn();
    try {
      const adapter = await setupFor(product, declaration("repo:src/evidence.ts#L1"));
      try {
        assert.deepEqual(adapter.declarations?.inapplicable ?? [], []);
        assert.equal(adapter.absenceDecision?.notRun.length, 1);
      } finally {
        await adapter.teardown();
      }
    } finally {
      await product.close();
    }
  });

  it("a refusal while probing leaves the probes unbuilt and still finishes setup, so every other case runs", async () => {
    const product = await standIn();
    product.flags.clientReads = true;
    try {
      const refused = () => {
        throw new Error("issueGrant answered HTTP 400 invalid_authorization_details");
      };
      const adapter = await setupFor(product, declaration("repo:src/evidence.ts#L1"), refused);
      try {
        assert.equal(adapter.absenceDecision, undefined);
        assert.deepEqual(adapter.declarations?.inapplicable ?? [], []);
      } finally {
        await adapter.teardown();
      }
    } finally {
      await product.close();
    }
  });

  it("with no declaration handed in, setup() probes nothing and declares nothing", async () => {
    const product = await standIn();
    try {
      const adapter = await setupFor(product, undefined);
      try {
        assert.equal(adapter.absenceProbes?.(), undefined);
        assert.equal(adapter.declarations, undefined);
        assert.equal(adapter.absenceDecision, undefined);
      } finally {
        await adapter.teardown();
      }
    } finally {
      await product.close();
    }
  });
});
