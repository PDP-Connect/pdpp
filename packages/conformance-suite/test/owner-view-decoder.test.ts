// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { OwnerLifecycleFixture } from "../src/harness/owner-lifecycle.ts";
import type { FactPath, OwnerViewDeclaration } from "../src/harness/owner-view-decoder.ts";
import { decodeOwnerView, resolvePath } from "../src/harness/owner-view-decoder.ts";
import { OWNER_ENDING_CASES } from "../src/tests/owner-lifecycle-ending.ts";
import { OWNER_INSTRUCTION_CASES } from "../src/tests/owner-lifecycle-instructions.ts";
import { REAL_PAUSE } from "../src/tests/owner-lifecycle-kit.ts";
import { OWNER_REPORT_CASES } from "../src/tests/owner-lifecycle-reports.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const ROW_MEMBERS = [
  "choices",
  "delete",
  "deletionDate",
  "deliveryWarning",
  "effect",
  "keep",
  "processingStopsBy",
  "readState",
  "reason",
  "receipt",
  "retainedUntil",
  "selected",
] as const;
const REPORT_MEMBERS = [
  "report",
  "reported_at",
  "recorded_at",
  "retained_until",
  "retention_basis",
  "retention_scope",
] as const;
const optional = (path: string): FactPath => ({ path, optional: true });

/** What a product answering { data: { items: [{ id, rest: { phase, … } }] } } would declare. */
function declarations(fixture: OwnerLifecycleFixture, stagePath = "rest.phase"): readonly OwnerViewDeclaration[] {
  const history = fixture.ownerHistory;
  assert.ok(history?.captures);
  const { endpoints } = history.captures;
  const rows = (stage: FactPath) => ({
    path: "data.items",
    facts: {
      grantId: "id",
      stage,
      ...Object.fromEntries(ROW_MEMBERS.map((name) => [name, optional(`rest.${name}`)])),
    },
  });
  // The ending review rows carry no stage; the submit answer and the history views do.
  const endings = history.endingSurfaces.flatMap(({ endpoint }) => (endpoint ? [endpoint] : []));
  const views = (["erasure", "security", "decommission"] as const).flatMap((view) => endpoints[view] ?? []);
  return [
    ...endings.map((url) => ({ url, top: { complete: optional("done") }, grants: rows(optional("rest.phase")) })),
    ...views.map((url) => ({ url, grants: rows(stagePath) })),
    ...(endpoints.instruction
      ? [
          {
            url: endpoints.instruction,
            top: {
              grantId: "record.for",
              instruction: optional("record.instruction"),
              firstReturnedAt: optional("record.first_returned"),
            },
            reports: {
              path: "record.log",
              facts: Object.fromEntries(
                REPORT_MEMBERS.map((name) => [name, name === "report" ? name : optional(name)])
              ) as Record<string, FactPath>,
            },
          },
        ]
      : []),
  ];
}

const cases = [...OWNER_ENDING_CASES, ...OWNER_INSTRUCTION_CASES, ...OWNER_REPORT_CASES];
const OWN_HISTORY = [
  "P1-1/owner-disconnect-shows-complete-affected-set",
  "7.15-9b/owner-ending-requires-per-grant-choices",
  "AS-42b/immediate-erasure-ends-active-grant",
  "AS-43a/owner-erasure-discloses-processing-stop-time",
  "AS-42c/advance-erasure-applies-at-expiry-or-explicit-ending",
  "7-1652-0/owner-history-separates-acceptance-return-receipt-and-completion",
  "7-1748-3/retained-report-validation-display-and-history",
  "7.L1808-1/recovery-writes-remain-valid-through-the-deletion-bound",
];
// The cases pause in real time to separate two recorded times. This stand-in keeps its own clock, so a pause moves it.
REAL_PAUSE.wait = (ms, fixture) => fixture.advanceTo(fixture.now() + ms);
// Records that decide nothing on this moved-clock stand-in: short real grants, 30 days' waiting, no processing.
const NOT_JUDGED_HERE: Readonly<Record<string, string>> = {
  "AS-42c": "not-verified",
  "7-1746-2": "not-verified",
  "7-1746-4": "not-verified",
  "AS-43a": "not-applicable",
};
const OWNER_VIEW_FREE = [
  "AS-42b/immediate-erasure-ends-active-grant",
  "7.L1808-1/recovery-writes-remain-valid-through-the-deletion-bound",
];
const eight = cases.filter(({ caseId }) => OWN_HISTORY.includes(caseId));

