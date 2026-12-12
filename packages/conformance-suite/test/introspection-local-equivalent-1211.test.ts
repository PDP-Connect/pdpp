// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A co-located product changes the state its resource server resolves in its own process (a stored token kind, a stored
// grant document) instead of asking a cooperating authorization server to change an answer. Its facet declares
// `localEquivalent` and stops, with a typed reason, for any change it cannot make. The cases then judge each read from the
// product's HTTP answer alone: no RS-to-AS call is required, and a change the facet cannot make leaves its record not run.

import assert from "node:assert/strict";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { IntrospectionAnswerChange, ResourceFault, ResourcesFamily } from "../src/harness/families/resources.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { SEPARATED_HANDLE_CASE } from "../src/tests/resource-family-introspection.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const MANIFEST = {
  kind: "role-manifest",
  source: "synthetic AS/RS role inventory",
  observedState: "co-located",
  sha256: "7".repeat(64),
} as const;
const APPLICABILITY = { topology: { state: "co-located", evidence: [MANIFEST] } } as const;

const KIND = "8.1-4/rs-enforces-activity-and-kind-from-the-answer";
const CONTEXT = "8.L2006b/rs-enforces-the-grant-context-from-the-answer";
/** The changes a Vana throwaway server can make in its stored state. */
const STORED: ReadonlySet<IntrospectionAnswerChange> = new Set([
  "kind-unknown",
  "kind-case",
  "floor-not-granted",
  "floor-not-array",
  "floor-absent",
  "floor-non-string",
  "floor-duplicate",
  "grant-major",
  "inactive",
  "declaration-revision",
  "floor-emptied",
]);

/** The stand-in's facet, declared co-located: it records no calls and makes only the stored changes. */
type Trace = ResourcesFamily["introspection"] extends infer F ? (F extends { outbound?: infer O } ? O : never) : never;

/** A host trace of the server's connect calls: `connects` is what it opened while the case ran. DNS is excepted by the suite. */
const trace = (connects: readonly { family: string; address: string; port: number }[] = []): NonNullable<Trace> => {
  let seen = 0;
  return { mark: async () => (seen += 1), since: async () => connects };
};

function colocated(
  resources: ResourcesFamily,
  declared = true,
  outbound: Trace | null = trace(),
  stored: ReadonlySet<IntrospectionAnswerChange> = STORED
): ResourcesFamily {
  const facet = resources.introspection;
  assert.ok(facet);
  return {
    ...resources,
    openSeparatedResources: undefined,
    introspection: {
      ...facet,
      ...(declared ? { localEquivalent: true as const } : {}),
      ...(outbound ? { outbound } : {}),
      calls: () => [],
      answer: (token: string, change: IntrospectionAnswerChange, selector?: string) => {
        if (!stored.has(change)) {
          throw stop.control(`resources.introspection.answer.${change}`, "A cooperating authorization server control");
        }
        return facet.answer(token, change, selector);
      },
    },
  } as unknown as ResourcesFamily;
}

async function outcomes(
  caseId: string,
  fault?: ResourceFault,
  declared = true,
  outbound: Trace | null = trace(),
  stored: ReadonlySet<IntrospectionAnswerChange> = STORED
) {
  const probe = RESOURCE_CASES.find((item) => item.caseId === caseId);
  assert.ok(probe, caseId);
  const resources = await startResourceStandIn();
  try {
    resources.fault(fault);
    const rows = await runFamilyAssertions(probe, {
      families: { resources: colocated(resources, declared, outbound, stored) },
      applicability: APPLICABILITY,
    });
    return Object.fromEntries(rows.map((row) => [row.caseId.slice(caseId.length + 1), row.outcome]));
  } finally {
    await resources.close();
  }
}

test("a stored required_fields entry the grant does not list is refused from the product's answer alone", async () => {
  const clean = await outcomes(CONTEXT);
  // The malformed and absent floors are stored changes too (isolated control): each record is decided by the read's answer.
  for (const id of ["8.3-12", "8.3-13", "8.3-14", "8.3-15", "8.L2426a", "RS-30a", "RS-30b"]) {
    assert.equal(clean[id], "pass", id);
  }
  assert.equal(clean["8.L2006b"], "not-applicable");
  assert.equal(clean["8.L2002d"], "not-applicable");
  assert.equal(clean["8.3-7"], "not-applicable");
  assert.equal(clean["8.3-17b"], "not-applicable");
  assert.equal((await outcomes(CONTEXT, "8.3-13"))["8.3-13"], "fail");
  for (const fault of ["8.3-12", "8.3-14", "8.3-15"] as const) {
    const seeded = await outcomes(CONTEXT, fault);
    assert.equal(seeded[fault], "fail", fault);
    assert.equal(seeded["RS-30b"], "fail", `RS-30b under ${fault}`);
  }
});

