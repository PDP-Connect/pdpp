// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecordSummary } from "../src/report/record-result.ts";
import { INPUT, reason } from "../src/report/verdict.ts";
import { buildWorklist } from "../src/report/worklist.ts";

type Selected = Extract<RecordSummary, { state: "selected" }>;
const row = (
  id: string,
  verdict: Selected["verdict"],
  reasons: Selected["reasons"] = [],
  caseIds: Selected["caseIds"] = []
): Selected => ({ id, state: "selected", verdict, evidenceMode: "observed", reasons, caseIds });

test("records with a failure and an independent input appear under both, including through an intermediate", () => {
  const records = [
    row("root", "fail", [reason.violation("Synthetic observed violation.")]),
    row("child", "not-run", [reason.blockedBy("root", "Wait for root."), reason.input("wanted", "Missing input.")]),
    row("leaf", "not-run", [reason.blockedBy("child", "Wait for child.")]),
    row("only-fail", "not-run", [reason.blockedBy("root", "Wait for root.")]),
    row("only-input", "not-run", [reason.input("wanted", "Same missing input.")]),
  ];
  const result = buildWorklist({ records });
  assert.ok(result);
  assert.deepEqual(
    result.actions.map(({ key, owner, records: members, touches, decides }) => [
      key, owner, members.map(({ id }) => id), touches, decides,
    ]),
    [
      ["root", "product", ["child", "leaf", "only-fail", "root"], 4, 2],
      ["wanted", "adapter", ["child", "leaf", "only-input"], 3, 1],
    ]
  );
});

test("ordering uses decisive size first, while warnings sort by affected size and do not count as decisions", () => {
  const records = [
    row("F", "fail", [reason.violation("Synthetic failure.")]),
    ...["a", "b", "c"].map((id) =>
      row(id, "not-run", [reason.blockedBy("F", "Wait for F."), reason.input("shared", "Synthetic missing input.")])
    ),
    ...["x", "y", "z"].map((id) => row(id, "not-run", [reason.control("control", "The only blocker.")])),
    row("w1", "warning", [reason.shouldDeparture("A synthetic SHOULD warning.")]),
    ...["w2", "w3"].map((id) => row(id, "warning", [reason.pendingErrata("CORE-42", "Synthetic erratum.")])),
  ];
  const result = buildWorklist({ records });
  assert.ok(result);
  assert.deepEqual(result.actions.map(({ key, touches, decides }) => [key, touches, decides]), [
    ["control", 3, 3], ["F", 4, 1], ["shared", 3, 0],
  ]);
  assert.deepEqual(result.warnings.map(({ key, owner, touches, decides }) => [key, owner, touches, decides]), [
    ["pending-errata:CORE-42", "suite", 2, 0], ["should-departure", "product", 1, 0],
  ]);
});

test("typed owners and root groups do not depend on prose or record ID", () => {
  const records = [
    ...["1", "2"].map((id) => row(`adapter-${id}`, "error", [reason.adapterError(`Synthetic cause ${id}.`)])),
    ...["1", "2"].map((id) => row(`suite-${id}`, "error", [reason.suiteError(`Synthetic cause ${id}.`)])),
    row("inspect-1", "error", []),
    row("inspect-2", "error", []),
    row("normal-rerun", "inconclusive", [reason.rerun("Product unavailability is not inferred from these words.")]),
    row("target-rerun", "inconclusive", [reason.rerun("Try again."), reason.input(INPUT.httpTarget, "Synthetic target input.")]),
    row("fixture", "not-run", [reason.fixture("sample", "Synthetic missing fixture.")]),
    row("statement", "not-run", [reason.input(INPUT.statementList, "Synthetic statement.")]),
    row("answer", "not-run", [reason.productAnswered("verify", "Synthetic answer need.")]),
  ];
  const result = buildWorklist({ records });
  assert.ok(result);
  const byKey = new Map(result.actions.map((item) => [item.key, item]));
  for (const [key, owner, ids] of [
    ["adapter-error", "adapter", ["adapter-1", "adapter-2"]],
    ["suite-error", "suite", ["suite-1", "suite-2"]],
    ["missing-reason", "suite", ["inspect-1", "inspect-2"]],
    ["undecided", "suite", ["normal-rerun"]],
    ["product-unavailable", "product", ["target-rerun"]],
    ["sample", "adapter", ["fixture"]],
    ["statement-list", "programme", ["statement"]],
    ["verify", "product", ["answer"]],
  ] as const) {
    assert.equal(byKey.get(key)?.owner, owner, key);
    assert.deepEqual(byKey.get(key)?.records.map(({ id }) => id), ids, key);
  }
});

test("capability findings all survive on a real item, but diagnostics never create zero-record tasks", () => {
  const capabilities = [
    { item: "views", outcome: "not-run", answer: null, reason: reason.control(INPUT.capability("views"), "Synthetic missing answer.") },
    { item: "views", outcome: "fail", answer: true, observation: "synthetic", reason: reason.violation("Synthetic conflict.") },
    { item: "par", outcome: "not-run", answer: null, reason: reason.control(INPUT.capability("par"), "Synthetic missing answer.") },
  ] as const;
  const records = [row("views-record", "not-run", [reason.input(INPUT.capability("views"), "Provide synthetic capability.")])];
  const result = buildWorklist({ records, capabilities });
  assert.ok(result);
  assert.deepEqual(result.actions.map(({ key }) => key), ["views"]);
  assert.deepEqual(result.actions[0]?.capabilityFindings, [
    { answer: true, outcome: "fail", reasonCode: "violation" },
    { answer: null, outcome: "not-run", reasonCode: "control:capability:views" },
  ]);
  assert.deepEqual(buildWorklist({ records: [], capabilities })?.actions, []);
  assert.equal(buildWorklist({ capabilities }), undefined);
  assert.deepEqual(buildWorklist({ records, capabilities: [...capabilities].reverse() }), result);
});

test("canonical output survives permutations of records, reasons, cases and status ordering", () => {
  const records = [
    row("f", "fail", [reason.violation("Synthetic observed failure.")], ["z@f", "a"]),
    row("c", "not-run", [reason.input("shared", "Synthetic input."), reason.blockedBy("f", "Wait.")]),
    row("b", "not-run", [reason.blockedBy("f", "Wait.")]),
  ];
  const cases = [
    { caseId: "z", outcome: "fail", httpStatuses: [429, 400, 600] },
    { caseId: "a", outcome: "fail", httpStatuses: [499, 100, 499] },
    { caseId: "z", outcome: "fail", httpStatuses: [409, 400] },
  ] as const;
  const baseline = buildWorklist({ records, cases });
  const reordered = buildWorklist({
    records: [...records].reverse().map((r) => ({ ...r, caseIds: [...r.caseIds].reverse(), reasons: [...r.reasons].reverse() })),
    cases: [...cases].reverse().map((r) => ({ ...r, httpStatuses: [...r.httpStatuses].reverse() })),
  });
  assert.equal(JSON.stringify(baseline), JSON.stringify(reordered));
  assert.deepEqual(baseline?.actions[0]?.observed, [
    { caseId: "a", httpStatuses: [100, 499] },
    { caseId: "z", httpStatuses: [400, 409, 429] },
  ]);
});
