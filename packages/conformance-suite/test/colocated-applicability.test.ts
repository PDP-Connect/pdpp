// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Applicability-vs-mechanism properties for the AS-3/AS-8/AS-9 introspection
// cases.
//
// Protected risk: conflating "this case has no way to observe the requirement
// on this target" with "this requirement does not apply to this target".
// AS-3, AS-8, and AS-9 are `applicability: "always"` in the requirement
// catalogue (catalog.ts) — every authorization server, co-located or
// separated, must issue a fully-expanded grant schema (AS-3), reflect
// revocation (AS-8), and bind tokens with the PDPP introspection extension
// (AS-9). Only the MECHANISM these cases use to observe that — RFC 7662
// introspection — is unavailable on a co-located target that exposes no
// introspection endpoint (Core Section 8's local-equivalent allowance).
//
// The plausible defect is a case gating on `appliesWhen: (adapter) =>
// adapter.capabilities.separatedDeployment`, which the runner turns into
// `unsupported`. Previously that result also took the requirement out of the
// applicable denominator. The numbered report now keeps each live item in
// scope, and a topology gate would still misrepresent case evidence. AS-18 is
// scoped to separated deployments. Its separated-topology cases may be
// unsupported, leaving the live item incomplete without applicable proof.
//
// A cheaper test (e.g. asserting catalog.ts's `applicability` field alone)
// would miss this: the catalogue was already correct, and the defect lived
// only in how a test case's `appliesWhen` gate, plus the runner's outcome
// mapping, together confer or withhold applicability at run time.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makeContext, runCase } from "../src/harness/runner.ts";
import type { ApplicabilityDeclarations, ApplicabilityTarget } from "../src/requirements/applicability.ts";
import { parseApplicabilityDeclarations, topologyDecision } from "../src/requirements/applicability.ts";
import { REQUIREMENTS } from "../src/requirements/catalog.ts";
import { ALL_CASES, runSuite } from "../src/suite.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";

const TOPOLOGY_CONTRADICTION = /co-located.*separat/iu;
const BAD_DECLARATION = /topology|Applicability|evidence/iu;
const ROLE_MANIFEST = /role manifest or verified metadata/iu;