test("without the stored floor changes the malformed-floor records stay not run", async () => {
  const narrow = new Set(STORED);
  for (const change of ["floor-not-array", "floor-absent", "floor-non-string", "floor-duplicate"] as const) narrow.delete(change);
  const rows = await outcomes(CONTEXT, undefined, true, trace(), narrow);
  for (const id of ["8.3-12", "8.3-14", "8.3-15", "8.L2426a", "RS-30a", "RS-30b"]) {
    assert.equal(rows[id], "not-run", id);
  }
  assert.equal(rows["8.3-13"], "pass");
});

test("the separated-only records are not applicable only after the server's connections were measured", async () => {
  const connected = await outcomes(CONTEXT, undefined, true, trace([{ family: "inet", address: "10.0.0.7", port: 8443 }]));
  const unmeasured = await outcomes(CONTEXT, undefined, true, null);
  const dns = await outcomes(CONTEXT, undefined, true, trace([{ family: "inet", address: "127.0.0.53", port: 53 }]));
  for (const id of ["8.L2002d", "8.3-7", "8.3-17b"]) {
    assert.notEqual(connected[id], "not-applicable", `${id} with a connection`);
    assert.notEqual(unmeasured[id], "not-applicable", `${id} unmeasured`);
    assert.equal(dns[id], "not-applicable", `${id} with only DNS`);
  }
});

test("a stored unrecognized or case-differing token kind is refused from the product's answer alone", async () => {
  const clean = await outcomes(KIND);
  assert.equal(clean["8.3-19"], "pass");
  assert.equal(clean["8.L2016e"], "pass");
  // 8.L1961a joins the two other kinds a stored change can make; the absent-kind arm cannot be stored.
  assert.equal(clean["8.L1961a"], "pass");
  assert.equal((await outcomes(KIND, "8.3-19"))["8.L1961a"], "fail");
  assert.equal(clean["8.L1959a"], "pass");
  assert.equal((await outcomes(KIND, "8.3-19"))["8.3-19"], "fail");
  assert.equal((await outcomes(KIND, "8.L2016e"))["8.L2016e"], "fail");
});

test("without the co-located declaration the same facet still needs a captured RS-to-AS call", async () => {
  const clean = await outcomes(CONTEXT, undefined, false);
  assert.equal(clean["8.3-13"], "not-run");
  const kinds = await outcomes(KIND, undefined, false);
  assert.equal(kinds["8.3-19"], "not-run");
});

function coLocatedTarget(resources: ResourcesFamily): TargetAdapter {
  const adapter = new SelfTestAdapter();
  return Object.create(adapter, {
    capabilities: { value: { ...adapter.capabilities, separatedDeployment: false } },
    applicability: { value: APPLICABILITY },
    families: { value: { resources } },
  }) as TargetAdapter;
}

async function grantMajor(ignoresMajor = false, declared = true) {
  const probe = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-grant-major-is-independent-of-request-contract")
  );
  assert.ok(probe);
  const resources = await startResourceStandIn(undefined, undefined, ignoresMajor ? { separated: "ignore-grant-version" } : {});
  try {
    const result = await runCase(probe, makeContext(coLocatedTarget(colocated(resources, declared)), []));
    return legacyOutcomeName(result.outcome);
  } finally {
    await resources.close();
  }
}

test("a stored grant of an unsupported major is refused 400 unsupported_version with the supported contract named", async () => {
  assert.equal(await grantMajor(), "pass");
  assert.equal(await grantMajor(true), "fail");
});

test("an unsupported-major read needs the facet's co-located declaration", async () => {
  assert.equal(await grantMajor(false, false), "not-verified");
});

test("a measured co-located target leaves the separated-only handle records not applicable; an unmeasured one does not", async () => {
  const resources = await startResourceStandIn();
  try {
    const unmeasured = await runFamilyAssertions(SEPARATED_HANDLE_CASE, {
      families: { resources: colocated(resources, true, null) },
      applicability: APPLICABILITY,
    });
    assert.notEqual(unmeasured.find(({ caseId }) => caseId.endsWith("@8.3-17a"))?.outcome, "not-applicable");
    assert.notEqual(unmeasured.find(({ caseId }) => caseId.endsWith("@D1a-6"))?.outcome, "not-applicable");
    const rows = await runFamilyAssertions(SEPARATED_HANDLE_CASE, {
      families: { resources: colocated(resources) },
      applicability: APPLICABILITY,
    });
    const byId = (id: string) => rows.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
    assert.equal(byId("8.3-17a"), "not-applicable");
    assert.equal(byId("RS-24a"), "not-applicable");
    assert.equal(byId("RS-24b"), "not-applicable");
    assert.equal(byId("D1a-6"), "not-applicable");
    assert.equal(byId("8.L2014c"), undefined);
  } finally {
    await resources.close();
  }
});

test("8.L1957a is decided by the co-located server resolving a revoked bearer itself", async () => {
  const clean = await outcomes("8.L2006c/rs-resolves-each-request-with-one-authenticated-introspection");
  assert.equal(clean["8.L1957a"], "pass");
  assert.equal(clean["8.L2006c"], "not-applicable");
});
