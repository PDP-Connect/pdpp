// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// The grant-shape records that the issued-grant exchanges of AS-3a, AS-16a and AS-31a decide. Each
// record is proved by a seeded fault that breaks only the row it names: the fault must fail that
// record and leave a neighbouring record passing, so a record is never filed under a fault it did
// not cause.

import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

type Detail = Record<string, unknown>;

const isToken = (request: Request) => request.method === "POST" && new URL(request.url).pathname === "/token";

/** The stand-in, with the grant of each successful token response (or only the first) rewritten by `change`. */
function grantRewrite(
  change: (grant: Detail) => void,
  { firstOnly = false }: { readonly firstOnly?: boolean } = {}
): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  let rewritten = 0;
  return {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      if (!(isToken(request) && response.status === 200) || (firstOnly && rewritten > 0)) {
        return response;
      }
      const body = (await response.clone().json()) as Detail;
      const details = body.authorization_details as readonly Detail[] | undefined;
      const grant = details?.[0]?.grant as Detail | undefined;
      if (!grant) {
        return response;
      }
      change(grant);
      rewritten += 1;
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    },
  };
}

/** The stand-in, with the owner review's shown terms rewritten by `change`. */
function reviewRewrite(change: (shown: Detail) => void): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  const { review } = base;
  assert.ok(review);
  return {
    ...base,
    review: async (location: string, choice?: Parameters<typeof review>[1]) => {
      const observed = await review(location, choice);
      if (!observed?.shown) {
        return observed;
      }
      const shown: Detail = { ...observed.shown };
      change(shown);
      return { ...observed, shown: shown as unknown as typeof observed.shown };
    },
  };
}

/** The outcome of the record `recordId` that the case `caseId` cites. */
async function outcomeOf(caseId: string, recordId: string, family: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find((candidate) => candidate.caseId.startsWith(`${caseId}/`));
  assert.ok(testCase, caseId);
  const results = await runFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.find(({ caseId: id }) => id.endsWith(`@${recordId}`));
  assert.ok(own, `${caseId} has no result for ${recordId}: ${JSON.stringify(results)}`);
  return own.outcome;
}

/** The first StreamGrant row of a grant. */
function row(grant: Detail): Detail {
  const [first] = grant.streams as Detail[];
  assert.ok(first);
  return first;
}

const SHAPE_RECORDS = [
  ["AS-3a", "7.2-2"],
  ["AS-3a", "6.11-7"],
  ["AS-3a", "6.11-8"],
  ["AS-3a", "6.11-13"],
  ["AS-3a", "7-1399-4"],
  ["AS-3a", "7-1384-4"],
  ["AS-3a", "7-1419-3"],
  ["AS-16a", "7-1381-4"],
  ["AS-31a", "6.16-9"],
  ["AS-31a", "6.16-10"],
  ["AS-31a", "6.16-11"],
  ["AS-31a", "6.16-12"],
] as const;

test("every grant-shape record passes on the conforming stand-in", async () => {
  const outcomes = await Promise.all(
    SHAPE_RECORDS.map(([caseId, recordId]) => outcomeOf(caseId, recordId, createAuthorizationStandIn()))
  );
  SHAPE_RECORDS.forEach(([caseId, recordId], index) => {
    assert.equal(outcomes[index], "pass", `${caseId} ${recordId}`);
  });
});

