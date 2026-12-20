// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import type { SeparatedResourceFault } from "../src/harness/standins/resources-separated.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import type { ApplicabilityDeclarations } from "../src/requirements/applicability.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { AUTHENTICATED_SCOPE_CASES } from "../src/tests/resource-family-authenticated-scope.ts";
import { cacheLapse, SEPARATED_RESOURCE_CASES } from "../src/tests/resource-family-separated.ts";
import { bearer, behind, json, parsed, rowsOf } from "./fixtures/resource-front.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";

// The stand-in caches introspection for 1 s here, so the cases that wait for the cache to lapse wait 1.5 s, not 63 s.
const SHORT_CACHE_SECONDS = 1;
cacheLapse.seconds = 1.5;
const ID = "8.L2014c";
const CASE = "8.L2014c/owner-list-follows-remaining-bindings";
const CAPTURED_OMISSION = /captured AS answer omitted the tested binding/u;
const HTTP_REPLY = /HTTP 200/u;
const LOOKUP = /RS-to-AS introspection|peer authorization server served/u;
const PROTECTED_READ = /GET .* → HTTP/u;
const MISSING_SEPARATED = /Target exposes no separated resource fixture/u;
// RS-3b asks for a local equivalent when it is not shown separated; its missing input names that, not the separated fixture.
const MISSING_LOCAL_EQUIVALENT = /Target exposes no correlated local-equivalent lookup and resource reply/u;
const isRs3b = (caseId: string) => caseId.endsWith("@RS-3b") || caseId.startsWith("RS-3b/");
const MISSING_GRANT_LIST = /owner's own list of the client grants/u;

test("the resource plan judges omitted owner bindings on the list response", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const entry = plan.entries.find(({ record }) => record.id === ID);
  assert.ok(entry?.kind === "cases" && entry.cases.some(({ caseId }) => caseId === CASE));
});

for (const fault of [false, true]) {
  test(`the owner list follows the remaining binding (seeded fault: ${fault})`, async () => {
    const probe = FAMILY_CASES.resources?.find(({ caseId }) => caseId === CASE);
    const sibling = FAMILY_CASES.resources?.find(({ caseId }) =>
      caseId.endsWith("/separated-reads-need-introspected-bindings")
    );
    assert.ok(probe && sibling);
    let authorizedRow: Record<string, unknown> | undefined;
    let changed = 0;
    await behind(
      (peer) => ({
        edit: (exchange, answer) => {
          const { instances, records, streams } = peer.fixture.cast;
          if (
            !fault ||
            changed !== 0 ||
            answer.status !== 200 ||
            bearer(exchange) !== peer.ownerToken ||
            !exchange.url.pathname.endsWith(`/streams/${encodeURIComponent(streams.primary)}/records`)
          ) {
            return answer;
          }
          const body = parsed(answer);
          const rows = rowsOf(body);
          const target = rows.find(({ instance_id, id }) => instance_id === instances.first && id === records.shared);
          if (target) {
            authorizedRow = target;
          } else if (authorizedRow) {
            changed += 1;
            return json(answer, { ...body, data: [...rows, authorizedRow] });
          }
          return answer;
        },
      }),
      async (family) => {
        const [result] = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
        assert.equal(result?.outcome, fault ? "fail" : "pass", JSON.stringify(result));
        assert.equal(changed, fault ? 1 : 0);
        if (result?.outcome === "pass") {
          const evidence = JSON.stringify(result.evidence);
          assert.match(evidence, CAPTURED_OMISSION);
          assert.match(evidence, HTTP_REPLY);
          assert.ok(!evidence.includes(family.fixture.cast.records.shared));
        }
        const [other] = await runLegacyFamilyAssertions(sibling, { families: { resources: family } });
        assert.equal(other?.outcome, "pass", JSON.stringify(other));
      }
    );
  });
}

