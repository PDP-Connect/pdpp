// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Separated-named cases whose duty is unconditional run on a verifiably co-located target through the local-equivalent
// route (Core 1957, 2006): the grant the AS issued and the list the RS served are the product's own answers.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const MANIFEST = {
  kind: "role-manifest",
  source: "synthetic AS/RS role inventory",
  observedState: "co-located",
  sha256: "7".repeat(64),
} as const;

function withMembers(members: Record<string, unknown>): TargetAdapter {
  const target = new SelfTestAdapter();
  return Object.create(target, Object.fromEntries(Object.entries(members).map(([key, value]) => [key, { value }])));
}

function colocated(family: ResourcesFamily): TargetAdapter {
  return withMembers({
    families: { resources: family },
    applicability: { topology: { state: "co-located", evidence: [MANIFEST] } },
  });
}

const caseOf = (slug: string) => {
  const found = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) => caseId.endsWith(`/${slug}`));
  assert.ok(found, slug);
  return found;
};

async function verdict(slug: string, family: ResourcesFamily) {
  const result = await runCase(caseOf(slug), makeContext(colocated(family), []));
  return { name: legacyOutcomeName(result.outcome), detail: legacyDetail(result), result };
}

for (const type of ["date", "date-time"] as const) {
  const slug = `separated-${type}-window-uses-introspected-constraint`;
  test(`${slug}: a co-located RS passes on its own list answers; a dropped window fails`, async (t) => {
    const honest = await startResourceStandIn();
    t.after(honest.close);
    const good = await verdict(slug, honest);
    assert.equal(good.name, "pass", good.detail);
    assert.ok(good.result.evidence?.length, "a pass cites the exchanges it decided on");
    const byRecord = (good.result as { byRecord?: Record<string, { outcome: string }> }).byRecord;
    assert.equal(byRecord?.["7.10-1"]?.outcome, "pass", "the exact-membership comparison decides 7.10-1");
    assert.equal(byRecord?.["7.10-2"]?.outcome, "pass", "the withheld invalid values decide 7.10-2");

    const broken = await startResourceStandIn();
    t.after(broken.close);
    broken.fault("RS-22a");
    const bad = await verdict(slug, broken);
    assert.equal(bad.name, "fail", bad.detail);
  });
}

test("a window with no record inside it, or none outside it, decides nothing", async (t) => {
  const peer = await startResourceStandIn();
  t.after(peer.close);
  const family: ResourcesFamily = {
    ...peer,
    fixture: {
      ...peer.fixture,
      cast: {
        ...peer.fixture.cast,
        time: {
          ...peer.fixture.cast.time,
          probes: peer.fixture.cast.time.probes.map((probe) => ({
            ...probe,
            range:
              probe.range.since.length === 10
                ? { since: "1999-01-01", until: "1999-01-02" }
                : { since: "1999-01-01T00:00:00Z", until: "1999-01-02T00:00:00Z" },
          })),
        },
      },
    },
  };
  const none = await verdict("separated-date-window-uses-introspected-constraint", family);
  assert.equal(none.name, "not-verified", none.detail);
});

test("separated-context-includes-exact-approved-time-type-and-bounds: the issued grant keeps the approved window", async (t) => {
  const slug = "separated-context-includes-exact-approved-time-type-and-bounds";
  const honest = await startResourceStandIn();
  t.after(honest.close);
  const good = await verdict(slug, honest);
  assert.equal(good.name, "pass", good.detail);

  const peer = await startResourceStandIn();
  t.after(peer.close);
  const changed: ResourcesFamily = {
    ...peer,
    async grant(selection) {
      const issued = await peer.grant(selection);
      const grant = issued.issuedGrant as { streams: { time_constraint?: Record<string, unknown> }[] };
      return {
        ...issued,
        issuedGrant: {
          ...grant,
          streams: grant.streams.map((stream) =>
            stream.time_constraint
              ? { ...stream, time_constraint: { ...stream.time_constraint, until: "2030-01-01T00:00:00Z" } }
              : stream
          ),
        },
      };
    },
  };
  const bad = await verdict(slug, changed);
  assert.equal(bad.name, "fail", bad.detail);
});

