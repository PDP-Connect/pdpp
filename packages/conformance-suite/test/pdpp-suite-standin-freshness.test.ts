// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Freshness on the Resource Server stand-in (Core section 8.10, RS-16b, 8.L2048a). The clean stand-in attaches
// Core-conformant freshness, so every judged record passes and each record no exchange can decide stays Not
// verified with its reason. Each seeded fault fails its own record, and only records that judge the same values.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault, ResourcesFamily } from "../src/harness/families/resources.ts";
import { RESOURCE_FAULTS } from "../src/harness/families/resources.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { FAMILY_AUDIT_PROOFS } from "./fixtures/proof-registry.ts";
import { bearer, behind, json, parsed } from "./fixtures/resource-front.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const CASES = [
  "8.10-1/freshness-lists-each-authorized-instance-once",
  "8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity",
  "8.L2197a/sync-session-repeats-its-freshness-snapshot",
] as const;

/** Every record the freshness cases judge; each has a seeded fault of the same id. */
const JUDGED = [
  "8.10-1",
  "8.L2179a",
  "8.L2179b",
  "8.L2179c",
  "8.L2179d",
  "8.L2183a",
  "8.L2185a",
  "8.L2193a",
  "8.10-10",
  "8.L2195a",
  "8.10-5",
  "8.10-6",
  "8.L2195e",
  "8.L2048a",
  "RS-16b",
  "8.L2187a",
  "8.L2197a",
  "8.L2197b",
] as const;

/** Records the cases cite and leave Not verified, each with a reason in CASE_JUDGEMENTS. */
const UNJUDGED = ["8.L2184a", "8.10-8", "8.L2195f", "8.L2195d"] as const;

/** A fault whose value another record judges too, so that record fails beside it. */
const ALSO_FAILS: Readonly<Partial<Record<string, readonly string[]>>> = {
  "8.L2179b": ["8.L2179a"],
  "8.L2179c": ["8.L2179a"],
  "8.L2185a": ["8.L2193a"],
  "8.10-6": ["8.L2195d"],
  "8.L2195a": ["8.L2195e", "8.L2048a"],
  "8.L2195e": ["8.L2195a", "8.L2048a"],
  "8.10-5": ["8.L2048a"],
};

function freshnessCases(): readonly FamilyCase<"resources">[] {
  return CASES.map((caseId) => {
    const found = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(found, `${caseId} is a registered resource case`);
    return found;
  });
}

