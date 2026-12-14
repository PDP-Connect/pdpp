// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import type { ApplicabilityDeclarations } from "../src/requirements/applicability.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { object, rows } from "../src/tests/resource-family-kit.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

async function result(family: ResourcesFamily, id: string, applicability?: ApplicabilityDeclarations) {
  const probe = FAMILY_CASES.resources?.find(({ requirements }) =>
    requirements.some((candidate) => candidate.id === id)
  );
  assert.ok(probe, id);
  const record = probe.requirements.find((candidate) => candidate.id === id);
  assert.ok(record, id);
  const results = await runFamilyAssertions(probe, {
    families: { resources: family },
    ...(applicability && { applicability }),
  });
  const found = results.find(({ caseId }) => caseId === assertionId(probe, record));
  assert.ok(found, id);
  return found;
}

test("omitting a declared owner floor fails only the schema-floor record", async () => {
  await behind(
    (peer) => ({
      edit: ({ headers, url }, answer) => {
        if (
          headers.authorization !== `Bearer ${peer.ownerToken}` ||
          url.searchParams.get("fields") !== "body" ||
          answer.status !== 200
        ) {
          return answer;
        }
        const body = parsed(answer);
        const data = rows(body.data).map((value) => {
          const row = object(value);
          const { id: _removed, ...projected } = object(row.data);
          return { ...row, data: projected };
        });
        return json(answer, { ...body, data });
      },
    }),
    async (family) => {
      assert.equal((await result(family, "8.L2236b")).outcome, "pass");
      assert.equal((await result(family, "8.L2223e")).outcome, "fail");
    }
  );
});

test("reads that serve no evidence excuse the delivery duties, but never the binding or unchecked-item conditions", async () => {
  const peer = await startResourceStandIn();
  try {
    const { openEvidenceProfile: _open, ...family } = peer;
    assert.equal(legacyOutcomeName((await result(family, "4.7-28.1")).outcome), "not-applicable");
    assert.equal(legacyOutcomeName((await result(family, "4.7-8a")).outcome), "not-verified");
  } finally {
    await peer.close();
  }
});

test("only independently evidenced co-location removes the specific separated duties", async () => {
  const peer = await startResourceStandIn();
  try {
    const { introspection: _trace, openSeparatedResources: _open, ...rest } = peer;
    const family = { ...rest, resourceTopology: "co-located" as const };
    const applicability: ApplicabilityDeclarations = {
      topology: {
        state: "co-located",
        evidence: [
          {
            kind: "role-manifest",
            source: "fixture role manifest",
            observedState: "co-located",
            sha256: "a".repeat(64),
          },
        ],
      },
    };
    // 8.L2006b and RS-24a are separated-only duties closed only by a measured connect trace (measuredCoLocation); a declared
    // topology no longer removes them.
    for (const id of ["8.L2006b", "RS-24a"]) {
      // biome-ignore lint/performance/noAwaitInLoops: assertions share one disposable peer.
      const declared = await result(family, id, applicability);
      assert.notEqual(declared.outcome, "not-applicable", id);
    }
    for (const id of ["8.L2006c", "RS-3a"]) {
      // biome-ignore lint/performance/noAwaitInLoops: assertions share one disposable peer.
      assert.equal(legacyOutcomeName((await result(family, id)).outcome), "not-verified", id);
      const evidenced = await result(family, id, applicability);
      assert.equal(evidenced.outcome, "not-applicable", id);
      assert.ok(JSON.stringify(evidenced).includes("fixture role manifest"), id);
    }
  } finally {
    await peer.close();
  }
});