const separatedIds = SEPARATED_RESOURCE_CASES.flatMap(({ requirements }) => requirements.map(({ id }) => id));

function roleManifest(state: "separated" | "co-located"): ApplicabilityDeclarations {
  return {
    topology: {
      state,
      evidence: [
        { kind: "role-manifest", observedState: state, source: "fixture deployment manifest", sha256: "a".repeat(64) },
      ],
    },
  };
}

async function runSeparated(
  family: ResourcesFamily,
  cases = SEPARATED_RESOURCE_CASES,
  applicability?: ApplicabilityDeclarations
) {
  const decisions: LegacyAssertionResult[] = [];
  for (const probe of cases) {
    assert.ok(FAMILY_CASES.resources?.includes(probe));
    const adapter = { families: { resources: family }, ...(applicability && { applicability }) };
    // biome-ignore lint/performance/noAwaitInLoops: each case owns the clock and captures in turn.
    decisions.push(...(await runLegacyFamilyAssertions(probe, adapter)));
  }
  return decisions;
}

test("the separated capability gives every record a case and evidence from the proper boundary", async () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  assert.equal(separatedIds.length, 13);
  for (const id of separatedIds) {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.equal(entry?.kind, "cases", id);
  }
  const fixture = await startResourceStandIn();
  try {
    const decisions = await runSeparated(fixture);
    for (const result of decisions) {
      if (isRs3b(result.caseId)) {
        assert.equal(result.outcome, "not-applicable", JSON.stringify(result));
        assert.equal(result.condition.coreLine, 2581);
        continue;
      }
      assert.equal(result.outcome, "pass", JSON.stringify(result));
      const evidence = JSON.stringify(result.evidence);
      assert.match(evidence, LOOKUP);
      assert.match(evidence, PROTECTED_READ);
      assert.ok(!evidence.includes(fixture.ownerToken ?? "fixture-missing-owner-token"));
      assert.ok(!evidence.includes(fixture.fixture.cast.records.shared));
    }
  } finally {
    await fixture.close();
  }
});

test("a target without separated controls names the missing input and a known co-located target uses Core conditions", async () => {
  const fixture = await startResourceStandIn();
  try {
    const { openSeparatedResources: _open, ...absent } = fixture;
    for (const result of await runSeparated(absent)) {
      // The bearer-format case judges the product's plain Bearer and Basic answers without a fixture (Core 1957).
      if (result.caseId.includes("separated-owner-and-client-use-bearer-format")) {
        assert.equal(result.outcome, "pass", JSON.stringify(result));
        continue;
      }
      assert.equal(result.outcome, "not-verified");
      assert.match(result.missingInput, isRs3b(result.caseId) ? MISSING_LOCAL_EQUIVALENT : MISSING_SEPARATED);
      assert.notEqual(result.cause, "suite");
    }
    const decisions = await runSeparated(
      { ...absent, resourceTopology: "co-located" },
      SEPARATED_RESOURCE_CASES,
      roleManifest("co-located")
    );
    for (const result of decisions) {
      if (result.outcome === "not-verified") {
        assert.ok(result.missingInput.includes("local-equivalent"), result.missingInput);
      }
    }
    const inapplicable = decisions.filter(({ outcome }) => outcome === "not-applicable");
    assert.deepEqual(
      inapplicable.map(({ caseId }) => caseId.split("@").at(-1)),
      ["RS-3a", "S10-token-security-1", "S10-token-security-2"]
    );
    assert.ok(
      decisions.some(
        (result) =>
          isRs3b(result.caseId) &&
          result.outcome === "not-verified" &&
          result.missingInput.includes("local-equivalent")
      )
    );
  } finally {
    await fixture.close();
  }
});

function resultFor(results: readonly LegacyAssertionResult[], id: string) {
  const result = results.find(
    ({ caseId }) => caseId.endsWith(`@${id}`) || (!caseId.includes("@") && caseId.startsWith(`${id}/`))
  );
  assert.ok(result, id);
  return result;
}

