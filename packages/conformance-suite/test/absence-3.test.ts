// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An item a version 3 declaration answers `false` is checked by the suite itself: it sends the request the contract
// names for that item and decides the records from what came back, never from the answer. A product that says "absent"
// and answers as if present is caught; a citation to a blank line fails the declaration; with no way to send, the
// records stay not-run for the reason intake gives today.
//
// Protected risk: a declaration answer (or a kit that supplies rows) decides a verdict the suite did not observe.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AbsenceProbeAnswer } from "../src/harness/absence-probes.ts";
import { kitFault } from "../src/harness/kit/route-template.ts";
import { declProcedures } from "../src/run/flip-decl-procedures.ts";
import { PROBE_ITEMS } from "../src/run/intake-3.ts";
import { type ProbeWorld, PROBES_WRITTEN, decideAbsence, notRunReason, recordsForItem } from "../src/run/absence-3.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

it("measured absence of record evidence applies to the optional delivery decision, not the global inventory", () => {
  const matches = recordsForItem("evidence-profiles", CORE_RECORDS, new Set(["resource-server"]));
  const ids = matches.map(({ id }) => id);
  assert.ok(ids.includes("4.7-27"));
  assert.ok(!ids.includes("4.7-8a"));
  assert.ok(!ids.includes("RS-28b"));
});

const SOURCE = "repo:src/freshness.ts#L2-L3";
const FILES: Readonly<Record<string, string>> = {
  "src/freshness.ts": "// freshness\nconst a = 1;\nconst b = 2;\n\nexport {};\n",
  "src/refresh.ts": "const none = 0;\n",
  "src/blank.ts": "const x = 1;\n\nconst y = 2;\n",
};
const read = (path: string) => FILES[path];

const declaration = (items: Record<string, { answer: boolean; source: string }>, roles = ["resource-server"]) => ({
  contract: "pdpp-conformance-controls/3",
  kind: "declaration",
  roles,
  items,
});

const json = (status: number, body: unknown, headers: Record<string, string> = { "content-type": "application/json" }): AbsenceProbeAnswer => ({
  status,
  headers,
  body: JSON.stringify(body),
});

/** A product by its answers to the suite's requests. `freshness` and `evidence` switch the feature on. */
function product(options: { freshness?: boolean; evidence?: boolean; refresh?: boolean; later?: boolean } = {}): ProbeWorld & { sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    addresses: { rs: "https://rs.test", as: "https://as.test" },
    arrangement: { stream: "notes", tokenResponse: json(200, { access_token: "opaque", expires_in: 3600, ...(options.refresh && { refresh_token: "r" }) }) },
    async send(request) {
      sent.push(`${request.method} ${request.url} ${request.credential}`);
      const path = new URL(request.url).pathname;
      if (path === "/v1/streams") {
        return json(200, { data: [{ name: "notes", ...(options.freshness && { freshness: [{ operation: "x" }] }) }] });
      }
      if (path === "/v1/streams/notes/records") {
        return json(200, {
          data: [{ id: "r1", ...(options.evidence && { evidence: { profile: "p" } }) }],
          ...(options.freshness && { freshness: [{ operation: "x" }] }),
        });
      }
      return json(404, { error: { code: "not_found" } });
    },
  };
}

const ids = (list: readonly { recordId: string }[]) => list.map(({ recordId }) => recordId);

