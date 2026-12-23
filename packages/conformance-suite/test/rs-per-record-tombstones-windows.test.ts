// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import type {
  FixtureRecordWrite,
  FixtureSemantics,
  RecordOperatorFixture,
} from "../src/harness/record-operator-fixture.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import type { IntrospectedRead, TimeReadEvidence } from "../src/harness/separated-introspection.ts";
import { INTROSPECTION_TIME_VECTORS } from "../src/harness/separated-introspection.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import type { CaseResult } from "../src/report/result.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { QUERY_SURFACE_CASES, SYNC_VISIBILITY_CASES } from "../src/tests/query-surface.ts";
import { RECORD_OPERATOR_CASES } from "../src/tests/record-operator.ts";
import { RECORD_WIRE_CASES } from "../src/tests/record-wire.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyOutcome } from "./legacy-view.ts";

const headers = { "PDPP-Version": "0.1" };
const STREAM = "fixture-stream";
const OWNER_ID = "fixture-owner-instance";
const RECORD_ID = "synthetic/item";
const stream: SeededStream = {
  disposableOwnerRecords: [{ id: RECORD_ID, instanceId: OWNER_ID }],
  fields: ["id", "label"],
  name: STREAM,
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "mutable_state",
};

const row = {
  object: "record",
  id: RECORD_ID,
  instance_id: OWNER_ID,
  stream: STREAM,
  data: { id: RECORD_ID, label: "Visible" },
};
const ownerTombstone = {
  object: "record",
  id: RECORD_ID,
  instance_id: OWNER_ID,
  stream: STREAM,
  deleted: true,
  removal: "deleted",
  deleted_at: "2026-01-01T00:00:00Z",
  emitted_at: "2026-01-01T00:00:01Z",
};

function synth(t: TestContext, respond: (request: Request, url: URL) => Response): TargetAdapter {
  const adapter = new SelfTestAdapter();
  t.mock.method(adapter, "ownerToken", () => Promise.resolve("fixture-owner"));
  t.mock.method(adapter, "issueGrant", () =>
    Promise.resolve({
      accessToken: "fixture-client",
      grantId: "fixture-grant",
      streams: [{ name: STREAM, fields: stream.fields }],
    })
  );
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    return Promise.resolve(respond(request, new URL(request.url)));
  });
  return adapter;
}

function report(result: CaseResult) {
  const fixturePlan = buildAssessmentPlan({ roles: ["resource-server"] });
  return Object.fromEntries(
    legacyAssertionResults(fixturePlan, [result])
      .map(legacyOutcome)
      .filter(({ caseId }) => caseId.startsWith(`${result.caseId}@`))
      .map(({ caseId, outcome }) => [caseId.split("@")[1], outcome])
  );
}

function ensure(result: CaseResult, observed: Readonly<Record<string, "pass" | "fail" | "not-verified">>): void {
  const clauses = report(result);
  for (const [id, expected] of Object.entries(observed)) {
    assert.equal(clauses[id], expected, id);
  }
}

function sparseOwner(t: TestContext, removalReply: Response, deleteStatus = 204) {
  const adapter = synth(t, (request, url) => {
    if (request.method === "DELETE") {
      assert.ok(url.pathname.endsWith("/synthetic%2Fitem"));
      assert.equal(url.searchParams.get("instance_id"), OWNER_ID);
      return new Response(null, { status: deleteStatus, headers });
    }
    assert.equal(url.searchParams.get("fields"), "label");
    if (url.searchParams.get("changes_since") === "beginning") {
      return Response.json(
        { object: "list", data: [row], has_more: false, next_changes_since: "owner-checkpoint" },
        { headers }
      );
    }
    assert.equal(url.searchParams.get("changes_since"), "owner-checkpoint");
    return removalReply;
  });
  const probe = [...QUERY_SURFACE_CASES, ...SYNC_VISIBILITY_CASES].find(({ caseId }) =>
    caseId.endsWith("/tombstone-envelope-survives-sparse-fields")
  );
  assert.ok(probe);
  return runCase(probe, makeContext(adapter, [stream]));
}