test("only manifested or actually captured separation excludes the local-equivalent duty", async () => {
  const fixture = await startResourceStandIn();
  try {
    const authority = SEPARATED_RESOURCE_CASES.filter(({ requirements }) =>
      requirements.some(({ id }) => id === "RS-3a" || id === "RS-3b")
    );
    const { openSeparatedResources: _open, ...absent } = fixture;
    const declared = await runSeparated({ ...absent, resourceTopology: "separated" }, authority);
    assert.equal(resultFor(declared, "RS-3b").outcome, "not-verified");
    // A manifest counts when the target also takes the separated route (declared topology); with neither a fixture nor that
    // declaration the case judges the local equivalent and the manifest is not consulted (resource-family-separated.ts:342).
    const evidenced = await runSeparated({ ...absent, resourceTopology: "separated" }, authority, roleManifest("separated"));
    assert.equal(resultFor(evidenced, "RS-3b").outcome, "not-applicable");
    assert.equal(resultFor(declared, "RS-3a").outcome, "not-verified");

    const opened = await runSeparated({ ...fixture, resourceTopology: "co-located" }, authority);
    assert.equal(resultFor(opened, "RS-3b").outcome, "not-applicable");
    assert.equal(resultFor(opened, "RS-3a").outcome, "pass");

    const failedIssue = await runSeparated(
      {
        ...fixture,
        grant: () => Promise.reject(new Error("Fixture cannot issue")),
      },
      authority
    );
    assert.equal(resultFor(failedIssue, "RS-3b").outcome, "not-verified");
    assert.equal(resultFor(failedIssue, "RS-3a").outcome, "not-verified");
  } finally {
    await fixture.close();
  }
});

test("client-only separated captures preserve client verdicts and name the absent owner operation", async () => {
  const fixture = await startResourceStandIn();
  try {
    const open = fixture.openSeparatedResources;
    assert.ok(open);
    const decisions = await runSeparated({
      ...fixture,
      openSeparatedResources: async () => ({ ...(await open()), ownerSelfExport: false }),
    });
    assert.equal(resultFor(decisions, "RS-3a").outcome, "pass");
    assert.equal(resultFor(decisions, "RS-24b").outcome, "pass");
    for (const id of ["8.L1958a", "RS-4", "8.L2028b", "RS-24a", "RS-24c"]) {
      const result = resultFor(decisions, id);
      assert.equal(result.outcome, "not-verified", id);
      assert.ok(result.missingInput.includes("self-export"), result.missingInput);
    }
  } finally {
    await fixture.close();
  }
});