describe("co-located topology does not exempt always-applicable AS requirements", () => {
  it("keeps AS-3, AS-8, and AS-9 declared applicability=always in the catalogue", () => {
    for (const id of ["AS-3", "AS-8", "AS-9"]) {
      const requirement = REQUIREMENTS.find((r) => r.id === id);
      assert.ok(requirement, `Requirement ${id} must exist in the catalogue.`);
      assert.equal(
        requirement?.applicability,
        "always",
        `${id} applies to every authorization server regardless of topology; it must not become "conditional".`
      );
    }
  });

  it("does not gate AS-3, AS-8, or AS-9 cases on separatedDeployment", () => {
    for (const id of ["AS-3", "AS-8", "AS-9"]) {
      const cases = ALL_CASES.filter((c) => c.requirementId === id);
      assert.ok(cases.length > 0, `Expected at least one case for ${id}.`);
      for (const conformanceCase of cases) {
        assert.equal(
          conformanceCase.appliesWhen,
          undefined,
          `${conformanceCase.caseId} must not use appliesWhen: gating on a topology capability reports this ` +
            "always-applicable requirement as unsupported on a co-located target, which removes it from the " +
            "applicable denominator instead of reporting missing evidence."
        );
      }
    }
  });

  it("never reports AS-3 or AS-9 as unsupported against a co-located target", async () => {
    // The assertion is `not unsupported`, not a specific outcome.
    //
    // These previously asserted "not-verified", which was the honest report while the
    // reference target exposed no introspection mechanism at all. It now
    // implements the local equivalent Core Section 8 permits, so they pass —
    // and pinning "not-verified" would have made a target improvement look like a
    // regression. What must never happen is `unsupported`: that claims the
    // requirement does not apply to a co-located deployment, which is the false
    // exemption this file exists to prevent.
    const report = await runSuite(new ReferenceTargetAdapter());
    for (const id of ["AS-3", "AS-9"]) {
      const result = report.requirements.find((r) => r.requirement.id === id);
      assert.ok(result, `Requirement ${id} must appear in the report.`);
      assert.notEqual(
        result?.outcome,
        "not-applicable",
        `${id} applies to every authorization server regardless of topology. "not-applicable" would remove it ` +
          "from the applicable denominator instead of reporting the evidence (or its absence) honestly."
      );
    }
  });

  it("never reports AS-8 as unsupported against a co-located target", async () => {
    const report = await runSuite(new ReferenceTargetAdapter());
    const result = report.requirements.find((r) => r.requirement.id === "AS-8");
    assert.ok(result, "Requirement AS-8 must appear in the report.");
    // As above: the outcome may now be `pass`, because the reference target
    // implements Core Section 8's local introspection equivalent. The invariant
    // is that AS-8's revocation-reflection obligation is never reported as
    // inapplicable to a co-located AS — it binds every authorization server.
    assert.notEqual(
      result?.outcome,
      "not-applicable",
      "AS-8's revocation-reflection obligation applies to every AS; a co-located target is missing evidence " +
        "for it or satisfies it, never exempt from it."
    );
  });

  it("counts AS-3, AS-8, and AS-9 in the applicable denominator for a co-located target", async () => {
    const report = await runSuite(new ReferenceTargetAdapter());
    for (const id of ["AS-3", "AS-8", "AS-9"]) {
      const result = report.requirements.find((r) => r.requirement.id === id);
      assert.notEqual(
        result?.outcome,
        "not-applicable",
        `${id} must not be "not-applicable" on a co-located target: coverage.applicable = total - notApplicable ` +
          `(result.ts), so "not-applicable" here would silently shrink the denominator this requirement belongs in.`
      );
    }
  });

  it("keeps AS-18's separated-topology cases unverified without a manifest and the live item incomplete", async () => {
    const requirement = REQUIREMENTS.find((r) => r.id === "AS-18");
    assert.equal(
      requirement?.applicability,
      "conditional",
      "AS-18's own Section 9 text ('For a separated AS and RS...') scopes the requirement itself, unlike AS-3/8/9."
    );
    const cases = ALL_CASES.filter((c) => c.requirementId === "AS-18");
    assert.ok(cases.length > 0, "Expected at least one AS-18 case.");
    for (const conformanceCase of cases) {
      assert.equal(
        conformanceCase.topology,
        "separated-deployment",
        `${conformanceCase.caseId} must stay conditioned on a separated deployment: AS-18 is genuinely ` +
          "inapplicable to co-located targets, but only a role manifest or verified metadata can show that."
      );
      assert.equal(conformanceCase.appliesWhen, undefined, "A bare flag must not gate the case.");
    }

    const report = await runSuite(new ReferenceTargetAdapter());
    const result = report.requirements.find((r) => r.requirement.id === "AS-18");
    // The reference target declares no separation and supplies no manifest: the duty stays unverified.
    assert.equal(result?.caseOutcome, "not-verified");
    assert.ok(result.outcome === "not-verified");
  });
});

const MANIFEST = {
  kind: "role-manifest",
  source: "https://operator.example/roles.json",
  observedState: "co-located",
  sha256: "7".repeat(64),
} as const;
const target = (
  separated: boolean,
  applicability?: ApplicabilityDeclarations,
  fixture?: unknown
): ApplicabilityTarget => ({
  capabilities: { separatedDeployment: separated },
  ...(applicability && { applicability }),
  ...(fixture !== undefined && { separatedIntrospectionFixture: fixture }),
});