test("a client freshness failure counter is not a failure timestamp", async () => {
  const [instanceCase] = freshnessCases();
  assert.ok(instanceCase);
  await behind(
    (peer) => ({
      edit: (exchange, answer) => {
        const body = parsed(answer);
        return bearer(exchange) !== peer.ownerToken && Array.isArray(body.freshness)
          ? json(answer, {
              ...body,
              freshness: body.freshness.map((entry: object) => ({ ...entry, failure_count: 1 })),
            })
          : answer;
      },
    }),
    async (family) => {
      const results = await runFamilyAssertions(instanceCase, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2193a"))?.outcome, "pass");
    }
  );
});

test("a sync page without optional freshness leaves its snapshot unverified", async () => {
  const optional = await outcomes("8.L2197a");
  assert.equal(legacyOutcomeName(optional["8.L2197a"]), "not-verified");
  assert.equal(legacyOutcomeName(optional["8.L2197b"]), "not-verified");
});

test("client stream metadata follows the declared UTC freshness boundary", async () => {
  const [, granularity] = freshnessCases();
  assert.ok(granularity);
  await behind(
    (peer) => ({
      edit: (exchange, answer) => {
        const body = parsed(answer);
        return exchange.url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`) &&
          bearer(exchange) !== peer.ownerToken &&
          Array.isArray(body.freshness)
          ? json(answer, {
              ...body,
              freshness: body.freshness.map((entry: object) => ({
                ...entry,
                last_success_at: "2026-01-01T01:00:00+01:00",
              })),
            })
          : answer;
      },
    }),
    async (family) => {
      const results = await runFamilyAssertions(granularity, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2195a"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.10-6"))?.outcome, "pass");
    }
  );
});

test("owner freshness cannot replace a second authorized handle with an invented handle", async () => {
  const [instanceCase] = freshnessCases();
  assert.ok(instanceCase);
  await behind(
    (peer) => ({
      edit: (exchange, answer) => {
        const body = parsed(answer);
        return bearer(exchange) === peer.ownerToken && Array.isArray(body.freshness)
          ? json(answer, {
              ...body,
              freshness: [
                ...body.freshness,
                { instance_id: peer.fixture.cast.instances.absent, last_success_at: null },
              ],
            })
          : answer;
      },
    }),
    async (family) => {
      const results = await runFamilyAssertions(instanceCase, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2183a"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.10-10"))?.outcome, "pass");
    }
  );
});

test("an elapsed timestamp alone cannot verify most-recent authorized collection", async () => {
  const seen = await outcomes();
  assert.equal(seen["8.L2195d"], "not-run");
});

test("unchanged authorized freshness remains valid when an extension property changes", async () => {
  const [, granularity] = freshnessCases();
  assert.ok(granularity);
  let serial = 0;
  await behind(
    {
      edit: (_exchange, answer) => {
        const body = parsed(answer);
        serial += 1;
        return Array.isArray(body.freshness)
          ? json(answer, { ...body, freshness: body.freshness.map((entry: object) => ({ ...entry, serial })) })
          : answer;
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(granularity, { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2187a"))?.outcome, "pass");
    }
  );
});

/** Each cited record's outcome across the freshness cases, on the clean stand-in or under one seeded fault. */
async function outcomes(fault?: ResourceFault): Promise<Readonly<Record<string, string>>> {
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    const families: { readonly resources: ResourcesFamily } = { resources: peer };
    const seen: Record<string, string> = {};
    for (const familyCase of freshnessCases()) {
      for (const result of await runFamilyAssertions(familyCase, { families })) {
        seen[result.caseId.split("@").at(-1) ?? ""] = result.outcome;
      }
    }
    return seen;
  } finally {
    await peer.close();
  }
}

test("the clean stand-in passes every judged freshness record", async () => {
  const seen = await outcomes();
  for (const record of JUDGED) {
    assert.equal(seen[record], "pass", record);
  }
  for (const record of UNJUDGED) {
    // 8.L2195d needs a collection timeline the target can supply (Not run); the others no wire observation can decide,
    // which is the suite's written gap (Error).
    assert.equal(seen[record], record === "8.L2195d" ? "not-run" : "error", record);
  }
});

const MAY_SHAPE_RECORD: Readonly<Record<string, string>> = { "8.10-1": "8.L2179a", "8.10-10": "8.L2185a" };

for (const fault of JUDGED.filter((id) => id !== "8.L2197a")) {
  test(`the ${fault} fault fails ${fault} and no record that judges other values`, async () => {
    assert.ok((RESOURCE_FAULTS as readonly string[]).includes(fault), `${fault} is a seeded fault`);
    const seen = await outcomes(fault as ResourceFault);
    // Core 2175 and 2193 only permit attaching the array and the owner failure time (MAY), so a malformed one cannot
    // fail the permission record; the conditional contracts of Core 2179 and 2185 carry the shape and do fail.
    const shapeRecord = MAY_SHAPE_RECORD[fault];
    if (shapeRecord) {
      assert.equal(seen[fault], "not-run", fault);
      assert.equal(seen[shapeRecord], "fail", shapeRecord);
    } else {
      assert.equal(seen[fault], "fail", fault);
    }
    const allowed = new Set<string>([fault, ...(shapeRecord ? [shapeRecord] : []), ...(ALSO_FAILS[fault] ?? [])]);
    for (const [record, outcome] of Object.entries(seen)) {
      if (outcome === "fail") {
        assert.ok(allowed.has(record), `the ${fault} fault also failed ${record}`);
      }
    }
  });
}

test("the assessment plan decides every freshness record by a family case", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const id of [...JUDGED, ...UNJUDGED]) {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.ok(entry, `${id} is in the resource server's scope`);
    const planned = entry.kind === "declared" ? entry.underlying : entry;
    assert.equal(planned.kind, "cases", id);
    assert.ok(
      planned.kind === "cases" && planned.cases.some((item) => item.legacy === undefined),
      `${id} is decided by a family case`
    );
  }
});

test("an empty client freshness array fails the exact authorized inventory check", async () => {
  const proof = FAMILY_AUDIT_PROOFS.freshness;
  const seen = await outcomes(proof.defect);
  assert.equal(seen["8.L2179b"], "fail", "the empty array did not name any authorized instance");
  assert.equal(seen["8.10-1"], "pass", "the array still has the required JSON type");
  assert.equal(seen["8.L2179c"], "pass", "the empty array repeats no handle");
  assert.equal(seen[proof.record], "fail", JSON.stringify(seen));
});

test("a well-formed declared granularity fails when timestamps do not use it", async () => {
  const seen = await outcomes("8.L2195a");
  assert.equal(seen["8.L2048a"], "fail");
  assert.equal(seen["8.10-5"], "pass", "the declared integer still meets the minimum");
});

for (const extension of [{ last_unavailable_at: "2026-04-01T00:00:00Z" }, { health: { failed_at: 1_775_001_600 } }]) {
  test(`client freshness must not carry failure time in ${JSON.stringify(extension)}`, async () => {
    const [instanceCase] = freshnessCases();
    assert.ok(instanceCase);
    await behind(
      (peer) => ({
        edit: (exchange, answer) => {
          const body = parsed(answer);
          return bearer(exchange) !== peer.ownerToken && Array.isArray(body.freshness)
            ? json(answer, { ...body, freshness: body.freshness.map((entry: object) => ({ ...entry, ...extension })) })
            : answer;
        },
      }),
      async (family) => {
        const results = await runFamilyAssertions(instanceCase, { families: { resources: family } });
        assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2193a"))?.outcome, "fail");
      }
    );
  });
}
