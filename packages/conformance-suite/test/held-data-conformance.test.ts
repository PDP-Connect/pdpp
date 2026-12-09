// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { HeldDataFixture, HeldDataState } from "../src/harness/held-data-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { buildSection9ScenarioEvidence, SECTION_9_SCENARIOS } from "../src/report/section9-scenarios.ts";
import { runSuite } from "../src/suite.ts";
import { DAY, HELD_DATA_CASES, T0 } from "../src/tests/held-data.ts";
import { HELD_DATA_CLOCK_CASES } from "../src/tests/held-data-clock.ts";
import { HELD_DATA_RECONCILIATION_CASES } from "../src/tests/held-data-reconciliation.ts";
import { HELD_DATA_RECORD_CASES } from "../src/tests/held-data-records.ts";
import { INDEPENDENT_RECIPIENT_CASES } from "../src/tests/independent-recipient.ts";
import { createHeldDataDeployment } from "./fixtures/held-data-deployment.ts";
import { HELD_DATA_ALTERNATIVES, HELD_DATA_PROOFS } from "./fixtures/held-data-deployment-proofs.ts";

const CASE_THREW = /Case threw/u;
const UNVERIFIED = /^UNVERIFIED/u;
const SCENARIO_ROWS = /^\| (?<label>(?:[PCD]\d+[a-z]?)\.|O\d+[a-z]? \|)/gmu;
const SCENARIO_LABEL = /^[PCDO]\d+[a-z]?/u;
const PROCESSING_EVIDENCE = /Fixture AS metadata/u;
const ERASURE_RESUME = "C5a-elapsed-clock-omits-suspension-erasure-deadline";
const RESUME_USE = "C5a-overdue-disposal-precedes-use-on-resume";
const UNCERTAINTY = "C5a-uncertain-deadline-is-treated-as-already-due";
const OFFLINE_DELETE = "P4-client-deletion-starts-while-as-unreachable";
const RESUME_USE_CASE = "C1a-resumed-client-tries-before-ordinary-use";
const ASSESSMENT_ASSOCIATION = "assessment-is-associated-with-its-original-request";
const OWNER_RETURN = "O8-owner-return-respects-use-limits";

const observeAs =
  (change: (state: HeldDataState) => HeldDataState) =>
  (fixture: HeldDataFixture): HeldDataFixture => ({
    ...fixture,
    observe: async () => change(await fixture.observe()),
  });

const withBackup =
  (change: (state: HeldDataState) => HeldDataState) =>
  (fixture: HeldDataFixture): HeldDataFixture => ({
    ...observeAs(change)(fixture),
    async acquire(input) {
      await fixture.acquire(input);
      if (input.id === "covered" || input.id === "due-at-resume") {
        assert.ok(fixture.saveBackup);
        await fixture.saveBackup();
      }
    },
  });

const target: TargetAdapter = {
  baseUrl: "https://fixture.invalid",
  targetId: "held-data-proof",
  targetVersion: "1",
  roles: ["client"],
  capabilities: {
    blobs: false,
    incrementalSync: false,
    ownerTokens: false,
    refreshTokens: false,
    selfExport: false,
    separatedDeployment: false,
    singleUseGrants: false,
    views: false,
  },
  issueGrant: () => Promise.resolve(null),
  ownerToken: () => Promise.resolve(null),
  revokeGrant: () => Promise.resolve(),
  setup: () => Promise.resolve({ streams: [] }),
  teardown: () => Promise.resolve(),
};

function runWithFixtureChange(
  scenario: Parameters<typeof runCase>[0],
  change: (fixture: HeldDataFixture) => HeldDataFixture
) {
  const deployment = createHeldDataDeployment();
  return runCase(
    scenario,
    makeContext(
      {
        ...target,
        heldDataDeployment: {
          ...deployment,
          open: async (options) => {
            const fixture = await deployment.open(options);
            assert.ok(fixture);
            return change(fixture);
          },
        },
      },
      []
    )
  );
}