// Each seeded fault breaks one row. The named record fails; the neighbour it should not touch still passes.
const GRANT_FAULTS: readonly {
  readonly label: string;
  readonly caseId: string;
  readonly fails: string;
  readonly neighbour: string;
  readonly change: (grant: Detail) => void;
}[] = [
  {
    label: "a StreamGrant without required_fields",
    caseId: "AS-3a",
    fails: "7.2-2",
    neighbour: "6.11-13",
    change: (grant) => {
      row(grant).required_fields = undefined;
    },
  },
  {
    label: "required_fields that is an empty array instead of the declared floor",
    caseId: "AS-3a",
    fails: "6.11-8",
    neighbour: "7.2-2",
    change: (grant) => {
      row(grant).required_fields = [];
    },
  },
  {
    label: "a fields allowlist that omits the schema-required field",
    caseId: "AS-3a",
    fails: "6.11-7",
    neighbour: "6.11-13",
    change: (grant) => {
      row(grant).fields = ["title"];
    },
  },
  {
    label: "an empty fields allowlist",
    caseId: "AS-3a",
    fails: "6.11-13",
    neighbour: "7.2-2",
    change: (grant) => {
      row(grant).fields = [];
    },
  },
  {
    label: "a fields allowlist that repeats a field",
    caseId: "AS-3a",
    fails: "7-1399-4",
    neighbour: "6.11-13",
    change: (grant) => {
      row(grant).fields = ["id", "id", "title"];
    },
  },
  {
    label: "an access_mode outside single_use and continuous",
    caseId: "AS-3a",
    fails: "7-1384-4",
    neighbour: "7-1419-3",
    change: (grant) => {
      grant.access_mode = "batch";
    },
  },
  {
    label: "a StreamGrant without instance_ids",
    caseId: "AS-3a",
    fails: "7-1419-3",
    neighbour: "7.2-2",
    change: (grant) => {
      row(grant).instance_ids = undefined;
    },
  },
  {
    label: "a grant without purpose_code",
    caseId: "AS-3a",
    fails: "7-1419-3",
    neighbour: "7-1384-4",
    change: (grant) => {
      grant.purpose_code = undefined;
    },
  },
  {
    label: "a purpose_description other than the requested one in the grant",
    caseId: "AS-31a",
    fails: "6.16-10",
    neighbour: "6.16-12",
    change: (grant) => {
      grant.purpose_description = "A different purpose.";
    },
  },
  {
    label: "a grant without the requested retention",
    caseId: "AS-31a",
    fails: "6.16-12",
    neighbour: "6.16-10",
    change: (grant) => {
      grant.retention = undefined;
    },
  },
];

for (const fault of GRANT_FAULTS) {
  test(`${fault.fails} fails for ${fault.label} and ${fault.neighbour} still passes`, async () => {
    const family = grantRewrite(fault.change);
    assert.equal(await outcomeOf(fault.caseId, fault.fails, family), "fail");
    assert.equal(await outcomeOf(fault.caseId, fault.neighbour, grantRewrite(fault.change)), "pass");
  });
}

test("7-1381-4 fails when the grant issued before a later declaration names another revision", async () => {
  const family = grantRewrite(
    (grant) => {
      grant.source_declaration = { version: "superseded-revision" };
    },
    { firstOnly: true }
  );
  assert.equal(await outcomeOf("AS-16a", "7-1381-4", {
    ...family, declarationRevision: () => SELECTION_FIXTURE.revision,
  }), "fail");
});

test("AS-16a fails when the pending review shows a stream other than the request-time snapshot", async () => {
  const family = reviewRewrite((shown) => {
    shown.streams = [];
  });
  assert.equal(await outcomeOf("AS-16a", "AS-16a", family), "fail");
});

test("AS-16a decides without reading the retained consent evidence", async () => {
  const base = createAuthorizationStandIn();
  const { review } = base;
  assert.ok(review);
  const family: AuthorizationFamily = {
    ...base,
    review: async (location: string, choice?: Parameters<typeof review>[1]) => {
      const observed = await review(location, choice);
      return observed && { ...observed, retained: () => Promise.reject(new Error("retained evidence must not be read")) };
    },
  };
  assert.equal(await outcomeOf("AS-16a", "AS-16a", family), "pass");
});

test("6.16-9 fails when the final review shows a purpose other than the requested one", async () => {
  const family = reviewRewrite((shown) => {
    shown.purposeDescription = "A different purpose.";
  });
  assert.equal(await outcomeOf("AS-31a", "6.16-9", family), "fail");
  assert.equal(
    await outcomeOf(
      "AS-31a",
      "6.16-10",
      reviewRewrite(() => undefined)
    ),
    "pass"
  );
});

test("6.16-11 fails when the final review omits the requested retention and the grant keeps it", async () => {
  const family = reviewRewrite((shown) => {
    shown.retention = undefined;
  });
  assert.equal(await outcomeOf("AS-31a", "6.16-11", family), "fail");
  assert.equal(
    await outcomeOf(
      "AS-31a",
      "6.16-12",
      reviewRewrite(() => undefined)
    ),
    "pass"
  );
});
