// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMarkdown } from "../src/report/markdown.ts";
import type { RecordSummary } from "../src/report/record-result.ts";
import type { ConformanceReport } from "../src/report/result.ts";
import { buildReport } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { INPUT, reason } from "../src/report/verdict.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

type Selected = Extract<RecordSummary, { state: "selected" }>;
type Findings = NonNullable<ConformanceReport["capabilityConsistency"]>["findings"];
const AT = "2026-12-09T00:00:00.000Z";
const NEXT_HEADING = /\n#{1,3} /u;
const OWNER_HEADING_LINE = /^### (?:Product|Adapter|Suite|Programme)$/mu;

function selected(id: string, verdict: Selected["verdict"], reasons: Selected["reasons"] = []): RecordSummary {
  assert.equal(requirementRecord(id).id, id);
  return { id, state: "selected", verdict, evidenceMode: "observed", reasons, caseIds: [] };
}

function reportWith(records: readonly RecordSummary[], findings: Findings = []): ConformanceReport {
  const base = buildReport({
    suite: { name: "owner view fixture", version: "0.0.0", revision: SPEC_SOURCE.revision, dirty: false },
    target: {
      id: "owner-view-target",
      version: "1",
      baseUrl: "https://example.invalid",
      roles: ["authorization-server"],
    },
    run: { startedAt: AT, finishedAt: AT, timestampsFixed: true },
    cases: [],
  });
  return {
    ...base,
    records,
    ...(findings.length && {
      capabilityConsistency: { caseId: "capability-consistency", outcome: "fail", findings },
    }),
  };
}

/** Five actions across four owners, one warning, and two findings for the same capability item. */
function ownersFixture(): ConformanceReport {
  const findings: Findings = [
    {
      item: "views",
      answer: null,
      outcome: "not-run",
      reason: reason.control(INPUT.capability("views"), "The capability answer is missing."),
    },
    {
      item: "views",
      answer: true,
      outcome: "fail",
      observation: "Synthetic observation.",
      reason: reason.violation("Synthetic conflict."),
    },
  ];
  return reportWith(
    [
      selected("AS-1", "fail", [reason.violation("The first failure.")]),
      selected("AS-2a", "not-run", [reason.blockedBy("AS-1", "Waits for the first failure.")]),
      selected("AS-3a", "not-run", [reason.input("adapter-input", "The adapter must supply this input.")]),
      selected("AS-4", "error", [reason.suiteError("The suite could not decide this record.")]),
      selected("AS-5a", "not-run", [reason.input(INPUT.statementList, "Provide the statement list.")]),
      selected("AS-6a", "warning", [reason.shouldDeparture("A non-blocking SHOULD departure.")]),
      selected("AS-6b", "not-run", [reason.input(INPUT.capability("views"), "Answer the linked capability.")]),
    ],
    findings
  );
}

/** The text under one heading, up to the next heading of level one to three. */
function sectionAfter(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, `missing ${heading}`);
  const body = markdown.slice(start + heading.length + 2);
  const end = body.search(NEXT_HEADING);
  return end === -1 ? body : body.slice(0, end);
}

test("Markdown groups items under owner headings in product, adapter, suite, programme order", () => {
  const markdown = renderMarkdown(ownersFixture());
  const headings = ["### Product", "### Adapter", "### Suite", "### Programme", "### Warnings (non-blocking)"];
  const positions = headings.map((heading) => markdown.indexOf(`\n${heading}\n`));
  assert.ok(
    positions.every((position) => position > 0),
    "each owner heading that has items, and the warnings heading, appears"
  );
  assert.deepEqual(
    [...positions].sort((a, b) => a - b),
    positions
  );

  const product = sectionAfter(markdown, "### Product");
  assert.ok(product.includes("- **Fix failed requirement: AS-1.**"));
  assert.ok(product.includes("- **Check capability answer: views.**"));
  assert.ok(
    product.indexOf("Fix failed requirement: AS-1.") < product.indexOf("Check capability answer: views."),
    "within a group, the item that decides more records comes first"
  );
  assert.ok(sectionAfter(markdown, "### Adapter").includes("- **Provide the input: adapter-input.**"));
  assert.ok(sectionAfter(markdown, "### Suite").includes("- **Report a suite problem"));
  assert.ok(sectionAfter(markdown, "### Programme").includes("- **Provide the statement material"));
  assert.ok(sectionAfter(markdown, "### Warnings (non-blocking)").includes("- **Review this warning"));
});

test("each Markdown item states its owner and both counts, matching the JSON worklist", () => {
  const report = ownersFixture();
  const list = shareableReport(report).worklist;
  assert.ok(list);
  const published = JSON.parse(JSON.stringify(list)) as typeof list;
  const items = [...published.actions, ...published.warnings];
  const markdown = renderMarkdown(report);
  for (const item of items) {
    assert.ok(
      markdown.includes(
        `  - Owner: ${item.owner}. Records touched: ${item.touches}. Records decided by this item alone: ${item.decides}.`
      ),
      `the Markdown states the owner and counts of ${item.key}`
    );
  }
  assert.equal(markdown.split("  - Owner: ").length - 1, items.length, "every item, and no other, states an owner");
  // AS-1 is listed with AS-2a, which waits on it alone: two records touched, both decided by AS-1.
  assert.ok(markdown.includes("  - Owner: product. Records touched: 2. Records decided by this item alone: 2."));
  assert.ok(markdown.includes("  - Owner: adapter. Records touched: 1. Records decided by this item alone: 1."));
  assert.ok(markdown.includes("  - Owner: programme. Records touched: 1. Records decided by this item alone: 1."));
  assert.ok(markdown.includes("  - Owner: product. Records touched: 1. Records decided by this item alone: 0."));
});

test("every capability finding for an item is listed, the most severe first", () => {
  const product = sectionAfter(renderMarkdown(ownersFixture()), "### Product");
  const fail = product.indexOf("  - Worksheet check: FAIL (violation).");
  const notRun = product.indexOf("  - Worksheet check: NOT RUN (control:capability:views).");
  assert.ok(fail > 0, "the failing finding is listed");
  assert.ok(notRun > fail, "the missing-answer finding is listed after it");
  assert.equal(product.split("  - Worksheet check: ").length - 1, 2, "no finding is dropped");
});

test("with nothing to act on, the worklist says so and has no owner headings", () => {
  const report = reportWith([selected("AS-6a", "pass")]);
  const markdown = renderMarkdown(report);
  assert.ok(markdown.startsWith("## Worklist\n"));
  assert.ok(markdown.includes("No blocking actions in the assessed records."));
  assert.equal(OWNER_HEADING_LINE.test(markdown), false);
  assert.deepEqual(shareableReport(report).worklist, { actions: [], warnings: [] });
});
