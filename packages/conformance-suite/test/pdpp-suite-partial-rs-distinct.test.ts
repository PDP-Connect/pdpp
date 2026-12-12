// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { Evidence } from "../src/report/result.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { assessFamiliesObserved } from "../src/suite.ts";
import { registeredFamilyCases } from "../src/tests/family-registry.ts";
import { APPEND_ONLY_CONFLICT_CASE } from "../src/tests/resource-family-append-only-conflict.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const ORIGIN = "https://fixture.invalid";
const INGEST = `${ORIGIN}/v1/streams/operator_append/records/ingest`;
const FIXTURE_VALUES = /sample|original|replacement/u;
const KEY = "k-0001";
const INSTANCE = "instance-a";
const FIRST = { id: KEY, label: "original-value" };
const DIFFERING = { id: KEY, label: "replacement-0001" };
const MARK = "append_only_conflict";
const FIRST_WRITE_CITE = /First write, accepted: POST/u;
const DIFFERING_WRITE_CITE = /Same-key differing write: POST/u;
const BEFORE_READ_CITE = /Owner read before the write: GET/u;
const AFTER_READ_CITE = /Owner read after the write: GET/u;
const SEMANTICS_LIMIT = /append_only semantics rests on the adapter's fixture declaration/u;

type Exchange = Evidence;

const exchange = (method: string, url: string, status: number, body: string, sent?: unknown): Exchange => ({
  request: { method, url, headers: {} },
  response: { status, headers: {}, body: body.slice(0, 4096) },
  wire: {
    request: {
      ...(sent === undefined ? {} : { body: JSON.stringify(sent) }),
      headers: {},
      target: new URL(url).pathname,
    },
    response: { body: body.slice(0, 8192), headers: {} },
  },
});

const write = (data: unknown, extra: Record<string, unknown> = {}) => [
  { key: KEY, instance: INSTANCE, data, ...extra },
];

interface Capture {
  first: Exchange;
  producer: Exchange;
  before: Exchange[];
  after: Exchange[];
  fixture: { instanceId: string; stream: string; key: string; first: unknown; differing: unknown };
}

type Fault = "producer" | "owner" | "untied" | "unbound";

/**
 * The test double serves its own synthetic producer decision and owner display state, as the captures the suite
 * decodes: both writes as sent with their answers, and the owner's reads before and after the differing write.
 * `edit` swaps one capture to model a product, or an adapter, that the suite must not credit.
 */
function fixture(fault?: Fault, edit: (capture: Capture) => void = () => undefined): ResourcesFamily {
  const observeAppendOnlyConflict: NonNullable<ResourcesFamily["observeAppendOnlyConflict"]> = () => {
    const store = new Map<string, unknown>([[KEY, FIRST]]);
    const recordsRead = (shown: object) =>
      exchange("GET", `${ORIGIN}/v1/streams/operator_append/records`, 200, JSON.stringify(shown));
    const before = [recordsRead({ data: [{ key: KEY, data: store.get(KEY) }] })];
    const conflict = JSON.stringify(store.get(KEY)) !== JSON.stringify(DIFFERING);
    const shownConflict = conflict && fault !== "owner";
    const afterBody =
      fault === "unbound"
        ? { data: [] }
        : { data: [{ key: KEY, data: store.get(KEY), ...(shownConflict ? { flag: MARK } : {}) }] };
    const capture: Capture = {
      first: exchange(
        "POST",
        INGEST,
        200,
        JSON.stringify({ results: [{ index: 0, outcome: "accepted" }] }),
        write(FIRST)
      ),
      producer: exchange(
        "POST",
        INGEST,
        200,
        JSON.stringify({
          results: [{ index: 0, outcome: "unchanged", ...(fault === "producer" ? {} : { flag: MARK }) }],
        }),
        write(fault === "untied" ? FIRST : DIFFERING)
      ),
      before,
      after: [recordsRead(afterBody)],
      fixture: { instanceId: INSTANCE, stream: "operator_append", key: KEY, first: FIRST, differing: DIFFERING },
    };
    edit(capture);
    return Promise.resolve({
      exchanges: {
        first: capture.first,
        producer: capture.producer,
        ownerReadsBefore: capture.before,
        ownerReadsAfter: capture.after,
      },
      fixture: capture.fixture,
    });
  };
  return { observeAppendOnlyConflict } as ResourcesFamily;
}

async function outcomes(adapter: ResourcesFamily) {
  const result = await APPEND_ONLY_CONFLICT_CASE.run(adapter);
  assert.ok("byRecord" in result);
  return result.byRecord;
}

