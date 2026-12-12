// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's own oracle-discrimination proof.
//
// Protected risk: a conformance oracle that can never fail. An assertion whose
// failure branch is unreachable — a typo'd parameter name, a status check that
// matches everything, an evidence path that throws before asserting — passes
// against every target and certifies nothing. This is the specific defect that
// makes a conformance suite actively harmful rather than merely incomplete,
// because the resulting green report is taken as evidence.
//
// The oracle: each negative case is run twice against a real HTTP server — once
// against a clean self-test target (must pass) and once against the same server
// with the one defect that violates that case's requirement (must fail). A case
// that passes both runs cannot discriminate and is reported as broken.
//
// Why a cheaper test is insufficient: asserting on the case's source, or unit
// testing its helper functions, cannot show that the assembled request/response
// path actually reaches the failure branch. Only executing it against a
// deliberately violating server does, and the violating server is the
// independent truth source (its defects are declared as behaviour, not derived
// from the test's expectations).

import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type {
  BlobFixture,
  FieldReadEvent,
  FieldRefusalFixture,
  GrantRequest,
  IssuedGrant,
  ResourceReferenceFixture,
  SeededStream,
  SignedBlobDeadline,
  SignedBlobExpiryFixture,
  SparseProjectionFixture,
  StagedApproval,
  TargetAdapter,
} from "../src/harness/adapter.ts";
import { requestUrlOnWire } from "../src/harness/http.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type {
  EnvelopeConsentFixture,
  EvidenceDisclosureFixture,
  FixtureRecordWrite,
  FixtureSemantics,
  RecordOperatorFixture,
} from "../src/harness/record-operator-fixture.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { DEFAULT_FIXTURES, SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import type { Defect } from "../src/targets/self-test-server.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { CLIENT_IDENTITY_CASES } from "../src/tests/client-identity.ts";
import { CONSENT_ARTIFACT_CASES } from "../src/tests/consent-artifact.ts";
import { CROSS_STREAM_LOOKUP } from "../src/tests/cross-stream-lookup.ts";
import { DECLARATION_TRUST_CASES } from "../src/tests/declaration-trust.ts";
import { DECLARATION_VALIDITY_CASES } from "../src/tests/declaration-validity.ts";
import { FIELD_REFUSAL_CASES } from "../src/tests/field-refusal.ts";
import { GRANT_LIFECYCLE_CASES, REVOCATION_TIMING } from "../src/tests/grant-lifecycle.ts";
import { MULTI_INSTANCE_CASES } from "../src/tests/multi-instance.ts";
import { QUERY_SURFACE_CASES, SYNC_VISIBILITY_CASES } from "../src/tests/query-surface.ts";
import { RECORD_CONTEXT_CASES } from "../src/tests/record-context.ts";
import { RECORD_DISCLOSURE_CASES, SKIPPED_RECORD_DISCLOSURE_CASES } from "../src/tests/record-disclosure.ts";
import { RECORD_OPERATOR_CASES } from "../src/tests/record-operator.ts";
import { RECORD_SYNC_CASES } from "../src/tests/record-sync.ts";
import { RECORD_WIRE_CASES } from "../src/tests/record-wire.ts";
import { RESOURCE_METADATA_CASES } from "../src/tests/resource-metadata.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";
import { SELECTION_VALIDATION_CASES } from "../src/tests/selection-validation.ts";
import { SIGNED_BLOB_EXPIRY_CASES, SIGNED_BLOB_TIMING } from "../src/tests/signed-blob-expiry.ts";
import { VIEW_URI_RESOURCE_SERVER_CASES } from "../src/tests/view-uri-opacity.ts";
import { VIEW_CASES } from "../src/tests/views.ts";
import { outcomeForRecord } from "./fixtures/legacy-record-outcomes.ts";
import { TARGET_DISCRIMINATION_MATRIX } from "./fixtures/proof-registry.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

/** Detail-text patterns the blob cases match on, hoisted per useTopLevelRegex. */
const BYTES_DO_NOT_MATCH = /do not match/u;
const OUT_OF_GRANT_BLOB_HOOK = /outOfGrantBlobId/u;
const MULTI_INSTANCE_HOOK = /issueMultiInstanceGrant/u;
const ONLY_204_SUCCESS = /locks the success response to 204/u;
const OWNER_NAMESPACE_DISPOSITION = /multiInstanceOwnerNamespaceDisposable/u;
const TERMINAL_DELTA_OMITTED_RECORD = /terminal delta omitted the expected record/u;
const EXACT_COMMITTED_VALUE = /exact committed value/u;

class MultiInstanceWithoutSortField extends SelfTestAdapter {
  override issueMultiInstanceGrant() {
    return super.issueMultiInstanceGrant(false);
  }
}

const CASES: readonly ConformanceCase[] = [
  CROSS_STREAM_LOOKUP,
  ...RESOURCE_SERVER_CASES,
  ...FIELD_REFUSAL_CASES,
  ...SIGNED_BLOB_EXPIRY_CASES,
  ...RECORD_SYNC_CASES,
  ...RECORD_OPERATOR_CASES,
  ...RECORD_DISCLOSURE_CASES,
  ...SKIPPED_RECORD_DISCLOSURE_CASES,
  ...AUTHORIZATION_SERVER_CASES,
  ...GRANT_LIFECYCLE_CASES,
  ...QUERY_SURFACE_CASES,
  ...SYNC_VISIBILITY_CASES,
  ...RECORD_CONTEXT_CASES,
  ...RECORD_WIRE_CASES,
  ...RESOURCE_METADATA_CASES,
  ...MULTI_INSTANCE_CASES,
  ...SELECTION_VALIDATION_CASES,
  ...VIEW_CASES,
  ...VIEW_URI_RESOURCE_SERVER_CASES,
  ...CLIENT_IDENTITY_CASES,
  ...CONSENT_ARTIFACT_CASES,
  ...DECLARATION_TRUST_CASES,
  ...DECLARATION_VALIDITY_CASES,
];

function caseById(caseId: string): ConformanceCase {
  const found = CASES.find((c) => c.caseId === caseId);
  assert.ok(found, `No case with id ${caseId}`);
  // RS-26 is out of the run by the maintainers' decision (SKIPPED_RECORD_DISCLOSURE_CASES); its source is still exercised here.
  return found;
}

it("RS-1 fan-in uses default descending key order when the temporal sort field is not granted", async () => {
  for (const [defects, expected] of [
    [new Set<Defect>(), "pass"],
    [new Set<Defect>(["sort-by-ungranted-cursor-field"]), "fail"],
  ] as const) {
    const adapter = new MultiInstanceWithoutSortField(undefined, defects);
    // biome-ignore lint/performance/noAwaitInLoops: fixtures start and close independently in both legs.
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(caseById("RS-33/list-sort-order-across-instances"), makeContext(adapter, streams));
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    } finally {
      await adapter.teardown();
    }
  }
});

async function runAgainst(
  caseId: string,
  defects: readonly Defect[],
  fixtures: typeof DEFAULT_FIXTURES = DEFAULT_FIXTURES
): Promise<{ outcome: string; detail?: string }> {
  const adapter = new SelfTestAdapter(fixtures, new Set(defects));
  const { streams } = await adapter.setup();
  // The revocation case waits out the 60-second propagation ceiling before it
  // fails; shorten it so the violating run does not cost a minute.
  const savedCeiling = REVOCATION_TIMING.ceilingMs;
  if (defects.length > 0 && !defects.includes("lag-revocation-within-ceiling")) {
    REVOCATION_TIMING.ceilingMs = 1500;
  }
  try {
    if (caseId === "AS-2/time-range-without-consent-time-field-refused") {
      // Since fb46e7e86e a request the AS accepts is judged by what owner review does with it (Core 1200 lets the AS
      // refuse there), so a violating target needs a review to drive. The stand-in's review approves what its request
      // path accepted: the defect accepts the time_range, so approval issues a grant; a clean target never gets here.
      (adapter as TargetAdapter).selectionFixture = async () =>
        ({
          submit: async (details: readonly unknown[]) => {
            const stream = (details[0] as { streams?: { name: string; fields: string[] }[] }).streams?.[0];
            const outcome = await adapter.submitSelection({
              streams: stream ? [{ name: stream.name, fields: stream.fields }] : [],
              timeRange: { since: "2026-01-01T00:00:00Z" },
            });
            return {
              outcome,
              choose: async () => ({
                review: {
                  shown: {},
                  approve: async () => ({ outcome: { status: 200, body: { authorization_details: [{}] } } }),
                },
              }),
            };
          },
        }) as never;
    }
    // This synthetic declaration explicitly supports field-by-field selection.
    const declaredStreams =
      caseId === "AS-2/declared-field-accepted"
        ? streams.map((stream) => ({ ...stream, expectedExplicitFieldSelection: true }))
        : streams;
    const result = await runCase(caseById(caseId), makeContext(adapter, declaredStreams));
    const detail = legacyDetail(result);
    return detail === "" ? { outcome: result.outcome } : { outcome: result.outcome, detail };
  } finally {
    REVOCATION_TIMING.ceilingMs = savedCeiling;
    await adapter.teardown();
  }
}

describe("negative oracles discriminate conforming from violating targets", () => {
  for (const { caseId, defect } of TARGET_DISCRIMINATION_MATRIX) {
    it(`${caseId} passes a clean target and fails one with defect "${defect}"`, async () => {
      const clean = await runAgainst(caseId, []);
      assert.equal(
        legacyOutcomeName(clean.outcome),
        "pass",
        `${caseId} did not pass against the clean self-test target: ${legacyDetail(clean)}`
      );

      const violating = await runAgainst(caseId, [defect]);
      assert.equal(
        legacyOutcomeName(violating.outcome),
        "fail",
        `${caseId} did not fail against a target with defect "${defect}". The oracle cannot distinguish a conforming target from a violating one, so its passes carry no evidence. Detail: ${legacyDetail(violating)}`
      );
      assert.ok(
        (legacyDetail(violating).length ?? 0) > 0,
        `${caseId} failed without a detail; a failure with no explanation is not reviewable evidence.`
      );
    });
  }
});

const STREAM_METADATA_URL = /\/streams\/[^/?]+(?:\?|$)/u;

describe("RS-9 refusals require working list controls", () => {
  const ownerCase = "RS-9/owner-view-and-fields-are-mutually-exclusive";
  const clientCase = "RS-9/client-token-filter-rejected-whether-or-not-declared";

  for (const error of [
    { code: "unknown_field", type: "invalid_request_error" },
    { code: "invalid_request", type: "permission_error" },
  ]) {
    it(`rejects 400 with the wrong owner selector error (${error.code}, ${error.type})`, async (t) => {
      const { fetch } = globalThis;
      t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const params = new URL(String(input)).searchParams;
        return params.has("fields") && params.has("view")
          ? Promise.resolve(Response.json({ error }, { status: 400, headers: { "PDPP-Version": "0.1" } }))
          : fetch(input, init);
      });
      const result = await runAgainst(ownerCase, []);
      assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    });
  }

  it("leaves owner exclusivity unverified when the view alone is refused", async () => {
    const result = await runAgainst(ownerCase, ["omit-owner-views"]);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("leaves client filter rejection unverified when the same grant cannot list records", async () => {
    const result = await runAgainst(clientCase, ["refuse-bare-granted-read"]);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("leaves owner exclusivity unverified when the adapter omits its declaration facts", async () => {
    const adapter = new SelfTestAdapter();
    const { streams } = await adapter.setup();
    try {
      const withoutViews = Object.create(adapter, { declaredViews: { value: undefined } }) as TargetAdapter;
      const owner = await runCase(caseById(ownerCase), makeContext(withoutViews, streams));
      assert.equal(legacyOutcomeName(owner.outcome), "not-verified", legacyDetail(owner));
    } finally {
      await adapter.teardown();
    }
  });

  it("reads the declared range filter from the product, not from the adapter's retained copy", async () => {
    const adapter = new SelfTestAdapter();
    const { streams } = await adapter.setup();
    try {
      const withoutMetadata = streams.map(({ expectedOwnerMetadata: _metadata, ...stream }) => stream);
      const client = await runCase(caseById(clientCase), makeContext(adapter, withoutMetadata));
      assert.equal(legacyOutcomeName(client.outcome), "pass", legacyDetail(client));
      assert.ok(
        client.evidence?.some((entry) => STREAM_METADATA_URL.test(entry.request.url)),
        "the declaration was read from the product's owner stream metadata"
      );
    } finally {
      await adapter.teardown();
    }
  });

  it("passes on the refusals of an exact, an unknown-operator and a standard range probe when the product declares no range filter", async (t) => {
    const { fetch } = globalThis;
    const sent: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      sent.push(decodeURIComponent(String(input)));
      const response = await fetch(input, init);
      const { pathname } = new URL(String(input));
      if (!pathname.includes("/streams/") || pathname.endsWith("/records") || response.status !== 200) {
        return response;
      }
      const body = (await response.json()) as { query?: Record<string, unknown> };
      return Response.json(
        { ...body, query: { ...body.query, range_filters: {} } },
        { status: 200, headers: response.headers }
      );
    });
    const result = await runAgainst(clientCase, []);
    // Core 2234 rejects every client-token range filter whether or not it is declared, so the refusal decides.
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    assert.ok(sent.some((url) => url.includes("[gte]")), "a standard range operator was sent");
  });

  it("fails an exact-or-range filter the product accepts even when it declares no range filter", async (t) => {
    const { fetch } = globalThis;
    t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input));
      if ([...url.searchParams.keys()].some((key) => key.startsWith("filter[")) && url.pathname.endsWith("/records")) {
        url.search = "";
        return fetch(url, init);
      }
      return fetch(input, init);
    });
    const result = await runAgainst(clientCase, []);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
});

describe("positive controls hold", () => {
  // Without these, "fails against the defect" could be satisfied by a case that
  // fails against everything, which is equally useless.
  for (const caseId of [
    "RS-1/list-streams-envelope",
    "RS-2/granted-stream-readable",
    "RS-11/unsupported-version-rejected",
    "RS-16/unauthenticated-request-refused",
    "RS-16/protected-resource-metadata-published",
  ]) {
    it(`${caseId} passes against the clean self-test target`, async () => {
      const result = await runAgainst(caseId, []);
      assert.equal(legacyOutcomeName(result.outcome), "pass", `${caseId}: ${legacyDetail(result)}`);
    });
  }
});

