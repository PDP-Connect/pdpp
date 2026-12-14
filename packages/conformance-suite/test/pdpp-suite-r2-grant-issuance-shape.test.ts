// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Group 5, grant issuance shape. The issued grant of one authenticated exchange decides each record
// below. Every record passes on the conforming stand-in, and each seeded fault breaks only the row it
// names: the named record fails and a neighbour it should not touch still passes.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

type Detail = Record<string, unknown>;

const isToken = (request: Request) => request.method === "POST" && new URL(request.url).pathname === "/token";

/** The stand-in, with the grant of each successful token response rewritten by `change`. */
function grantRewrite(change: (grant: Detail) => void): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  return {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      if (!(isToken(request) && response.status === 200)) {
        return response;
      }
      const body = (await response.clone().json()) as Detail;
      const grant = (body.authorization_details as readonly Detail[] | undefined)?.[0]?.grant as Detail | undefined;
      if (!grant) {
        return response;
      }
      change(grant);
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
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

const rows = (grant: Detail): Detail[] => grant.streams as Detail[];
const row = (grant: Detail): Detail => {
  const [first] = rows(grant);
  assert.ok(first);
  return first;
};
const rowNamed = (grant: Detail, name: string): Detail => {
  const found = rows(grant).find((candidate) => candidate.name === name);
  assert.ok(found, name);
  return found;
};

/**
 * Changes the time_constraint of the fixture stream where the issued grant carries one. The case also issues the same
 * streams with no time bound as a control (so a refusal below belongs to the bounds), and that grant has none to change.
 */
function changeConstraint(grant: Detail, change: (constraint: Detail) => Detail): void {
  const issued = rowNamed(grant, "fixture_items");
  if (issued.time_constraint !== undefined) {
    issued.time_constraint = change(issued.time_constraint as Detail);
  }
}

/** The grant-shape records and the case that cites each one. */
const CLOSED: readonly (readonly [string, string])[] = [
  ["AS-3a", "7-1378-4"],
  ["AS-3a", "7-1379-4"],
  ["AS-3a", "7-1379-5"],
  ["AS-3a", "7-1379-7"],
  ["AS-3a", "7-1380-4"],
  ["AS-3a", "7-1385-5"],
  ["AS-3a", "7-1386-5"],
  ["AS-3a", "7-1390-4"],
  ["AS-3a", "7-1391-7"],
  ["AS-3a", "7-1397-5"],
  ["AS-3a", "7-1398-4"],
  ["AS-3a", "7-1399-6"],
  ["AS-27f", "7-1402-4"],
  ["AS-27f", "7-1402-5"],
  ["AS-27f", "7-1402-6"],
  ["AS-27f", "7-1402-7"],
];

test("every closed grant-shape record passes on the conforming stand-in", async () => {
  const outcomes = await Promise.all(
    CLOSED.map(([caseId, recordId]) => outcomeOf(caseId, recordId, createAuthorizationStandIn()))
  );
  CLOSED.forEach(([caseId, recordId], index) => {
    // 7-1398-4 needs a reviewed grant with two independently verified instances of one stream (b63b9408fb); this
    // stand-in grants one instance per stream, so the record stays Not run while its faults still fail it.
    assert.equal(outcomes[index], recordId === "7-1398-4" ? "not-run" : "pass", `${caseId} ${recordId}`);
  });
});

// Each fault changes one thing in the issued grant. The named record fails; the neighbour passes.
const SHAPE_FAULTS: readonly {
  readonly label: string;
  readonly caseId: string;
  readonly fails: string;
  readonly neighbour: string;
  readonly change: (grant: Detail) => void;
}[] = [
  {
    label: "a subject with a second member",
    caseId: "AS-3a",
    fails: "7-1378-4",
    neighbour: "7-1379-4",
    change: (grant) => {
      grant.subject = { id: "subject-1", extra: "x" };
    },
  },
  {
    label: "a client with a member outside client_id and client_display",
    caseId: "AS-3a",
    fails: "7-1379-4",
    neighbour: "7-1378-4",
    change: (grant) => {
      grant.client = { ...(grant.client as Detail), extra: "x" };
    },
  },
  {
    label: "a client_display whose name differs from the one shown in consent",
    caseId: "AS-3a",
    fails: "7-1379-5",
    neighbour: "7-1379-7",
    change: (grant) => {
      const client = grant.client as Detail;
      client.client_display = { ...(client.client_display as Detail), name: "Other" };
    },
  },
  {
    label: "a policy_uri retained as a different URI than the one displayed",
    caseId: "AS-3a",
    fails: "7-1379-7",
    neighbour: "7-1378-4",
    change: (grant) => {
      const client = grant.client as Detail;
      client.client_display = {
        ...(client.client_display as Detail),
        policy_uri: "https://elsewhere.conformance.invalid/privacy",
      };
    },
  },
  {
    label: "a source with a member beyond kind and id",
    caseId: "AS-3a",
    fails: "7-1380-4",
    neighbour: "7-1378-4",
    change: (grant) => {
      grant.source = { ...(grant.source as Detail), extra: "x" };
    },
  },
  {
    label: "an empty processing_permissions list",
    caseId: "AS-3a",
    fails: "7-1385-5",
    neighbour: "7-1390-4",
    change: (grant) => {
      grant.processing_permissions = [];
    },
  },
  {
    label: "a wildcard field in a stream",
    caseId: "AS-3a",
    fails: "7-1386-5",
    neighbour: "7-1397-5",
    change: (grant) => {
      row(grant).fields = [...(row(grant).fields as string[]), "*"];
    },
  },
  {
    label: "grantors on a grant the subject approved for themselves",
    caseId: "AS-3a",
    fails: "7-1390-4",
    neighbour: "7-1385-5",
    change: (grant) => {
      grant.grantors = [{ id: "representative-1", capacity: "guardian" }];
    },
  },
  {
    label: "a processing permission carried under extensions",
    caseId: "AS-3a",
    fails: "7-1391-7",
    neighbour: "7-1390-4",
    change: (grant) => {
      grant.extensions = { "https://pdpp.dev/processing/ai_training": {} };
    },
  },
  {
    label: "a stream name that is a wildcard",
    caseId: "AS-3a",
    fails: "7-1397-5",
    neighbour: "7-1386-5",
    change: (grant) => {
      row(grant).name = "*";
    },
  },
  {
    label: "an instance handle listed twice",
    caseId: "AS-3a",
    fails: "7-1398-4",
    neighbour: "7-1397-5",
    change: (grant) => {
      row(grant).instance_ids = ["handle-1", "handle-1"];
    },
  },
  {
    label: "a field named by a nested path",
    caseId: "AS-3a",
    fails: "7-1399-6",
    neighbour: "7-1397-5",
    change: (grant) => {
      row(grant).fields = ["id", "payload.title"];
    },
  },
  {
    label: "a time_constraint with a member beyond field, type and bounds",
    caseId: "AS-27f",
    fails: "7-1402-4",
    neighbour: "7-1402-6",
    change: (grant) => {
      changeConstraint(grant, (constraint) => ({ ...constraint, note: "x" }));
    },
  },
  {
    label: "a time_constraint without its field",
    caseId: "AS-27f",
    fails: "7-1402-5",
    neighbour: "7-1402-6",
    change: (grant) => {
      changeConstraint(grant, ({ field: _omitted, ...rest }) => rest);
    },
  },
  {
    label: "a date field whose time_constraint type is date-time",
    caseId: "AS-27f",
    fails: "7-1402-6",
    // 7-1402-4 also judges that the date field's constraint has type date, so the wrong type fails it as well.
    neighbour: "7-1402-5",
    change: (grant) => {
      changeConstraint(grant, (constraint) => ({ ...constraint, type: "date-time" }));
    },
  },
  {
    label: "a date-typed time_constraint whose since bound is a date-time",
    caseId: "AS-27f",
    fails: "7-1402-7",
    neighbour: "7-1402-6",
    change: (grant) => {
      changeConstraint(grant, (constraint) => ({ ...constraint, since: "2026-01-01T00:00:00Z" }));
    },
  },
];

for (const fault of SHAPE_FAULTS) {
  test(`${fault.fails} fails for ${fault.label}, and ${fault.neighbour} still passes`, async () => {
    const family = grantRewrite(fault.change);
    assert.equal(await outcomeOf(fault.caseId, fault.fails, family), "fail");
    assert.equal(await outcomeOf(fault.caseId, fault.neighbour, grantRewrite(fault.change)), "pass");
  });
}