describe("a topology flag starts a case but cannot remove a duty", () => {
  it("a false flag with no evidence leaves the separated-deployment duty Not verified", () => {
    const decision = topologyDecision("separated-deployment", target(false));
    assert.equal(decision.outcome, "not-verified");
    assert.match(decision.outcome === "not-verified" ? decision.missingInput : "", ROLE_MANIFEST);
  });

  it("an observable topology claim starts the duty before unknown declaration state is considered", () => {
    assert.equal(
      topologyDecision("separated-deployment", target(false, { topology: { state: "unknown" } })).outcome,
      "not-verified"
    );
    assert.equal(
      topologyDecision("separated-deployment", target(true, { topology: { state: "unknown" } })).outcome,
      "applies"
    );
    assert.equal(
      topologyDecision("co-located-deployment", target(false, { topology: { state: "unknown" } })).outcome,
      "not-verified"
    );
  });

  it("a genuinely co-located deployment is Not applicable with its manifest and Core condition", () => {
    const decision = topologyDecision(
      "separated-deployment",
      target(false, { topology: { state: "co-located", evidence: [MANIFEST] } })
    );
    assert.ok(decision.outcome === "not-applicable");
    assert.equal(decision.condition.coreLine, 2534);
    assert.deepEqual(decision.evidence[0], {
      source: `role-manifest: ${MANIFEST.source}`,
      observation: `Observed co-located deployment (evidence SHA-256 ${MANIFEST.sha256}).`,
    });
  });

  it("evidence that is not a role manifest or verified metadata does not count", () => {
    const claim = { ...MANIFEST, kind: "operator-claim" } as never;
    const empty = topologyDecision(
      "separated-deployment",
      target(false, { topology: { state: "co-located", evidence: [] } })
    );
    const unlisted = topologyDecision(
      "separated-deployment",
      target(false, { topology: { state: "co-located", evidence: [claim] } })
    );
    assert.equal(empty.outcome, "not-verified");
    assert.equal(unlisted.outcome, "not-verified");
  });

  it("a legacy manifest with ambiguous unobserved wording cannot remove a duty", () => {
    const decision = topologyDecision(
      "separated-deployment",
      target(false, {
        topology: {
          state: "co-located",
          evidence: [{ kind: MANIFEST.kind, source: MANIFEST.source, observation: "Co-location was not observed." }],
        },
      })
    );
    assert.equal(decision.outcome, "not-verified");
  });

  it("an evidence state must positively agree with the declared topology", () => {
    const decision = topologyDecision(
      "separated-deployment",
      target(false, {
        topology: {
          state: "co-located",
          evidence: [{ ...MANIFEST, observedState: "separated" }],
        },
      })
    );
    assert.equal(decision.outcome, "not-verified");
  });

  it("uses the Core co-location paragraph as the cited condition", () => {
    const decision = topologyDecision(
      "co-located-deployment",
      target(true, {
        topology: {
          state: "separated",
          evidence: [{ ...MANIFEST, kind: "verified-metadata", observedState: "separated" }],
        },
      })
    );
    assert.ok(decision.outcome === "not-applicable");
    assert.equal(decision.condition.coreLine, 2006);
  });

  it("a manifest cannot suppress a boundary the suite can observe", () => {
    const manifest: ApplicabilityDeclarations = { topology: { state: "co-located", evidence: [MANIFEST] } };
    for (const witnessed of [target(true, manifest), target(false, manifest, () => Promise.resolve(null))]) {
      const decision = topologyDecision("separated-deployment", witnessed);
      assert.ok(decision.outcome === "applies" && decision.contradiction, JSON.stringify(decision));
    }
  });

  it("a separated flag cannot remove the co-located duty without evidence of separation", () => {
    assert.equal(topologyDecision("co-located-deployment", target(true)).outcome, "not-verified");
    const separated: ApplicabilityDeclarations = {
      topology: {
        state: "separated",
        evidence: [{ ...MANIFEST, kind: "verified-metadata", observedState: "separated" }],
      },
    };
    assert.equal(topologyDecision("co-located-deployment", target(true, separated)).outcome, "not-applicable");
    assert.equal(topologyDecision("co-located-deployment", target(false)).outcome, "applies");
  });

  it("a separated manifest cannot remove the co-located duty from a target that claims no separation", () => {
    const separated: ApplicabilityDeclarations = {
      topology: {
        state: "separated",
        evidence: [{ ...MANIFEST, kind: "verified-metadata", observedState: "separated" }],
      },
    };
    const decision = topologyDecision("co-located-deployment", target(false, separated));
    assert.ok(decision.outcome === "applies" && decision.contradiction, JSON.stringify(decision));
    const witnessed = topologyDecision(
      "co-located-deployment",
      target(false, separated, () => Promise.resolve(null))
    );
    assert.equal(witnessed.outcome, "not-applicable");
  });

  it("a co-located manifest beside a separated flag records the contradiction on the co-located duty", () => {
    const manifest: ApplicabilityDeclarations = { topology: { state: "co-located", evidence: [MANIFEST] } };
    const decision = topologyDecision("co-located-deployment", target(true, manifest));
    assert.ok(decision.outcome === "applies" && decision.contradiction, JSON.stringify(decision));
  });

  it("the runner reports AS-18 Not verified without a manifest and Not applicable with one", async () => {
    const as18 = ALL_CASES.find((c) => c.caseId === "AS-18/introspection-requires-authentication");
    assert.ok(as18);
    const bare = new ReferenceTargetAdapter();
    const unverified = await runCase(as18, makeContext(bare, []));
    assert.equal(unverified.outcome, "not-verified");
    assert.match(unverified.detail ?? "", ROLE_MANIFEST);

    class Documented extends ReferenceTargetAdapter {
      readonly applicability = { topology: { state: "co-located", evidence: [MANIFEST] } } as const;
    }
    const inapplicable = await runCase(as18, makeContext(new Documented(), []));
    assert.equal(inapplicable.outcome, "not-applicable");
    assert.equal(inapplicable.applicability?.condition?.coreLine, 2534);
    assert.equal(inapplicable.applicability?.evidence?.length, 1);
  });

  it("target configuration declarations are validated before any case reads them", () => {
    assert.deepEqual(parseApplicabilityDeclarations(undefined), {});
    assert.deepEqual(parseApplicabilityDeclarations({ topology: { state: "unknown" } }), {
      topology: { state: "unknown" },
    });
    assert.deepEqual(parseApplicabilityDeclarations({ topology: { state: "co-located", evidence: [MANIFEST] } }), {
      topology: { state: "co-located", evidence: [MANIFEST] },
    });
    for (const bad of [
      { topology: { state: "co-located" } },
      { topology: { state: "co-located", evidence: [{ ...MANIFEST, kind: "operator-claim" }] } },
      { topology: { state: "mostly", evidence: [] } },
      { separatedDeployment: false },
    ]) {
      assert.throws(() => parseApplicabilityDeclarations(bad), BAD_DECLARATION);
    }
  });
});