describe("the suite's own absence probes", () => {
  it("writes a probe only for items the contract can show with one request, and every one is an intake probe item", () => {
    assert.ok(PROBES_WRITTEN.size >= 5);
    for (const item of PROBES_WRITTEN) {
      assert.ok(PROBE_ITEMS.includes(item), `${item} is not a probe item of section 7.1`);
    }
  });

  it("makes records Not applicable when the product answers as the declaration says, with the observed answer as evidence", async () => {
    const world = product();
    const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: false, source: SOURCE } }), { world, readRepoFile: read });
    assert.deepEqual(decision.declarationFailures, []);
    assert.deepEqual(decision.contradictions, []);
    assert.deepEqual(decision.notRun, []);
    assert.ok(decision.inapplicable.length > 0);
    assert.ok(decision.inapplicable.every((entry) => entry.evidence.some((e) => e.source === SOURCE && e.observation.includes("const a = 1;"))));
    assert.ok(decision.inapplicable.every((entry) => entry.evidence.some((e) => e.origin === "product-capture" && e.observation.includes("200"))));
    assert.ok(world.sent.length >= 2, "the suite sent its own requests");
    assert.ok(decision.rows.every((row) => row.kind === "request"));
  });

  it("records a shared grant setup stop and still runs independent probes", async () => {
    const standIn = product();
    const stream = { name: "notes", fields: ["title"], instanceIds: [] as string[] };
    const procedures = declProcedures({
      addresses: standIn.addresses,
      queryBase: "https://rs.test/v1",
      send: standIn.send,
      sourceId: "https://source.test/notes",
      stream,
      grantSelection: [stream],
      async grant() {
        throw kitFault("pages", "owner approval task could not open review.");
      },
    });
    const decision = await decideAbsence(
      declaration(
        {
          "multi-grant-credentials": { answer: false, source: SOURCE },
          "freshness-metadata": { answer: false, source: SOURCE },
        },
        ["authorization-server", "resource-server"]
      ),
      { world: { ...standIn, procedures }, readRepoFile: read }
    );
    const [blocked, ...independent] = decision.rows;
    assert.equal(blocked?.kind, "unsent");
    assert.match(blocked?.kind === "unsent" ? blocked.why : "", /control:kit\.pages.*owner approval task/u);
    assert.equal(decision.notRun.length, 1);
    assert.match(decision.notRun[0] ?? "", /multi-grant-credentials.*owner approval task/u);
    assert.equal(independent.length, 2);
    assert.ok(independent.every(({ kind }) => kind === "request"));
    assert.ok(decision.inapplicable.length > 0);
  });

  it("preserves the typed stop when the shared grant could not supply its captured token response", async () => {
    const world = {
      addresses: {},
      arrangement: { stream: "notes" },
      clientGrantStop: kitFault("pages", "owner approval task could not open review."),
      async send(): Promise<never> {
        assert.fail("a stopped setup must not send a request");
      },
    };
    const decision = await decideAbsence(
      declaration({ "refresh-tokens": { answer: false, source: SOURCE } }, ["authorization-server"]),
      { world, readRepoFile: read }
    );
    assert.equal(decision.inapplicable.length, 0);
    assert.equal(decision.rows[0]?.kind, "unsent");
    assert.match(decision.notRun[0] ?? "", /refresh-tokens.*control:kit\.pages.*owner approval task/u);
  });

  it("sends the request with a credential kind, never a value", async () => {
    const world = product();
    await decideAbsence(declaration({ "freshness-metadata": { answer: false, source: SOURCE } }), { world, readRepoFile: read });
    assert.ok(world.sent.every((line) => /(none|owner|client|operator)$/u.test(line)));
  });

  it("does not send a probe for an item answered true", async () => {
    const world = product({ freshness: true });
    const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: true, source: SOURCE } }), { world, readRepoFile: read });
    assert.deepEqual(world.sent, []);
    assert.deepEqual(decision.inapplicable, []);
    assert.deepEqual(decision.rows, []);
  });

  describe("broken twins", () => {
    it("a product that claims freshness is absent and answers with a freshness member is contradicted, never Not applicable", async () => {
      const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: false, source: SOURCE } }), {
        world: product({ freshness: true }),
        readRepoFile: read,
      });
      assert.deepEqual(decision.inapplicable, []);
      assert.equal(decision.contradictions.length, 1);
      assert.match(decision.contradictions[0] as string, /freshness-metadata/u);
      assert.ok(decision.rows.some((row) => row.kind === "request" && row.answer.body.includes("freshness")));
    });

    it("a product that claims evidence profiles are absent and serves an evidence member is contradicted", async () => {
      const decision = await decideAbsence(declaration({ "evidence-profiles": { answer: false, source: SOURCE } }), {
        world: product({ evidence: true }),
        readRepoFile: read,
      });
      assert.deepEqual(decision.inapplicable, []);
      assert.equal(decision.contradictions.length, 1);
    });

    it("a product that claims refresh tokens are absent and issues one is contradicted", async () => {
      const decision = await decideAbsence(declaration({ "refresh-tokens": { answer: false, source: SOURCE } }, ["authorization-server"]), {
        world: product({ refresh: true }),
        readRepoFile: read,
      });
      assert.deepEqual(decision.inapplicable, []);
      assert.equal(decision.contradictions.length, 1);
    });

    it("a product that claims one HTTP contract and accepts a later one is contradicted", async () => {
      const world = product();
      const send = world.send;
      const later: ProbeWorld = {
        ...world,
        send: async (request) => (request.headers?.["PDPP-Version"] ? json(200, { data: [] }) : send(request)),
      };
      const decision = await decideAbsence(declaration({ "multiple-http-contracts": { answer: false, source: SOURCE } }), { world: later, readRepoFile: read });
      assert.deepEqual(decision.inapplicable, []);
      assert.equal(decision.contradictions.length, 1);
    });

    it("a refusal that is not a real reading shows nothing: the records are not-run, not Not applicable", async () => {
      const world = product();
      const refused: ProbeWorld = { ...world, send: async () => json(401, { error: { code: "invalid_token" } }) };
      const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: false, source: SOURCE } }), { world: refused, readRepoFile: read });
      assert.deepEqual(decision.inapplicable, []);
      assert.deepEqual(decision.contradictions, []);
      assert.equal(decision.notRun.length, 1);
      assert.match(decision.notRun[0] as string, /freshness-metadata/u);
    });

    it("a probe whose arrangement is missing is not sent and confirms nothing", async () => {
      const world = product();
      const bare: ProbeWorld = { ...world, arrangement: {} };
      const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: false, source: SOURCE } }), { world: bare, readRepoFile: read });
      assert.deepEqual(decision.inapplicable, []);
      assert.equal(decision.notRun.length, 1);
    });

    it("a contradiction on one item does not hide a confirmed item", async () => {
      const decision = await decideAbsence(
        declaration({ "freshness-metadata": { answer: false, source: SOURCE }, "evidence-profiles": { answer: false, source: SOURCE } }),
        { world: product({ evidence: true }), readRepoFile: read }
      );
      assert.equal(decision.contradictions.length, 1);
      assert.match(decision.contradictions[0] as string, /evidence-profiles/u);
      assert.ok(decision.inapplicable.length > 0);
    });
  });

  describe("cited source lines", () => {
    it("fails the declaration for a citation to a blank line, and makes nothing Not applicable for that item", async () => {
      const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: false, source: "repo:src/blank.ts#L2" } }), {
        world: product(),
        readRepoFile: read,
      });
      assert.equal(decision.declarationFailures.length, 1);
      assert.match(decision.declarationFailures[0] as string, /line 2 is blank/u);
      assert.deepEqual(decision.inapplicable, []);
    });

    it("fails the declaration for a line past the end of the file, a missing file and a backwards range", async () => {
      for (const source of ["repo:src/freshness.ts#L9", "repo:src/gone.ts#L1", "repo:src/freshness.ts#L3-L2"]) {
        const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: false, source } }), { world: product(), readRepoFile: read });
        assert.equal(decision.declarationFailures.length, 1, source);
        assert.deepEqual(decision.inapplicable, [], source);
      }
    });

    it("fails the declaration when a range holds one blank line among good ones", async () => {
      const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: false, source: "repo:src/blank.ts#L1-L3" } }), {
        world: product(),
        readRepoFile: read,
      });
      assert.equal(decision.declarationFailures.length, 1);
    });

    it("with no way to read the product's files, a repo citation fails the declaration instead of passing silently", async () => {
      const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: false, source: SOURCE } }), { world: product() });
      assert.equal(decision.declarationFailures.length, 1);
      assert.deepEqual(decision.inapplicable, []);
    });
  });

  describe("no input", () => {
    it("with no world, an item answered false keeps today's not-run reason and nothing is Not applicable", async () => {
      const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: false, source: SOURCE } }), { readRepoFile: read });
      assert.deepEqual(decision.inapplicable, []);
      assert.deepEqual(decision.rows, []);
      assert.deepEqual(decision.notRun, [notRunReason("freshness-metadata")]);
      assert.equal(notRunReason("freshness-metadata"), "item freshness-metadata answered false and its probe is not written: records not-run (section 7.1)");
    });

    it("an item the suite has not written a probe for keeps that reason, even with a world", async () => {
      const unwritten = PROBE_ITEMS.find((item) => !PROBES_WRITTEN.has(item)) as string;
      assert.ok(unwritten, "some probe items are still owed");
      const decision = await decideAbsence(declaration({ [unwritten]: { answer: false, source: SOURCE } }, ["authorization-server", "resource-server"]), {
        world: product(),
        readRepoFile: read,
      });
      assert.deepEqual(decision.inapplicable, []);
      assert.deepEqual(decision.notRun, [notRunReason(unwritten)]);
    });
  });

  it("only records whose condition the item's Core lines state are made Not applicable, and no should-level duty", async () => {
    const decision = await decideAbsence(declaration({ "freshness-metadata": { answer: false, source: SOURCE } }), { world: product(), readRepoFile: read });
    const { requirementRecord } = await import("../src/requirements/records/index.ts");
    for (const entry of decision.inapplicable) {
      const record = requirementRecord(entry.recordId);
      assert.notEqual(record.trigger.kind, "unconditional");
      assert.ok(!["should", "should-not"].includes(record.level));
      assert.equal(entry.condition.coreLine, (record.trigger as { coreLine: number }).coreLine);
    }
    assert.equal(new Set(ids(decision.inapplicable)).size, decision.inapplicable.length);
  });
});