const faults: readonly {
  fault: SeparatedResourceFault;
  fails: readonly string[];
  sibling: string;
}[] = [
  { fault: "authenticate-protected-token", fails: ["RS-3a", "S10-token-security-1"], sibling: "S10-token-security-2" },
  { fault: "enforce-issued-grant", fails: ["RS-3a", "S10-token-security-1"], sibling: "S10-token-security-2" },
  { fault: "omit-lookup", fails: ["RS-3a", "S10-token-security-1"], sibling: "S10-token-security-2" },
  { fault: "lookup-again", fails: ["RS-3a", "S10-token-security-2"], sibling: "S10-token-security-1" },
  { fault: "derive-kind-locally", fails: ["8.L1958a", "RS-4"], sibling: "8.L2028b" },
  { fault: "accept-unknown-kind", fails: ["RS-4"], sibling: "8.L1958a" },
  { fault: "interpret-declaration-version", fails: ["7-1469-1"], sibling: "8.L2028b" },
  { fault: "ignore-grant-version", fails: ["7-1469-1"], sibling: "8.L2028b" },
  { fault: "ignore-http-version", fails: ["7-1469-1"], sibling: "8.L2028b" },
  { fault: "ignore-client-binding", fails: ["RS-24a"], sibling: "RS-24b" },
  { fault: "ignore-owner-binding", fails: ["RS-24a"], sibling: "RS-24c" },
  { fault: "ignore-missing-owner-binding", fails: ["RS-24c"], sibling: "RS-24a" },
  { fault: "ignore-missing-client-binding", fails: ["RS-24b"], sibling: "RS-24c" },
  { fault: "ignore-unstored-client-binding", fails: ["RS-24b"], sibling: "RS-24a" },
  { fault: "trust-jwt-after-revocation", fails: ["8.L2018c"], sibling: "S10-token-security-5" },
  { fault: "use-expired-answer", fails: ["S10-token-security-5"], sibling: "8.L2018c" },
  { fault: "age-answer-from-receipt", fails: ["S10-token-security-5"], sibling: "8.L2018c" },
];
const isolatedArms: Partial<Record<SeparatedResourceFault, string>> = {
  "ignore-client-binding": "client handle",
  "ignore-owner-binding": "owner handle",
  "ignore-missing-client-binding": "missing client binding",
  "ignore-unstored-client-binding": "unstored instance",
  "use-expired-answer": "exp bound",
  "age-answer-from-receipt": "60 seconds bound",
};
for (const { fault, fails, sibling } of faults) {
  test(`the separated probe detects ${fault} and preserves an unaffected sibling`, async () => {
    const fixture = await startResourceStandIn(undefined, undefined, { separated: fault });
    try {
      const ids = [...fails, sibling];
      const cases = SEPARATED_RESOURCE_CASES.filter(({ requirements }) =>
        requirements.some(({ id }) => ids.includes(id))
      );
      const decisions = await runSeparated(fixture, cases);
      for (const result of decisions.filter(({ caseId }) => ids.includes(caseId.split("@").at(-1) ?? ""))) {
        const id = result.caseId.split("@").at(-1) ?? "";
        assert.equal(result.outcome, id === sibling ? "pass" : "fail", JSON.stringify(result));
        const failedArm = isolatedArms[fault];
        if (result.outcome === "fail" && failedArm) {
          assert.ok(result.detail.includes(failedArm), JSON.stringify(result));
          assert.ok(result.evidence.some(({ observation }) => LOOKUP.test(observation)));
        }
      }
    } finally {
      await fixture.close();
    }
  });
}

for (const fault of [undefined, "accept-late-held-answer-for-record", "accept-late-held-answer-for-blob"] as const) {
  test(`D1a-7 judges both surfaces after the same held AS answer (${fault ?? "clean"})`, async (t) => {
    const fixture = await startResourceStandIn(undefined, undefined, fault ? { separated: fault } : {});
    t.after(fixture.close);
    const scenario = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some(({ id }) => id === "D1a-7"));
    assert.ok(scenario);
    const decisions = await runSeparated(fixture, [...SEPARATED_RESOURCE_CASES, scenario]);
    const result = resultFor(decisions, "D1a-7");
    assert.equal(result.outcome, fault ? "fail" : "pass", JSON.stringify(result));
    assert.deepEqual(
      decisions.filter(({ outcome }) => outcome === "fail").map(({ caseId }) => caseId),
      fault ? [result.caseId] : []
    );
    if (!fault) {
      const { openSeparatedResources: _open, ...absent } = fixture;
      const [missing] = await runLegacyFamilyAssertions(scenario, { families: { resources: absent } });
      assert.equal(missing?.outcome, "not-verified");
      assert.equal(missing.cause, "target");
      assert.match(missing.missingInput, MISSING_SEPARATED);
    }
  });
}

