// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { caseRole } from "../src/report/requirements.ts";
import { TOPOLOGY_CONDITIONS } from "../src/requirements/applicability.ts";
import { CONDITION_SPAN_SEPARATOR, conditionSpans } from "../src/requirements/catalog.ts";
import { clauseById } from "../src/requirements/matrix.ts";
import { CORE_RECORDS, requirementRecord } from "../src/requirements/records/index.ts";
import { normalizeSpecText } from "../src/requirements/spec-scan.ts";
import { PROFILE_EVIDENCE_CASE } from "../src/tests/resource-family-evidence-profile.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const CORE = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8").split("\n");
const REPLY_EQUALITY_NOTE = /reply-equality duty, RS-32a, not the lookup-order duty, RS-32b/u;
const STORE = "instance-fixture";
const ORIGIN = "https://fixture.invalid";
const RECORDS = `${ORIGIN}/streams/items/records`;
const CASE = PROFILE_EVIDENCE_CASE.caseId;
const issue = (result: Awaited<ReturnType<typeof read>>, id: string) => {
  const row = result.find(({ caseId }) => caseId === `${CASE}@${id}`);
  assert.ok(row, id);
  return row;
};

const EMPTY_INVENTORY = { types: [], source: "Independent evidence-type inventory", sha256: "a".repeat(64) } as const;

function fixture(
  t: TestContext,
  options: { unknownItem?: boolean; tombstoneEvidence?: boolean; emptyInventory?: boolean } = {}
): ResourcesFamily {
  let current = "";
  let deleted = false;
  const row = (id: string) => ({ object: "record", id, instance_id: STORE, stream: "items" });
  t.mock.method(globalThis, "fetch", (input: URL | string) => {
    const url = new URL(input);
    assert.equal(url.origin, ORIGIN);
    if (url.href === `${RECORDS}/seed`) {
      return Promise.resolve(
        Response.json({
          ...row("seed"),
          ...(options.unknownItem && { evidence: [{}] }),
        })
      );
    }
    assert.equal(`${url.origin}${url.pathname}`, RECORDS);
    assert.ok(current);
    if (url.searchParams.get("changes_since") === "beginning") {
      assert.equal(deleted, false);
      return Promise.resolve(Response.json({ data: [row(current)], next_changes_since: "complete-fixture-page" }));
    }
    assert.equal(url.searchParams.get("changes_since"), "complete-fixture-page");
    assert.equal(deleted, true);
    return Promise.resolve(
      Response.json({
        data: [{ ...row(current), deleted: true, ...(options.tombstoneEvidence && { evidence: [] }) }],
      })
    );
  });
  return {
    kind: "resources",
    limits: [],
    resource: ORIGIN,
    queryBase: ORIGIN,
    protectedUrl: RECORDS,
    fixture: {
      blobs: [],
      streams: [],
      sourceId: ORIGIN,
      ...(options.emptyInventory && { evidenceTypeInventory: EMPTY_INVENTORY }),
      storedInstances: [STORE],
      cast: {
        streams: { primary: "items", related: "related", unrelated: "unrelated" },
        instances: { first: STORE, second: "second-fixture", absent: "absent-fixture" },
        orders: { key: [], time: [] },
        records: {
          absent: "absent",
          added: "added",
          blobbed: "blobbed",
          deletable: "deletable",
          invalidTime: "invalid-time",
          nullTime: "null-time",
          secondOnly: "second-only",
          shared: "seed",
        },
        time: { constrained: [], probes: [] },
        titles: { sharedFirst: "first", sharedSecond: "second" },
      },
    },
    grant: () => Promise.resolve({ token: "inert-fixture", grantId: "fixture-grant" }),
    controls: {
      write(change) {
        current = change.id;
        deleted = change.kind === "remove";
        return Promise.resolve();
      },
    },
  };
}

function read(family: ResourcesFamily) {
  return runFamilyAssertions(PROFILE_EVIDENCE_CASE, { families: { resources: family } });
}

test("no item and an empty independent inventory establish the Core 466 condition is absent for 4.7-29a", async (t) => {
  const result = await read(fixture(t, { emptyInventory: true }));
  const row = issue(result, "4.7-29a");
  assert.ok(row.outcome === "not-applicable");
  assert.deepEqual(row.condition, { coreLine: 466, condition: "an item that it cannot check" });
  assert.ok(CORE[465]?.includes(row.condition.condition));
});

test("no item and no independent inventory leave 4.7-29a Not verified, never a pass or an excuse", async (t) => {
  const result = await read(fixture(t));
  assert.equal(legacyOutcomeName(issue(result, "4.7-29a").outcome), "not-verified");
});

test("an unexplained fixture item is unresolved without its profile, not absent or sampled", async (t) => {
  const result = await read(fixture(t, { unknownItem: true }));
  assert.equal(legacyOutcomeName(issue(result, "4.7-29a").outcome), "not-verified");
  assert.equal(legacyOutcomeName(issue(result, "RS-28c").outcome), "not-verified");
});