test("malformed owner tombstone timestamps do not undo the separate tombstone and delete observations", async (t) => {
  const result = await sparseOwner(
    t,
    Response.json({ object: "list", data: [{ ...ownerTombstone, deleted_at: 17 }], has_more: false }, { headers })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", "the envelope remains a genuine negative");
  ensure(result, { "4.4-4": "pass", "8.14-1": "pass" });
});

test("a permitted 410 from the resumed owner cursor does not undo the 204 DELETE", async (t) => {
  const result = await sparseOwner(t, Response.json({ error: { code: "cursor_expired" } }, { status: 410, headers }));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  ensure(result, { "4.4-4": "not-verified", "8.14-1": "pass" });
});

test("a throttled resumed read without a contract header still preserves the owner DELETE", async (t) => {
  const result = await sparseOwner(t, Response.json({}, { status: 429 }));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  ensure(result, { "4.4-4": "not-verified", "8.14-1": "pass" });
});

test("the wrong successful DELETE status fails the status clause, not the unobserved resumed horizon", async (t) => {
  const unused = Response.json({ object: "list", data: [], has_more: false }, { headers });
  const result = await sparseOwner(t, unused, 200);
  assert.equal(legacyOutcomeName(result.outcome), "fail");
  ensure(result, { "4.4-4": "not-verified", "8.14-1": "fail" });
});

function evidence(t: TestContext, claims: readonly unknown[], detailOverride?: Response) {
  const delivered = { ...row, evidence: claims };
  const adapter = synth(t, (_request, url) =>
    url.pathname.endsWith("/records")
      ? Response.json({ data: [delivered] }, { headers })
      : (detailOverride ?? Response.json(delivered, { headers }))
  );
  const probe = RECORD_WIRE_CASES.find(({ caseId }) =>
    caseId.endsWith("/served-evidence-stays-inside-record-envelope")
  );
  assert.ok(probe);
  return runCase(probe, makeContext(adapter, [stream]));
}

const claim = {
  id: "local-id",
  type: "https://fixture.invalid/evidence-type",
  attester: { id: "fixture-attester", role: "source" },
  covers: ["/label"],
  proof: { opaque: "synthetic control; no proof verifier" },
};

test("a dangling local evidence reference does not fail the closed envelope or relative identifier rules", async (t) => {
  const result = await evidence(t, [{ ...claim, refs: ["missing-local-id"] }]);
  assert.equal(legacyOutcomeName(result.outcome), "fail");
  ensure(result, {
    "4.7-2": "pass",
    "4.7-4": "pass",
    "4.7-11": "fail",
    "4.7-24": "not-verified",
    "4.7-28": "not-verified",
  });
});

test("a covered pointer outside the served projection is a real violation, not proof of any verification rule", async (t) => {
  const result = await evidence(t, [{ ...claim, covers: ["/undisclosed"] }]);
  assert.equal(legacyOutcomeName(result.outcome), "fail");
  ensure(result, {
    "4.7-2": "pass",
    "4.7-4": "pass",
    "4.7-11": "not-verified",
    "4.7-24": "fail",
    "4.7-28": "not-verified",
  });
});

test("an unavailable detail exchange cannot erase a list's observed absolute evidence identifier", async (t) => {
  const result = await evidence(
    t,
    [{ ...claim, id: "https://fixture.invalid/absolute-id" }],
    Response.json({}, { status: 500 })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail");
  ensure(result, { "4.7-2": "fail", "4.7-4": "pass", "4.7-11": "not-verified", "4.7-28": "not-verified" });
});

test("a current cursor field fails its own metadata duty, not the untouched capabilities or grant facts", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-15a/"));
  assert.ok(probe);
  await behind(
    (peer) => ({
      edit: ({ url }, reply) =>
        url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`) && reply.status === 200
          ? json(reply, { ...parsed(reply), cursor_field: "created_at" })
          : reply,
    }),
    async (family) => {
      const verdicts = await runFamilyAssertions(probe, { families: { resources: family } });
      const at = (id: string) => verdicts.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
      assert.equal(at("RS-15a"), "fail");
      assert.equal(at("8.L2110c"), "fail");
      assert.equal(at("8.L2110a"), "pass");
      assert.equal(at("8.L2110d"), "pass");
      assert.equal(at("8.L2110f"), "pass");
    }
  );
});

type TimeType = keyof typeof INTROSPECTION_TIME_VECTORS;
type TimeSample = keyof TimeReadEvidence["records"];

function timeWindow(type: TimeType, selected: readonly TimeSample[], status = 200) {
  const { since, until, values } = INTROSPECTION_TIME_VECTORS[type];
  const constraint = { field: "observed_at", since, until };
  const names = ["atSince", "atUntil", "before", "inside", "invalid", "missing", "nullValue"] as const;
  const records = {
    atSince: "atSince",
    atUntil: "atUntil",
    before: "before",
    inside: "inside",
    invalid: "invalid",
    missing: "missing",
    nullValue: "nullValue",
  };
  const clientInstance = "synthetic-client-handle";
  const read = (bounded: boolean, data: readonly TimeSample[], code: number): IntrospectedRead => {
    const grant = {
      version: "0.1.0",
      grant_id: bounded ? "bounded-grant" : "unbounded-grant",
      issued_at: "2026-01-01T00:00:00Z",
      subject: { id: "synthetic-pairwise" },
      client: { client_id: "synthetic-client" },
      purpose_code: "https://pdpp.dev/purpose/personalization",
      source: { id: "https://fixture.invalid/source", kind: "connector" },
      source_declaration: { version: "v1" },
      access_mode: "continuous",
      streams: [
        {
          name: STREAM,
          fields: ["id", "observed_at"],
          required_fields: ["id"],
          instance_ids: [clientInstance],
          ...(bounded && { time_constraint: { ...constraint, type } }),
        },
      ],
    };
    return {
      contract: "0.1",
      introspection: {
        status: 200,
        body: {
          active: true,
          pdpp_token_kind: "client",
          grant_id: grant.grant_id,
          client_id: grant.client.client_id,
          authorization_details: [{ type: "https://pdpp.dev/data-access", grant }],
        },
        request: {
          method: "POST",
          url: "https://fixture.invalid/introspect",
          headerNames: ["authorization"],
        },
      },
      result: {
        status: code,
        body:
          code === 200
            ? {
                has_more: false,
                data: data.map((id) => ({
                  id,
                  instance_id: clientInstance,
                  data: { id, ...(values[id] !== undefined && { observed_at: values[id] }) },
                })),
              }
            : {},
        request: {
          method: "GET",
          url: `https://fixture.invalid/v1/streams/${STREAM}/records`,
          headerNames: ["authorization", "pdpp-version"],
        },
      },
      selection: { stream: STREAM },
    };
  };
  const time: TimeReadEvidence = {
    constraint,
    records,
    control: read(false, names, 200),
    constrained: read(true, selected, status),
  };
  const base = new SelfTestAdapter();
  const adapter: TargetAdapter = Object.assign(base, {
    capabilities: { ...base.capabilities, separatedDeployment: true },
    separatedIntrospectionFixture: () => Promise.resolve({ timeRead: { [type]: time } }),
  });
  const probe = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith(`/separated-${type}-window-uses-introspected-constraint`)
  );
  assert.ok(probe);
  return runCase(probe, makeContext(adapter, []));
}