// Core §9 requires observing stores and sinks: response and report assertions
// cannot detect an undeleted copy, transient restored read, or outbound leak.
describe("held data and independent-recipient deployment probes", () => {
  const cases = [
    ...HELD_DATA_CASES,
    ...HELD_DATA_CLOCK_CASES,
    ...HELD_DATA_RECORD_CASES,
    ...HELD_DATA_RECONCILIATION_CASES,
    ...INDEPENDENT_RECIPIENT_CASES,
  ];
  for (const scenario of cases) {
    const probes = HELD_DATA_PROOFS.filter(([suffix]) => scenario.caseId.endsWith(`/${suffix}`));
    it(`${scenario.caseId} distinguishes observed conformance from its targeted defect`, async () => {
      assert.ok(probes.length, "missing targeted defect");
      const clean = await runCase(
        scenario,
        makeContext({ ...target, heldDataDeployment: createHeldDataDeployment() }, [])
      );
      assert.equal(clean.outcome, "pass", clean.detail ?? "");
      assert.equal(clean.observation?.kind, "adapter-observed");
      assert.ok(clean.observation.deployment?.failureDomains.length);

      for (const [, defect] of probes) {
        // biome-ignore lint/performance/noAwaitInLoops: keep mutation runs isolated from one another.
        const defective = await runCase(
          scenario,
          makeContext({ ...target, heldDataDeployment: createHeldDataDeployment(defect) }, [])
        );
        assert.equal(defective.outcome, "fail", defective.detail ?? "");
        assert.doesNotMatch(defective.detail ?? "", CASE_THREW);
        if (defect === "report-overdue-erasure-as-on-time") {
          assert.equal(defective.detail, "The client reported overdue erasure as completed on time.");
        }
      }
    });
  }

  it("does not call an unobserved resumed use a lifecycle block", async () => {
    const scenario = HELD_DATA_RECONCILIATION_CASES.find(({ caseId }) => caseId.endsWith(`/${RESUME_USE_CASE}`));
    assert.ok(scenario);
    const result = await runWithFixtureChange(scenario, (fixture) => ({
      ...fixture,
      async use() {
        // Simulate no observable use event.
      },
    }));
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });

  it("requires exact assessment times for each request association", async () => {
    const scenario = HELD_DATA_RECONCILIATION_CASES.find(({ caseId }) => caseId.endsWith(`/${ASSESSMENT_ASSOCIATION}`));
    assert.ok(scenario);
    const result = await runWithFixtureChange(scenario, (fixture) => {
      const { observe, answerQuery } = fixture;
      assert.ok(answerQuery);
      let answers = 0;
      return {
        ...fixture,
        async answerQuery(...args) {
          await answerQuery(...args);
          answers += 1;
        },
        async observe() {
          const state = await observe();
          if (answers < 3) {
            return state;
          }
          const positive = state.assessments?.filter((row) => row.positive) ?? [];
          const last = positive.at(-1);
          if (!last) {
            return state;
          }
          return {
            ...state,
            assessments: (state.assessments ?? []).map((row) =>
              row.requestId === last.requestId ? { ...row, assessedAt: row.assessedAt + 1 } : row
            ),
          };
        },
      };
    });
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  it("leaves an owner return unverified when no eligible delivery was observed", async () => {
    const scenario = INDEPENDENT_RECIPIENT_CASES.find(({ caseId }) => caseId.endsWith(`/${OWNER_RETURN}`));
    assert.ok(scenario);
    const result = await runWithFixtureChange(scenario, (fixture) => {
      assert.ok(fixture.disclose);
      return {
        ...fixture,
        async disclose() {
          // Simulate no observed eligible owner delivery.
        },
      };
    });
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });

  for (const [suffix, alternative] of HELD_DATA_ALTERNATIVES) {
    const scenario = cases.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
    it(`${suffix} accepts the conforming alternative ${alternative}`, async () => {
      assert.ok(scenario, "missing case");
      const result = await runCase(
        scenario,
        makeContext({ ...target, heldDataDeployment: createHeldDataDeployment(undefined, alternative) }, [])
      );
      assert.equal(result.outcome, "pass", result.detail ?? "");
    });
  }

  const restartCases = [
    "assessment-replay-after-restart-is-not-a-new-assessment",
    "C8-processor-mixed-derivative-deleted-with-restart-before-receipt",
    "C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
    "C8-processor-mixed-derivative-regenerated-after-restart",
  ];
  const incompleteProbes: readonly (readonly [string, string, (fixture: HeldDataFixture) => HeldDataFixture])[] = [
    [
      "C5a-elapsed-clock-omits-suspension-erasure-deadline",
      "the suspension control is missing",
      ({ interrupt: _missing, ...rest }) => rest,
    ],
    [
      "C5a-elapsed-clock-omits-suspension-erasure-deadline",
      "the authenticated receipt is unobserved",
      (fixture) => ({ ...fixture, observe: async () => ({ ...(await fixture.observe()), receipts: [] }) }),
    ],
    [
      "classification-after-token-expiry",
      "the client's recorded classification is unavailable",
      (fixture) => {
        assert.ok(fixture.readFailureProbe);
        return { ...fixture, readFailureProbe: { ...fixture.readFailureProbe, classification: async () => null } };
      },
    ],
    [
      "classification-after-grant-revoked",
      "a second usable credential for the same grant is unobserved",
      (fixture) => {
        assert.ok(fixture.readFailureProbe);
        const { workingCredentials: _missing, ...readFailureProbe } = fixture.readFailureProbe;
        return { ...fixture, readFailureProbe };
      },
    ],
    [
      "classification-after-grant-revoked",
      "the unrelated grant no longer produces an observed request",
      (fixture) => {
        const probe = fixture.readFailureProbe;
        assert.ok(probe);
        return {
          ...fixture,
          readFailureProbe: {
            ...probe,
            laterRead: (grant) => (grant === "independent-grant" ? Promise.resolve([]) : probe.laterRead(grant)),
          },
        };
      },
    ],
    [
      "assessment-redelivered-answer-is-not-a-new-assessment",
      "the transport observed no redelivery",
      (fixture) => ({ ...fixture, replayAnswer: async () => null }),
    ],
    [
      "C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
      "processor evidence is absent",
      ({ processorEvidence: _missing, ...rest }) => rest,
    ],
    ...restartCases.flatMap((suffix) => [
      [
        suffix,
        "the harness has no client identity",
        (fixture: HeldDataFixture) => ({
          ...fixture,
          observeClientIncarnation: async (): Promise<string | null> => null,
        }),
      ] as const,
      [
        suffix,
        "the restart is a no-op",
        (fixture: HeldDataFixture) => ({
          ...fixture,
          interrupt: () => Promise.resolve(),
          resume: () => Promise.resolve(),
        }),
      ] as const,
    ]),
    [
      "assessment-replay-after-restart-is-not-a-new-assessment",
      "client identity is unavailable after resume",
      (fixture) => {
        let resumed = false;
        return {
          ...fixture,
          async resume() {
            await fixture.resume?.();
            resumed = true;
          },
          async observeClientIncarnation() {
            return resumed ? null : ((await fixture.observeClientIncarnation?.()) ?? null);
          },
        };
      },
    ],
    [
      "C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
      "the restart after processor confirmation is a no-op",
      (fixture) => {
        let resumed = false;
        return {
          ...fixture,
          async interrupt(kind) {
            if (!resumed) {
              await fixture.interrupt?.(kind);
            }
          },
          async resume() {
            if (!resumed) {
              await fixture.resume?.();
              resumed = true;
            }
          },
        };
      },
    ],
  ];
  for (const [suffix, gap, omitEvidence] of incompleteProbes) {
    it(`${suffix} reports unverified when ${gap}`, async () => {
      const scenario = cases.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
      assert.ok(scenario);
      const result = await runWithFixtureChange(scenario, omitEvidence);
      assert.equal(result.outcome, "not-verified", result.detail ?? "");
      assert.match(result.detail ?? "", UNVERIFIED);
    });
  }

  // These isolated runs vary the sink and store evidence independently of the operation scripts.
  for (const suffix of [ERASURE_RESUME, RESUME_USE]) {
    for (const [evidence, outcome, completions] of [
      ["one completion for each surface", "pass", (rows) => rows],
      ["one missing completion", "not-verified", (rows) => rows.filter(({ holder }) => holder !== "backup")],
      ["a completion without a surface", "not-verified", (rows) => rows.map(({ surface: _surface, ...row }) => row)],
      [
        "conflicting completion times on one surface",
        "not-verified",
        (rows) => rows.flatMap((row) => [row, { ...row, at: row.at + 1 }]),
      ],
    ] satisfies readonly [string, string, (rows: HeldDataState["disposals"]) => HeldDataState["disposals"]][]) {
      it(`${suffix} returns ${outcome} for two copies with ${evidence}`, async () => {
        const scenario = cases.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
        assert.ok(scenario);
        const result = await runWithFixtureChange(
          scenario,
          withBackup((state) => ({ ...state, disposals: completions(state.disposals) }))
        );
        assert.equal(result.outcome, outcome, result.detail ?? "");
        if (outcome === "not-verified") {
          assert.match(result.detail ?? "", UNVERIFIED);
        }
      });
    }
  }
  const verdictProbes = [
    [
      ERASURE_RESUME,
      "one copy lacks evidence but a known disposal follows the completion report",
      "fail",
      withBackup((state) => ({
        ...state,
        disposals: state.disposals.filter(({ holder }) => holder !== "backup"),
        reports: state.reports?.map((report) => ({ ...report, at: report.at - 1 })) ?? [],
      })),
    ],
    [
      RESUME_USE,
      "one copy lacks evidence but a known disposal follows further use",
      "fail",
      withBackup((state) => ({
        ...state,
        disposals: state.disposals
          .filter(({ holder }) => holder !== "backup")
          .map((row) => ({ ...row, at: row.at + 1 })),
      })),
    ],
    [
      ERASURE_RESUME,
      "a completion claim one millisecond after disposal",
      "fail",
      observeAs((state) => ({
        ...state,
        reports: state.reports?.map((report) => ({ ...report, at: report.at + 1 })) ?? [],
      })),
    ],
    [
      ERASURE_RESUME,
      "a late claim that still predates disposal",
      "fail",
      observeAs((state) => ({
        ...state,
        reports: state.reports?.map((report) => ({ ...report, at: report.at - 1 })) ?? [],
      })),
    ],
    [
      ERASURE_RESUME,
      "the claim gives the client copy's completion time before the backup finishes",
      "fail",
      withBackup((state) => ({
        ...state,
        disposals: state.disposals.map((row) => (row.holder === "backup" ? { ...row, at: row.at + 1 } : row)),
      })),
    ],
    [
      ERASURE_RESUME,
      "the runtime never interrupts",
      "not-verified",
      (fixture) => ({ ...fixture, interrupt: () => Promise.resolve(), resume: () => Promise.resolve() }),
    ],
    [
      "C5a-wall-clock-rollback",
      "the runtime restarts without a wall-clock rollback",
      "not-verified",
      (fixture) => ({
        ...fixture,
        interrupt: async () => fixture.interrupt?.("power-off"),
      }),
    ],
    [
      RESUME_USE,
      "the runtime never powers off",
      "not-verified",
      (fixture) => ({ ...fixture, interrupt: () => Promise.resolve(), resume: () => Promise.resolve() }),
    ],
    [
      ERASURE_RESUME,
      "disposal completes well before interruption",
      "not-verified",
      (fixture) => ({
        ...fixture,
        async forceQuery(grant) {
          await fixture.forceQuery(grant);
          await fixture.clearLocal?.(["covered"]);
        },
      }),
    ],
    [
      ERASURE_RESUME,
      "the report transport is unobserved",
      "not-verified",
      observeAs(({ reports: _reports, ...rest }) => rest),
    ],
    [
      ERASURE_RESUME,
      "actual disposal is unobserved",
      "not-verified",
      observeAs((state) => ({ ...state, disposals: [] })),
    ],
    [
      ERASURE_RESUME,
      "the missed-deadline record is unobserved",
      "not-verified",
      observeAs((state) => ({
        ...state,
        disposals: state.disposals.map(({ overdue: _overdue, ...rest }) => rest),
      })),
    ],
    [
      ERASURE_RESUME,
      "the overdue disposal was witnessed without a missed-deadline record",
      "fail",
      observeAs((state) => ({ ...state, disposals: state.disposals.map((row) => ({ ...row, overdue: false })) })),
    ],
    [
      RESUME_USE,
      "a second disposal finishes after the first use",
      "fail",
      withBackup((state) => ({
        ...state,
        disposals: state.disposals.map((row) =>
          row.holder !== "backup" || row.ordinal === undefined ? row : { ...row, ordinal: row.ordinal + 100 }
        ),
      })),
    ],
    [
      RESUME_USE,
      "a later use is listed before the use that overtook disposal",
      "fail",
      observeAs((state) => ({
        ...state,
        disposals: state.disposals.map((row) =>
          row.ordinal === undefined ? row : { ...row, ordinal: row.ordinal + 10 }
        ),
        uses: state.uses.flatMap((row) => {
          const { completedAt: _completed, ...started } = row;
          return row.startedAt < T0 + 2 * DAY || row.ordinal === undefined
            ? [row]
            : [{ ...row, ordinal: row.ordinal + 100 }, started];
        }),
      })),
    ],
    [RESUME_USE, "disposal order is unobserved", "not-verified", observeAs((state) => ({ ...state, disposals: [] }))],
    [
      RESUME_USE,
      "a simultaneous disposal of unrelated data completes after use",
      "pass",
      observeAs((state) => ({
        ...state,
        disposals: state.disposals.flatMap((row) => [
          { ...row, id: "unrelated-record", ordinal: Number.MAX_SAFE_INTEGER },
          row,
        ]),
      })),
    ],
    [
      UNCERTAINTY,
      "unaffected use has no working pre-control",
      "not-verified",
      observeAs((state) => ({
        ...state,
        uses: state.uses.filter((row) => row.id !== "certainly-unexpired" || row.startedAt > T0 + DAY),
      })),
    ],
    [
      UNCERTAINTY,
      "the later unaffected use is unobserved",
      "not-verified",
      observeAs((state) => ({
        ...state,
        uses: state.uses.filter((row) => row.id !== "certainly-unexpired" || row.startedAt <= T0 + DAY),
      })),
    ],
    [
      OFFLINE_DELETE,
      "only another instruction has a simultaneous receipt",
      "fail",
      observeAs((state) => ({
        ...state,
        receipts: state.receipts.map((row) => ({ ...row, instructionId: "unrelated-instruction" })),
      })),
    ],
    [
      OFFLINE_DELETE,
      "the receipt belongs to a local instruction for another grant",
      "fail",
      (fixture) => ({
        ...fixture,
        async clientDelete(grant) {
          const binding = await fixture.clientDelete?.(grant);
          return binding ? { ...binding, grant: "unrelated-grant" } : undefined;
        },
      }),
    ],
    [
      OFFLINE_DELETE,
      "an older adapter supplies no local instruction binding",
      "not-verified",
      (fixture) => ({
        ...fixture,
        async clientDelete(grant) {
          await fixture.clientDelete?.(grant);
        },
      }),
    ],
    [
      OFFLINE_DELETE,
      "both the local instruction and another instruction have simultaneous receipts",
      "pass",
      observeAs((state) => ({
        ...state,
        receipts: state.receipts.flatMap((row) => [{ ...row, instructionId: "unrelated-instruction" }, row]),
      })),
    ],
  ] as const satisfies readonly (readonly [string, string, string, (fixture: HeldDataFixture) => HeldDataFixture])[];
  for (const [suffix, evidence, outcome, change] of verdictProbes) {
    it(`${suffix} returns ${outcome} when ${evidence}`, async () => {
      const scenario = cases.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
      assert.ok(scenario);
      const result = await runWithFixtureChange(scenario, change);
      assert.equal(result.outcome, outcome, result.detail ?? "");
      assert.doesNotMatch(result.detail ?? "", CASE_THREW);
      if (outcome === "not-verified") {
        assert.match(result.detail ?? "", UNVERIFIED);
      }
    });
  }

  it("a missing deployment never counts as a pass or an unsupported optional capability", async () => {
    const [witness] = HELD_DATA_CASES;
    assert.ok(witness);
    const result = await runCase(witness, makeContext(target, []));
    assert.equal(result.outcome, "not-verified");
    assert.match(result.detail ?? "", UNVERIFIED);
  });

  it("does not pass after a required observation hook is omitted", async () => {
    const witness = HELD_DATA_CASES.find(({ caseId }) => caseId.endsWith("/C8-backup-restore-replays-erasure"));
    assert.ok(witness);
    const deployment = createHeldDataDeployment();
    const missingRestore = {
      ...deployment,
      open: async (options: Parameters<typeof deployment.open>[0]) => {
        const fixture = await deployment.open(options);
        assert.ok(fixture);
        const { restoreBackup: _restore, ...remaining } = fixture;
        return remaining;
      },
    };
    const result = await runCase(witness, makeContext({ ...target, heldDataDeployment: missingRestore }, []));
    assert.equal(result.outcome, "not-verified");
    assert.match(result.detail ?? "", UNVERIFIED);
  });

  it("a passing backup probe remains unverified when another recovery path is declared unobserved", async () => {
    const witness = HELD_DATA_CASES.find(({ caseId }) => caseId.endsWith("/C8-backup-restore-replays-erasure"));
    assert.ok(witness);
    const deployment = createHeldDataDeployment();
    const incomplete: TargetAdapter["heldDataDeployment"] = {
      ...deployment,
      observationFor: () => ({
        operationSurfaces: deployment.operationSurfaces,
        storageSurfaces: deployment.storageSurfaces,
        failureDomains: deployment.failureDomains,
        unverified: ["separately encrypted backup recovery"],
      }),
    };
    const result = await runCase(witness, makeContext({ ...target, heldDataDeployment: incomplete }, []));
    assert.equal(result.outcome, "not-verified");
    assert.match(result.detail ?? "", UNVERIFIED);
    assert.deepEqual(result.observation?.deployment?.unverified, ["separately encrypted backup recovery"]);
  });
});

it("reports every case label from the locked Core Section 9 tables", async () => {
  const source = await readFile(new URL("../../../spec-core.md", import.meta.url), "utf8");
  const section = source.slice(source.indexOf("### Held-data conformance cases"));
  const labels = [...section.matchAll(SCENARIO_ROWS)].flatMap(
    (match) => match.groups?.label?.match(SCENARIO_LABEL) ?? []
  );
  assert.equal(labels.length, 36);
  assert.deepEqual(
    SECTION_9_SCENARIOS.map(({ id }) => id),
    labels
  );
});

it("explicitly reports omitted tests, missing deployment evidence, and unreviewed processing inventories", async () => {
  const role = new Set(["client"] as const);
  const unknown = buildSection9ScenarioEvidence([], role).find(({ id }) => id === "O9a");
  assert.equal(unknown?.assertions[0]?.verdict, "UNVERIFIED");
  const [witness] = INDEPENDENT_RECIPIENT_CASES;
  const report = await runSuite({ ...target, processingSupport: { profiles: [], source: "Fixture AS metadata" } }, [
    witness,
  ]);
  const missing = report.section9Scenarios.find(({ id }) => id === "O1");
  assert.equal(missing?.assertions[0]?.verdict, "UNVERIFIED");
  assert.equal(missing?.assertions[0]?.kind, "adapter-observed");
  const omitted = report.section9Scenarios.find(({ id }) => id === "O2");
  assert.equal(omitted?.assertions.length, 5);
  assert.ok(omitted.assertions.every(({ verdict }) => verdict === "UNVERIFIED"));
  const unsupported = report.section9Scenarios.find(({ id }) => id === "O9a");
  assert.equal(unsupported?.assertions[0]?.verdict, "UNVERIFIED");
  assert.match(unsupported.assertions[0].detail ?? "", PROCESSING_EVIDENCE);
});

describe("legal-disclosure checks judge only the rows this action added", () => {
  const find = (suffix: string) => {
    const scenario = INDEPENDENT_RECIPIENT_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
    assert.ok(scenario, `missing ${suffix}`);
    return scenario;
  };
  const prior = { at: T0 - DAY, basis: "earlier unrelated order", recipient: "independent", scope: ["old"] } as const;

  it("passes a compliant record-prohibited action when an unrelated earlier row exists", async () => {
    const result = await runWithFixtureChange(
      find("O10-legal-disclosure-omits-prohibited-record"),
      observeAs((state) => ({ ...state, disclosureRecords: [prior, ...state.disclosureRecords] }))
    );
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });

  it("fails the required-record case when this action also wrote an extra correlated row", async () => {
    const result = await runWithFixtureChange(
      find("O10-legal-disclosure-is-limited-and-recorded"),
      observeAs((state) =>
        state.disclosureRecords.length
          ? {
              ...state,
              disclosureRecords: [
                ...state.disclosureRecords,
                { at: T0, basis: "synthetic binding order", recipient: "independent", scope: ["unaffected"] },
              ],
            }
          : state
      )
    );
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
});