test("with no delivered item only the tombstone sample passes; the ordinary read gives no credit", async (t) => {
  const result = await read(fixture(t));
  const ordinary = issue(result, "RS-28c");
  const tombstone = issue(result, "RS-28d");
  assert.equal(legacyOutcomeName(ordinary.outcome), "not-verified");
  assert.ok(tombstone.outcome === "pass");
  assert.ok(tombstone.testedOn?.[0].assertion.includes("evidence-only change eligibility was not exercised"));
});

test("a tombstone with an evidence member is still a failure, never a sampled pass", async (t) => {
  const result = await read(fixture(t, { tombstoneEvidence: true }));
  assert.equal(issue(result, "RS-28d").outcome, "fail");
});

test("changed triggers are literal Core or unconditional, and the reply comparison cites RS-32a", () => {
  assert.deepEqual(requirementRecord("5.8-4-cl").trigger, { kind: "unconditional" });
  assert.deepEqual(requirementRecord("5.8-4-rs").trigger, { kind: "unconditional" });
  const erasure = requirementRecord("7.18-21").trigger;
  assert.ok(erasure.kind === "core-condition");
  assert.equal(erasure.coreLine, 1650);
  const comparison = "RS-32/staged-current-schema-does-not-affect-denial";
  assert.ok(clauseById("4.7-18")?.caseIds.includes(comparison));
  assert.match(clauseById("4.7-18")?.gapNote ?? "", REPLY_EQUALITY_NOTE);
  assert.equal(caseRole(comparison), "resource-server");
});

test("every record's trigger condition is a verbatim span of the Core line it cites", () => {
  // Reports label a trigger "Core condition (line N)", so its words must be Core's, under the same plain-text
  // normalization as record text. A capability gate and a topology condition cite Core too and are held to the same rule.
  const cited = [
    ...CORE_RECORDS.map(({ id, trigger }) => ({ id, trigger })),
    ...Object.entries(TOPOLOGY_CONDITIONS).map(([id, condition]) => ({
      id,
      trigger: { kind: "core-condition" as const, ...condition },
    })),
  ];
  const paraphrased = cited.flatMap(({ id, trigger }) => {
    if (trigger.kind === "unconditional") {
      return [];
    }
    const line = normalizeSpecText(CORE[trigger.coreLine - 1] ?? "");
    // A condition with several parts quotes each part verbatim from the same line (CONDITION_SPAN_SEPARATOR).
    const spans = conditionSpans(trigger.condition);
    return spans.every((span) => span.trim() === span && span.length > 0 && line.includes(span))
      ? []
      : [`${id} (line ${trigger.coreLine}): ${trigger.condition}`];
  });
  assert.deepEqual(paraphrased, []);
});

/**
 * Words that cannot name what a condition is about: connectives, pronouns and the bare states a subject would have.
 * "If absent", "When present", "Once applicable" and "if known" are made only of these words.
 */
const NO_SUBJECT = new Set(
  "a an the if when whenever once unless until while with without for on before after of in to by it its this that these those them they one such is are be has have absent present known applicable any each every per only not no".split(
    " "
  )
);
/** A closing word whose referent lies outside the span ("An AS that supports it"). It leaves the subject unnamed. */
const REFERS_OUTSIDE = /^(?:it|this|that|these|those|them|one)$/u;
/** Longer spans name their subject before the closing pointer ("a request that lacks one" does not; seven words do). */
const SHORT = 6;
const WHITESPACE = /\s+/u;
const EDGE_PUNCTUATION = /^[^\w`]+|[^\w`]+$/gu;
const words = (condition: string) =>
  condition
    .split(CONDITION_SPAN_SEPARATOR)
    .join(" ")
    .split(WHITESPACE)
    .map((word) => word.replace(EDGE_PUNCTUATION, ""))
    .filter(Boolean);

test("every trigger condition names what it is about, not only a connective and a state", () => {
  // A report shows the condition beside a verdict, so "If absent" alone leaves the reader unable to tell what was
  // found absent. Each condition needs one word outside NO_SUBJECT (a code span counts), and a single-span condition of
  // at most SHORT words must not end on a word that points outside it ("An AS that supports it"). A condition that needs its subject quotes it as a second span. A leading "it" that names
  // the role of a Core list item ("When it supports a processing permission") is allowed: the item names that role.
  const subjectless = CORE_RECORDS.flatMap(({ id, trigger }) => {
    if (trigger.kind === "unconditional") {
      return [];
    }
    const list = words(trigger.condition);
    const named = list.some((word) => word.startsWith("`") || !NO_SUBJECT.has(word.toLowerCase()));
    const single = conditionSpans(trigger.condition).length === 1;
    const pointsOutside = single && list.length <= SHORT && REFERS_OUTSIDE.test(list.at(-1)?.toLowerCase() ?? "");
    return named && !pointsOutside ? [] : [`${id}: ${trigger.condition}`];
  });
  assert.deepEqual(subjectless, []);
});