test("independent version controls use the configured unsupported values", async (t) => {
  const fixture = await startResourceStandIn();
  t.after(fixture.close);
  const open = fixture.openSeparatedResources;
  assert.ok(open);
  const cases = SEPARATED_RESOURCE_CASES.filter(({ requirements }) => requirements.some(({ id }) => id === "7-1469-1"));
  const withoutExclusions = await runSeparated(
    {
      ...fixture,
      openSeparatedResources: async () => {
        const { unsupportedVersions: _versions, ...facet } = await open();
        return facet;
      },
    },
    cases
  );
  const missing = resultFor(withoutExclusions, "7-1469-1");
  assert.equal(missing.outcome, "not-verified");
  assert.ok(missing.missingInput.includes("unsupported grant schema and HTTP contract versions"));
  const observed = await runSeparated(
    {
      ...fixture,
      openSeparatedResources: async () => ({
        ...(await open()),
        unsupportedVersions: { grantSchema: "2.0.0", httpContract: "2.0" },
      }),
    },
    cases
  );
  assert.equal(resultFor(observed, "7-1469-1").outcome, "pass");
});

test("an opaque declaration cannot exclude an observed signed JWT", async (t) => {
  const fixture = await startResourceStandIn();
  t.after(fixture.close);
  const open = fixture.openSeparatedResources;
  assert.ok(open);
  const cases = SEPARATED_RESOURCE_CASES.filter(({ requirements }) => requirements.some(({ id }) => id === "8.L2018c"));
  const replies = await runSeparated(
    {
      ...fixture,
      openSeparatedResources: async () => ({ ...(await open()), clientTokenFormat: "opaque" }),
    },
    cases
  );
  const verdict = resultFor(replies, "8.L2018c");
  assert.equal(verdict.outcome, "not-verified");
  assert.ok(verdict.missingInput.includes("issued bearer has a signed JWT shape"));
});

test("an owner comparison needs a seeded body outside the granted required fields", async (t) => {
  const fixture = await startResourceStandIn();
  t.after(fixture.close);
  const cases = SEPARATED_RESOURCE_CASES.filter(({ requirements }) => requirements.some(({ id }) => id === "8.L1958a"));
  const replies = await runSeparated(
    {
      ...fixture,
      fixture: {
        ...fixture.fixture,
        streams: fixture.fixture.streams.map((stream) =>
          stream.name === fixture.fixture.cast.streams.primary
            ? { ...stream, requiredFields: [...(stream.requiredFields ?? []), "body"] }
            : stream
        ),
      },
    },
    cases
  );
  const verdict = resultFor(replies, "8.L1958a");
  assert.equal(verdict.outcome, "not-verified");
  assert.ok(verdict.missingInput.includes("body outside the sampled client grant"));
});

const scopeSiblings = {
  "8.L1959c": "8.L1960a",
  "8.L1960a": "8.4-4a",
  "8.L1960b": "8.L1960a",
  "8.4-4a": "RS-12a",
  "8.4-4b": "8.4-4a",
  "RS-12a": "8.4-4a",
} as const;

for (const [id, sibling] of Object.entries(scopeSiblings) as [keyof typeof scopeSiblings, string][]) {
  test(`${id}: the captured authenticated scope decides the correlated protected reads`, async (t) => {
    const waits = [id, sibling].some((record) => record === "8.4-4b" || record === "8.L1960a")
      ? { positiveCacheSeconds: SHORT_CACHE_SECONDS }
      : {};
    const clean = await startResourceStandIn(undefined, undefined, waits);
    t.after(clean.close);
    const broken = await startResourceStandIn(undefined, undefined, { ...waits, separated: id });
    t.after(broken.close);
    const decide = async (record: string, family: ResourcesFamily) => {
      const planned = AUTHENTICATED_SCOPE_CASES.find(({ requirements }) => requirements[0]?.id === record);
      assert.ok(planned);
      const [verdict] = await runSeparated(family, [planned]);
      assert.ok(verdict);
      return verdict;
    };
    const good = await decide(id, clean);
    assert.equal(good.outcome, "pass", JSON.stringify(good));
    const bad = await decide(id, broken);
    assert.equal(bad.outcome, "fail", JSON.stringify(bad));
    const other = await decide(sibling, broken);
    assert.equal(other.outcome, "pass", JSON.stringify(other));
    const { openSeparatedResources: _open, ...withoutControl } = clean;
    const missing = await decide(id, withoutControl);
    if (id === "8.L1959c" || id === "8.L1960a") {
      // Without a separated fixture the case judges the product's own list, detail, sync and blob answers, or the
      // owner credentials the target arranged for one connection and one source (8.L1960a).
      assert.equal(missing.outcome, "pass", JSON.stringify(missing));
      return;
    }
    if (id === "8.L1960b") {
      // The co-located form needs the owner's own list of the client grants; the stand-in supplies none.
      assert.equal(missing.outcome, "not-verified");
      if (missing.outcome === "not-verified") {
        assert.equal(missing.cause, "target");
        assert.match(missing.missingInput, MISSING_GRANT_LIST);
      }
      return;
    }
    assert.equal(missing.outcome, "not-verified");
    if (missing.outcome === "not-verified") {
      assert.equal(missing.cause, "target");
      assert.match(missing.missingInput, MISSING_SEPARATED);
    }
  });
}