const verdicts = async (adapter: ResourcesFamily) => {
  const result = await outcomes(adapter);
  return [result["4.2-2a"], result["4.2-2b"]].map((outcome) => outcome && legacyOutcomeName(outcome.outcome));
};

test("append-only conflict judges producer and owner separately, with shape-only evidence", async () => {
  for (const [fault, expected] of [
    [undefined, ["pass", "pass"]],
    ["producer", ["fail", "pass"]],
    ["owner", ["pass", "fail"]],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each isolated fault gets an independent fixture.
    const result = await outcomes(fixture(fault));
    assert.deepEqual([result["4.2-2a"]?.outcome, result["4.2-2b"]?.outcome], expected, String(fault));
    assert.doesNotMatch(JSON.stringify(result), FIXTURE_VALUES);
    // No product exchange carries the stream's semantics, so every decided row states that limit.
    assert.match(JSON.stringify(result["4.2-2a"]), SEMANTICS_LIMIT);
    assert.match(JSON.stringify(result["4.2-2b"]), SEMANTICS_LIMIT);
  }
  const missing = await outcomes({} as ResourcesFamily);
  assert.equal(legacyOutcomeName(missing["4.2-2a"]?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(missing["4.2-2b"]?.outcome), "not-verified");
});

test("a producer answer to a write that is not the same-key write with different data decides nothing", async () => {
  const notVerified = ["not-verified", "not-verified"];
  assert.deepEqual(await verdicts(fixture("untied")), notVerified);
  const elsewhere = fixture(undefined, (capture) => {
    capture.producer = {
      ...capture.producer,
      request: { ...capture.producer.request, url: `${ORIGIN}/v1/other/ingest` },
    };
  });
  assert.deepEqual(await verdicts(elsewhere), notVerified, "another route");
  const deletion = fixture(undefined, (capture) => {
    capture.producer = exchange(
      "POST",
      INGEST,
      200,
      capture.producer.response.body,
      write(DIFFERING, { op: "delete" })
    );
  });
  assert.deepEqual(await verdicts(deletion), notVerified, "a deletion");
  const otherStream = fixture(undefined, (capture) => {
    capture.fixture = { ...capture.fixture, stream: "operator_mutable" };
  });
  assert.deepEqual(await verdicts(otherStream), notVerified, "another stream");
  const equalData = fixture(undefined, (capture) => {
    const reordered = { label: FIRST.label, id: KEY };
    capture.producer = exchange("POST", INGEST, 200, capture.producer.response.body, write(reordered));
    capture.fixture = { ...capture.fixture, differing: reordered };
  });
  assert.deepEqual(await verdicts(equalData), notVerified, "member order alone is not differing data");
});

test("the differing write is tied to the fixture by JSON value, whatever its member order", async () => {
  const reordered = fixture(undefined, (capture) => {
    capture.producer = exchange(
      "POST",
      INGEST,
      200,
      capture.producer.response.body,
      write({ label: DIFFERING.label, id: KEY })
    );
  });
  assert.deepEqual(await verdicts(reordered), ["pass", "pass"]);
});

test("only an answer that reports this record's conflict passes 4.2-2a", async () => {
  const answer = (body: object, status = 200) =>
    fixture(undefined, (capture) => {
      capture.producer = exchange("POST", INGEST, status, JSON.stringify(body), write(DIFFERING));
    });
  assert.equal((await verdicts(answer({ append_only_conflict: false })))[0], "fail", "a negated flag");
  assert.equal(
    (await verdicts(answer({ results: [{ index: 1, flag: MARK }] })))[0],
    "fail",
    "another entry's conflict"
  );
  assert.equal((await verdicts(answer({ status: "no_conflict" })))[0], "fail", "a denial");
  assert.equal((await verdicts(answer({ results: [{ index: 0, conflict: true }] })))[0], "pass", "a conflict member");
  assert.equal((await verdicts(answer({}, 409)))[0], "pass", "HTTP 409");
  const cut = fixture(undefined, (capture) => {
    capture.producer = exchange("POST", INGEST, 200, `{"padding":"${"x".repeat(9000)}"}`, write(DIFFERING));
  });
  assert.equal((await verdicts(cut))[0], "not-verified", "a body the recorder cut");
});

test("a conflict word that is not this record's report decides nothing, and a report in any plain shape passes", async () => {
  const answer = (body: object, status = 200, headers: Record<string, string> = {}) =>
    fixture(undefined, (capture) => {
      const reply = exchange("POST", INGEST, status, JSON.stringify(body), write(DIFFERING));
      capture.producer = { ...reply, response: { ...reply.response, headers } };
    });
  const accepted = { results: [{ index: 0, outcome: "accepted" }] };
  for (const [label, adapter] of [
    ["documentation prose", answer({ ...accepted, docs: "see conflict handling" })],
    ["an entry that names no record", answer({ results: [{ index: 0, outcome: "accepted" }, { flag: MARK }] })],
    ["a link header", answer(accepted, 200, { link: "<https://fixture.invalid/conflict-resolution>; rel=help" })],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each answer gets an independent fixture.
    assert.equal((await verdicts(adapter))[0], "not-verified", label);
  }
  assert.equal((await verdicts(answer({ results: [{ index: "1", flag: MARK }] })))[0], "fail", "a string index");
  assert.equal((await verdicts(answer({ status: "conflict_free" })))[0], "fail", "conflict_free");
  for (const [label, adapter] of [
    ["a negation after the conflict word", answer({ status: "append_only_conflict_no_overwrite" })],
    ["a header named for the conflict", answer(accepted, 200, { "x-append-only-conflict": KEY })],
    ["a key-valued member", answer({ append_only_conflict: KEY })],
    ["an object member", answer({ conflict: { key: KEY } })],
    ["a list member", answer({ conflicts: [{ key: KEY }] })],
    ["a count", answer({ conflict_count: 1 })],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each answer gets an independent fixture.
    assert.equal((await verdicts(adapter))[0], "pass", label);
  }
  assert.equal((await verdicts(answer({ conflicts: [{ key: "k-other" }] })))[0], "fail", "another record's conflict");
});

test("a conflict value that may name another record decides nothing, and this record's own id does not unbind it", async () => {
  const answer = (body: object, headers: Record<string, string> = {}) =>
    fixture(undefined, (capture) => {
      const reply = exchange("POST", INGEST, 200, JSON.stringify(body), write(DIFFERING));
      capture.producer = { ...reply, response: { ...reply.response, headers } };
    });
  const accepted = { results: [{ index: 0, outcome: "accepted" }] };
  for (const [label, adapter] of [
    ["another key as the value", answer({ append_only_conflict: "k-other" })],
    ["another key in a header", answer(accepted, { "x-append-only-conflict": "k-other" })],
    ["a list of nulls", answer({ conflicts: [null] })],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each answer gets an independent fixture.
    assert.equal((await verdicts(adapter))[0], "not-verified", label);
  }
  assert.equal(
    (await verdicts(answer({ results: [{ key: KEY, id: "rec_123", conflict: true }] })))[0],
    "pass",
    "a result entry with its own id"
  );
  const ownerShows = fixture("owner", (capture) => {
    const url = `${ORIGIN}/v1/streams/operator_append/records`;
    capture.before = [exchange("GET", url, 200, JSON.stringify({ data: [{ key: KEY, id: "rec_123", data: FIRST }] }))];
    capture.after = [
      exchange("GET", url, 200, JSON.stringify({ data: [{ key: KEY, id: "rec_123", data: FIRST, conflict: true }] })),
    ];
  });
  assert.equal((await verdicts(ownerShows))[1], "pass", "an owner view with its own id");
  const recordUrl = `${ORIGIN}/v1/streams/operator_append/records/${KEY}`;
  const headerShows = fixture("owner", (capture) => {
    capture.before = [exchange("GET", recordUrl, 200, JSON.stringify({ data: FIRST }))];
    const read = exchange("GET", recordUrl, 200, JSON.stringify({ data: FIRST }));
    capture.after = [{ ...read, response: { ...read.response, headers: { "x-append-only-conflict": "true" } } }];
  });
  assert.equal((await verdicts(headerShows))[1], "pass", "a conflict header on the record's own route");
});

test("a first write accepted with no body still ties the writes", async () => {
  const noContent = fixture(undefined, (capture) => {
    capture.first = exchange("POST", INGEST, 204, "", write(FIRST));
  });
  assert.deepEqual(await verdicts(noContent), ["pass", "pass"]);
});

test("each decided row cites the writes and the owner reads it rests on", async () => {
  for (const fault of [undefined, "producer", "owner"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each isolated fault gets an independent fixture.
    const result = await outcomes(fixture(fault));
    const producer = JSON.stringify(result["4.2-2a"]);
    assert.match(producer, FIRST_WRITE_CITE, String(fault));
    assert.match(producer, DIFFERING_WRITE_CITE, String(fault));
    const owner = JSON.stringify(result["4.2-2b"]);
    assert.match(owner, BEFORE_READ_CITE, String(fault));
    assert.match(owner, AFTER_READ_CITE, String(fault));
  }
});

test("owner reads that do not show this record before and after the write decide nothing", async () => {
  assert.equal((await verdicts(fixture("unbound")))[1], "not-verified");
  // A neighbouring key and a conflict word on another route are not this record's conflict.
  const neighbour = fixture(undefined, (capture) => {
    const help = (body: string) => exchange("GET", `${ORIGIN}/help`, 200, JSON.stringify({ text: body }));
    capture.before = [...capture.before, help("ingest answers")];
    capture.after = [
      exchange(
        "GET",
        `${ORIGIN}/v1/streams/operator_append/records`,
        200,
        JSON.stringify({ data: [{ key: `${KEY}2`, data: FIRST }] })
      ),
      help(MARK),
    ];
  });
  assert.equal((await verdicts(neighbour))[1], "not-verified");
  const otherHost = fixture(undefined, (capture) => {
    capture.after = capture.after.map((read) => ({
      ...read,
      request: { ...read.request, url: "https://elsewhere.invalid/records" },
    }));
  });
  assert.equal((await verdicts(otherHost))[1], "not-verified");
});

test("only this record's own presentation shows its conflict, and an unread route leaves it undecided", async () => {
  const afterBody = (body: object, url = `${ORIGIN}/v1/streams/operator_append/records`) =>
    fixture("owner", (capture) => {
      capture.before = [exchange("GET", url, 200, JSON.stringify({ record: { key: KEY, data: FIRST } }))];
      capture.after = [exchange("GET", url, 200, JSON.stringify(body))];
    });
  assert.equal(
    (await verdicts(afterBody({ record: { key: KEY, data: FIRST }, notices: [MARK] })))[1],
    "not-verified",
    "a notice beside the record"
  );
  assert.equal(
    (await verdicts(afterBody({ record: { key: KEY, data: FIRST }, other: { key: "k-other", data: DIFFERING } })))[1],
    "fail",
    "another record's data"
  );
  assert.equal(
    (await verdicts(afterBody({ record: { key: KEY, record: { data: DIFFERING } } })))[1],
    "not-verified",
    "a nested changed record is not a shown conflict"
  );
  const refused = fixture("owner", (capture) => {
    const conflicts = `${ORIGIN}/v1/owner/conflicts`;
    capture.before = [...capture.before, exchange("GET", conflicts, 200, "{}")];
    capture.after = [...capture.after, exchange("GET", conflicts, 403, "{}")];
  });
  assert.equal((await verdicts(refused))[1], "not-verified", "a refused owner read");
  const recordUrl = `${ORIGIN}/v1/streams/operator_append/records/${KEY}`;
  const keyless = fixture("owner", (capture) => {
    capture.before = [exchange("GET", recordUrl, 200, JSON.stringify({ data: FIRST }))];
    capture.after = [exchange("GET", recordUrl, 200, JSON.stringify({ data: FIRST, conflict: true }))];
  });
  assert.equal((await verdicts(keyless))[1], "pass", "the record route without a key member");
  const named = fixture("owner", (capture) => {
    const url = `${ORIGIN}/v1/streams/operator_append/records`;
    capture.before = [exchange("GET", url, 200, JSON.stringify({ [KEY]: { data: FIRST } }))];
    capture.after = [exchange("GET", url, 200, JSON.stringify({ [KEY]: { data: FIRST, conflict: true } }))];
  });
  assert.equal((await verdicts(named))[1], "pass", "a member named by the key");
});

test("the owner's view of this record decides 4.2-2b, however the product words it", async () => {
  const shownAs = (entry: object, extra: () => Exchange[] = () => []) =>
    fixture("owner", (capture) => {
      capture.before = [...capture.before, ...extra()];
      capture.after = [
        exchange(
          "GET",
          `${ORIGIN}/v1/streams/operator_append/records`,
          200,
          JSON.stringify({ data: [{ key: KEY, data: FIRST, ...entry }] })
        ),
        ...extra(),
      ];
    });
  assert.equal((await verdicts(shownAs({ conflict: true })))[1], "pass", "a conflict member");
  assert.equal((await verdicts(shownAs({ rejected: [{ data: DIFFERING }] })))[1], "pass", "the rejected data");
  const help = () => [exchange("GET", `${ORIGIN}/help`, 200, JSON.stringify({ text: MARK }))];
  assert.equal((await verdicts(shownAs({ conflict: true }, help)))[1], "pass", "conflict words elsewhere");
  assert.equal((await verdicts(shownAs({ conflict: false })))[1], "fail", "a denied conflict");
  // A record whose own data became the differing data is a changed record, not a shown conflict.
  const replaced = fixture("owner", (capture) => {
    capture.after = [
      exchange(
        "GET",
        `${ORIGIN}/v1/streams/operator_append/records`,
        200,
        JSON.stringify({ data: [{ key: KEY, data: DIFFERING }] })
      ),
    ];
  });
  assert.equal((await verdicts(replaced))[1], "not-verified");
  const cut = fixture("owner", (capture) => {
    capture.after = [
      ...capture.after,
      exchange(
        "GET",
        `${ORIGIN}/v1/streams/operator_append/records?changes_since=beginning`,
        200,
        `{"data":["${"x".repeat(9000)}"]}`
      ),
    ];
    capture.before = [
      ...capture.before,
      exchange("GET", `${ORIGIN}/v1/streams/operator_append/records?changes_since=beginning`, 200, "{}"),
    ];
  });
  assert.equal((await verdicts(cut))[1], "not-verified", "a read the recorder cut cannot show the conflict is absent");
});

test("the conflict case judges only the two conflict records, never the duplicate's storage", async () => {
  // A product that reports the conflict but replaced the stored record still passes 4.2-2a here: storage invariance is
  // 4.2-1a and 4.2-1b, which this case neither reads nor claims.
  const result = await outcomes(fixture());
  assert.deepEqual(Object.keys(result).sort(), ["4.2-2a", "4.2-2b"]);
  assert.deepEqual(APPEND_ONLY_CONFLICT_CASE.requirements.map(({ id }) => id).sort(), ["4.2-2a", "4.2-2b"]);
});

test("only the receiving resource server gets the two append-only conflict checks", () => {
  const records = CORE_RECORDS.filter((record) => ["4.2-2a", "4.2-2b"].includes(record.id));
  const cases = registeredFamilyCases().filter((item) => records.some((record) => record.id === item.requirement.id));
  const producer = buildAssessmentPlan({
    roles: ["collection-runtime"],
    artifacts: ["collection-runtime"],
    records,
    cases,
    notTested: [],
  });
  assert.deepEqual(producer.entries, []);
  assert.deepEqual(producer.outOfScope, records);

  const receiver = buildAssessmentPlan({ roles: ["resource-server"], records, cases, notTested: [] });
  assert.deepEqual(
    receiver.entries.map(({ record }) => record.id),
    ["4.2-2a", "4.2-2b"]
  );
  for (const entry of receiver.entries) {
    assert.ok(entry.kind === "cases");
    assert.deepEqual(
      entry.cases.map((item) => item.caseId),
      [`${APPEND_ONLY_CONFLICT_CASE.caseId}@${entry.record.id}`]
    );
  }
});

test("a resource server still owes append-only storage evidence, and an unmeasured write interface leaves the conflict rows Not run", async () => {
  const assess = (names: readonly string[]) =>
    assessFamiliesObserved(
      {
        targetId: "resource-fixture",
        targetVersion: "1",
        families: {
          resources: {
            ...fixture(),
            kind: "resources",
            limits: [],
            observeAppendOnlyConflict: () => Promise.resolve(null),
            profileWriteInterfaces: { names, source: "Complete resource fixture interface declaration" },
          },
        },
      },
      ["resource-server"],
      {
        group: {
          family: new Set([APPEND_ONLY_CONFLICT_CASE.caseId]),
          legacy: new Set([
            "4.2-1/append-only-retry-preserves-record-and-history",
            "4.2-2/conflicting-append-only-write-reports-producer-conflict",
          ]),
        },
      }
    );
  const { assessment: readOnly } = await assess([]);
  const { assessment: writable } = await assess(["Profile record ingest"]);
  for (const report of [readOnly, writable]) {
    for (const id of ["4.2-1a", "4.2-1b"]) {
      const storage = report.records.find(({ record }) => record.id === id);
      assert.equal(storage?.state, "selected", id);
    }
  }
  // An adapter's word that no write interface is offered is not a measured refusal, so neither row is Not applicable.
  for (const report of [readOnly, writable]) {
    for (const id of ["4.2-2a", "4.2-2b"]) {
      const row = report.records.find(({ record }) => record.id === id);
      assert.equal(row?.state, "selected", id);
      assert.equal(row.verdict, "not-run", id);
    }
  }
});

test("append-only attestation booleans cannot decide producer or owner evidence", async () => {
  const noCaptures = await outcomes({
    observeAppendOnlyConflict: async () => ({ producerReportedConflict: true, ownerBefore: false, ownerAfter: true }),
  } as unknown as ResourcesFamily);
  assert.equal(legacyOutcomeName(noCaptures["4.2-2a"]?.outcome), "not-verified");
  assert.equal(legacyOutcomeName(noCaptures["4.2-2b"]?.outcome), "not-verified");
});