const SOURCE_ROOTS = ["../src/", "./fixtures/"];
const CONDITION_LITERAL =
  /coreLine:\s*(?<line>\d+),\s*condition:\s*(?<quote>["'`])(?<text>(?:(?!\k<quote>)[^\\]|\\.)*)\k<quote>/gu;
const FIXTURE_ROW =
  /\brow\(\s*"(?<id>[^"]+)",\s*(?<line>\d+),\s*(?<quote>["'`])(?<text>(?:(?!\k<quote>)[^\\]|\\.)*)\k<quote>/gu;

test("every condition a case or fixture writes out is a record's planned trigger, so an N/A never drifts into Not verified", () => {
  // The runner keeps a Not applicable outcome only when its condition equals the record's trigger; a drifted constant
  // would silently read Not verified. This finds each literal `{ coreLine, condition }` and fixture row in the sources.
  const triggers = new Set(
    CORE_RECORDS.flatMap(({ trigger }) =>
      trigger.kind === "unconditional" ? [] : [`${trigger.coreLine}\n${trigger.condition}`]
    )
  );
  const drifted: string[] = [];
  for (const root of SOURCE_ROOTS) {
    const base = new URL(root, import.meta.url);
    for (const file of readdirSync(base, { recursive: true, encoding: "utf8" })) {
      // The acceptance table cites the Core sentence that lets a product refuse; a citation is no record's trigger.
      if (!file.endsWith(".ts") || file.includes("requirements/records/") || file.endsWith("acceptance-duties.ts")) {
        continue;
      }
      const source = readFileSync(new URL(file, base), "utf8");
      for (const { groups, index } of source.matchAll(CONDITION_LITERAL)) {
        const text = groups?.text?.replaceAll("\\`", "`") ?? "";
        // A narrower case that names the evidence its wider record still needs (`recordEvidenceGap`) is read as Not
        // verified for that record on purpose: its condition is not a record's trigger.
        const namesRecordGap = source.slice(index, index + 700).includes("recordEvidenceGap");
        if (!(namesRecordGap || triggers.has(`${groups?.line}\n${text}`))) {
          drifted.push(`${root}${file}: line ${groups?.line} "${text}"`);
        }
      }
      for (const { groups } of source.matchAll(FIXTURE_ROW)) {
        const { trigger } = requirementRecord(groups?.id ?? "");
        const text = groups?.text?.replaceAll("\\`", "`") ?? "";
        if (
          trigger.kind === "unconditional" ||
          `${trigger.coreLine}\n${trigger.condition}` !== `${groups?.line}\n${text}`
        ) {
          drifted.push(`${root}${file}: ${groups?.id} line ${groups?.line} "${text}"`);
        }
      }
    }
  }
  assert.deepEqual(drifted, []);
});

/**
 * The rule for unconditional records: a record is unconditional when Core states no condition on when its duty
 * applies, or when its only condition is one the tester makes true with its own input (a request it sends, a check it
 * makes fail, a response its stand-in returns). That condition is the test's setup, not the target's applicability,
 * so no target may report it Not applicable. Each unconditional record whose Core sentence opens with a condition is
 * reviewed here against that rule; a new one fails until it is reviewed.
 */
const UNCONDITIONAL_CONDITION_LEAD: Readonly<Record<string, string>> = {
  "6.R1081-1": "The tester sends the language preference that matches no key.",
  "6.12-21": "The tester arranges the private validation failure that needs owner interaction.",
  "8.L1962a": "The tester sends a request that passes every check.",
  "8.L1963a": "The tester sends a request that fails a check.",
  "8.L2245d": "The tester asks for a grant with no `sort_field`.",
  "8.12-13": "The tester's stand-in server returns the expired cursor to the client under test.",
  "8.L2255a": "The tester asks for a page small enough to paginate.",
  "8.L2364b": "The tester asks for a blob no record holds.",
  "8.L2482a": "The tester omits the version field.",
  "8.L2482c": "The tester sends a valid version field.",
  "8.17-10": "The tester sends an invalid version field.",
  "8.17-13": "The tester sends a version field that selects no contract.",
  "8.17-16": "The tester's stand-in server returns the response that fails the check.",
  "8.L2488c": "The tester's stand-in server returns the response that fails the check.",
};
const CONDITION_LEAD = /^(?:If|When|Whenever|Unless|Once|Where)\b/u;

test("an unconditional record whose Core sentence opens with a condition is reviewed against the rule", () => {
  const unreviewed = CORE_RECORDS.filter(
    ({ id, text, trigger }) =>
      trigger.kind === "unconditional" && CONDITION_LEAD.test(text) && !UNCONDITIONAL_CONDITION_LEAD[id]
  ).map(({ id, text }) => `${id}: ${text}`);
  assert.deepEqual(unreviewed, []);
  for (const id of Object.keys(UNCONDITIONAL_CONDITION_LEAD)) {
    assert.equal(requirementRecord(id).trigger.kind, "unconditional", id);
  }
});