async function run(
  scenario: (typeof cases)[number],
  options: { shaped: boolean; declare?: (fixture: OwnerLifecycleFixture) => readonly OwnerViewDeclaration[] }
) {
  const peer = await startClientFixture();
  try {
    if (options.shaped) {
      peer.tokenLifecycle.ownerLifecycleFault("owner-answers-in-other-shape");
    }
    const open = peer.tokenLifecycle.openOwnerLifecycle;
    assert.ok(open);
    const { declare } = options;
    const results = await runLegacyFamilyAssertions(scenario, {
      families: {
        tokens: {
          ...peer.tokenLifecycle,
          openOwnerLifecycle: async () => {
            const fixture = await open();
            if (!(declare && fixture.ownerHistory?.captures)) {
              return fixture;
            }
            return {
              ...fixture,
              ownerHistory: {
                ...fixture.ownerHistory,
                captures: { ...fixture.ownerHistory.captures, ownerLifecycleView: declare(fixture) },
              },
            };
          },
        },
      },
    });
    return Object.fromEntries(scenario.requirements.map(({ id }, index) => [id, results[index]]));
  } finally {
    await peer.close();
  }
}

test("the eight owner-history cases are in the suite", () => {
  assert.equal(eight.length, 8);
});

for (const scenario of eight) {
  test(`${scenario.caseId} passes on a product answering in another body shape with a matching declaration`, async () => {
    const outcomes = await run(scenario, { shaped: true, declare: (fixture) => declarations(fixture) });
    for (const [id, item] of Object.entries(outcomes)) {
      assert.equal(item?.outcome, NOT_JUDGED_HERE[id] ?? "pass", `${id}: ${JSON.stringify(item)}`);
    }
  });

  test(`${scenario.caseId} without a declaration is Not run naming ownerLifecycleView, or decides from Core-named answers alone`, async () => {
    const outcomes = await run(scenario, { shaped: true });
    const named = Object.entries(outcomes)
      .filter(([id]) => !NOT_JUDGED_HERE[id])
      .map(([, item]) => item)
      .filter((item) => item?.outcome === "not-verified");
    if (OWNER_VIEW_FREE.includes(scenario.caseId)) {
      // AS-42b judges the Core lifecycle answer and the ordinary read; no owner view enters its verdict.
      assert.ok(
        Object.values(outcomes).every((item) => item?.outcome === "pass"),
        JSON.stringify(outcomes)
      );
      return;
    }
    if (Object.keys(outcomes).every((id) => NOT_JUDGED_HERE[id])) {
      // Nothing here reads an owner view: every record of the case is judged elsewhere or not at all.
      return;
    }
    assert.ok(named.length > 0, JSON.stringify(outcomes));
    for (const item of named) {
      assert.ok(
        item && "missingInput" in item && item.missingInput.includes("ownerLifecycleView"),
        JSON.stringify(item)
      );
    }
  });
}

test("a declared path that finds nothing fails the fact instead of passing", async () => {
  const scenario = eight.find(({ caseId }) => caseId.includes("owner-history-separates"));
  assert.ok(scenario);
  const outcomes = await run(scenario, {
    shaped: true,
    declare: (fixture) => declarations(fixture, "rest.no_such_member"),
  });
  const failed = Object.entries(outcomes).filter(([, item]) => item?.outcome === "fail");
  assert.ok(failed.length > 0, JSON.stringify(outcomes));
  assert.ok(failed.some(([, item]) => JSON.stringify(item).includes("no_such_member")));
});