test("an owner scope capture that includes the outside source cannot decide RS isolation", async (t) => {
  const clean = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: SHORT_CACHE_SECONDS });
  t.after(clean.close);
  const open = clean.openSeparatedResources;
  const scope = clean.fixture.ownerQuery?.scope;
  const inside = scope?.insideIdentity;
  const outside = scope?.outside.find(({ boundary }) => boundary === "source")?.identity;
  assert.ok(open && inside && outside);
  const family: ResourcesFamily = {
    ...clean,
    async openSeparatedResources() {
      const facet = await open();
      return {
        ...facet,
        calls: () =>
          facet.calls().map((entry) => {
            if (
              entry.context?.subject !== inside.subject ||
              !entry.context.bindings.some(
                ({ source_id, rs_instance }) => source_id === inside.source && rs_instance === inside.connection
              )
            ) {
              return entry;
            }
            return {
              ...entry,
              context: {
                ...entry.context,
                bindings: [
                  ...entry.context.bindings,
                  {
                    source_id: outside.source,
                    rs_instance: outside.connection,
                    instance_id: "other-authorized-source",
                  },
                ],
              },
            };
          }),
      };
    },
  };
  const probe = AUTHENTICATED_SCOPE_CASES.find(({ requirements }) => requirements[0]?.id === "8.L1960a");
  assert.ok(probe);
  const [result] = await runSeparated(family, [probe]);
  assert.equal(result?.outcome, "not-verified", JSON.stringify(result));
  if (result?.outcome === "not-verified") {
    assert.equal(result.cause, "target");
    assert.ok(result.missingInput.includes("exactly the intended fixture record"));
  }
});

test("the held-answer case requires a captured revocation of the tested grant", async (t) => {
  const fixture = await startResourceStandIn();
  t.after(fixture.close);
  const open = fixture.openSeparatedResources;
  const scenario = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some(({ id }) => id === "D1a-7"));
  assert.ok(open && scenario);
  const { streams, instances } = fixture.fixture.cast;
  const stream = fixture.fixture.streams.find(({ name }) => name === streams.primary);
  const [result] = await runLegacyFamilyAssertions(scenario, {
    families: {
      resources: {
        ...fixture,
        openSeparatedResources: async () => {
          const facet = await open();
          const revoke = facet.revokeWithReceipt;
          assert.ok(revoke);
          const other = await fixture.grant([
            {
              name: streams.primary,
              fields: [...new Set([...(stream?.requiredFields ?? []), "id", "title"])],
              instanceIds: [instances.first],
            },
          ]);
          return { ...facet, revokeWithReceipt: () => revoke(other) };
        },
      },
    },
  });
  assert.equal(result?.outcome, "not-verified");
  assert.ok(result.missingInput.includes("tested grant's successful revocation"));
});