it("rejects unresolvable or unsafe topology sources without waiving the duty or reflecting the source", () => {
  for (const source of [
    "x",
    `https://${"user"}:${"pw"}@operator.example/doc`,
    "https://operator.example/a?token=synthetic",
    "https://operator.example/a\n",
    `https://operator.example/${"x".repeat(2500)}`,
  ]) {
    const decl = { topology: { state: "co-located", evidence: [{ ...MANIFEST, source }] } } as const;
    const decision = topologyDecision("separated-deployment", target(false, decl));
    assert.equal(decision.outcome, "not-verified");
    assert.equal(JSON.stringify(decision).includes("synthetic"), false);
  }
  const unauthenticatedDigest = {
    topology: { state: "co-located", evidence: [{ ...MANIFEST, sha256: "0".repeat(64) }] },
  } as const;
  assert.equal(topologyDecision("separated-deployment", target(false, unauthenticatedDigest)).outcome, "not-verified");
});

it("records the witnessed topology contradiction without replacing the case verdict", async () => {
  const separated = ALL_CASES.find((candidate) => candidate.caseId === "AS-18/introspection-requires-authentication");
  assert.ok(separated);
  const adapter = new ReferenceTargetAdapter();
  Object.assign(adapter, {
    capabilities: { ...adapter.capabilities, separatedDeployment: true },
    applicability: { topology: { state: "co-located", evidence: [MANIFEST] } },
  });
  const result = await runCase(
    { ...separated, run: () => Promise.resolve({ outcome: "pass" }) },
    makeContext(adapter, [])
  );
  assert.equal(result.outcome, "pass");
  assert.match(result.applicability?.contradiction ?? "", TOPOLOGY_CONTRADICTION);
});