test("a separated date read can get calendar boundaries right while mishandling an invalid date", async () => {
  const result = await timeWindow("date", ["atSince", "inside", "invalid"]);
  assert.equal(legacyOutcomeName(result.outcome), "fail", "the invalid disclosed value remains a genuine negative");
  ensure(result, { "7.10-1": "pass", "7.10-2": "fail" });
});

test("a separated date-time read can misapply a boundary while validating formats", async () => {
  const result = await timeWindow("date-time", ["atSince", "inside", "atUntil"]);
  assert.equal(legacyOutcomeName(result.outcome), "fail", "the exclusive instant is still a genuine negative");
  ensure(result, { "7.10-1": "fail", "7.10-2": "pass" });
});

test("a separated dated read with HTTP 500 does not decide either time-constraint duty", async () => {
  const result = await timeWindow("date", [], 500);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  ensure(result, { "7.10-1": "not-verified", "7.10-2": "not-verified" });
});

type DeltaEdit = "reverse-order" | "omit-required" | "include-transient" | "permitted-expiry";

function producerDelta(t: TestContext, semantics: FixtureSemantics, edit: DeltaEdit) {
  const saved = new Map<string, FixtureRecordWrite>();
  const snapshots = new Map<string, Map<string, FixtureRecordWrite>>();
  const removed = new Set<string>();
  const producer: RecordOperatorFixture = {
    instanceId: OWNER_ID,
    ownerToken: "fixture-owner",
    stream: STREAM,
    write: (input) => {
      if (typeof input.key !== "string" || input.data.id !== input.key) {
        return Promise.resolve("rejected");
      }
      if (input.op === "delete") {
        removed.add(input.key);
        saved.delete(input.key);
      } else {
        saved.set(input.key, input);
      }
      return Promise.resolve("accepted");
    },
  };
  const record = (write: FixtureRecordWrite) => ({
    object: "record",
    id: write.key,
    stream: STREAM,
    instance_id: OWNER_ID,
    data: write.data,
    emitted_at: write.emitted_at,
  });
  const adapter = synth(t, (_req, url) => {
    if (!url.pathname.endsWith("/records")) {
      const entry = saved.get(decodeURIComponent(url.pathname.split("/").at(-1) ?? ""));
      assert.ok(entry);
      return Response.json(record(entry), { headers });
    }
    assert.equal(url.searchParams.get("order"), "desc");
    const resume = url.searchParams.get("changes_since");
    assert.ok(resume);
    const previous = resume === "beginning" ? new Map<string, FixtureRecordWrite>() : snapshots.get(resume);
    assert.ok(previous, "the resumed handle must name an actually captured snapshot");
    const checkpoint = `operator-checkpoint-${snapshots.size}`;
    snapshots.set(checkpoint, new Map(saved));
    if (resume !== "beginning" && edit === "permitted-expiry") {
      return Response.json({ error: { code: "cursor_expired" } }, { status: 410, headers });
    }
    const deletions = [...removed]
      .filter(
        (id) => (previous.has(id) && edit !== "omit-required") || (id === "m-transient" && edit === "include-transient")
      )
      .map((id) => ({ ...ownerTombstone, id }));
    const data = [...deletions, ...[...saved].filter(([id]) => !previous.has(id)).map(([, item]) => record(item))].sort(
      (left, right) => String(right.id).localeCompare(String(left.id))
    );
    if (resume !== "beginning" && edit === "reverse-order") {
      data.reverse();
    }
    return Response.json({ data, has_more: false, next_changes_since: checkpoint }, { headers });
  });
  Object.defineProperty(adapter, "recordOperatorFixture", {
    configurable: true,
    value: (requested: FixtureSemantics) => Promise.resolve(requested === semantics ? producer : null),
  });
  const probe = RECORD_OPERATOR_CASES.find(({ caseId }) =>
    caseId.endsWith(`/${semantics}-delta-compares-horizons-in-key-order`)
  );
  assert.ok(probe);
  return runCase(probe, makeContext(adapter, []));
}