test("the built-in shape needs no declaration", async () => {
  const scenario = eight[0];
  assert.ok(scenario);
  const outcomes = await run(scenario, { shaped: false });
  for (const item of Object.values(outcomes)) {
    assert.equal(item?.outcome, "pass");
  }
});

test("decoder resolves paths, offered choices, value maps and optional facts", () => {
  const raw = {
    grants: [
      {
        grant_id: "g1",
        options: { keep: {}, delete: {} },
        effect: "end",
        lifecycle: { erasure: { stages: { exceptions: [{ retained_until: "unknown" }] } } },
      },
    ],
  };
  assert.equal(resolvePath(raw, "grants.0.grant_id"), "g1");
  const decoded = decodeOwnerView(
    {
      url: "https://example.test/view",
      grants: {
        path: "grants",
        facts: {
          grantId: "grant_id",
          choices: "options",
          effect: { path: "effect", map: { end: "end-grant" } },
          retainedUntil: "lifecycle.erasure.stages.exceptions.0.retained_until",
          "keep.purpose": "purpose_code",
          receipt: { path: "lifecycle.erasure.stages.receipt_reported.reported_at", optional: true },
        },
      },
    },
    raw
  );
  assert.deepEqual(decoded.json.grants, [
    { grantId: "g1", choices: ["keep", "delete"], effect: "end-grant", retainedUntil: "unknown" },
  ]);
  assert.deepEqual(decoded.missing, ['grants[0].keep.purpose (path "purpose_code")']);
});

test("a stage the product marks pending is read from the evidence member, any other grant from its latest stage", () => {
  const raw = {
    grants: [
      { grant_id: "g1", lifecycle: { evidence: "pending", erasure: {} } },
      { grant_id: "g2", lifecycle: { evidence: "confirmed", erasure: { latest_stage: "completion_reported" } } },
      { grant_id: "g3", lifecycle: { erasure: {} } },
    ],
  };
  const decoded = decodeOwnerView(
    {
      url: "https://example.test/view",
      grants: {
        path: "grants",
        facts: {
          grantId: "grant_id",
          stage: { path: "lifecycle.evidence", map: { pending: "pending" }, mappedOnly: true, otherwise: "lifecycle.erasure.latest_stage", optional: true },
        },
      },
    },
    raw
  );
  assert.deepEqual(decoded.json.grants, [
    { grantId: "g1", stage: "pending" },
    { grantId: "g2", stage: "completion_reported" },
    { grantId: "g3" },
  ]);
  assert.deepEqual(decoded.missing, []);
});

test("a grant the answer lists among its pending requests reads as pending, any other from its own stage", () => {
  const declaration = {
    url: "http://as/grants",
    grants: {
      path: "grants",
      facts: { grantId: "grant_id", stage: { path: "lifecycle.erasure.latest_stage", optional: true as const } },
      pendingIn: { path: "history.pending_actions", members: "grants", id: "grant_id" },
    },
  };
  const raw = {
    history: { pending_actions: [{ grants: [{ grant_id: "g1" }] }] },
    grants: [{ grant_id: "g1" }, { grant_id: "g2", lifecycle: { erasure: { latest_stage: "sent" } } }, { grant_id: "g3" }],
  };
  const { json, missing } = decodeOwnerView(declaration, raw);
  assert.deepEqual(missing, []);
  assert.deepEqual((json.grants as { stage?: string }[]).map((row) => row.stage), ["pending", "sent", undefined]);
});

test("an optional fact the product answers with null is one it does not show; a required one stays as sent", () => {
  const view = { url: "https://as.example/grants", grants: { path: "data", facts: { grantId: "id", receipt: optional("receipt"), stage: "stage" } } };
  const { json, missing } = decodeOwnerView(view, { data: [{ id: "g", receipt: null, stage: null }] });
  assert.deepEqual(json, { grants: [{ grantId: "g", stage: null }] });
  assert.deepEqual(missing, []);
});