test("a target that does not declare co-location keeps the separated gate", async (t) => {
  const peer = await startResourceStandIn();
  t.after(peer.close);
  const adapter = withMembers({ families: { resources: peer } });
  const result = await runCase(caseOf("separated-date-window-uses-introspected-constraint"), makeContext(adapter, []));
  assert.notEqual(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

const MALFORMED = "separated-malformed-required-fields-fail-closed";

test(`${MALFORMED}: a co-located AS that refuses the malformed declaration reads not-run, naming the missing peer`, async (t) => {
  const peer = await startResourceStandIn();
  t.after(peer.close);
  const adapter = withMembers({
    families: { resources: peer },
    applicability: { topology: { state: "co-located", evidence: [MANIFEST] } },
    submitDeclarationDocument: (document: Record<string, unknown>) => {
      const streams = document.streams as { schema: { required?: unknown[] } }[];
      const required = streams[0]?.schema.required ?? [];
      const bad = new Set(required).size !== required.length || required.some((name) => typeof name !== "string");
      return Promise.resolve(
        bad
          ? { accepted: false, status: 400, errorCode: "invalid_declaration", decisionSource: "decoded-admission" }
          : { accepted: true, status: 200, decisionSource: "decoded-admission" }
      );
    },
  });
  const result = await runCase(caseOf(MALFORMED), makeContext(adapter, []));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.match(legacyDetail(result), /suite peer AS/u);
});

test(`${MALFORMED}: a co-located AS that accepts the malformed declaration cannot be judged on the RS read`, async (t) => {
  const peer = await startResourceStandIn();
  t.after(peer.close);
  const adapter = withMembers({
    families: { resources: peer },
    applicability: { topology: { state: "co-located", evidence: [MANIFEST] } },
    submitDeclarationDocument: () =>
      Promise.resolve({ accepted: true, status: 200, decisionSource: "decoded-admission" }),
  });
  const result = await runCase(caseOf(MALFORMED), makeContext(adapter, []));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.match(legacyDetail(result), /no ordinary control issues a client grant/u);
});

test(`${MALFORMED}: a refused baseline decides nothing`, async (t) => {
  const peer = await startResourceStandIn();
  t.after(peer.close);
  const adapter = withMembers({
    families: { resources: peer },
    applicability: { topology: { state: "co-located", evidence: [MANIFEST] } },
    submitDeclarationDocument: () =>
      Promise.resolve({
        accepted: false,
        status: 400,
        errorCode: "invalid_declaration",
        decisionSource: "decoded-admission",
      }),
  });
  const result = await runCase(caseOf(MALFORMED), makeContext(adapter, []));
  assert.notEqual(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  assert.notEqual(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

test("a separated-introspection fixture alone does not move a co-located target off its local route", async (t) => {
  const slug = "separated-date-window-uses-introspected-constraint";
  const honest = await startResourceStandIn();
  t.after(honest.close);
  const fixtureOnly = withMembers({
    families: { resources: honest },
    applicability: { topology: { state: "co-located", evidence: [MANIFEST] } },
    separatedIntrospectionFixture: async () => undefined,
  });
  const local = await runCase(caseOf(slug), makeContext(fixtureOnly, []));
  assert.equal(legacyOutcomeName(local.outcome), "pass", legacyDetail(local));

  const flagged = withMembers({
    families: { resources: honest },
    applicability: { topology: { state: "co-located", evidence: [MANIFEST] } },
    capabilities: { ...new SelfTestAdapter().capabilities, separatedDeployment: true },
    separatedIntrospectionFixture: async () => undefined,
  });
  const separated = await runCase(caseOf(slug), makeContext(flagged, []));
  assert.notEqual(legacyOutcomeName(separated.outcome), "pass", legacyDetail(separated));
  assert.ok(!separated.evidence?.length, "the separated path ran, not the local read");
});

test("a separated-only case is Not applicable on a co-located target even when an introspection capture is exposed", async () => {
  const fixtureOnly = withMembers({
    applicability: { topology: { state: "co-located", evidence: [MANIFEST] } },
    separatedIntrospectionFixture: async () => undefined,
  });
  for (const slug of ["separated-instance-binding-faults-fail-closed", "separated-unknown-detail-type-does-not-authorize-read"]) {
    const verdict = await runCase(caseOf(slug), makeContext(fixtureOnly, []));
    assert.equal(verdict.outcome, "not-applicable", `${slug}: ${legacyDetail(verdict)}`);
  }
});