test("a reordered append-only delta still proves tombstone presence and omission", async (t) => {
  const result = await producerDelta(t, "append_only", "reverse-order");
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  ensure(result, { "4.4-4": "pass", "4.4-5": "pass", "4.4-6": "pass" });
  assert.equal(legacyOutcomeName(result.byRecord?.["8.12-30"]?.outcome), "fail");
});

test("a delta that decides retention shows the horizon state it was compared with (4.4-6)", async (t) => {
  for (const semantics of ["append_only", "mutable_state"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each semantics mocks the global fetch in turn.
    const result = await producerDelta(t, semantics, "reverse-order");
    const retention = result.byRecord?.["4.4-6"];
    assert.equal(legacyOutcomeName(retention?.outcome), "pass", semantics);
    const note = retention?.observation?.provenanceNote ?? "";
    assert.match(note, /first horizon held z-original and no other record/u, note);
    assert.match(note, /tombstone for z-original/u, note);
    assert.match(note, /no tombstone for m-transient/u, note);
  }
});

test("a mutable delta that omits the required tombstone cannot also fail the unrelated no-extra rule", async (t) => {
  const result = await producerDelta(t, "mutable_state", "omit-required");
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  ensure(result, { "4.4-4": "fail", "4.4-5": "pass", "4.4-6": "not-verified" });
  assert.equal(legacyOutcomeName(result.byRecord?.["8.12-30"]?.outcome), "not-verified");
});

test("a mutable delta that names a transient key fails only the no-extra tombstone observation", async (t) => {
  const result = await producerDelta(t, "mutable_state", "include-transient");
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  ensure(result, { "4.4-4": "pass", "4.4-5": "fail", "4.4-6": "not-verified" });
});

test("permitted history expiry leaves all horizon outcomes Not verified", async (t) => {
  const result = await producerDelta(t, "append_only", "permitted-expiry");
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  ensure(result, { "4.4-4": "not-verified", "4.4-5": "not-verified", "4.4-6": "not-verified" });
});