it("ordinary continuation reports the unobserved owner subject when its independent fixture is absent", async () => {
  const adapter = new SelfTestAdapter();
  Object.defineProperty(adapter, "foreignSubjectRecordIds", { configurable: true, value: () => Promise.resolve(null) });
  const { streams } = await adapter.setup();
  try {
    for (const caseId of [
      "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
      "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: each case reads the same synthetic namespace in isolation.
      const result = await runCase(caseById(caseId), makeContext(adapter, streams));
      const detail = legacyDetail(result);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", detail);
      assert.ok(detail.includes("observed the owner fields selection"), detail);
      assert.ok(
        detail.includes("another owner subject (no foreignSubjectOwnerToken, or no foreignSubjectRecordIds"),
        detail
      );
      assert.ok(detail.includes("kit-lacks-second-owner"), detail);
    }
  } finally {
    await adapter.teardown();
  }
});

it("RS-19/revoked-grant-refused accepts a resource server that lags revocation inside the 60-second ceiling", async () => {
  const lagged = await runAgainst("RS-19/revoked-grant-refused", ["lag-revocation-within-ceiling"]);
  assert.equal(legacyOutcomeName(lagged.outcome), "pass", legacyDetail(lagged));
});

it("AS-6/unregistered-purpose-not-rejected skips, not fails, a refusal under local purpose policy", async () => {
  const result = await runAgainst("AS-6/unregistered-purpose-not-rejected", ["reject-purpose-by-local-policy"]);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

describe("projection oracles judge the resolved allowlist, not the request", () => {
  // A narrowed request resolved to one extra field, as a schema-required field
  // forces (Core Section 7 "Note on `fields`"). That is conformant, and a hidden
  // write to the extra field legitimately appears in the delta.
  const [conversation, ...otherStreams] = DEFAULT_FIXTURES;
  assert.ok(conversation);
  const [lastField] = conversation.fields.slice(-1);
  assert.ok(lastField);
  const fixtures = [
    {
      ...conversation,
      // The last field is added to the grant. Keep a separate writable text field outside it.
      fields: [...conversation.fields.slice(0, -1), "notes", lastField],
      fieldTypes: { ...conversation.fieldTypes, notes: "string" },
      records: conversation.records.map((record) => ({ ...record, notes: "original notes" })),
    },
    ...otherStreams,
  ];
  for (const caseId of [
    "RS-7/sync-eligibility-computed-on-the-authorized-projection",
    "RS-2/field-projection-not-exceeded",
  ]) {
    it(`${caseId} passes an AS that resolves the request wider than it named`, async () => {
      const result = await runAgainst(caseId, ["resolve-extra-field-into-narrowed-grant"], fixtures);
      assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    });
  }
});

it("RS-7 changes ordinary fields and preserves consent time and the cursor", async (t) => {
  const [base, ...otherStreams] = DEFAULT_FIXTURES;
  assert.ok(base);
  const fixture = {
    ...base,
    fields: ["id", "title", "notes", "source_created_at", "source_updated_at"],
    fieldTypes: {
      id: "string",
      title: "string",
      notes: "string",
      source_created_at: "string",
      source_updated_at: "string",
    },
    cursorField: "source_updated_at",
    records: base.records.map((record) => ({
      ...record,
      notes: "original notes",
      source_updated_at: "2026-03-30T00:00:00Z",
    })),
  };
  const writes: string[] = [];
  const adapter = new SelfTestAdapter([fixture, ...otherStreams]);
  const writeRecordField = adapter.writeRecordField.bind(adapter);
  t.mock.method(adapter, "writeRecordField", (stream: string, recordId: string, field: string, value: unknown) => {
    writes.push(field);
    return field === "title" || field === "notes"
      ? writeRecordField(stream, recordId, field, value)
      : Promise.resolve(false);
  });
  const { streams } = await adapter.setup();
  try {
    const result = await runCase(
      caseById("RS-7/sync-eligibility-computed-on-the-authorized-projection"),
      makeContext(adapter, streams)
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    assert.deepEqual(writes, ["notes", "title"]);
  } finally {
    await adapter.teardown();
  }
});

for (const problem of [
  "ungranted field",
  "stale value",
  "dropped update",
  "ungranted field on a second row",
  "ungranted field without the expected row",
] as const) {
  it(`RS-7 rejects a resumed positive control with a ${problem}`, async (t) => {
    const send = globalThis.fetch;
    let mutated = false;
    t.mock.method(globalThis, "fetch", async (...args: Parameters<typeof fetch>) => {
      const response = await send(...args);
      const url = new URL(String(args[0]));
      if (!(url.pathname.endsWith("/records") && url.searchParams.has("changes_since")) || response.status !== 200) {
        return response;
      }
      const payload = (await response.clone().json()) as {
        data: { data?: Record<string, unknown> }[];
      };
      const row = payload.data.find((candidate) =>
        Object.values(candidate.data ?? {}).some((value) => String(value).startsWith("pdpp-conformance-visible-"))
      );
      if (!row?.data) {
        return response;
      }
      mutated = true;
      switch (problem) {
        case "ungranted field":
          row.data.outside_grant_fixture = "synthetic hidden value";
          break;
        case "stale value": {
          const changedField = Object.keys(row.data).find((key) =>
            String(row.data?.[key]).startsWith("pdpp-conformance-visible-")
          );
          assert.ok(changedField);
          row.data[changedField] = "synthetic stale value";
          break;
        }
        case "dropped update":
          payload.data = payload.data.filter((candidate) => candidate !== row);
          break;
        default: {
          const extra = {
            ...row,
            id: "second-fixture-row",
            data: { ...row.data, outside_grant_fixture: "synthetic hidden value" },
          };
          payload.data = problem === "ungranted field on a second row" ? [...payload.data, extra] : [extra];
        }
      }
      return Response.json(payload, { status: 200, headers: response.headers });
    });
    const observed = await runAgainst("RS-7/sync-eligibility-computed-on-the-authorized-projection", []);
    assert.ok(mutated, "must exercise a non-empty resumed change with the actual committed marker");
    assert.equal(legacyOutcomeName(observed.outcome), "fail", legacyDetail(observed));
    if (problem === "dropped update") {
      assert.match(legacyDetail(observed), TERMINAL_DELTA_OMITTED_RECORD);
    }
    if (problem === "stale value") {
      assert.match(legacyDetail(observed), EXACT_COMMITTED_VALUE);
    }
  });
}

describe("RS-12 attributes a foreign 200 only to a record the seeded subject alone owns", () => {
  // Both subjects hold a stream of the same name with the same records (the
  // scope-ignoring server hands the foreign token that store, which here is also
  // the foreign subject's own). A 200 is then valid, not a leak.
  class AlikeStores extends SelfTestAdapter {
    override foreignSubjectRecordIds(stream: string): Promise<readonly string[] | null> {
      const fixture = DEFAULT_FIXTURES.find((f) => f.name === stream);
      return Promise.resolve((fixture?.records ?? []).map((r) => String(r.id)));
    }
  }
  /** Same, but the adapter cannot say what the foreign store holds. */
  class UnknownForeignStore extends SelfTestAdapter {
    override foreignSubjectRecordIds = undefined as never;
  }

  /** The hook exists but answers null, which the contract defines as unknown. */
  class NullForeignStore extends SelfTestAdapter {
    override foreignSubjectRecordIds(): Promise<readonly string[] | null> {
      return Promise.resolve(null);
    }
  }

  async function runRs12(adapter: TargetAdapter) {
    const { streams } = await adapter.setup();
    try {
      return await runCase(caseById("RS-12/foreign-subject-cannot-read"), makeContext(adapter, streams));
    } finally {
      await adapter.teardown();
    }
  }

  /** A real owner credential of another authority: this server does not know it, so it answers 401 invalid_token. */
  class OtherAuthorityToken extends SelfTestAdapter {
    override foreignSubjectOwnerToken(): Promise<string | null> {
      return Promise.resolve("owner-token-issued-by-another-authority");
    }
  }

  it("passes when the foreign owner's credential is refused as an inactive token (Core 2434: 401)", async () => {
    const result = await runRs12(new OtherAuthorityToken());
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("passes when the foreign subject's own store holds the same records", async () => {
    const result = await runRs12(new AlikeStores(undefined, new Set<Defect>(["ignore-subject-scope"])));
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("skips, not fails, when the foreign store's content is unknown", async () => {
    const result = await runRs12(new UnknownForeignStore(undefined, new Set<Defect>(["ignore-subject-scope"])));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("skips, not fails, when the hook exists but returns null (unknown)", async () => {
    const result = await runRs12(new NullForeignStore(undefined, new Set<Defect>(["ignore-subject-scope"])));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});

it("RS-14 accepts equivalent metadata with reordered object keys", async () => {
  const adapter = new SelfTestAdapter();
  const { streams } = await adapter.setup();
  try {
    // Reverse fixture object keys independently of the HTTP response.
    const reordered = JSON.parse(JSON.stringify(streams), (_key, value: unknown) => {
      if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        return Object.fromEntries(Object.entries(value).reverse());
      }
      return value;
    });
    const result = await runCase(
      caseById("RS-14/owner-metadata-full-current-document"),
      makeContext(adapter, reordered)
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  } finally {
    await adapter.teardown();
  }
});

it("RS-14 accepts equivalent metadata with a reordered required array", async () => {
  const adapter = new SelfTestAdapter();
  const { streams } = await adapter.setup();
  try {
    const reordered = streams.map((s) => ({
      ...s,
      ...(s.expectedOwnerMetadata && {
        expectedOwnerMetadata: {
          ...s.expectedOwnerMetadata,
          ...(s.expectedOwnerMetadata.schemaRequired && {
            schemaRequired: [...s.expectedOwnerMetadata.schemaRequired].reverse(),
          }),
        },
      }),
    }));
    const result = await runCase(
      caseById("RS-14/owner-metadata-full-current-document"),
      makeContext(adapter, reordered)
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  } finally {
    await adapter.teardown();
  }
});

it("RS-14 compares views and relationships by the members Core names, in any order, and fails a misstated one", async () => {
  const adapter = new SelfTestAdapter();
  const { streams } = await adapter.setup();
  try {
    const withExpected = (
      change: (expected: NonNullable<(typeof streams)[number]["expectedOwnerMetadata"]>) => object
    ) =>
      streams.map((s) =>
        s.expectedOwnerMetadata
          ? { ...s, expectedOwnerMetadata: { ...s.expectedOwnerMetadata, ...change(s.expectedOwnerMetadata) } }
          : s
      );
    const named = (entry: unknown) => (entry as { id?: string; name?: string }).id ?? (entry as { name?: string }).name;
    // Each declared entry is stated by id; members the declaration does not name, and entry order, are not Core's.
    const subset = withExpected((expected) => ({
      views: [...(expected.views ?? [])].reverse().map((view) => ({ id: named(view) })),
      relationships: [...(expected.relationships ?? [])].reverse().map((relation) => ({ id: named(relation) })),
    }));
    const lenient = await runCase(caseById("RS-14/owner-metadata-full-current-document"), makeContext(adapter, subset));
    assert.equal(legacyOutcomeName(lenient.outcome), "pass", legacyDetail(lenient));
    const misstated = withExpected((expected) => ({
      views: (expected.views ?? []).map((view) => ({ ...(view as object), fields: ["never_exposed_field"] })),
    }));
    const failed = await runCase(
      caseById("RS-14/owner-metadata-full-current-document"),
      makeContext(adapter, misstated)
    );
    assert.equal(legacyOutcomeName(failed.outcome), "fail", legacyDetail(failed));
  } finally {
    await adapter.teardown();
  }
});

it("RS-14 judges the stream that declares query power, not the first multi-field stream", async () => {
  const adapter = new SelfTestAdapter();
  const { streams } = await adapter.setup();
  try {
    // Only the first multi-field stream loses its query declaration; the second keeps its own.
    const firstWide = streams.find((s) => s.fields.length >= 2);
    const judged = streams.map((s) =>
      s === firstWide && s.expectedOwnerMetadata
        ? { ...s, expectedOwnerMetadata: { ...s.expectedOwnerMetadata, query: {} } }
        : s
    );
    const result = await runCase(caseById("RS-14/owner-metadata-full-current-document"), makeContext(adapter, judged));
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  } finally {
    await adapter.teardown();
  }
});

it("RS-14 stops at the declare check when no stream declares query power", async () => {
  const adapter = new SelfTestAdapter();
  const { streams } = await adapter.setup();
  try {
    const undeclared = streams.map((s) =>
      s.expectedOwnerMetadata ? { ...s, expectedOwnerMetadata: { ...s.expectedOwnerMetadata, query: {} } } : s
    );
    const result = await runCase(
      caseById("RS-14/owner-metadata-full-current-document"),
      makeContext(adapter, undeclared)
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  } finally {
    await adapter.teardown();
  }
});

const SYNTHETIC_TOKEN_PATTERN = /token_[0-9]+/u;

class SingleUseSelfTestAdapter extends SelfTestAdapter {
  constructor(defects: ReadonlySet<Defect> = new Set()) {
    super(undefined, defects, { singleUseGrants: true });
  }
}

/**
 * The stand-in decides the issuance in its own process, so the only exchanges the case cites are the ones its adapter
 * made to set the grant up (the owner's token exchange), each as a status and a route shape with no values.
 */
function assertOnlySetupExchanges(result: Awaited<ReturnType<typeof runSingleUseCase>>) {
  const cited = result.evidence ?? [];
  assert.ok(cited.length > 0, "the exchanges the adapter made to set the grant up are cited");
  for (const { request, response } of cited) {
    assert.equal(
      new URL(request.url).pathname,
      "/oauth/token",
      "no request cites the stand-in's own issuance decision"
    );
    assert.equal(response.status, 200);
    assert.equal(request.headers.authorization, "<redacted>");
  }
}

async function runSingleUseCase(adapter: TargetAdapter) {
  const { streams } = await adapter.setup();
  try {
    return await runCase(caseById("AS-10/single-use-grant-consumed"), makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
  }
}

describe("AS-10 observes the issuance decision for the same consumed grant", () => {
  it("skips when the adapter has no direct issuance hook", async () => {
    const adapter = new SingleUseSelfTestAdapter();
    Object.defineProperty(adapter, "reissueAgainstConsumedGrant", { value: undefined });
    const result = await runSingleUseCase(adapter);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("passes on a refusal from the synthetic target's actual issuance path", async () => {
    const result = await runSingleUseCase(new SingleUseSelfTestAdapter());
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    assertOnlySetupExchanges(result);
  });

  it("fails when the same issuance path issues another token", async () => {
    const adapter = new SingleUseSelfTestAdapter(new Set(["reissue-consumed-single-use-grant"]));
    const result = await runSingleUseCase(adapter);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assertOnlySetupExchanges(result);
    assert.doesNotMatch(JSON.stringify(result), SYNTHETIC_TOKEN_PATTERN);
  });

  it("skips an unclassified successful response and retains sanitized evidence", async () => {
    const adapter = new SingleUseSelfTestAdapter();
    adapter.reissueAgainstConsumedGrant = () =>
      Promise.resolve({
        kind: "inconclusive",
        detail: "Observed success without a recognizable issuance result.",
        evidence: {
          request: { method: "POST", url: "synthetic issuance", headers: {} },
          response: { status: 200, headers: {}, body: "{}" },
        },
      });
    const result = await runSingleUseCase(adapter);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.equal(result.evidence?.[0]?.response.status, 200);
  });

  it("skips a refusal attributed to another grant", async () => {
    const adapter = new SingleUseSelfTestAdapter();
    const issue = adapter.reissueAgainstConsumedGrant.bind(adapter);
    adapter.reissueAgainstConsumedGrant = async (grantId) => {
      const result = await issue(grantId);
      assert.equal(result.kind, "refused");
      return { ...result, grantId: "unrelated" };
    };
    const result = await runSingleUseCase(adapter);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});

it("AS-14 skips when the selection response is unobserved", async () => {
  const adapter = new SelfTestAdapter();
  const submit = adapter.submitSelection.bind(adapter);
  adapter.submitSelection = async (detail) => (detail.processingPermissions ? (null as never) : submit(detail));
  const { streams } = await adapter.setup();
  try {
    const result = await runCase(
      caseById("AS-14/reserved-ai-training-permission-refused"),
      makeContext(adapter, streams)
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  } finally {
    await adapter.teardown();
  }
});

it("AS-14 accepts the required error code on a decoded non-400 client refusal", async () => {
  const adapter = new SelfTestAdapter();
  const submit = adapter.submitSelection.bind(adapter);
  adapter.submitSelection = async (detail) => {
    const response = await submit(detail);
    if (!detail.processingPermissions) {
      return response;
    }
    assert.ok(response);
    return { ...response, status: 422, errorCode: "invalid_authorization_details" };
  };
  const { streams } = await adapter.setup();
  try {
    const result = await runCase(
      caseById("AS-14/reserved-ai-training-permission-refused"),
      makeContext(adapter, streams)
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  } finally {
    await adapter.teardown();
  }
});

/**
 * Fakes `replayLastCode`'s answer directly via `onReplay`, rather than
 * driving a real second token-endpoint redemption. Proves the AS-19 case
 * logic (pass/fail/skip branching on the returned shape) in isolation from
 * any transport. It does not prove a real adapter's `replayLastCode`
 * actually redeems the same code at a real token endpoint — that is
 * outside the scope of this fixture-level oracle test.
 */
class CodeReplayStageableAdapter implements Omit<TargetAdapter, "stageApproval"> {
  private readonly inner: TargetAdapter;
  private readonly onReplay: (grantId: string) => { status: number; errorCode?: string; accessToken?: string } | null;

  readonly capabilities: TargetAdapter["capabilities"];

  constructor(
    inner: TargetAdapter,
    onReplay: (grantId: string) => { status: number; errorCode?: string; accessToken?: string } | null
  ) {
    this.inner = inner;
    this.onReplay = onReplay;
    this.capabilities = inner.capabilities;
  }

  get baseUrl(): string {
    return this.inner.baseUrl;
  }
  get targetId(): string {
    return this.inner.targetId;
  }
  get targetVersion(): string {
    return this.inner.targetVersion;
  }
  get roles(): TargetAdapter["roles"] {
    return this.inner.roles;
  }
  setup(): ReturnType<TargetAdapter["setup"]> {
    return this.inner.setup();
  }
  teardown(): Promise<void> {
    return this.inner.teardown();
  }
  ownerToken(): ReturnType<TargetAdapter["ownerToken"]> {
    return this.inner.ownerToken();
  }
  issueGrant: TargetAdapter["issueGrant"] = (request) => this.inner.issueGrant(request);
  revokeGrant(grantId: string): Promise<void> {
    return this.inner.revokeGrant(grantId);
  }

  stageApproval = (wanted: GrantRequest): Promise<StagedApproval | null> => {
    let redeemedGrantId: string | null = null;
    let redeemedOnce = false;
    const approve = async (): Promise<IssuedGrant | null> => {
      if (redeemedOnce) {
        return null;
      }
      const issued = await this.inner.issueGrant(wanted);
      if (!issued) {
        return null;
      }
      redeemedGrantId = issued.grantId;
      redeemedOnce = true;
      return issued;
    };
    const replayLastCode = (): Promise<{ status: number; errorCode?: string; accessToken?: string } | null> => {
      if (!redeemedGrantId) {
        return Promise.resolve(null);
      }
      return Promise.resolve(this.onReplay(redeemedGrantId));
    };
    return Promise.resolve({ handle: "code-replay-stage", approve, replayLastCode });
  };
}

describe("AS-19 replay oracle discriminates genuine token-endpoint code replay", () => {
  it("passes when the token endpoint refuses replay with a structured invalid_grant", async () => {
    const inner = new SelfTestAdapter();
    const adapter = new CodeReplayStageableAdapter(inner, () => ({ status: 400, errorCode: "invalid_grant" }));
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(
        caseById("AS-19/authorization-code-redemption-is-not-replayable"),
        makeContext(adapter as TargetAdapter, streams)
      );
      assert.equal(
        legacyOutcomeName(result.outcome),
        "pass",
        `expected pass, got ${result.outcome}: ${legacyDetail(result)}`
      );
    } finally {
      await adapter.teardown();
    }
  });

  it("fails when replaying the same code issues a further access token, even under the same grant id", async () => {
    const inner = new SelfTestAdapter();
    const adapter = new CodeReplayStageableAdapter(inner, () => ({ status: 200, accessToken: "second-live-token" }));
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(
        caseById("AS-19/authorization-code-redemption-is-not-replayable"),
        makeContext(adapter as TargetAdapter, streams)
      );
      assert.equal(
        legacyOutcomeName(result.outcome),
        "fail",
        `expected fail, got ${result.outcome}: ${legacyDetail(result)}`
      );
      assert.ok((legacyDetail(result).length ?? 0) > 0, "failure must carry a detail");
    } finally {
      await adapter.teardown();
    }
  });

  it("fails on an unstructured or wrongly-coded refusal, not just any non-200", async () => {
    const inner = new SelfTestAdapter();
    const adapter = new CodeReplayStageableAdapter(inner, () => ({ status: 400, errorCode: "invalid_request" }));
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(
        caseById("AS-19/authorization-code-redemption-is-not-replayable"),
        makeContext(adapter as TargetAdapter, streams)
      );
      assert.equal(
        legacyOutcomeName(result.outcome),
        "fail",
        `expected fail, got ${result.outcome}: ${legacyDetail(result)}`
      );
    } finally {
      await adapter.teardown();
    }
  });

  it("leaves later-redemption refusal unverified on a transient token response", async () => {
    const inner = new SelfTestAdapter();
    const adapter = new CodeReplayStageableAdapter(inner, () => ({ status: 503 }));
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(
        caseById("AS-19/authorization-code-redemption-is-not-replayable"),
        makeContext(adapter as TargetAdapter, streams)
      );
      assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    } finally {
      await adapter.teardown();
    }
  });

  it("skips when the adapter has no replayLastCode hook", async () => {
    const inner = new SelfTestAdapter();
    const adapter = new CodeReplayStageableAdapter(inner, () => ({ status: 400, errorCode: "invalid_grant" }));
    const { streams } = await adapter.setup();
    const original = adapter.stageApproval;
    adapter.stageApproval = async (request) => {
      const result = await original(request);
      if (!result) {
        return result;
      }
      return { handle: result.handle, approve: result.approve };
    };
    try {
      const result = await runCase(
        caseById("AS-19/authorization-code-redemption-is-not-replayable"),
        makeContext(adapter as TargetAdapter, streams)
      );
      assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    } finally {
      await adapter.teardown();
    }
  });

  it("skips when the replay attempt is a transport failure rather than a refusal", async () => {
    const inner = new SelfTestAdapter();
    const adapter = new CodeReplayStageableAdapter(inner, () => null);
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(
        caseById("AS-19/authorization-code-redemption-is-not-replayable"),
        makeContext(adapter as TargetAdapter, streams)
      );
      assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    } finally {
      await adapter.teardown();
    }
  });
});

/**
 * RS-1's blob-fetch case (get-blob-bytes) needs a real byte-serving HTTP
 * endpoint to discriminate against — the in-process SelfTestServer has none,
 * and the bundled-target defect matrix above only mutates JSON/status
 * behaviour. This tiny standalone server is the independent truth source for
 * that one case: it serves the SAME upload bytes at /v1/blobs/:id in one of
 * three response modes, and the wrapped adapter's blobFixture hook points the
 * real case at it. A case that cannot tell "correct bytes" from "wrong bytes"
 * or "empty 200" would pass all three, which is exactly what this proves it
 * does not do.
 */
const CACHE_CONTROL_PATTERN = /Cache-Control/u;
const LOCATION_PATTERN = /Location/u;
const NOT_A_MEDIA_TYPE = /not a media type/u;
const OVERBROAD_ACCESS_PATTERN = /Overbroad access/u;
const UNAUTHORIZED_ACCESS_PATTERN = /Unauthorized access/u;
const BEARER_TOKEN_PATTERN = /^Bearer\s+\S+/u;

describe("RS-1/get-blob-bytes discriminates byte fidelity", () => {
  const UPLOAD_BYTES = Buffer.from("pdpp-conformance-blob-fixture-payload");
  const WRONG_BYTES = Buffer.from("this is not the blob you are looking for");
  const BLOB_ID = "blob_test_fixture";
  const BLOB_INSTANCE_ID = "inst_blob_fixture";
  const MIME_TYPE = "application/octet-stream";

  const OUT_OF_GRANT_BLOB_ID = "blob_test_fixture_out_of_grant";

  type Mode =
    | "correct"
    | "wrong-bytes"
    | "empty-200"
    | "missing-cache-control"
    | "redirect-valid"
    | "redirect-malformed"
    | "redirect-cacheable"
    | "leaks-out-of-grant-blob"
    | "enforces-out-of-grant-blob"
    | "leaks-unauthenticated"
    | "enforces-unauthenticated"
    | "deny-everything"
    | "positive-empty-bytes"
    | "rejects-issued-token"
    | "records-valid-mime"
    | "records-invalid-mime"
    | "records-no-blob-ref"
    | "records-mixed-valid-and-numeric-mime"
    | "records-numeric-mime"
    | "records-null-mime"
    | "blob-instance-required"
    | "blob-instance-missing-from-ref"
    | "blob-instance-optional"
    | "records-blob-ref-without-mime";

  /** Set when a manual-redirect run's client follows the 302 instead of stopping at it. */
  let redirectTargetHit = false;

  async function startBlobServer(mode: Mode): Promise<{ server: Server; baseUrl: string }> {
    const server = createServer((req, res) => {
      if (req.url === "/signed-url-target") {
        redirectTargetHit = true;
        res.writeHead(200, { "content-type": MIME_TYPE }).end(UPLOAD_BYTES);
        return;
      }
      if (req.headers["pdpp-version"] === "0.1") {
        res.setHeader("PDPP-Version", "0.1");
      }
      const hasBearer = BEARER_TOKEN_PATTERN.test(req.headers.authorization ?? "");
      const servePositiveBytes = () =>
        res
          .writeHead(200, {
            "content-type": MIME_TYPE,
            "content-length": String(UPLOAD_BYTES.length),
            "cache-control": "private, no-store",
          })
          .end(UPLOAD_BYTES);

      if ((req.url ?? "").startsWith("/v1/streams/")) {
        // Clause 4.8-1 binds the `blob_ref` a served record carries.
        const ref = (mime?: unknown) => ({
          blob_ref: {
            blob_id: BLOB_ID,
            size_bytes: UPLOAD_BYTES.length,
            fetch_url: `/v1/blobs/${BLOB_ID}${mode === "blob-instance-missing-from-ref" ? "" : `?instance_id=${BLOB_INSTANCE_ID}`}`,
            ...(mime === undefined ? {} : { mime_type: mime }),
          },
        });
        const rows: Record<string, unknown>[] = (
          {
            "records-no-blob-ref": [{}],
            "records-invalid-mime": [ref("not a media type")],
            "records-mixed-valid-and-numeric-mime": [ref("image/png"), ref(17)],
            "records-numeric-mime": [ref(17)],
            "records-null-mime": [ref(null)],
            "records-blob-ref-without-mime": [ref()],
          } as Record<string, Record<string, unknown>[]>
        )[mode] ?? [ref("image/jpeg")];
        res.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({
            object: "list",
            has_more: false,
            data: rows.map((row, i) => ({ id: `r${i}`, instance_id: BLOB_INSTANCE_ID, data: { id: `r${i}`, ...row } })),
          })
        );
        return;
      }

      if (mode === "deny-everything" || mode === "rejects-issued-token") {
        res.writeHead(mode === "rejects-issued-token" ? 401 : 403).end();
        return;
      }

      if (req.url === `/v1/blobs/${OUT_OF_GRANT_BLOB_ID}?instance_id=${BLOB_INSTANCE_ID}`) {
        // "enforces" refuses regardless of caller; "leaks" (the defect under
        // test) serves the out-of-grant blob to the SAME valid grant token
        // used for the in-grant fixture — Section 8 bullet 4's boundary is
        // precisely that a valid token for a DIFFERENT authorized record is
        // not enough.
        if (mode === "leaks-out-of-grant-blob") {
          servePositiveBytes();
          return;
        }
        res.writeHead(404, { "content-type": "application/json" }).end(
          JSON.stringify({
            error: { type: "not_found_error", code: "blob_not_found", message: "Unknown blob." },
          })
        );
        return;
      }

      if (req.url === `/v1/blobs/${BLOB_ID}?instance_id=${BLOB_INSTANCE_ID}`) {
        if (mode === "redirect-valid") {
          res.writeHead(302, { location: "/signed-url-target", "cache-control": "no-store" }).end();
          return;
        }
        if (mode === "redirect-cacheable") {
          res.writeHead(302, { location: "/signed-url-target", "cache-control": "max-age=60" }).end();
          return;
        }
        if (mode === "redirect-malformed") {
          // Missing Location: Section 8 requires it on every 302, so a
          // redirect that omits it is a defect, not an untestable case.
          res.writeHead(302, { "cache-control": "no-store" }).end();
          return;
        }
        // "enforces-unauthenticated" refuses a request with no Bearer token;
        // "leaks-unauthenticated" serves the same blob without a token.
        if (mode === "enforces-unauthenticated" && !hasBearer) {
          res.writeHead(401).end();
          return;
        }
        if (mode === "leaks-unauthenticated" && !hasBearer) {
          servePositiveBytes();
          return;
        }
        if (mode === "positive-empty-bytes") {
          res
            .writeHead(200, { "content-type": MIME_TYPE, "content-length": "0", "cache-control": "private, no-store" })
            .end();
          return;
        }
        // Modes reaching here need a real authorized read of the fixture blob
        // to succeed (enforces-out-of-grant-blob, enforces-unauthenticated
        // with a Bearer token) alongside the original byte-fidelity modes.
        const overrides: Partial<Record<Mode, Buffer>> = {
          "wrong-bytes": WRONG_BYTES,
          "empty-200": Buffer.alloc(0),
        };
        const body = overrides[mode] ?? UPLOAD_BYTES;
        const headers: Record<string, string> = { "content-type": MIME_TYPE, "content-length": String(body.length) };
        if (mode !== "missing-cache-control") {
          headers["cache-control"] = "private, no-store";
        }
        res.writeHead(200, headers);
        res.end(body);
        return;
      }
      if (req.url === `/v1/blobs/${BLOB_ID}`) {
        if (mode === "blob-instance-optional") {
          servePositiveBytes();
          return;
        }
        res
          .writeHead(400, { "content-type": "application/json" })
          .end(JSON.stringify({ error: { code: "invalid_request" } }));
        return;
      }
      res.writeHead(404).end();
    });
    const address = await listenLoopback(server);
    return { server, baseUrl: `http://127.0.0.1:${address.port}` };
  }

  /** Wraps the self-test adapter, pointing baseUrl/blobFixture at the tiny blob server. */
  class BlobFixtureAdapter implements TargetAdapter {
    readonly capabilities: TargetAdapter["capabilities"];
    readonly roles: TargetAdapter["roles"];
    readonly targetId = "blob-fixture-test-target";
    readonly targetVersion = "0.0.0";
    private readonly inner: TargetAdapter;
    readonly baseUrl: string;
    private readonly fixture: BlobFixture;

    constructor(inner: TargetAdapter, baseUrl: string, fixture: BlobFixture) {
      this.inner = inner;
      this.baseUrl = baseUrl;
      this.fixture = fixture;
      this.capabilities = { ...inner.capabilities, blobs: true };
      this.roles = inner.roles;
    }
    setup = () => this.inner.setup();
    teardown = () => this.inner.teardown();
    issueGrant = (r: GrantRequest) => this.inner.issueGrant(r);
    revokeGrant = (id: string) => this.inner.revokeGrant(id);
    ownerToken = () => this.inner.ownerToken();
    // Not `async` without an await: the adapter contract is async because a
    // real adapter does I/O, and this stub answers from memory.
    blobFixture(): Promise<BlobFixture | null> {
      return Promise.resolve(this.fixture);
    }
  }

  async function runBlobCase(mode: Mode, useDigest = false, caseId = "RS-1/get-blob-bytes") {
    redirectTargetHit = false;
    const { server, baseUrl } = await startBlobServer(mode);
    const inner = new SelfTestAdapter();
    const { streams } = await inner.setup();
    const fixture: BlobFixture = {
      blobId: BLOB_ID,
      mimeType: MIME_TYPE,
      grantRequest: { streams: [{ name: streams[0]?.name ?? "", fields: [...(streams[0]?.fields ?? [])] }] },
      outOfGrantBlobId: OUT_OF_GRANT_BLOB_ID,
      ...(useDigest
        ? { digest: { sha256: createHash("sha256").update(UPLOAD_BYTES).digest("hex"), length: UPLOAD_BYTES.length } }
        : { rawBytes: UPLOAD_BYTES }),
    };
    const adapter = new BlobFixtureAdapter(inner, baseUrl, fixture);
    try {
      return await runCase(caseById(caseId), makeContext(adapter, streams));
    } finally {
      await closeLoopback(server);
      await inner.teardown();
    }
  }

  it("passes when the fetched bytes match the stored upload exactly", async () => {
    const result = await runBlobCase("correct");
    assert.equal(legacyOutcomeName(result.outcome), "pass");
  });

  it("requires the blob instance both in the served reference and on the fetch endpoint", async () => {
    const caseId = "RS-23/blob-fetch-url-selects-and-requires-instance";
    const good = await runBlobCase("blob-instance-required", false, caseId);
    const missingFromReference = await runBlobCase("blob-instance-missing-from-ref", false, caseId);
    const optionalEndpointParam = await runBlobCase("blob-instance-optional", false, caseId);
    assert.equal(legacyOutcomeName(good.outcome), "pass", legacyDetail(good));
    assert.equal(legacyOutcomeName(missingFromReference.outcome), "fail", legacyDetail(missingFromReference));
    assert.equal(legacyOutcomeName(optionalEndpointParam.outcome), "fail", legacyDetail(optionalEndpointParam));
  });

  it("fails when the server returns different bytes than were stored", async () => {
    const result = await runBlobCase("wrong-bytes");
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.match(legacyDetail(result), BYTES_DO_NOT_MATCH);
  });

  it("fails when the server returns an empty 200 instead of the blob", async () => {
    const result = await runBlobCase("empty-200");
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.match(legacyDetail(result), BYTES_DO_NOT_MATCH);
  });

  it("passes using an independent sha256 digest + length instead of retained rawBytes", async () => {
    const result = await runBlobCase("correct", true);
    assert.equal(legacyOutcomeName(result.outcome), "pass");
  });

  it("fails a digest check when the served bytes disagree with the recorded digest", async () => {
    const result = await runBlobCase("wrong-bytes", true);
    assert.equal(legacyOutcomeName(result.outcome), "fail");
  });

  it("fails a direct 200 that omits Cache-Control", async () => {
    const result = await runBlobCase("missing-cache-control");
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.match(legacyDetail(result), CACHE_CONTROL_PATTERN);
  });

  it("skips a valid 302 to a signed URL without following it", async () => {
    const result = await runBlobCase("redirect-valid");
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.equal(redirectTargetHit, false);
  });

  it("fails a 302 that omits Location", async () => {
    const result = await runBlobCase("redirect-malformed");
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.match(legacyDetail(result), LOCATION_PATTERN);
    assert.equal(redirectTargetHit, false);
  });

  it("judges redirect no-store independently of the Location header", async () => {
    const cacheable = await runBlobCase("redirect-cacheable");
    assert.equal(legacyOutcomeName(cacheable.outcome), "fail");
    assert.equal(legacyOutcomeName(outcomeForRecord(cacheable, "8.L2374a")?.outcome), "fail");
    const missingLocation = await runBlobCase("redirect-malformed");
    assert.equal(legacyOutcomeName(missingLocation.outcome), "fail");
    assert.equal(legacyOutcomeName(outcomeForRecord(missingLocation, "8.L2374a")?.outcome), "pass");
  });

  describe("RS-1/blob-ref-mime-type-valid reads the blob_ref a served record carries", () => {
    const CASE_ID = "RS-1/blob-ref-mime-type-valid";

    it("passes records whose blob_ref.mime_type is a media type", async () => {
      const result = await runBlobCase("records-valid-mime", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    });

    it("fails a record whose blob_ref.mime_type is not a media type", async () => {
      const result = await runBlobCase("records-invalid-mime", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "fail");
      assert.match(legacyDetail(result), NOT_A_MEDIA_TYPE);
    });

    for (const mode of ["records-mixed-valid-and-numeric-mime", "records-numeric-mime", "records-null-mime"] as const) {
      it(`fails a present non-string mime_type (${mode})`, async () => {
        const result = await runBlobCase(mode, false, CASE_ID);
        assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
      });
    }

    it("skips, not passes, a blob_ref that carries no mime_type at all", async () => {
      const result = await runBlobCase("records-blob-ref-without-mime", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    });

    it("skips, not passes, when no served record carries a blob_ref", async () => {
      const result = await runBlobCase("records-no-blob-ref", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    });
  });

  describe("RS-1/blob-redirect-response-valid binds only a redirect", () => {
    const CASE_ID = "RS-1/blob-redirect-response-valid";

    it("passes a valid 302 without following it", async () => {
      const result = await runBlobCase("redirect-valid", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
      assert.equal(redirectTargetHit, false);
    });

    it("fails a 302 that omits Location", async () => {
      const result = await runBlobCase("redirect-malformed", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "fail");
      assert.match(legacyDetail(result), LOCATION_PATTERN);
    });

    it("reports the signed-link deadline records not applicable from a direct blob 200, and not from a redirect", async () => {
      for (const kind of ["token", "grant"] as const) {
        const caseId = `RS-18/loopback-signed-url-expires-by-${kind}-deadline`;
        const direct = await runBlobCase("correct", false, caseId);
        assert.equal(direct.outcome, "not-applicable", legacyDetail(direct));
        assert.equal(direct.byRecord?.["RS-18d"]?.outcome, "not-applicable");
        const redirected = await runBlobCase("redirect-valid", false, caseId);
        assert.equal(redirected.outcome, "not-run", legacyDetail(redirected));
      }
    });

    // Core 2372 binds the Location and no-store duties to a 302 only, so a direct 200 shows the duty absent (Not
    // applicable with that condition), not a pass and not an unverified duty.
    it("is not applicable, not passed, for a direct 200", async () => {
      const result = await runBlobCase("correct", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "not-applicable", legacyDetail(result));
    });
  });

  describe("RS-1/blob-outside-grant-refused discriminates authorization scoping", () => {
    const CASE_ID = "RS-1/blob-outside-grant-refused";

    it("passes when the server refuses a real blob id the grant does not reference", async () => {
      const result = await runBlobCase("enforces-out-of-grant-blob", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "pass");
    });

    it("fails when the server serves a blob outside the grant to a valid token", async () => {
      const result = await runBlobCase("leaks-out-of-grant-blob", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "fail");
      assert.match(legacyDetail(result), OVERBROAD_ACCESS_PATTERN);
    });

    it("skips when the adapter supplies no outOfGrantBlobId", async () => {
      redirectTargetHit = false;
      const { server, baseUrl } = await startBlobServer("enforces-out-of-grant-blob");
      const inner = new SelfTestAdapter();
      const { streams } = await inner.setup();
      const fixture: BlobFixture = {
        blobId: BLOB_ID,
        mimeType: MIME_TYPE,
        grantRequest: { streams: [{ name: streams[0]?.name ?? "", fields: [...(streams[0]?.fields ?? [])] }] },
        rawBytes: UPLOAD_BYTES,
      };
      const adapter = new BlobFixtureAdapter(inner, baseUrl, fixture);
      try {
        const result = await runCase(caseById(CASE_ID), makeContext(adapter, streams));
        assert.equal(legacyOutcomeName(result.outcome), "not-verified");
        assert.match(legacyDetail(result), OUT_OF_GRANT_BLOB_HOOK);
      } finally {
        await closeLoopback(server);
        await inner.teardown();
      }
    });

    // Negative controls: a server that denies (or corrupts) the positive read
    // must not be credited with enforcing the out-of-grant boundary — the
    // fail this proves is the exact defect Root flagged, where a
    // deny-everything server passed by refusing both fetches.
    it("does not pass a server that denies every blob fetch, including the fixture blob", async () => {
      const result = await runBlobCase("deny-everything", false, CASE_ID);
      assert.notEqual(result.outcome, "pass");
    });

    it("does not pass a server that returns empty bytes for the fixture blob itself", async () => {
      const result = await runBlobCase("positive-empty-bytes", false, CASE_ID);
      assert.notEqual(result.outcome, "pass");
    });
  });

  describe("RS-1/blob-unauthenticated-refused discriminates the authentication boundary", () => {
    const CASE_ID = "RS-1/blob-unauthenticated-refused";

    it("passes when the server refuses a blob fetch carrying no token", async () => {
      const result = await runBlobCase("enforces-unauthenticated", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "pass");
    });

    it("fails when the server serves a blob to a request carrying no token", async () => {
      const result = await runBlobCase("leaks-unauthenticated", false, CASE_ID);
      assert.equal(legacyOutcomeName(result.outcome), "fail");
      assert.match(legacyDetail(result), UNAUTHORIZED_ACCESS_PATTERN);
    });

    // Refusal is evidence only after this token successfully reads the blob.
    it("does not pass a server that denies every blob fetch, including the fixture blob", async () => {
      const result = await runBlobCase("deny-everything", false, CASE_ID);
      assert.notEqual(result.outcome, "pass");
    });

    it("does not pass a server that returns empty bytes for the fixture blob itself", async () => {
      const result = await runBlobCase("positive-empty-bytes", false, CASE_ID);
      assert.notEqual(result.outcome, "pass");
    });

    it("does not pass when the issued token is rejected by the positive fetch", async () => {
      const result = await runBlobCase("rejects-issued-token", false, CASE_ID);
      assert.notEqual(result.outcome, "pass");
    });
  });
});

describe("multi-instance list-records cases skip, naming the hook, on a target without it", () => {
  for (const caseId of [
    "RS-1/list-page-size-bounded-by-limit-across-instances",
    "RS-33/list-sort-order-across-instances",
    "RS-1/list-has-more-carries-next-cursor-across-instances",
    "RS-7/changes-since-accepted-on-multi-instance-grant",
  ]) {
    it(`${caseId} is skip, not pass or fail, without the hook`, async () => {
      const inner = new SelfTestAdapter();
      const { streams } = await inner.setup();
      try {
        // A view over the real adapter with the hook removed; the prototype
        // method would otherwise be inherited.
        const withoutHook = Object.create(inner, { issueMultiInstanceGrant: { value: undefined } }) as TargetAdapter;
        const result = await runCase(caseById(caseId), makeContext(withoutHook, streams));
        assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
        assert.match(legacyDetail(result), MULTI_INSTANCE_HOOK);
      } finally {
        await inner.teardown();
      }
    });
  }
});

/**
 * Run one case on a fresh adapter and report its verdict with every DELETE the
 * harness sent, so "the case never deleted anything" is observed, not assumed.
 * `reseed` rewrites the adapter's declared streams before the case runs.
 */
async function runCountingDeletes(
  adapter: SelfTestAdapter,
  caseId: string,
  reseed: (streams: readonly SeededStream[]) => readonly SeededStream[] = (streams) => streams,
  deleteStatus?: 405 | 501
) {
  const { streams } = await adapter.setup();
  const realFetch = globalThis.fetch;
  const deletes: string[] = [];
  const spy = mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (init?.method === "DELETE") {
      deletes.push(String(input));
      if (deleteStatus !== undefined) {
        return Promise.resolve(new Response(null, { status: deleteStatus, headers: { "PDPP-Version": "0.1" } }));
      }
    }
    return realFetch(input, init);
  });
  try {
    const result = await runCase(caseById(caseId), makeContext(adapter, reseed(streams)));
    return { result, deletes };
  } finally {
    spy.mock.restore();
    await adapter.teardown();
  }
}

describe("the single-instance owner read needs independent scope and a working explicit read", () => {
  const caseId = "RS-23/owner-single-instance-read-allows-omitted-selector";

  it("skips when the fixture does not establish single-instance scope", async () => {
    const adapter = new SelfTestAdapter();
    Object.defineProperty(adapter, "singleInstanceOwnerReadFixture", { value: undefined });
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(caseById(caseId), makeContext(adapter, streams));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      assert.ok(legacyDetail(result).includes("singleInstanceOwnerReadFixture"));
    } finally {
      await adapter.teardown();
    }
  });

  it("skips when the owner scope fixture cannot read its configuration", async () => {
    const adapter = new SelfTestAdapter();
    mock.method(adapter, "singleInstanceOwnerReadFixture", () => {
      throw new Error("Connection inventory unavailable");
    });
    const result = await runCase(caseById(caseId), makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.equal(legacyDetail(result), "singleInstanceOwnerReadFixture failed while arranging the case.");
  });

  it("skips without reading with the selector omitted when the explicit control misses", async () => {
    const adapter = new SelfTestAdapter();
    const { streams } = await adapter.setup();
    try {
      const fixture = await adapter.singleInstanceOwnerReadFixture();
      assert.ok(fixture);
      mock.method(adapter, "singleInstanceOwnerReadFixture", () =>
        Promise.resolve({ ...fixture, id: "pdpp-conformance-absent" })
      );
      const result = await runCase(caseById(caseId), makeContext(adapter, streams));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      assert.deepEqual(
        result.evidence?.map(({ request, response }) => [request.method, response.status]),
        [["GET", 404]]
      );
    } finally {
      await adapter.teardown();
    }
  });
});

describe("the single-instance client read needs independent scope and a working explicit read", () => {
  const caseId = "RS-23/client-single-instance-read-allows-omitted-selector";

  it("skips without a fixture", async (t) => {
    const adapter = new SelfTestAdapter();
    t.mock.method(adapter, "singleInstanceClientReadFixture", () => Promise.resolve(null));
    const result = await runCase(caseById(caseId), makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.ok(legacyDetail(result).includes("singleInstanceClientReadFixture"));
  });

  it("sends no detail GET when the frozen grant cannot establish the seeded record's scope", async (t) => {
    const adapter = new SelfTestAdapter();
    const { streams } = await adapter.setup();
    try {
      const fixture = await adapter.singleInstanceClientReadFixture();
      assert.ok(fixture);
      const { grant, instanceId, stream } = fixture;
      const member = { name: stream, instance_ids: [instanceId] };
      const variants = [
        undefined,
        { grant_id: grant.grantId, streams: [{ ...member, instance_ids: [instanceId, "other-handle"] }] },
        { grant_id: grant.grantId, streams: [{ ...member, instance_ids: ["other-handle"] }] },
        { grant_id: grant.grantId, streams: [member, member] },
        { grant_id: "other-grant", streams: [member] },
      ];
      let rawGrant: unknown;
      t.mock.method(adapter, "singleInstanceClientReadFixture", () =>
        Promise.resolve({ ...fixture, grant: { ...grant, rawGrant } })
      );
      const fetchSpy = t.mock.method(globalThis, "fetch");
      for (const variant of variants) {
        rawGrant = variant;
        // biome-ignore lint/performance/noAwaitInLoops: each leg uses the current grant readback.
        const result = await runCase(caseById(caseId), makeContext(adapter, streams));
        assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      }
      assert.equal(fetchSpy.mock.callCount(), 0);
    } finally {
      await adapter.teardown();
    }
  });

  it("skips after one GET when the explicit selector cannot return the seeded record", async (t) => {
    const adapter = new SelfTestAdapter();
    const { streams } = await adapter.setup();
    try {
      const fixture = await adapter.singleInstanceClientReadFixture();
      assert.ok(fixture);
      t.mock.method(adapter, "singleInstanceClientReadFixture", () => Promise.resolve(fixture));
      const fetchSpy = t.mock.method(globalThis, "fetch", () =>
        Promise.resolve(Response.json({}, { status: 503, headers: { "PDPP-Version": "0.1" } }))
      );
      const result = await runCase(caseById(caseId), makeContext(adapter, streams));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      assert.equal(fetchSpy.mock.callCount(), 1);
      const [exchange] = result.evidence ?? [];
      assert.ok(exchange);
      assert.equal(exchange.request.method, "GET");
      assert.equal(new URL(requestUrlOnWire(exchange) ?? "").searchParams.get("instance_id"), fixture.instanceId);
    } finally {
      await adapter.teardown();
    }
  });
});

describe("single-instance read payload", () => {
  const id = "seeded-key";
  const instanceId = "seeded-instance";
  const stream = "notes";
  const token = "fixture-token";
  const seededData = { id, label: "Independently seeded note for this record" };
  const wrongData = { id: "other-key", label: "Other record" };
  interface Scenario {
    readonly explicitData?: typeof seededData;
    readonly fields?: readonly string[];
    readonly name: string;
    readonly omittedData?: typeof seededData;
    readonly outcome: "pass" | "fail" | "not-verified";
    readonly selectors: readonly (string | null)[];
    readonly withoutSeed?: true;
  }
  const scenarios: readonly Scenario[] = [
    { name: "both reads match the seed", outcome: "pass", selectors: [instanceId, null] },
    {
      name: "the omitted read has the right envelope and the wrong payload",
      omittedData: wrongData,
      outcome: "fail",
      selectors: [instanceId, null],
    },
    {
      name: "only data.id differs on the omitted read",
      omittedData: { ...seededData, id: "other-key" },
      outcome: "fail",
      selectors: [instanceId, null],
    },
    {
      name: "only the seeded label differs on the omitted read",
      omittedData: { ...seededData, label: "Other record" },
      outcome: "fail",
      selectors: [instanceId, null],
    },
    {
      name: "the explicit read also has the wrong payload",
      explicitData: wrongData,
      omittedData: wrongData,
      outcome: "not-verified",
      selectors: [instanceId],
    },
    { name: "the independent seed is absent", withoutSeed: true, outcome: "not-verified", selectors: [] },
  ];

  for (const role of ["client", "owner"] as const) {
    const cases: readonly Scenario[] =
      role === "client"
        ? [
            ...scenarios,
            {
              name: "the frozen grant excludes the seeded label",
              fields: ["id"],
              outcome: "not-verified",
              selectors: [],
            },
          ]
        : scenarios;
    for (const scenario of cases) {
      it(`${role} reports ${scenario.outcome} when ${scenario.name}`, async (t) => {
        const adapter = new SelfTestAdapter();
        const fixture = { id, instanceId, stream, ...(scenario.withoutSeed ? {} : { expectedData: seededData }) };
        const grant = {
          accessToken: token,
          grantId: "fixture-grant",
          rawGrant: {
            grant_id: "fixture-grant",
            streams: [{ name: stream, instance_ids: [instanceId], fields: scenario.fields ?? ["id", "label"] }],
          },
        };
        t.mock.method(adapter, "singleInstanceClientReadFixture", () => Promise.resolve({ ...fixture, grant }));
        t.mock.method(adapter, "singleInstanceOwnerReadFixture", () => Promise.resolve({ ...fixture, token }));
        const fetchSpy = t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0]) => {
          const explicit = new URL(String(input)).searchParams.has("instance_id");
          const data = (explicit ? scenario.explicitData : scenario.omittedData) ?? seededData;
          return Promise.resolve(
            Response.json(
              { object: "record", id, instance_id: instanceId, stream, data },
              { headers: { "PDPP-Version": "0.1" } }
            )
          );
        });
        const test = caseById(`RS-23/${role}-single-instance-read-allows-omitted-selector`);
        const result = await runCase(test, makeContext(adapter, []));
        assert.equal(legacyOutcomeName(result.outcome), scenario.outcome, legacyDetail(result));
        assert.equal(fetchSpy.mock.callCount(), scenario.selectors.length);
        assert.deepEqual(
          (result.evidence ?? []).map((exchange) => [
            exchange.request.method,
            new URL(requestUrlOnWire(exchange) ?? "").searchParams.get("instance_id"),
          ]),
          scenario.selectors.map((selector) => ["GET", selector])
        );
      });
    }
  }
});

describe("the owner fan-in delete case sends no DELETE unless the adapter vouches for the whole namespace", () => {
  const OWNER_CASE = "RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in";

  /** The synthetic target with its disposable-namespace declaration withheld. */
  function undeclared(defects: readonly Defect[] = []): SelfTestAdapter {
    const adapter = new SelfTestAdapter(undefined, new Set(defects));
    Object.defineProperty(adapter, "multiInstanceOwnerNamespaceDisposable", { value: false });
    return adapter;
  }

  it("skips with zero DELETE calls when the adapter does not declare the namespace disposable", async () => {
    const { result, deletes } = await runCountingDeletes(undeclared(), OWNER_CASE);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.match(legacyDetail(result), OWNER_NAMESPACE_DISPOSITION);
    assert.deepEqual(deletes, []);
  });

  for (const defect of [
    "allow-owner-fan-in-delete-without-instance",
    "owner-delete-ignores-selected-instance",
  ] as const) {
    it(`still sends zero DELETE calls to a target with defect "${defect}" when undeclared`, async () => {
      const { result, deletes } = await runCountingDeletes(undeclared([defect]), OWNER_CASE);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      assert.deepEqual(deletes, []);
    });
  }

  it("still fails an undeclared target whose owner read ignores the missing selector, without any DELETE", async () => {
    const { result, deletes } = await runCountingDeletes(
      undeclared(["allow-owner-fan-in-detail-without-instance"]),
      OWNER_CASE
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assert.deepEqual(deletes, []);
  });

  it("passes a clean declared target and sends DELETE only after the declaration", async () => {
    const { result, deletes } = await runCountingDeletes(new SelfTestAdapter(), OWNER_CASE);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    assert.equal(deletes.length, 3);
  });

  /** A target whose client grants list one instance, with an owner scope over two the adapter provisioned. */
  function ownerScoped(disposable: boolean): SelfTestAdapter {
    class OwnerScoped extends SelfTestAdapter {
      override async issueMultiInstanceGrant() {
        const fixture = await super.issueMultiInstanceGrant();
        const token = await this.ownerToken();
        if (!(fixture && token)) {
          return null;
        }
        const [first, second] = fixture.instanceIds as [string, string];
        return {
          ...fixture,
          fanInRefused: true as const,
          instanceIds: [first],
          ownerScope: {
            ...(disposable ? { disposable: true as const } : {}),
            instanceIds: [first, second] as [string, string],
            records: fixture.records.map(({ id, instanceId }) => ({ id, instanceId })),
            token,
          },
        };
      }
    }
    const adapter = new OwnerScoped();
    Object.defineProperty(adapter, "multiInstanceOwnerNamespaceDisposable", { value: false });
    return adapter;
  }

  it("judges the owner scope the fixture names when client grants cannot list two instances", async () => {
    const { result, deletes } = await runCountingDeletes(ownerScoped(true), OWNER_CASE);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    assert.equal(deletes.length, 3);
  });

  it("sends no DELETE for a fixture owner scope that is not declared disposable", async () => {
    const { result, deletes } = await runCountingDeletes(ownerScoped(false), OWNER_CASE);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.deepEqual(deletes, []);
  });
});

describe("tombstone and window cases delete only declared disposable records, bound to their instance, and need 204", () => {
  const DELETING_CASES = [
    "RS-7/deletion-surfaces-as-a-tombstone",
    "RS-7/tombstone-envelope-survives-sparse-fields",
    "RS-20/time-window-tombstones-only-for-visible-records",
  ] as const;
  const withoutDeclaration = (streams: readonly SeededStream[]) =>
    streams.map(({ disposableOwnerRecords: _declared, ...rest }) => rest);
  const withOtherInstance = (streams: readonly SeededStream[]) =>
    streams.map((stream) => ({
      ...stream,
      disposableOwnerRecords: (stream.disposableOwnerRecords ?? []).map((record) => ({
        ...record,
        instanceId: `${record.instanceId}-not-observed`,
      })),
    }));

  for (const caseId of DELETING_CASES) {
    for (const status of [405, 501] as const) {
      it(`${caseId} skips when DELETE returns ${status} before any tombstone can be observed`, async () => {
        const { result, deletes } = await runCountingDeletes(new SelfTestAdapter(), caseId, undefined, status);
        assert.equal(deletes.length, 1);
        assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      });
    }

    it(`${caseId} sends zero DELETE calls and skips when no disposableOwnerRecords are declared`, async () => {
      const { result, deletes } = await runCountingDeletes(new SelfTestAdapter(), caseId, withoutDeclaration);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      assert.deepEqual(deletes, []);
    });

    it(`${caseId} sends zero DELETE calls when a declared id does not match the observed instance`, async () => {
      const { result, deletes } = await runCountingDeletes(new SelfTestAdapter(), caseId, withOtherInstance);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      assert.deepEqual(deletes, []);
    });

    it(`${caseId} fails, rather than passes or skips, when a delete answers 200 instead of 204`, async () => {
      const { result, deletes } = await runCountingDeletes(
        new SelfTestAdapter(undefined, new Set<Defect>(["owner-delete-returns-200"])),
        caseId
      );
      assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
      assert.match(legacyDetail(result), ONLY_204_SUCCESS);
      assert.ok(deletes.length > 0);
    });
  }

  for (const caseId of DELETING_CASES) {
    it(`${caseId} names the observed instance in every DELETE it sends`, async () => {
      const { result, deletes } = await runCountingDeletes(new SelfTestAdapter(), caseId);
      assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
      assert.ok(deletes.length > 0);
      for (const url of deletes) {
        assert.ok(new URL(url).searchParams.get("instance_id"), url);
      }
    });
  }
});

it("AS-15/final-approval-artifact-carries-resolved-terms compares the artifact with its own staged authorization, not a separate grant", async () => {
  // The staged authorization's grant and artifact agree on one expiry. A
  // separate issueGrant call reports another, as a real AS may when it computes
  // expiry at issuance. Reading facts from that second grant would fail a
  // conformant AS.
  const STAGED_EXPIRY = "2030-01-01T00:00:00Z";
  const SEPARATE_EXPIRY = "2031-01-01T00:00:00Z";
  class DivergingSeparateGrant extends SelfTestAdapter {
    private expiry: string = SEPARATE_EXPIRY;

    override async issueGrant(request: GrantRequest): Promise<IssuedGrant | null> {
      const issued = await super.issueGrant(request);
      return issued && { ...issued, rawGrant: { ...(issued.rawGrant as object), expires_at: this.expiry } };
    }

    override async stageApproval(request: GrantRequest): Promise<StagedApproval | null> {
      const staged = await super.stageApproval(request);
      if (!staged) {
        return staged;
      }
      const artifact = (await staged.approvalArtifact?.()) as { streams: Record<string, unknown>[] };
      const streams = artifact.streams.map((row) => ({ ...row, required_fields: ["id", "title"] }));
      return {
        ...staged,
        approvalArtifact: () => Promise.resolve({ ...artifact, streams, expires_at: STAGED_EXPIRY }),
        approve: async (...args) => {
          this.expiry = STAGED_EXPIRY;
          try {
            return await staged.approve(...args);
          } finally {
            this.expiry = SEPARATE_EXPIRY;
          }
        },
      };
    }
  }
  const adapter = new DivergingSeparateGrant();
  const { streams } = await adapter.setup();
  try {
    const result = await runCase(
      caseById("AS-15/final-approval-artifact-carries-resolved-terms"),
      makeContext(adapter, streams)
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  } finally {
    await adapter.teardown();
  }
});

describe("AS-15 claim binding in the synthetic review format", () => {
  for (const { name, defect, untagged, outcome } of [
    { name: "accepts the fixture's exact bindings", outcome: "pass" },
    // Core 1411 binds claims only if they are rendered at final review, which this format never shows.
    {
      name: "does not judge edited claims it never saw rendered",
      defect: "mutate-bound-client-claims",
      outcome: "not-verified",
    },
    {
      name: "does not judge dropped attribution it never saw rendered",
      defect: "drop-client-claim-attribution",
      outcome: "not-verified",
    },
    { name: "skips an untagged artifact that echoes the staged revision", untagged: true, outcome: "not-verified" },
  ] satisfies readonly { name: string; defect?: Defect; untagged?: boolean; outcome: string }[]) {
    it(name, async (t) => {
      const adapter = new SelfTestAdapter(undefined, new Set<Defect>(defect ? [defect] : []));
      if (untagged) {
        const stageApproval = adapter.stageApproval.bind(adapter);
        t.mock.method(adapter, "stageApproval", async (request: GrantRequest) => {
          const staged = await stageApproval(request);
          assert.ok(staged);
          const { approvalArtifactFormat: _format, ...unidentified } = staged;
          return unidentified;
        });
      }
      // The fixture stages directly in memory. No server setup is needed.
      const streams = [
        { name: "items", fields: ["id"], primaryKey: ["id"], semantics: "mutable_state", recordCount: 1 },
      ] as const;
      const result = await runCase(
        caseById("AS-15/rendered-client-claims-bound-with-attribution"),
        makeContext(adapter, streams)
      );
      assert.equal(legacyOutcomeName(result.outcome), outcome, legacyDetail(result));
      if (untagged) {
        assert.ok(legacyDetail(result).includes("format"), legacyDetail(result));
      }
    });
  }
});

/**
 * Drive the regular case through disposable HTTP responses. The synthetic
 * wire routes support one small operation per case and expose no backend state.
 */
// The product's own stream metadata: the schema-required fields a sparse sync keeps.
const SPARSE_METADATA = { schema: { required: ["id", "new_label"] } };

async function runWireFixture(
  caseId: string,
  responseFor: (
    url: URL,
    token: string | undefined,
    reply: (status: number, body: unknown, headers?: Record<string, string>) => void
  ) => unknown,
  hooks: Pick<
    TargetAdapter,
    | "envelopeConsentFixture"
    | "evidenceDisclosureFixture"
    | "expectedAuthorizationServers"
    | "recordOperatorFixture"
    | "projectionMeaningFixture"
    | "fieldRefusalFixture"
    | "resourceReferenceFixture"
    | "signedBlobExpiryFixture"
    | "sparseProjectionFixture"
  > = {}
) {
  const inner = new SelfTestAdapter();
  const { streams } = await inner.setup();
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "/", "http://fixture.invalid");
    if (incoming.headers["pdpp-version"] === "0.1") {
      response.setHeader("PDPP-Version", "0.1");
    }
    const reply = (status: number, payload: unknown, headers?: Record<string, string>) => {
      response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(payload));
    };
    const body = responseFor(url, incoming.headers.authorization, reply);
    if (!response.headersSent) {
      reply(body === undefined ? 404 : 200, body);
    }
  });
  try {
    await listenLoopback(server);
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const adapter = Object.create(inner, {
      baseUrl: { value: `http://127.0.0.1:${address.port}` },
      envelopeConsentFixture: { value: hooks.envelopeConsentFixture, configurable: true },
      evidenceDisclosureFixture: { value: hooks.evidenceDisclosureFixture, configurable: true },
      recordOperatorFixture: { value: hooks.recordOperatorFixture, configurable: true },
      projectionMeaningFixture: { value: hooks.projectionMeaningFixture, configurable: true },
      expectedAuthorizationServers: { value: hooks.expectedAuthorizationServers },
      fieldRefusalFixture: { value: hooks.fieldRefusalFixture, configurable: true },
      signedBlobExpiryFixture: { value: hooks.signedBlobExpiryFixture, configurable: true },
      ...(hooks.signedBlobExpiryFixture && { capabilities: { value: { ...inner.capabilities, blobs: true } } }),
      resourceReferenceFixture: { value: hooks.resourceReferenceFixture, configurable: true },
      sparseProjectionFixture: { value: hooks.sparseProjectionFixture, configurable: true },
    }) as TargetAdapter;
    return await runCase(caseById(caseId), makeContext(adapter, streams));
  } finally {
    await closeLoopback(server);
    await inner.teardown();
  }
}

describe("Core record evidence, references and freshness wire controls", () => {
  const stream = "conversations";
  const instance = "test-instance";
  const row = { object: "record", id: "conv_1", instance_id: instance, stream, data: { id: "conv_1", title: "Trip" } };

  it("rejects each structural evidence defect while accepting a linked claim and skipping omission", async () => {
    const claim = {
      id: "anchor",
      type: "https://fixture.invalid/evidence",
      attester: { role: "source", id: "dummy source" },
      covers: ["/title"],
      proof: { digest: "synthetic-shape-only" },
    };
    const linked = { ...claim, id: "follow-on", refs: ["anchor", "https://fixture.invalid/evidence-id"] };
    for (const [items, expected] of [
      [[claim, linked], "pass"],
      [[{ ...claim, id: "https://fixture.invalid/absolute-id" }], "fail"],
      [[{ ...claim, verified: true }], "fail"],
      [[{ ...claim, covers: ["/withheld"] }], "fail"],
      [[linked], "fail"],
      [undefined, "not-verified"],
    ] as const) {
      const record = { ...row, evidence: items };
      // biome-ignore lint/performance/noAwaitInLoops: each independent fixture server closes before switching its observed response.
      const result = await runWireFixture("RS-28/served-evidence-stays-inside-record-envelope", (url) =>
        url.pathname.endsWith("/records") ? { object: "list", data: [record] } : record
      );
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    }
  });

  it("requires a resolved link for an authorized target and exact in-place redaction for a restricted grant", async () => {
    const target = {
      sourceId: "https://fixture.invalid/sources/a",
      stream: "target",
      recordId: ["item", "01"],
      instanceId: instance,
    };
    const targetKey = JSON.stringify(target.recordId);
    const leg = "restricted-instance";
    const window = { field: "event_at", type: "date-time", until: "2026-04-04T00:00:00Z" };
    // Each grant as its token endpoint answered it: the issued scope, with the request and status that returned it.
    const grant = (token: string, rows: readonly object[]): IssuedGrant => ({
      accessToken: token,
      grantId: token,
      streams: [],
      tokenRequest: { method: "POST", url: "https://fixture.invalid/token" },
      tokenResponseStatus: 200,
      tokenResponseBody: {
        access_token: token,
        authorization_details: [
          { type: "https://pdpp.dev/data-access", grant: { grant_id: token, streams: rows } },
        ],
      },
    });
    const referringRow = { name: stream, instance_ids: [leg], fields: ["id", "link"] };
    const targetRow = (extra: object = {}) => ({ name: "target", instance_ids: [leg], fields: ["id", "event_at"], ...extra });
    const issuedScope = {
      instance: [referringRow, targetRow({ instance_ids: ["other-instance"] })],
      resources: [referringRow, targetRow({ resources: ["not-the-target"] })],
      time: [referringRow, targetRow({ time_constraint: window })],
      key: [referringRow],
    } as const;
    const restricted = (["instance", "resources", "time", "key"] as const).map((constraint) => ({
      grant: grant(`restricted-${constraint}`, issuedScope[constraint]),
      referringInstanceId: leg,
      constraint,
    }));
    const fixture: NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["resourceReferenceFixture"]>>>> = {
      referring: { stream, id: row.id, field: "link" },
      target,
      allowed: { grant: grant("allow", [referringRow, targetRow()]), referringInstanceId: instance },
      restricted,
      independentLookup: {
        targetOnly: grant("target-only", [targetRow()]),
        expectedData: { id: targetKey, event_at: "2026-04-04T00:00:00Z" },
      },
    };
    const base = { source_id: target.sourceId, stream: target.stream };
    const resolved = { ...base, record_id: target.recordId, instance_id: instance };
    const redacted = { ...base, redacted: true };
    const run = (served: typeof fixture, hidden: unknown) =>
      runWireFixture(
        "RS-23/client-resource-ref-resolves-or-redacts-in-place",
        (url, token) => {
          if (url.pathname.startsWith("/v1/streams/target/")) {
            // The target's stored instant equals the time leg's exclusive upper bound.
            return { id: targetKey, instance_id: instance, data: { id: targetKey, event_at: "2026-04-03T19:00:00-05:00" } };
          }
          return {
            ...row,
            instance_id: url.searchParams.get("instance_id"),
            data: { ...row.data, link: token === "Bearer allow" ? resolved : hidden },
          };
        },
        { resourceReferenceFixture: () => Promise.resolve(served) }
      );
    for (const [hidden, expected] of [
      [redacted, "pass"],
      [{ ...redacted, record_id: target.recordId }, "fail"],
      [undefined, "fail"],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: close the synthetic HTTP route before starting the next case.
      const result = await run(fixture, hidden);
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    }
    // Core 589: one restricted axis does not stand in for the instance, resources and key constraints.
    const partial = await run({ ...fixture, restricted: restricted.filter((one) => one.constraint === "time") }, redacted);
    assert.equal(legacyOutcomeName(partial.outcome), "not-verified", legacyDetail(partial));
    assert.match(legacyDetail(partial), /Measured: time\. Supply, for each of instance, resources, key, a grant of its own/);
    assert.match(legacyDetail(partial), /Key access is measured by a grant without the target stream \(Core 402, 1188, 589\)\./);
    // Core 402 and 1188: a grant without access to the target's key is a grant without the target stream.
    const byStream = {
      ...fixture,
      restricted: restricted.map((one) => (one.constraint === "key" ? { ...one, constraint: "stream" as const } : one)),
    };
    const covered = await run(byStream, redacted);
    assert.equal(legacyOutcomeName(covered.outcome), "pass", legacyDetail(covered));
    // A label is not a measurement: one grant under four labels, a scope that does not exclude the target, a grant with no
    // captured issuance, and a time window the target's stored value falls inside each leave that axis unmeasured.
    const [first] = restricted;
    assert.ok(first);
    const relabelled = await run({ ...fixture, restricted: restricted.map((one) => ({ ...one, grant: first.grant })) }, redacted);
    assert.equal(legacyOutcomeName(relabelled.outcome), "not-verified", legacyDetail(relabelled));
    assert.match(legacyDetail(relabelled), /Measured: none\./);
    const { independentLookup: _lookup, ...withoutLookup } = fixture;
    const swap = (constraint: string, replacement: IssuedGrant) => ({
      ...fixture,
      restricted: restricted.map((one) => (one.constraint === constraint ? { ...one, grant: replacement } : one)),
    });
    for (const [served, axis] of [
      [swap("instance", grant("restricted-instance", [referringRow, targetRow()])), "instance"],
      [swap("resources", grant("restricted-resources", [referringRow, targetRow({ resources: [targetKey] })])), "resources"],
      [swap("key", grant("restricted-key", [referringRow, targetRow()])), "key"],
      [swap("time", grant("restricted-time", [referringRow, targetRow({ time_constraint: { ...window, until: "2026-04-05T00:00:00Z" } })])), "time"],
      [swap("time", { accessToken: "restricted-time", grantId: "restricted-time", streams: [] }), "time"],
      [withoutLookup, "time"],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: close the synthetic HTTP route before starting the next case.
      const result = await run(served, redacted);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${axis}: ${legacyDetail(result)}`);
      assert.match(legacyDetail(result), new RegExp(`Supply, for each of ${axis}, a grant of its own`));
    }
  });

  it("distinguishes an unavailable frozen-required value and a stored null over both read paths", async () => {
    const record = { id: row.id, instanceId: instance, data: { id: row.id, title: null, note: "not requested" } };
    const grant = { accessToken: "fixture-token", grantId: "fixture-grant", streams: [] };
    const sparseProjectionFixture = () =>
      Promise.resolve({
        stream,
        record,
        grant,
        requestedField: "title",
        omittedField: "note",
        requiredFields: ["id", "new_label"],
      });
    for (const [data, expected] of [
      [{ id: row.id, title: null }, "pass"],
      [{ id: row.id, title: null, new_label: null }, "fail"],
      [{ id: row.id }, "fail"],
    ] as const) {
      const returned = { ...row, data };
      // biome-ignore lint/performance/noAwaitInLoops: close the fixture before changing its independent response mode.
      const result = await runWireFixture(
        "RS-30/missing-frozen-field-remains-absent-and-stored-null-remains-null",
        (url) => (url.pathname.endsWith("/records") ? { object: "list", data: [returned] } : returned),
        { sparseProjectionFixture }
      );
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    }
  });

  it("requires exactly the independently configured enumerable issuers", async () => {
    const resource = "https://fixture.invalid/resource";
    const caseId = "RS-16/metadata-issuer-list-matches-deployment-topology";
    const issuer = "http://localhost:10000";
    const otherIssuer = "https://fixture.invalid/issuer";
    const topology = { expectedAuthorizationServers: [issuer, otherIssuer] };
    for (const [metadata, expected] of [
      [{ resource, authorization_servers: [otherIssuer, issuer] }, "pass"],
      [{ resource, authorization_servers: ["http://127.0.0.1:10000", otherIssuer] }, "fail"],
      [{ resource, authorization_servers: [issuer] }, "fail"],
      [{ resource }, "fail"],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: Each response uses a separate loopback fixture.
      const result = await runWireFixture(caseId, () => metadata, topology);
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    }
  });

  it("omits issuer metadata when the issuer inventory cannot be enumerated", async () => {
    const resource = "https://fixture.invalid/resource";
    const caseId = "RS-16/metadata-issuer-list-matches-deployment-topology";
    const topology = { expectedAuthorizationServers: null };
    const omitted = await runWireFixture(caseId, () => ({ resource }), topology);
    const partial = await runWireFixture(
      caseId,
      () => ({
        resource,
        authorization_servers: ["https://fixture.invalid/one-of-many"],
      }),
      topology
    );
    assert.equal(legacyOutcomeName(omitted.outcome), "pass", legacyDetail(omitted));
    assert.equal(legacyOutcomeName(partial.outcome), "fail", legacyDetail(partial));
    assert.equal(legacyOutcomeName(outcomeForRecord(omitted, "8.L2054b")?.outcome), "pass");
    assert.equal(legacyOutcomeName(outcomeForRecord(partial, "8.L2054b")?.outcome), "fail");
    const issuer = "https://fixture.invalid/one-of-many";
    const enumerable = await runWireFixture(caseId, () => ({ resource, authorization_servers: [issuer] }), {
      expectedAuthorizationServers: [issuer],
    });
    assert.equal(legacyOutcomeName(enumerable.outcome), "pass");
    assert.equal(legacyOutcomeName(outcomeForRecord(enumerable, "8.L2054b")?.outcome), "not-applicable");
  });

  it("judges interval closure only for aligned client freshness timestamps", async () => {
    const hour = 3_600_000;
    const currentInterval = Math.floor(Date.now() / hour) * hour;
    const previous = new Date(currentInterval - hour).toISOString();
    const sample = { instance_id: instance, last_success_at: previous };
    for (const [granularity, entry, expected] of [
      // A closed interval value alone is no evidence the open interval's value is withheld, so it is Not run.
      [3600, sample, "not-verified"],
      [undefined, sample, "not-verified"],
      [3600, { ...sample, last_success_at: null }, "not-verified"],
      [3600, { ...sample, last_success_at: new Date(currentInterval - hour + 30_000).toISOString() }, "not-verified"],
      [3600, { ...sample, last_success_at: new Date(currentInterval + hour).toISOString() }, "fail"],
    ] as const) {
      const freshness = [entry];
      // biome-ignore lint/performance/noAwaitInLoops: close the synthetic HTTP route before changing the observed metadata.
      const result = await runWireFixture("RS-25/client-freshness-uses-closed-intervals", (url) => {
        if (url.pathname.startsWith("/.well-known/")) {
          return { pdpp_freshness_granularity_seconds: granularity };
        }
        if (url.pathname.endsWith("/records")) {
          return { object: "list", data: [row], freshness };
        }
        return url.pathname.endsWith("/streams")
          ? { object: "list", data: [{ name: stream, freshness }] }
          : { object: "stream_metadata", name: stream, freshness };
      });
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    }
  });
});

describe("staged field refusal and sync visibility", () => {
  const stream = "proof_items";
  const instance = "proof-instance";
  const recordId = "proof-row";
  const grant: IssuedGrant = { accessToken: "test-client", grantId: "fixture-grant", streams: [] };
  const fixtureRow = (data: Record<string, unknown>) => ({
    object: "record",
    stream,
    instance_id: instance,
    id: recordId,
    data,
  });
  const terminalPage = (token: string, data: readonly unknown[]) => ({
    object: "list",
    has_more: false,
    next_changes_since: token,
    data,
  });

  type FieldFault =
    | "none"
    | "serves-mixed"
    | "names-granted"
    | "depends-on-schema"
    | "reads-schema"
    | "reads-record"
    | "compares-first"
    | "no-trace"
    | "data-in-error"
    | "records-sibling"
    | "key-order"
    | "id-length-drift"
    | "serves-mixed-bad-readback"
    | "records-outside-data"
    | "details-in-error"
    | "result-member"
    | "volatile-headers-and-key-order"
    | "denial-header-depends-on-schema"
    | "no-trace-names-granted"
    | "bad-readback-names-granted"
    | "blind-control-reads-schema";
  async function fieldCase(caseId: string, fault: FieldFault) {
    const allowed = "pdpp_fixture_allowed";
    const denied = ["pdpp_fixture_first", "pdpp_fixture_second"] as const;
    const stagedSchema = new Set([allowed]);
    const trace = new Map<string, FieldReadEvent[]>();
    let requestNumber = 0;
    const fixture: FieldRefusalFixture = {
      stream,
      recordId,
      grant,
      grantedField: allowed,
      deniedFields: denied,
      frozenFields: [allowed],
      stageSchema: (present) => {
        if (present && fault === "serves-mixed-bad-readback") {
          return Promise.resolve([]);
        }
        if (present) {
          stagedSchema.add(denied[0]);
        } else {
          stagedSchema.delete(denied[0]);
        }
        return Promise.resolve(fault === "bad-readback-names-granted" && present ? [allowed] : [...stagedSchema]);
      },
      ...(fault !== "no-trace" &&
        fault !== "no-trace-names-granted" && { readTrace: (id: string) => Promise.resolve(trace.get(id) ?? null) }),
    };
    return await runWireFixture(
      caseId,
      (url, bearer, reply) => {
        if (url.pathname.endsWith(`/streams/${stream}`)) {
          // The product's own owner stream metadata: the current schema the staging step changed.
          reply(200, {
            object: "stream_metadata",
            name: stream,
            schema: { properties: Object.fromEntries([...stagedSchema].map((name) => [name, { type: "string" }])) },
          });
          return;
        }
        assert.equal(bearer, "Bearer test-client");
        requestNumber += 1;
        const requestId = `proof-${requestNumber}${fault === "id-length-drift" && stagedSchema.has(denied[0]) ? "-longer" : ""}`;
        const steps: FieldReadEvent[] = ["syntax", "active-grant", "stream-authorized"];
        trace.set(requestId, steps);
        const fields = url.searchParams.get("fields")?.split(",") ?? [];
        const isDeniedRead = fields.length > 1;
        if (isDeniedRead && (fault === "reads-schema" || fault === "blind-control-reads-schema")) {
          steps.push("source-schema");
        }
        if (fault === "compares-first") {
          steps.unshift("field-comparison");
        } else {
          steps.push("field-comparison");
        }
        if (!isDeniedRead || fault === "serves-mixed" || fault === "serves-mixed-bad-readback") {
          if (fault !== "blind-control-reads-schema") {
            steps.push("record-data");
          }
          reply(200, { object: "list", data: [fixtureRow({ [allowed]: "visible" })] }, { "request-id": requestId });
          return;
        }
        if (fault === "reads-record") {
          steps.push("record-data");
        }
        const names =
          fault === "names-granted" || fault === "no-trace-names-granted" || fault === "bad-readback-names-granted"
            ? [...denied, allowed]
            : denied;
        const message = `Fields are outside the grant: ${names.join(", ")}.`;
        const suffix = fault === "depends-on-schema" && stagedSchema.has(denied[0]) ? " The declaration knows it." : "";
        const error: Record<string, unknown> = {
          code: "field_not_granted",
          param: "fields",
          message: message + suffix,
          request_id: requestId,
        };
        const keyOrder = fault === "key-order" || fault === "volatile-headers-and-key-order";
        const ordered =
          keyOrder && stagedSchema.has(denied[0]) ? Object.fromEntries(Object.entries(error).reverse()) : error;
        if (fault === "data-in-error") {
          error.data = [fixtureRow({ [allowed]: "visible" })];
        }
        const leaked = { id: recordId, [denied[0]]: "denied value", [allowed]: "visible" };
        const extras: Partial<Record<FieldFault, Record<string, unknown>>> = {
          "records-sibling": { records: [fixtureRow({ [allowed]: "visible" })] },
          "records-outside-data": { records: [leaked] },
          "result-member": { result: { object: "list", payload: [leaked] } },
        };
        if (fault === "details-in-error") {
          error.details = { [denied[0]]: "denied value" };
        }
        const payload = {
          error: ordered,
          ...(fault === "data-in-error" ? {} : extras[fault]),
        };
        const volatile =
          fault === "volatile-headers-and-key-order"
            ? { "x-request-id": requestId, traceparent: `00-${requestId}-01`, "cf-ray": `ray-${requestNumber}` }
            : {};
        const schemaHeader =
          fault === "denial-header-depends-on-schema" && stagedSchema.has(denied[0])
            ? { "cache-control": "no-store" }
            : {};
        reply(403, payload, {
          "request-id": requestId,
          ...volatile,
          ...schemaHeader,
          "content-length": String(Buffer.byteLength(JSON.stringify(payload))),
        });
      },
      { fieldRefusalFixture: () => Promise.resolve(fixture) }
    );
  }

  it("refuses mixed fields and detects schema-sensitive wire responses and independently traced lookups", async () => {
    const mixed = "RS-31/mixed-fieldset-refuses-the-whole-read";
    const equivalent = "RS-32/staged-current-schema-does-not-affect-denial";
    const traced = "RS-32/field-denial-precedes-source-schema-and-record-reads";
    for (const [caseId, fault, expected] of [
      [mixed, "none", "pass"],
      [mixed, "serves-mixed", "fail"],
      [mixed, "names-granted", "fail"],
      [mixed, "data-in-error", "fail"],
      [mixed, "records-sibling", "fail"],
      [mixed, "records-outside-data", "fail"],
      [mixed, "details-in-error", "fail"],
      [mixed, "result-member", "fail"],
      [equivalent, "none", "pass"],
      [equivalent, "depends-on-schema", "fail"],
      [equivalent, "key-order", "pass"],
      [equivalent, "volatile-headers-and-key-order", "pass"],
      [equivalent, "id-length-drift", "pass"],
      [equivalent, "denial-header-depends-on-schema", "fail"],
      [equivalent, "data-in-error", "fail"],
      [equivalent, "records-outside-data", "fail"],
      [equivalent, "serves-mixed-bad-readback", "fail"],
      [equivalent, "bad-readback-names-granted", "fail"],
      [traced, "result-member", "fail"],
      [traced, "no-trace-names-granted", "fail"],
      [traced, "blind-control-reads-schema", "fail"],
      [traced, "none", "pass"],
      [traced, "reads-schema", "fail"],
      [traced, "reads-record", "fail"],
      [traced, "compares-first", "fail"],
      [traced, "no-trace", "not-verified"],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each planned fault owns an isolated loopback fixture.
      const result = await fieldCase(caseId, fault);
      assert.equal(legacyOutcomeName(result.outcome), expected, `${fault}: ${legacyDetail(result)}`);
    }
  });

  it("uses the frozen grant to decide sparse sync eligibility and preserves the sparse payload", async () => {
    for (const mode of ["clean", "hidden-emitted", "sparse-controls-eligibility", "projection-widened"] as const) {
      const stored = { id: recordId, title: "shown", note: "granted", secret: "outside fixture grant" };
      const data = { id: stored.id, title: stored.title };
      const scopedGrant = {
        ...grant,
        rawGrant: { grant_id: grant.grantId, streams: [{ name: stream, fields: ["id", "title", "note"] }] },
      };
      const fixture: SparseProjectionFixture = {
        stream,
        grant: scopedGrant,
        record: { id: recordId, instanceId: instance, data: { ...stored } },
        requestedField: "title",
        requiredFields: ["id"],
        omittedField: "note",
        sync: {
          hiddenField: "secret",
          write: (field) => {
            const name = field === "secret" ? field : "note";
            const before = stored[name];
            const after = `${before} updated`;
            stored[name] = after;
            return Promise.resolve({ before, after });
          },
        },
      };
      // biome-ignore lint/performance/noAwaitInLoops: each defect operates on its own seeded record.
      const result = await runWireFixture(
        "RS-30/sparse-sync-eligibility-uses-frozen-granted-fields",
        (url) => {
          assert.equal(url.searchParams.get("fields"), "title");
          const cursor = url.searchParams.get("changes_since");
          if (cursor === "beginning") {
            return terminalPage("baseline", [fixtureRow(data)]);
          }
          if (cursor === "baseline") {
            assert.notEqual(stored.secret, fixture.record.data.secret);
            return terminalPage("after-hidden", mode === "hidden-emitted" ? [fixtureRow(data)] : []);
          }
          assert.notEqual(stored.note, fixture.record.data.note);
          const changed = mode === "projection-widened" ? { ...data, note: stored.note } : data;
          return terminalPage("after-omitted", mode === "sparse-controls-eligibility" ? [] : [fixtureRow(changed)]);
        },
        { sparseProjectionFixture: () => Promise.resolve(fixture) }
      );
      assert.equal(
        legacyOutcomeName(result.outcome),
        mode === "clean" ? "pass" : "fail",
        `${mode}: ${legacyDetail(result)}`
      );
    }
  });

  it("keeps an unavailable frozen-required value absent and a stored null null in opening and resumed sparse sync", async () => {
    type SyncFault = "clean" | "fabricated-open" | "dropped-null-open" | "fabricated-resume" | "dropped-null-resume";
    for (const withWrite of [false, true]) {
      for (const mode of [
        "clean",
        "fabricated-open",
        "dropped-null-open",
        ...(withWrite ? (["fabricated-resume", "dropped-null-resume"] as const) : []),
      ] as readonly SyncFault[]) {
        const stored = { id: recordId, title: null, note: "granted", secret: "outside fixture grant" };
        const scopedGrant = {
          ...grant,
          rawGrant: { grant_id: grant.grantId, streams: [{ name: stream, fields: ["id", "title", "note"] }] },
        };
        const fixture: SparseProjectionFixture = {
          stream,
          grant: scopedGrant,
          record: { id: recordId, instanceId: instance, data: { ...stored } },
          requestedField: "title",
          requiredFields: ["id", "new_label"],
          omittedField: "note",
          ...(withWrite && {
            sync: {
              hiddenField: "secret",
              write: (field: string) => {
                const name = field === "secret" ? field : "note";
                const before = stored[name];
                stored[name] = `${before} updated`;
                return Promise.resolve({ before, after: stored[name] });
              },
            },
          }),
        };
        const served = (fault: SyncFault) => {
          if (fault === "fabricated-open" || fault === "fabricated-resume") {
            return { id: recordId, title: null, new_label: null };
          }
          return fault === "dropped-null-open" || fault === "dropped-null-resume"
            ? { id: recordId }
            : { id: recordId, title: null };
        };
        // biome-ignore lint/performance/noAwaitInLoops: each defect operates on its own seeded record.
        const result = await runWireFixture(
          "RS-30/sparse-sync-keeps-missing-frozen-field-absent-and-stored-null-remains-null",
          (url) => {
            if (!url.pathname.endsWith("/records")) {
              return SPARSE_METADATA;
            }
            assert.equal(url.searchParams.get("fields"), "title");
            const cursor = url.searchParams.get("changes_since");
            return cursor === "beginning"
              ? terminalPage("baseline", [fixtureRow(served(mode.endsWith("-open") ? mode : "clean"))])
              : terminalPage("resumed", [fixtureRow(served(mode.endsWith("-resume") ? mode : "clean"))]);
          },
          { sparseProjectionFixture: () => Promise.resolve(fixture) }
        );
        // Without a write control the resumed row is never observed, so a clean opening row alone is not a pass.
        let expected = "fail";
        if (mode === "clean") {
          expected = withWrite ? "pass" : "not-verified";
        }
        assert.equal(
          legacyOutcomeName(result.outcome),
          expected,
          `${withWrite ? "resumed" : "opening"} ${mode}: ${legacyDetail(result)}`
        );
      }
    }
  });

  it("fails a sparse sync row that carries a granted field the sparse request did not ask for", async () => {
    for (const withWrite of [false, true]) {
      for (const extra of [{ note: "granted" }, { unknown_extra: 1 }]) {
        const stored = { id: recordId, title: null, note: "granted", secret: "outside fixture grant" };
        const scopedGrant = {
          ...grant,
          rawGrant: { grant_id: grant.grantId, streams: [{ name: stream, fields: ["id", "title", "note"] }] },
        };
        const fixture: SparseProjectionFixture = {
          stream,
          grant: scopedGrant,
          record: { id: recordId, instanceId: instance, data: { ...stored } },
          requestedField: "title",
          requiredFields: ["id", "new_label"],
          omittedField: "note",
          ...(withWrite && {
            sync: {
              hiddenField: "secret",
              write: (field: string) => {
                const name = field === "secret" ? field : "note";
                const before = stored[name];
                stored[name] = `${before} updated`;
                return Promise.resolve({ before, after: stored[name] });
              },
            },
          }),
        };
        {
          // biome-ignore lint/performance/noAwaitInLoops: each variant operates on its own seeded record.
          const result = await runWireFixture(
            "RS-30/sparse-sync-keeps-missing-frozen-field-absent-and-stored-null-remains-null",
            (url) => {
              if (!url.pathname.endsWith("/records")) {
                return SPARSE_METADATA;
              }
              const cursor = url.searchParams.get("changes_since");
              const leaky = withWrite && cursor !== "beginning";
              const row = leaky || !withWrite ? { id: recordId, title: null, ...extra } : { id: recordId, title: null };
              return terminalPage(cursor === "beginning" ? "baseline" : "resumed", [fixtureRow(row)]);
            },
            { sparseProjectionFixture: () => Promise.resolve(fixture) }
          );
          assert.equal(
            legacyOutcomeName(result.outcome),
            "fail",
            `${withWrite ? "resumed" : "opening"} ${JSON.stringify(extra)}: ${legacyDetail(result)}`
          );
        }
      }
    }
  });

  it("redacts a deleted target on a later page and remembers the redaction across a same-value restore", async () => {
    for (const mode of [
      "clean",
      "redelivers-unchanged",
      "stale-reference",
      "ignored-target-only-change",
      "forgot-redaction",
      "redacted-baseline",
      "history-clean",
      "silent-history-loss",
    ] as const) {
      const target = {
        sourceId: "https://fixture.invalid/source",
        stream: "targets",
        instanceId: instance,
        recordId: "target-a",
      };
      const source = { source_id: target.sourceId, stream: target.stream };
      const resolved = { ...source, record_id: target.recordId, instance_id: target.instanceId };
      const redacted = { ...source, redacted: true };
      const initial = fixtureRow({ id: recordId, ref: resolved });
      const hidden = fixtureRow({ id: recordId, ref: redacted });
      const first = { ...fixtureRow({ id: "first" }), id: "first" };
      let exists = true;
      let redactedOnLaterPage = false;
      const checksHistory = mode === "history-clean" || mode === "silent-history-loss";
      const fixture: ResourceReferenceFixture = {
        referring: { stream, id: recordId, field: "ref" },
        target,
        restricted: [],
        allowed: { grant, referringInstanceId: instance },
        sync: {
          deleteTarget: () => {
            exists = false;
            return Promise.resolve(true);
          },
          restoreTarget: () => {
            exists = true;
            return Promise.resolve(true);
          },
        },
      };
      // biome-ignore lint/performance/noAwaitInLoops: each defect operates on a fresh disposable stream.
      const result = await runWireFixture(
        checksHistory
          ? "RS-23/missing-reference-history-expires-the-original-checkpoint"
          : "RS-23/redacted-reference-redelivered-after-target-deletion",
        (url, _token, reply) => {
          if (url.pathname.endsWith("/target-a")) {
            return exists ? { id: target.recordId, instance_id: instance } : undefined;
          }
          if (url.searchParams.get("cursor") === "second") {
            assert.equal(url.searchParams.get("changes_since"), "beginning", "cursor follows the original sync query");
            assert.equal(url.searchParams.get("limit"), "1");
            assert.equal(exists, false);
            redactedOnLaterPage = mode !== "stale-reference";
            return terminalPage("paginated-baseline", [redactedOnLaterPage ? hidden : initial]);
          }
          switch (url.searchParams.get("changes_since")) {
            case "beginning":
              return url.searchParams.get("limit") === "1"
                ? { object: "list", has_more: true, next_cursor: "second", data: [first] }
                : terminalPage("control-baseline", [first, mode === "redacted-baseline" ? hidden : initial]);
            case "control-baseline":
              if (exists) {
                return terminalPage("unchanged", mode === "redelivers-unchanged" ? [initial] : []);
              }
              return terminalPage("after-delete", mode === "ignored-target-only-change" ? [] : [hidden]);
            case "after-restore":
              return terminalPage("fresh-control", []);
            default:
              assert.equal(exists, true);
              return terminalPage("after-restore", redactedOnLaterPage && mode !== "forgot-redaction" ? [initial] : []);
          }
        },
        { resourceReferenceFixture: () => Promise.resolve(fixture) }
      );
      if (!checksHistory) {
        const replay = mode === "forgot-redaction" ? "fail" : "not-verified";
        const expected = mode === "clean" ? "pass" : replay;
        assert.equal(legacyOutcomeName(outcomeForRecord(result, "RS-23c")?.outcome), expected, mode);
      }
      assert.equal(
        legacyOutcomeName(result.outcome),
        // The history case needs a whole-store backup at a chosen moment, so it ends Not run whatever the product does.
        mode === "clean" ? "pass" : checksHistory ? "not-verified" : "fail",
        `${mode}: ${legacyDetail(result)}`
      );
    }
  });
});

describe("signed fixture URL lifetime", () => {
  const bounds: Record<
    SignedBlobDeadline,
    {
      readonly limit: number;
      readonly observed: {
        readonly cacheExpiresAt?: number;
        readonly tokenExpiresAt?: number;
        readonly grantExpiresAt?: number;
      };
    }
  > = {
    // Offsets in ms from the start of one run. Real time passes: the suite waits past the deadline plus a margin.
    cache: { limit: 500, observed: { cacheExpiresAt: 500, tokenExpiresAt: 9000 } },
    introspection: { limit: 600, observed: { tokenExpiresAt: 9000 } },
    token: { limit: 500, observed: { cacheExpiresAt: 2000, tokenExpiresAt: 500 } },
    grant: { limit: 500, observed: { cacheExpiresAt: 2000, tokenExpiresAt: 1500, grantExpiresAt: 500 } },
  };
  const saved = { ...SIGNED_BLOB_TIMING };
  beforeEach(() => {
    SIGNED_BLOB_TIMING.introspectionBoundMs = 600;
    SIGNED_BLOB_TIMING.marginMs = 150;
  });
  afterEach(() => Object.assign(SIGNED_BLOB_TIMING, saved));
  type Mode =
    | "correct"
    | "early-denial"
    | "ambiguous-deadline"
    | "late"
    | "late-control-down"
    | "outside-fixture"
    | "unsigned"
    | "rate-limited"
    | "temporarily-unavailable";
  const STORAGE_PATH = "/signed-fixture";

  async function runExpiryCase(kind: SignedBlobDeadline, mode: Mode) {
    const bytes = Buffer.from("fixture attachment");
    const key = randomBytes(32);
    const start = Date.now();
    const now = () => Date.now();
    let storageRequests = 0;
    const sign = (until: number, nonce: string) => createHmac("sha256", key).update(`${nonce}:${until}`).digest("hex");
    const authority = createServer((incoming, response) => {
      storageRequests += 1;
      const url = new URL(incoming.url ?? "", "http://127.0.0.1");
      const expires = Number(url.searchParams.get("expires"));
      const nonce = url.searchParams.get("nonce");
      const signature = url.searchParams.get("signature");
      assert.equal(incoming.headers.authorization, undefined);
      assert.equal(incoming.headers["pdpp-version"], undefined);
      const valid =
        url.pathname === STORAGE_PATH &&
        nonce &&
        Number.isSafeInteger(expires) &&
        signature === sign(expires, nonce) &&
        now() < expires;
      if (
        mode === "ambiguous-deadline" &&
        nonce === "original" &&
        now() >= expires &&
        signature === sign(expires, nonce)
      ) {
        response.writeHead(200).end("storage intermediary response, not fixture bytes");
        return;
      }
      response.writeHead(valid ? 200 : 403).end(valid ? bytes : undefined);
    });
    try {
      await listenLoopback(authority);
      const address = authority.address();
      assert.ok(address && typeof address !== "string");
      const origin = `http://127.0.0.1:${address.port}`;
      const mint = (until: number, nonce: string, signed = true) => {
        const query = new URLSearchParams({ expires: String(until), nonce });
        if (signed) {
          query.set("signature", sign(until, nonce));
        }
        return `${origin}${STORAGE_PATH}?${query}`;
      };
      const bound = bounds[kind];
      const blobFixture: SignedBlobExpiryFixture = {
        grant: { accessToken: "fixture-attachment-client", grantId: "proof-grant", streams: [] },
        blobId: "fixture-attachment",
        instanceId: "fixture-instance",
        authorityOrigin: origin,
        authorityPath: STORAGE_PATH,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        // The interface still names the member; the case no longer calls it, and a call here would be a regression.
        advanceClock: () => Promise.reject(new Error("the case must not move a clock")),
        timing: () =>
          Promise.resolve({
            now: now(),
            introspectionSentAt: start,
            ...Object.fromEntries(Object.entries(bound.observed).map(([name, offset]) => [name, start + offset])),
          }),
        controlUrl: () =>
          mode === "late-control-down"
            ? Promise.reject(new Error("control minting is unavailable"))
            : Promise.resolve(mint(now() + 5000, "independent-control")),
      };
      const result = await runWireFixture(
        `RS-18/loopback-signed-url-expires-by-${kind}-deadline`,
        (url, bearer, reply) => {
          assert.equal(bearer, "Bearer fixture-attachment-client");
          assert.equal(url.searchParams.get("instance_id"), "fixture-instance");
          if (mode === "rate-limited") {
            return reply(429, { error: { code: "rate_limit_exceeded" } });
          }
          if (mode === "temporarily-unavailable") {
            return reply(503, { error: { code: "temporarily_unavailable" } });
          }
          const lateExpiry = start + bound.limit + 2000;
          let expiry = mode === "late" || mode === "late-control-down" ? lateExpiry : start + bound.limit;
          if (mode === "early-denial") {
            expiry = now() - 1;
          }
          const location =
            mode === "outside-fixture"
              ? `${origin}/different-fixture-path?mode=inert`
              : mint(expiry, "original", mode !== "unsigned");
          reply(302, undefined, { location, "cache-control": "no-store" });
        },
        { signedBlobExpiryFixture: () => Promise.resolve(blobFixture) }
      );
      if (mode === "outside-fixture") {
        assert.equal(storageRequests, 0);
      }
      return result;
    } finally {
      await closeLoopback(authority);
    }
  }

  it("observes every binding deadline through a real signed loopback storage response", async () => {
    // Each run waits in real time; runs stay sequential because captured exchanges are shared across concurrent runs.
    for (const kind of ["cache", "introspection", "token", "grant"] as const) {
      {
        const good = await runExpiryCase(kind, "correct");
        assert.equal(legacyOutcomeName(good.outcome), "pass", legacyDetail(good));
        assert.deepEqual(
          // The exchange log may add redacted copies of the storage reads after the four the case cites.
          good.evidence?.slice(0, 4).map((item) => item.response.status),
          [302, 200, 403, 200]
        );
        assert.ok(
          good.evidence?.every(
            (item) => !(item.request.url.includes("signature") || "location" in item.response.headers)
          )
        );
        const late = await runExpiryCase(kind, "late");
        assert.equal(legacyOutcomeName(late.outcome), "fail", legacyDetail(late));
        const record = kind === "cache" || kind === "introspection" ? "RS-18c" : "RS-18d";
        assert.equal(legacyOutcomeName(outcomeForRecord(good, record)?.outcome), "pass");
        assert.equal(legacyOutcomeName(outcomeForRecord(late, record)?.outcome), "fail");
        // One sibling check per record family keeps the added wall time down.
        if (kind === "cache" || kind === "token") {
          const sibling = record === "RS-18c" ? "token" : "cache";
          const unchanged = await runExpiryCase(sibling, "correct");
          assert.equal(
            legacyOutcomeName(outcomeForRecord(unchanged, sibling === "token" ? "RS-18d" : "RS-18c")?.outcome),
            "pass"
          );
        }
      }
    }
    const down = await runExpiryCase("cache", "late-control-down");
    assert.equal(legacyOutcomeName(down.outcome), "fail", legacyDetail(down));
    const outside = await runExpiryCase("cache", "outside-fixture");
    assert.equal(legacyOutcomeName(outside.outcome), "not-verified", legacyDetail(outside));
    const unsigned = await runExpiryCase("cache", "unsigned");
    // Unknown pre-deadline access cannot demonstrate that the maximum lifetime was exceeded (Core 2376–2378).
    assert.equal(legacyOutcomeName(unsigned.outcome), "not-verified", legacyDetail(unsigned));
  });

  it("does not report early storage refusal as excessive signature lifetime", async () => {
    const result = await runExpiryCase("cache", "early-denial");
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("names the lifetime it needs instead of waiting past the cap, and never moves a clock", async () => {
    SIGNED_BLOB_TIMING.maxWaitMs = 100;
    for (const kind of ["cache", "introspection", "token", "grant"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: isolate each signing authority.
      const result = await runExpiryCase(kind, "correct");
      assert.equal(result.outcome, "not-run", kind);
      assert.equal(result.reason?.code, "control:signedBlobExpiryFixture.timing", kind);
    }
  });

  it("does not mistake unrelated deadline bytes for the fixture blob when a staging control is healthy", async () => {
    const result = await runExpiryCase("cache", "ambiguous-deadline");
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("leaves a signed blob request answered 429 not verified", async () => {
    const result = await runExpiryCase("cache", "rate-limited");
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("leaves a signed blob request answered 503 not verified", async () => {
    const result = await runExpiryCase("cache", "temporarily-unavailable");
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});

it("separate stream grants distinguish stream denial, an empty view, a missing target and a redacted reference", async (t) => {
  const referringStream = "assignments";
  const targetStream = "notes";
  const instance = "fixture-instance";
  const targetData = { id: "note-1", updated: "2026-04-03T19:00:00-05:00" };
  const sourceId = "urn:fixture:source";
  const terms = (name: string, fields: string[]) => ({
    name,
    fields,
    required_fields: ["id"],
    instance_ids: [instance],
  });
  const grant = (token: string, streams: ReturnType<typeof terms>[]): IssuedGrant => ({
    accessToken: token,
    grantId: token,
    streams,
    rawGrant: {
      grant_id: token,
      client: { client_id: "fixture-client" },
      subject: { id: "fixture-subject" },
      source: { id: sourceId },
      streams,
    },
  });
  const targetTerms = terms(targetStream, Object.keys(targetData));
  const sourceTerms = terms(referringStream, ["id", "link"]);
  const windowed = {
    ...targetTerms,
    time_constraint: { field: "updated", type: "date-time", until: "2026-04-04T00:00:00Z" },
  };
  const included = { ...windowed, time_constraint: { ...windowed.time_constraint, until: "2026-04-04T00:00:01Z" } };
  const fixture = {
    target: { sourceId, stream: targetStream, recordId: targetData.id, instanceId: instance },
    referring: { stream: referringStream, id: "assignment-1", field: "link" },
    allowed: { grant: grant("both", [sourceTerms, targetTerms]), referringInstanceId: instance },
    restricted: [
      { grant: grant("referring", [sourceTerms]), referringInstanceId: instance, constraint: "stream" },
      { grant: grant("bounded", [sourceTerms, windowed]), referringInstanceId: instance, constraint: "time" },
    ],
    independentLookup: { targetOnly: grant("target", [included]), expectedData: targetData },
  } satisfies NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["resourceReferenceFixture"]>>>>;
  const caseId = "RS-2/lookup-under-independent-stream-grants";
  for (const defect of [
    undefined,
    "unavailable-target-control",
    "unavailable-denial-leg",
    "unavailable-and-observed-contradiction",
    "pool-target",
    "pool-referrer",
    "resolve-with-other-grant",
    "raw-target",
    "refuse-all-bounded",
    "always-empty-list",
    "lexical-time",
    "excluded-in-list",
    "excluded-in-detail",
    "denied-instead-of-empty",
    "list-leak-to-referring",
    "list-leak-to-target",
    "list-leak-under-referring-only",
    "list-leak-under-target-only",
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: close each disposable server before installing the next fault.
    await t.test(defect ?? "all decoded and correct", async () => {
      const result = await runWireFixture(
        caseId,
        (url, token, reply) => {
          const isTarget = url.pathname.startsWith(`/v1/streams/${targetStream}/`);
          const isList = url.pathname.endsWith("/records");
          if (defect === "unavailable-target-control" && isTarget && isList && token === "Bearer target") {
            return reply(503, { error: { code: "temporarily_unavailable", type: "api_error" } });
          }
          if (
            (defect === "unavailable-denial-leg" || defect === "unavailable-and-observed-contradiction") &&
            isTarget &&
            isList &&
            token === "Bearer referring"
          ) {
            return reply(503, { error: { code: "temporarily_unavailable", type: "api_error" } });
          }
          if (
            defect === "unavailable-and-observed-contradiction" &&
            !isTarget &&
            !isList &&
            token === "Bearer target"
          ) {
            return { id: fixture.referring.id, instance_id: instance, data: { link: {} } };
          }
          // A list read of the other stream leaks although the detail lookup is refused correctly.
          if (defect === "list-leak-under-referring-only" && isTarget && isList && token === "Bearer referring") {
            return {
              object: "list",
              data: [{ id: targetData.id, instance_id: instance, data: targetData }],
              has_more: false,
            };
          }
          if (defect === "list-leak-under-target-only" && !isTarget && isList && token === "Bearer target") {
            return {
              object: "list",
              data: [{ id: fixture.referring.id, instance_id: instance, data: { link: {} } }],
              has_more: false,
            };
          }
          const row = {
            id: targetData.id,
            instance_id: instance,
            data: defect === "raw-target" ? { ...targetData, private: true } : targetData,
          };
          // Detail lookups stay correctly refused; only the list of the other stream leaks.
          if (
            defect === "list-leak-to-referring" &&
            isTarget &&
            token === "Bearer referring" &&
            url.pathname.endsWith("/records")
          ) {
            return { object: "list", data: [row], has_more: false };
          }
          if (
            defect === "list-leak-to-target" &&
            !isTarget &&
            token === "Bearer target" &&
            url.pathname.endsWith("/records")
          ) {
            const link = { source_id: sourceId, stream: targetStream, redacted: true };
            return {
              object: "list",
              data: [{ id: fixture.referring.id, instance_id: instance, data: { link } }],
              has_more: false,
            };
          }
          if (isTarget && token === "Bearer target" && defect === "refuse-all-bounded") {
            return reply(404, { error: { code: "not_found", type: "not_found_error" } });
          }
          if (isTarget && token === "Bearer bounded") {
            const visible =
              defect === "lexical-time"
                ? targetData.updated < windowed.time_constraint.until
                : Date.parse(targetData.updated) < Date.parse(windowed.time_constraint.until);
            if (url.pathname.endsWith("/records")) {
              if (defect === "denied-instead-of-empty") {
                return reply(403, { error: { type: "permission_error", code: "grant_stream_not_allowed" } });
              }
              return { object: "list", data: visible || defect === "excluded-in-list" ? [row] : [], has_more: false };
            }
            return visible || defect === "excluded-in-detail"
              ? row
              : reply(404, { error: { code: "not_found", type: "not_found_error" } });
          }
          if (isTarget && (token === "Bearer target" || defect === "pool-target")) {
            if (url.pathname.endsWith("/records")) {
              return { object: "list", data: defect === "always-empty-list" ? [] : [row], has_more: false };
            }
            return row;
          }
          if (!isTarget && (token === "Bearer referring" || defect === "pool-referrer")) {
            const link = { source_id: sourceId, stream: targetStream, redacted: true };
            return {
              id: fixture.referring.id,
              instance_id: instance,
              data: { link: defect === "resolve-with-other-grant" ? { ...link, record_id: targetData.id } : link },
            };
          }
          return reply(403, { error: { type: "permission_error", code: "grant_stream_not_allowed" } });
        },
        { resourceReferenceFixture: async () => fixture }
      );
      const unavailable = defect === "unavailable-target-control" || defect === "unavailable-denial-leg";
      const complete = defect ? "fail" : "pass";
      const expected = unavailable ? "not-verified" : complete;
      assert.equal(legacyOutcomeName(result.outcome), expected, `${defect}: ${legacyDetail(result)}`);
      if (defect === "unavailable-and-observed-contradiction") {
        assert.ok(legacyDetail(result).includes("denial 2"), legacyDetail(result));
      }
    });
  }
});

describe("ordinary disposable Section 4 operator cases", () => {
  type Defect =
    | "clean"
    | "occupied"
    | "restamp-retry"
    | "restamp-without-history"
    | "extra-history"
    | "drop-from-beginning"
    | "ignore-conflict"
    | "accept-bad-key"
    | "require-label-on-delete"
    | "wrong-delta-order"
    | "emit-transient"
    | "silently-reset-history"
    | "merge-update";
  const stream = "operator_items";
  const instance = "operator-instance";
  const ownerToken = "owner-operator-fixture";

  async function writeCase(caseId: string, semantics: FixtureSemantics, defect: Defect) {
    const stored = new Map<string, FixtureRecordWrite>();
    if (defect === "occupied") {
      stored.set("prior", { key: "prior", stream, emitted_at: "2026-01-01T00:00:00Z", data: { id: "prior" } });
    }
    const removed = new Set<string>();
    const checkpoints = new Map<string, Map<string, FixtureRecordWrite>>();
    let serial = 0;
    let versions = 0;
    let events = 0;
    let duplicated = false;
    const fixture: RecordOperatorFixture = {
      stream,
      instanceId: instance,
      ownerToken,
      history: () => Promise.resolve({ versions, events }),
      write: (record) => {
        const { key, data, op } = record;
        if (typeof key !== "string" || !key || key !== data.id) {
          return Promise.resolve(defect === "accept-bad-key" ? "accepted" : "rejected");
        }
        const previous = stored.get(key);
        if (op === "delete") {
          if (defect === "require-label-on-delete") {
            return Promise.resolve("rejected");
          }
          stored.delete(key);
          removed.add(key);
          events += 1;
          return Promise.resolve("accepted");
        }
        if (previous && semantics === "append_only") {
          if (previous.data.label !== data.label && defect !== "ignore-conflict") {
            return Promise.resolve("conflict");
          }
          if (defect === "restamp-retry" || defect === "restamp-without-history") {
            stored.set(key, { ...previous, emitted_at: record.emitted_at });
          }
          if (defect === "extra-history") {
            versions += 1;
            events += 1;
          }
          duplicated = true;
          return Promise.resolve("duplicate");
        }
        const saved =
          defect === "merge-update" && previous ? { ...record, data: { ...previous.data, ...data } } : record;
        stored.set(key, saved);
        versions += 1;
        events += 1;
        return Promise.resolve("accepted");
      },
    };
    const row = (record: FixtureRecordWrite) => ({
      object: "record",
      id: record.key,
      stream,
      instance_id: instance,
      data: record.data,
      emitted_at: record.emitted_at,
    });
    const tombstone = (id: string) => ({
      object: "record",
      id,
      stream,
      instance_id: instance,
      deleted: true,
      removal: "deleted",
    });
    const outcome = await runWireFixture(
      caseId,
      (url, bearer, reply) => {
        assert.equal(bearer, `Bearer ${ownerToken}`);
        if (!url.pathname.endsWith("/records")) {
          const id = decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
          const record = stored.get(id);
          return record ? row(record) : undefined;
        }
        const from = url.searchParams.get("changes_since") ?? "";
        const earlier = from === "beginning" ? new Map<string, FixtureRecordWrite>() : checkpoints.get(from);
        if (!earlier && defect !== "silently-reset-history") {
          reply(410, { error: { code: "cursor_expired" } });
          return;
        }
        const data = [
          ...[...stored]
            .filter(([id, record]) =>
              defect === "drop-from-beginning" && duplicated && from === "beginning"
                ? false
                : defect === "restamp-without-history"
                  ? !earlier?.has(id)
                  : earlier?.get(id) !== record
            )
            .map(([, record]) => row(record)),
          ...[...removed].filter((id) => earlier?.has(id) || defect === "emit-transient").map(tombstone),
        ].sort((left, right) => String(right.id).localeCompare(String(left.id)));
        if (defect === "wrong-delta-order") {
          data.reverse();
        }
        serial += 1;
        const next = `operator-horizon-${serial}`;
        checkpoints.set(next, new Map(stored));
        return { object: "list", has_more: false, data, next_changes_since: next };
      },
      { recordOperatorFixture: (requested) => Promise.resolve(requested === semantics ? fixture : null) }
    );
    if (defect === "occupied") {
      assert.equal(events, 0);
    }
    return outcome;
  }

  it("discriminates ordinary producer mutations and sync horizon failures", async () => {
    const retry = "4.2-1/append-only-retry-preserves-record-and-history";
    const conflict = "4.2-2/conflicting-append-only-write-reports-producer-conflict";
    const invalidKey = "4.6-6/invalid-producer-key-cannot-enter-storage";
    const replacement = "RS-30/mutable-update-omits-removed-optional-field-and-keeps-key";
    const appendDelta = "RS-20/append_only-delta-compares-horizons-in-key-order";
    const mutableDelta = "RS-20/mutable_state-delta-compares-horizons-in-key-order";
    for (const [caseId, semantics, defect] of [
      [retry, "append_only", "clean"],
      [retry, "append_only", "restamp-retry"],
      [retry, "append_only", "restamp-without-history"],
      [conflict, "append_only", "clean"],
      [conflict, "append_only", "ignore-conflict"],
      [invalidKey, "mutable_state", "clean"],
      [invalidKey, "mutable_state", "accept-bad-key"],
      [replacement, "mutable_state", "clean"],
      [replacement, "mutable_state", "merge-update"],
      [appendDelta, "append_only", "clean"],
      [appendDelta, "append_only", "emit-transient"],
      [mutableDelta, "mutable_state", "clean"],
      [mutableDelta, "mutable_state", "wrong-delta-order"],
      [mutableDelta, "mutable_state", "require-label-on-delete"],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each variant owns its producer state and loopback reads.
      const result = await writeCase(caseId, semantics, defect);
      assert.equal(
        legacyOutcomeName(result.outcome),
        defect === "clean" ? "pass" : "fail",
        `${defect}: ${legacyDetail(result)}`
      );
      if (caseId === retry || caseId === conflict) {
        assert.equal(
          legacyOutcomeName(outcomeForRecord(result, "4.2-1a")?.outcome),
          defect.startsWith("restamp-") ? "fail" : "pass"
        );
        // Core 292 and 274: the sync stream is the protocol surface of change history, so an empty delta with the one
        // existing record still served from beginning is the observable of no new event.
        assert.equal(
          legacyOutcomeName(outcomeForRecord(result, "4.2-1b")?.outcome),
          defect === "restamp-retry" ? "fail" : "pass"
        );
      }
    }
    // Durable version counts are the adapter's claim, not a product answer: a duplicate that only the counts show
    // (no sync event, stored record unchanged) is decided by what the wire shows, never by the counts.
    const countsOnly = await writeCase(retry, "append_only", "extra-history");
    assert.equal(legacyOutcomeName(countsOnly.outcome), "pass", legacyDetail(countsOnly));
    assert.equal(legacyOutcomeName(outcomeForRecord(countsOnly, "4.2-1b")?.outcome), "pass");
    // A session from beginning that no longer serves the existing record after a duplicate breaks Core 274's observable.
    const dropped = await writeCase(retry, "append_only", "drop-from-beginning");
    assert.equal(legacyOutcomeName(outcomeForRecord(dropped, "4.2-1b")?.outcome), "fail", legacyDetail(dropped));
    const occupied = await writeCase(replacement, "mutable_state", "occupied");
    assert.equal(legacyOutcomeName(occupied.outcome), "not-verified", legacyDetail(occupied));
  });

  for (const [variant, expected] of [
    ["clean", "pass"],
    ["paired-handles", "pass"],
    ["time-field-ungranted", "not-verified"],
    ["stale-opening-sync", "not-verified"],
    ["missing-opening-detail-time", "not-verified"],
    ["unbound-client-handle", "not-verified"],
    ["deletions-only", "fail"],
    ["always-outside-tombstone", "fail"],
    ["wrong-instance", "fail"],
    ["duplicate-tombstone", "fail"],
    ["owner-removal-reason", "fail"],
    ["uncommitted-edit", "not-verified"],
    ["owner-tombstone", "not-verified"],
    ["client-still-served", "fail"],
    ["stale-client-detail", "not-verified"],
    ["incomplete-delta", "not-verified"],
    ["premature-checkpoint", "fail"],
    ["expired-checkpoint", "not-verified"],
    ["malformed-expiry", "fail"],
    ["rejected-checkpoint", "fail"],
    ["bare-checkpoint-refusal", "not-verified"],
    ["no-grant-capture", "not-verified"],
    ["missing-grant-id", "not-verified"],
    ["wrong-grant-id", "not-verified"],
  ] as const) {
    it(`checks a witnessed mutable window exit (${variant})`, async () => {
      const caseId = "RS-7/consent-time-update-outside-window-emits-tombstone";
      const clientToken = "client-window-fixture";
      const clientInstanceId = variant === "paired-handles" ? "client-instance" : instance;
      const from = "2026-01-01T00:00:00Z";
      const envelope = (id: string, handle = clientInstanceId) => ({
        object: "record",
        id,
        stream,
        instance_id: handle,
      });
      const tombstone = (id: string) => ({ ...envelope(id), deleted: true });
      const clientRow = (record: FixtureRecordWrite) => {
        const { metadata: _metadata, ...data } = record.data;
        return { ...envelope(String(record.key)), data };
      };
      const stored = new Map<string, FixtureRecordWrite>();
      const detailStatuses: number[] = [];
      let resumed = false;
      const fixture: RecordOperatorFixture = {
        stream,
        instanceId: instance,
        ownerToken,
        issueTimeBoundGrant: (request) => {
          assert.equal(request.accessMode, "continuous");
          assert.deepEqual(request.timeConstraint, { field: "event_at", from });
          return Promise.resolve({
            accessToken: clientToken,
            clientInstanceId: variant === "unbound-client-handle" ? "unbound-instance" : clientInstanceId,
            grantId: "window-grant",
            streams: request.streams,
            ...(variant !== "no-grant-capture" && {
              rawGrant: {
                ...(variant !== "missing-grant-id" && {
                  grant_id: variant === "wrong-grant-id" ? "different-grant" : "window-grant",
                }),
                streams: [
                  {
                    name: stream,
                    instance_ids: [clientInstanceId],
                    fields: variant === "time-field-ungranted" ? ["id", "label"] : ["id", "label", "event_at"],
                    time_constraint: { field: "event_at", type: "date-time", since: from },
                  },
                ],
              },
            }),
          });
        },
        write: (record) => {
          assert.equal(record.stream, stream);
          assert.equal(record.op, undefined);
          assert.equal(record.key, record.data.id);
          const id = String(record.key);
          if (variant !== "uncommitted-edit" || !stored.has(id)) {
            stored.set(id, record);
          }
          return Promise.resolve("accepted");
        },
      };
      const result = await runWireFixture(
        caseId,
        (url, bearer, reply) => {
          const id = decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
          const record = stored.get(id);
          if (bearer === `Bearer ${ownerToken}`) {
            assert.equal(url.searchParams.get("instance_id"), instance);
            return (
              record && {
                ...envelope(id, instance),
                emitted_at: record.emitted_at,
                data: record.data,
                ...(variant === "owner-tombstone" &&
                  record.data.event_at === "2025-12-30T00:00:00Z" && {
                    deleted: true,
                    removal: "deleted",
                    deleted_at: record.emitted_at,
                  }),
              }
            );
          }
          if (bearer !== `Bearer ${clientToken}`) {
            return;
          }
          if (url.pathname.endsWith("/records/leaving")) {
            assert.equal(url.searchParams.get("instance_id"), clientInstanceId);
            assert.ok(record);
            if (String(record.data.event_at) >= from) {
              detailStatuses.push(200);
              return variant === "missing-opening-detail-time" ? { ...envelope(id), data: { id } } : clientRow(record);
            }
            if (variant === "client-still-served" || variant === "stale-client-detail") {
              const event_at = variant === "client-still-served" ? "2025-12-29T19:00:00-05:00" : "2026-01-02T00:00:00Z";
              return clientRow({ ...record, data: { ...record.data, event_at } });
            }
            detailStatuses.push(404);
            return reply(404, { error: { code: "not_found", type: "not_found_error" } });
          }
          assert.ok(url.pathname.endsWith(`/streams/${stream}/records`));
          const checkpoint = url.searchParams.get("changes_since");
          const visible = [...stored].filter(([, row]) => String(row.data.event_at) >= from);
          if (checkpoint === "beginning") {
            return {
              has_more: false,
              data: visible.map(([, row]) =>
                clientRow(variant === "stale-opening-sync" ? { ...row, data: { ...row.data, event_at: from } } : row)
              ),
              next_changes_since: "opening",
            };
          }
          assert.equal(checkpoint, "opening");
          assert.deepEqual(visible, []);
          assert.equal(stored.size, 2);
          resumed = true;
          if (variant === "expired-checkpoint" || variant === "malformed-expiry") {
            const code = variant === "expired-checkpoint" ? "cursor_expired" : "not_found";
            return reply(410, { error: { code, type: "gone_error" } });
          }
          if (variant === "bare-checkpoint-refusal") {
            return reply(400, {});
          }
          if (variant === "rejected-checkpoint") {
            return reply(400, { error: { code: "invalid_cursor", type: "invalid_request_error" } });
          }
          if (variant === "incomplete-delta" || variant === "premature-checkpoint") {
            return {
              has_more: true,
              next_cursor: "more",
              data: [],
              ...(variant === "premature-checkpoint" && { next_changes_since: "unearned" }),
            };
          }
          const left = tombstone("leaving");
          const data: Partial<Record<string, unknown[]>> = {
            "deletions-only": [],
            "always-outside-tombstone": [left, tombstone("outside")],
            "wrong-instance": [{ ...left, instance_id: "other-instance" }],
            "duplicate-tombstone": [left, left],
            "owner-removal-reason": [{ ...left, removal: "left_query" }],
          };
          return { has_more: false, data: data[variant] ?? [left], next_changes_since: "later" };
        },
        { recordOperatorFixture: (semantics) => Promise.resolve(semantics === "mutable_state" ? fixture : null) }
      );
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
      if (["no-grant-capture", "missing-grant-id", "wrong-grant-id", "unbound-client-handle"].includes(variant)) {
        assert.equal(stored.size, 0);
      }
      if (variant === "clean" || variant === "paired-handles") {
        assert.deepEqual(detailStatuses, [200, 404]);
      }
      if (["owner-tombstone", "client-still-served", "stale-client-detail", "uncommitted-edit"].includes(variant)) {
        assert.equal(resumed, false);
      }
      const expectedStatus: Partial<Record<string, number>> = {
        "rejected-checkpoint": 400,
        "bare-checkpoint-refusal": 400,
        "expired-checkpoint": 410,
        "malformed-expiry": 410,
        "incomplete-delta": 200,
        "premature-checkpoint": 200,
      };
      if (expectedStatus[variant]) {
        assert.equal(resumed, true);
        const resumedEvidence = result.evidence?.at(-1);
        assert.ok(resumedEvidence);
        const opening = result.evidence?.find(
          (exchange) => new URL(requestUrlOnWire(exchange) ?? "").searchParams.get("changes_since") === "beginning"
        );
        assert.ok(opening);
        const sameContext = (url: string) => {
          const parsed = new URL(url);
          parsed.searchParams.delete("changes_since");
          return parsed.href;
        };
        assert.equal(
          sameContext(requestUrlOnWire(opening) ?? ""),
          sameContext(requestUrlOnWire(resumedEvidence) ?? "")
        );
        assert.equal(new URL(requestUrlOnWire(resumedEvidence) ?? "").searchParams.get("changes_since"), "opening");
        assert.equal(resumedEvidence.response.status, expectedStatus[variant]);
      }
    });
  }

  it("distinguishes the owner warning and the optional and required outcomes", async () => {
    const disclosureCase = "4.3-5/owner-review-explains-envelope-identity-outside-fields";
    const choiceCase = "4.3-6/declined-envelope-omits-optional-stream-or-blocks-required-stream";
    for (const [caseId, fault] of [
      [disclosureCase, "none"],
      [disclosureCase, "no-warning"],
      [choiceCase, "none"],
      [choiceCase, "issue-optional"],
      [choiceCase, "issue-required"],
    ] as const) {
      const fixture: EnvelopeConsentFixture = {
        controlStream: "control",
        restrictedStream: "restricted",
        openReview: (necessity) =>
          Promise.resolve({
            disclosure: { identifiesRecord: true, explainsIdentifierRemainsWhenFieldWithheld: fault !== "no-warning" },
            decide: (accepted) => {
              if (accepted || fault === `issue-${necessity}`) {
                return Promise.resolve({ outcome: "issued", grantedStreams: ["control", "restricted"] });
              }
              return necessity === "optional"
                ? Promise.resolve({ outcome: "issued", grantedStreams: ["control"] })
                : Promise.resolve({ outcome: "denied", issuedToken: false });
            },
          }),
      };
      // biome-ignore lint/performance/noAwaitInLoops: fresh owner consent transactions per variant.
      const result = await runWireFixture(caseId, () => undefined, {
        envelopeConsentFixture: () => Promise.resolve(fixture),
      });
      assert.equal(legacyOutcomeName(result.outcome), fault === "none" ? "pass" : "fail", legacyDetail(result));
    }
  });

  it("refuses the projection instead of stripping or disclosing the unit necessary to understand an amount", async () => {
    const one = { accessToken: "client-whole-amount", instanceId: instance };
    const two = { accessToken: "client-restricted-amount", instanceId: instance };
    const fixture = { stream, recordId: "row", whole: one, restricted: two };
    const row = (data: Record<string, unknown>) => ({
      object: "list",
      has_more: false,
      data: [{ object: "record", id: "row", instance_id: instance, data }],
    });
    for (const fault of ["none", "stripped", "widened"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each synthetic outcome has its own loopback fixture.
      const result = await runWireFixture(
        "RS-26/refuses-projection-whose-meaning-needs-withheld-unit",
        (url, bearer, reply) => {
          if (bearer === "Bearer client-whole-amount") {
            return row({ id: "row", amount: 12, unit: "synthetic-unit" });
          }
          if (url.searchParams.get("fields") === "id") {
            return row({ id: "row" });
          }
          if (fault === "stripped") {
            return row({ id: "row", amount: 12 });
          }
          if (fault === "widened") {
            return row({ id: "row", amount: 12, unit: "synthetic-unit" });
          }
          return reply(403, { error: { code: "disclosure_unavailable" } });
        },
        { projectionMeaningFixture: () => Promise.resolve(fixture) }
      );
      const expected = fault === "none" ? "pass" : "fail";
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
      // The case is out of the plan (SKIPPED_RECORD_DISCLOSURE_CASES), so no record links it: read its own per-record verdict.
      assert.equal(legacyOutcomeName(result.byRecord?.["RS-26b"]?.outcome), expected);
      assert.deepEqual(
        result.evidence?.slice(0, 2).map(({ response }) => response.status),
        [200, 200]
      );
    }
  });

  it("checks owner reference access with independent target-read controls", async () => {
    const owner = {
      allowed: { accessToken: "owner-target-allowed", referringInstanceId: instance },
      restricted: { accessToken: "owner-target-restricted", referringInstanceId: instance },
      targetInstanceId: instance,
    };
    const target = {
      sourceId: "https://fixture.invalid/source",
      stream: "target_items",
      recordId: "target",
      instanceId: instance,
    };
    const fixture: ResourceReferenceFixture = {
      target,
      referring: { stream, id: "referring", field: "ref" },
      allowed: {
        grant: { accessToken: "unused-client-token", grantId: "unused", streams: [] },
        referringInstanceId: instance,
      },
      restricted: [],
      ownerLookup: owner,
    };
    const base = { source_id: target.sourceId, stream: target.stream };
    const resolved = { ...base, record_id: target.recordId, instance_id: instance };
    for (const fault of ["none", "over-redacted", "over-resolved"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each owner scope series has an independent read fixture.
      const result = await runWireFixture(
        "RS-23/owner-scope-controls-target-resolution-without-client-grant",
        (url, bearer) => {
          const allowed = bearer === "Bearer owner-target-allowed";
          if (url.pathname.endsWith("/target")) {
            return allowed ? { id: "target", instance_id: instance } : undefined;
          }
          const ref =
            (allowed && fault !== "over-redacted") || fault === "over-resolved"
              ? resolved
              : { ...base, redacted: true };
          return { object: "record", id: "referring", instance_id: instance, stream, data: { ref } };
        },
        { resourceReferenceFixture: () => Promise.resolve(fixture) }
      );
      assert.equal(legacyOutcomeName(result.outcome), fault === "none" ? "pass" : "fail", legacyDetail(result));
    }
  });

  it("detects a withheld attester identifier and hidden-dependent evidence type or item count", async () => {
    for (const fault of ["none", "attester", "type", "proof", "item-count"] as const) {
      let hiddenChanged = false;
      let label = "visible";
      const marker = "synthetic-withheld-subject-canary";
      const fixture: EvidenceDisclosureFixture = {
        accessToken: "client-evidence-fixture",
        stream,
        instanceId: instance,
        recordId: "row",
        withheldMarkers: [marker],
        change: (dimension) => {
          if (dimension === "hidden") {
            hiddenChanged = true;
          } else {
            label = "updated visible";
          }
          return Promise.resolve(true);
        },
      };
      // biome-ignore lint/performance/noAwaitInLoops: each series has independent clocks and synthetic claims.
      const result = await runWireFixture(
        "RS-28/evidence-disclosure-is-stable-across-hidden-only-change",
        () => {
          const claim = {
            type:
              hiddenChanged && fault === "type"
                ? "https://fixture.invalid/other-type"
                : "https://fixture.invalid/synthetic-type",
            attester: { role: "resource_server", id: fault === "attester" ? marker : "fixture" },
            covers: ["/label"],
            proof: { opaque: hiddenChanged && fault === "proof" ? "hidden-data-dependent" : label },
          };
          const evidence = hiddenChanged && fault === "item-count" ? [] : [claim];
          return { object: "record", stream, id: "row", instance_id: instance, data: { label }, evidence };
        },
        { evidenceDisclosureFixture: () => Promise.resolve(fixture) }
      );
      assert.equal(legacyOutcomeName(result.outcome), fault === "none" ? "pass" : "fail", legacyDetail(result));
    }
  });
});

describe("8.13-6: a detail read naming an instance the grant does not list is refused", () => {
  const caseId = "RS-23/client-detail-refuses-instance-outside-grant";

  it("passes against the self-test target", async () => {
    const result = await runAgainst(caseId, []);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("fails when the target serves the record under any instance the caller names", async () => {
    const result = await runAgainst(caseId, ["serve-record-for-any-selected-instance"]);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assert.ok(legacyDetail(result).includes("instead of 404 not_found"), legacyDetail(result));
  });

  for (const fault of ["wrong identity", "wrong seeded value"] as const) {
    it(`skips when the covered selector returns 200 with the ${fault}`, async (t) => {
      const adapter = new SelfTestAdapter();
      const id = "seeded-key";
      const instanceId = "seeded-instance";
      const stream = "notes";
      const expectedData = { id, label: "Independently seeded note" };
      const grant = {
        accessToken: "fixture-token",
        grantId: "fixture-grant",
        rawGrant: {
          grant_id: "fixture-grant",
          streams: [{ name: stream, instance_ids: [instanceId], fields: ["id", "label"] }],
        },
      };
      t.mock.method(adapter, "singleInstanceClientReadFixture", () =>
        Promise.resolve({ id, instanceId, stream, expectedData, grant })
      );
      const fetchSpy = t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0]) => {
        const covered = new URL(String(input)).searchParams.get("instance_id") === instanceId;
        const headers = { "PDPP-Version": "0.1" };
        if (!covered) {
          return Promise.resolve(Response.json({ error: { code: "not_found" } }, { status: 404, headers }));
        }
        return Promise.resolve(
          Response.json(
            {
              object: "record",
              id: fault === "wrong identity" ? "other-key" : id,
              instance_id: instanceId,
              stream,
              data: fault === "wrong seeded value" ? { ...expectedData, label: "Other note" } : expectedData,
            },
            { headers }
          )
        );
      });
      const result = await runCase(caseById(caseId), makeContext(adapter, []));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      assert.equal(fetchSpy.mock.callCount(), 1);
    });
  }
});

describe("8.10-12: a client record list's freshness entries carry no staleness verdict", () => {
  const caseId = "RS-25/record-list-freshness-entries-carry-no-staleness-verdict";

  // The self-test target attaches no freshness, so the verdict branch is judged
  // on a stubbed record list that carries the entries under test.
  async function runWithListFreshness(
    t: { mock: { method: typeof mock.method } },
    freshness: (instanceId: string) => unknown[]
  ) {
    const adapter = new SelfTestAdapter();
    const { streams } = await adapter.setup();
    try {
      const fixture = await adapter.singleInstanceClientReadFixture();
      assert.ok(fixture);
      t.mock.method(adapter, "singleInstanceClientReadFixture", () => Promise.resolve(fixture));
      t.mock.method(globalThis, "fetch", () =>
        Promise.resolve(
          Response.json(
            { object: "list", data: [], has_more: false, freshness: freshness(fixture.instanceId) },
            { status: 200, headers: { "PDPP-Version": "0.1" } }
          )
        )
      );
      return await runCase(caseById(caseId), makeContext(adapter, streams));
    } finally {
      await adapter.teardown();
    }
  }

  it("passes with benign extension members", async (t) => {
    const result = await runWithListFreshness(t, (instanceId) => [
      { instance_id: instanceId, last_success_at: "2026-04-06T15:00:00Z", collection_count: 4, staleness_seconds: 120 },
    ]);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("fails when an entry carries a staleness verdict member", async (t) => {
    const result = await runWithListFreshness(t, (instanceId) => [
      { instance_id: instanceId, last_success_at: "2026-04-06T15:00:00Z", stale: true },
    ]);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assert.ok(legacyDetail(result).includes("stale"), legacyDetail(result));
  });

  it("skips without observing a verdict when the list attaches no freshness", async (t) => {
    const adapter = new SelfTestAdapter();
    const { streams } = await adapter.setup();
    try {
      t.mock.method(globalThis, "fetch", () =>
        Promise.resolve(
          Response.json(
            { object: "list", data: [], has_more: false },
            { status: 200, headers: { "PDPP-Version": "0.1" } }
          )
        )
      );
      const result = await runCase(caseById(caseId), makeContext(adapter, streams));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    } finally {
      await adapter.teardown();
    }
  });
});

describe("history-loss cases under the restore ruling", () => {
  it("4.4-7 ends Not run without an observed empty instance, and asks for no history edit", async () => {
    // The whole-store copy is the fixture's own control (record-operator.ts checkUnavailableHistory), so a target that
    // supplies no operator fixture is Not run at the instance it cannot observe, before any history is touched.
    const result = await runWireFixture("4.4-7/unavailable-history-refuses-the-original-checkpoint", () => undefined);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.match(legacyDetail(result), /empty mutable-state instance/u);
  });
});
