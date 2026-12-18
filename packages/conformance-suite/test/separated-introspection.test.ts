// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type {
  FrozenReadEvidence,
  IntrospectedIssuance,
  IntrospectedRead,
  IntrospectionFault,
  SeparatedIntrospectionFixture,
  TimeReadEvidence,
} from "../src/harness/separated-introspection.ts";
import { INTROSPECTION_TIME_VECTORS } from "../src/harness/separated-introspection.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const SOURCE = "https://fixture.invalid/items";
const ALTERNATE = "https://fixture.invalid/another";
const OWNER = "fixture-internal-owner";
const CLIENT = "fixture-client";
const INSTANCE = "fixture-instance";
const STORED = "fixture-stored";
const EXPIRY = 1_800_000_000;
const TYPE = "https://pdpp.dev/data-access";
const STREAM = {
  name: "items",
  fields: ["id", "title", "note", "event"],
  required_fields: ["id"],
  instance_ids: [INSTANCE],
};

function grant(client = CLIENT, subject = "pairwise-a", source = SOURCE, stream = STREAM, id = "g1") {
  return {
    version: "0.1.0",
    grant_id: id,
    issued_at: "2026-01-01T00:00:00Z",
    subject: { id: subject },
    client: { client_id: client },
    purpose_code: "https://pdpp.dev/purpose/personalization",
    source: { id: source, kind: "connector" },
    source_declaration: { version: "opaque-v3" },
    access_mode: "continuous",
    streams: [stream],
  };
}

type Grant = ReturnType<typeof grant>;
function details(value: Grant) {
  return [{ type: TYPE, grant: value }];
}

function context(value: Grant) {
  return {
    active: true,
    pdpp_token_kind: "client",
    grant_id: value.grant_id,
    client_id: value.client.client_id,
    subject_id: OWNER,
    exp: EXPIRY,
    authorization_details: details(value),
    pdpp_instance_bindings: value.streams.flatMap((stream) =>
      stream.instance_ids.map((handle) => ({
        source_id: value.source.id,
        stream: stream.name,
        instance_id: handle,
        rs_instance: STORED,
      }))
    ),
  };
}

function issuance(value: Grant): IntrospectedIssuance {
  return {
    approved: {
      clientId: value.client.client_id,
      internalSubject: OWNER,
      revision: "opaque-v3",
      sourceId: value.source.id,
      streams: value.streams.map((stream) => ({
        name: stream.name,
        requiredFields: stream.required_fields,
        instances: stream.instance_ids.map((handle) => ({ handle, stored: STORED })),
      })),
    },
    introspection: { status: 200, body: context(value) },
    tokenResult: { status: 200, body: { access_token: "disposable", authorization_details: details(value) } },
  };
}

function read(body: unknown, result: unknown, fields?: readonly string[], status = 200): IntrospectedRead {
  return {
    contract: "0.1",
    introspection: { status: 200, body },
    result: { status, body: result },
    selection: { stream: "items", ...(fields && { fields }) },
  };
}

function list(...items: readonly { readonly id: string; readonly data: object }[]) {
  return { data: items.map((item) => ({ ...item, instance_id: INSTANCE })), has_more: false };
}

function error(code: string) {
  return { error: { code, type: "permission_error" } };
}

const PRIMARY = grant();
const CONTROL = context(PRIMARY);
const [BINDING] = CONTROL.pdpp_instance_bindings;
assert.ok(BINDING);

const PUBLIC_RECORD = { id: "row", title: "Selected" };
const POSITIVE = list({ id: "row", data: PUBLIC_RECORD });
const ABSENT = "fixture-absent-storage";
function frozenRead(): FrozenReadEvidence {
  const { required_fields: _, ...omit } = STREAM;
  const withRow = (row: unknown) => ({
    ...CONTROL,
    authorization_details: [{ type: TYPE, grant: { ...PRIMARY, streams: [row] } }],
  });
  const binding = (values: unknown) => ({ ...CONTROL, pdpp_instance_bindings: values });
  const badScopes: Record<string, unknown> = {
    "floor-absent": withRow(omit),
    "floor-not-array": withRow({ ...STREAM, required_fields: "id" }),
    "floor-duplicate": withRow({ ...STREAM, required_fields: ["id", "id"] }),
    "floor-not-string": withRow({ ...STREAM, required_fields: ["id", false] }),
    "floor-not-granted": withRow({ ...STREAM, required_fields: ["id", "conformance_ungranted_field"] }),
    "binding-missing": binding([]),
    "binding-conflict": binding([BINDING, { ...BINDING, rs_instance: "fixture-stored-fixture-conflict" }]),
    "binding-cross-source": binding([BINDING, { ...BINDING, source_id: "https://fixture.invalid/alternate-source" }]),
    "binding-unknown-storage": binding([{ ...BINDING, rs_instance: ABSENT }]),
  };
  const faults = Object.fromEntries(
    Object.entries(badScopes).map(([name, body]) => [name, read(body, error("grant_invalid"), ["title"], 403)])
  );
  return {
    absentStorage: ABSENT,
    afterDeclarationChange: read(CONTROL, POSITIVE, ["title"]),
    currentRequiredFields: ["id", "note"],
    control: read(CONTROL, POSITIVE, ["title"]),
    internalSubject: OWNER,
    record: { id: "row", instance: INSTANCE, data: { ...PUBLIC_RECORD, note: "Should stay out", event: "2026-01-01" } },
    faults: {
      ...faults,
      "unknown-kind": read(
        { ...CONTROL, pdpp_token_kind: "https://fixture.invalid/unrecognized-kind" },
        error("authentication_error"),
        ["title"],
        401
      ),
      "unknown-detail-type": read(
        {
          ...CONTROL,
          authorization_details: [
            { ...CONTROL.authorization_details[0], type: "https://fixture.invalid/unrecognized-detail-type" },
          ],
        },
        error("authentication_error"),
        ["title"],
        401
      ),
      "unknown-grant-major": read(
        { ...CONTROL, authorization_details: details({ ...PRIMARY, version: "9000.1.0" }) },
        error("unsupported_version"),
        ["title"],
        400
      ),
    },
  };
}

type TimeType = keyof typeof INTROSPECTION_TIME_VECTORS;
function timeRead(type: TimeType): TimeReadEvidence {
  const { since, until, values } = INTROSPECTION_TIME_VECTORS[type];
  const constraint = { field: "event", since, until };
  const records = {
    atSince: "at-since",
    atUntil: "at-until",
    before: "before",
    inside: "inside",
    invalid: "invalid",
    missing: "missing",
    nullValue: "null",
  };
  const uncontrolled = Object.entries(records).map(([key, id]) => {
    const value = values[key as keyof typeof values];
    return { id, data: { ...(value === undefined ? {} : { event: value }) } };
  });
  const approvedStream = { ...STREAM, time_constraint: { ...constraint, type } };
  return {
    constraint,
    records,
    control: read(CONTROL, list(...uncontrolled)),
    constrained: read(
      context(grant(CLIENT, "pairwise-a", SOURCE, approvedStream, "bounded")),
      list(...uncontrolled.filter(({ id }) => id === "at-since" || id === "inside"))
    ),
  };
}

function fixture(): SeparatedIntrospectionFixture {
  const bindings = [
    { source_id: SOURCE, instance_id: "owner-instance", rs_instance: STORED },
    { source_id: ALTERNATE, instance_id: "owner-other", rs_instance: "other-stored" },
  ];
  return {
    client: issuance(PRIMARY),
    repeatedClient: issuance(grant(CLIENT, "pairwise-a", SOURCE, STREAM, "repeated")),
    otherSource: issuance(
      grant(CLIENT, "pairwise-a", ALTERNATE, { ...STREAM, instance_ids: ["source-other"] }, "other-source")
    ),
    otherClient: issuance(
      grant("other-client", "pairwise-b", SOURCE, { ...STREAM, instance_ids: ["client-other"] }, "other-client-grant")
    ),
    owner: {
      bindings,
      subject: OWNER,
      introspection: {
        status: 200,
        body: { active: true, pdpp_token_kind: "owner", subject_id: OWNER, pdpp_instance_bindings: bindings },
      },
    },
    tokenExpiry: EXPIRY,
    frozenRead: frozenRead(),
    timeRead: { date: timeRead("date"), "date-time": timeRead("date-time") },
  };
}

function replaceFault(
  source: SeparatedIntrospectionFixture,
  fault: IntrospectionFault,
  unavailable = false
): SeparatedIntrospectionFixture {
  const originals = source.frozenRead;
  const target = originals?.faults?.[fault];
  assert.ok(originals && target);
  const next = unavailable
    ? { ...target, introspection: { status: 200, body: CONTROL } }
    : { ...target, result: { status: 200, body: POSITIVE } };
  return { ...source, frozenRead: { ...originals, faults: { ...originals.faults, [fault]: next } } };
}

function changeProjection(source: SeparatedIntrospectionFixture, body: unknown): SeparatedIntrospectionFixture {
  const prior = source.frozenRead;
  assert.ok(prior?.afterDeclarationChange);
  return {
    ...source,
    frozenRead: {
      ...prior,
      afterDeclarationChange: { ...prior.afterDeclarationChange, result: { ...prior.control.result, body } },
    },
  };
}

type Defect = (source: SeparatedIntrospectionFixture) => SeparatedIntrospectionFixture;
const DEFECTS: Readonly<Record<string, Defect>> = {
  "separated-core-client-context-carries-approved-bindings": (source) => {
    assert.ok(source.client);
    const tokenResult = {
      status: 200,
      body: { authorization_details: details(PRIMARY), extension: { pdpp_instance_bindings: [BINDING] } },
    };
    return { ...source, client: { ...source.client, tokenResult } };
  },
  "separated-grants-preserve-pairwise-and-cross-source-instance-scope": (source) => ({
    ...source,
    otherClient: issuance(grant("other-client", "pairwise-a", SOURCE, { ...STREAM, instance_ids: ["client-other"] })),
  }),
  "separated-owner-context-is-grantless-and-unique": (source) => {
    assert.ok(source.owner);
    return {
      ...source,
      owner: { ...source.owner, introspection: { status: 200, body: { active: true, pdpp_token_kind: "client" } } },
    };
  },
  "positive-client-context-includes-known-expiry": (source) => ({ ...source, tokenExpiry: EXPIRY + 1 }),
  "separated-context-keeps-floor-after-declaration-change": (source) => {
    assert.ok(source.frozenRead);
    const changed = grant(CLIENT, "pairwise-a", SOURCE, { ...STREAM, required_fields: ["id", "note"] });
    return {
      ...source,
      frozenRead: { ...source.frozenRead, afterDeclarationChange: read(context(changed), POSITIVE, ["title"]) },
    };
  },
  "separated-client-records-omit-internal-subject": (source) => {
    assert.ok(source.frozenRead);
    return {
      ...source,
      frozenRead: {
        ...source.frozenRead,
        control: read(CONTROL, { ...POSITIVE, subject_id: OWNER }, ["title"]),
      },
    };
  },
  "separated-sparse-read-follows-frozen-introspected-floor": (source) =>
    changeProjection(source, list({ id: "row", data: { ...PUBLIC_RECORD, note: "Reconstructed new floor" } })),
  // The separated-only record (8.3-10) has its own case over the same capture; the same defect fails it.
  "separated-sparse-read-takes-the-floor-only-from-the-introspected-grant": (source) =>
    changeProjection(source, list({ id: "row", data: { ...PUBLIC_RECORD, note: "Reconstructed new floor" } })),
  "separated-malformed-required-fields-fail-closed": (source) => replaceFault(source, "floor-absent"),
  "separated-instance-binding-faults-fail-closed": (source) => replaceFault(source, "binding-cross-source"),
  "separated-kind-fault-does-not-authorize-read": (source) => replaceFault(source, "unknown-kind"),
  "separated-unknown-detail-type-does-not-authorize-read": (source) => replaceFault(source, "unknown-detail-type"),
  "separated-grant-major-is-independent-of-request-contract": (source) => replaceFault(source, "unknown-grant-major"),
  "separated-context-includes-exact-approved-time-type-and-bounds": (source) => {
    const date = source.timeRead?.date;
    assert.ok(date);
    const constraint = { ...date.constraint, type: "date-time" };
    const mistyped = { ...STREAM, time_constraint: constraint };
    const changed = read(
      context(grant(CLIENT, "pairwise-a", SOURCE, mistyped, "bounded")),
      date.constrained.result.body
    );
    return { ...source, timeRead: { ...source.timeRead, date: { ...date, constrained: changed } } };
  },
  "separated-date-window-uses-introspected-constraint": (source) => exposeTimeBoundary(source, "date"),
  "separated-date-time-window-uses-introspected-constraint": (source) => exposeTimeBoundary(source, "date-time"),
};

function exposeTimeBoundary(source: SeparatedIntrospectionFixture, type: TimeType): SeparatedIntrospectionFixture {
  const timed = source.timeRead?.[type];
  assert.ok(timed);
  const items = ["at-since", "inside", "at-until"].map((id) => ({ id, data: {} }));
  return {
    ...source,
    timeRead: {
      ...source.timeRead,
      [type]: {
        ...timed,
        constrained: { ...timed.constrained, result: { status: 200, body: list(...items) } },
      },
    },
  };
}

// The synthetic deployment records, for each capture, the request its real counterpart sends: the AS
// introspection call, the client's record list, and the token exchange. Header names only.
const REQUESTS: Readonly<Record<string, { method: string; path: string; headerNames: readonly string[] }>> = {
  introspection: { method: "POST", path: "/introspect", headerNames: ["authorization", "content-type"] },
  result: { method: "GET", path: "/v1/streams/items/records", headerNames: ["authorization", "pdpp-version"] },
  tokenResult: { method: "POST", path: "/token", headerNames: ["content-type"] },
};

function recordRequests<T>(value: T, key = ""): T {
  if (Array.isArray(value)) {
    return value.map((member) => recordRequests(member, key)) as T;
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const entries = Object.entries(value).map(([name, member]) => [name, recordRequests(member, name)]);
  const wired = REQUESTS[key];
  const isExchange = wired !== undefined && "status" in value && "body" in value;
  return Object.fromEntries([
    ...entries,
    ...(isExchange
      ? [
          [
            "request",
            { method: wired.method, url: `https://fixture.invalid${wired.path}`, headerNames: wired.headerNames },
          ],
        ]
      : []),
  ]) as T;
}

function adapterWith(captures: SeparatedIntrospectionFixture): TargetAdapter {
  const target = new SelfTestAdapter();
  return Object.assign(target, {
    capabilities: { ...target.capabilities, separatedDeployment: true },
    separatedIntrospectionFixture: () => Promise.resolve(recordRequests(captures)),
  });
}

for (const testCase of SEPARATED_INTROSPECTION_CASES) {
  it(`${testCase.caseId} compares the independent control with a faulty capture`, async () => {
    const broken = DEFECTS[testCase.caseId.split("/")[1] ?? ""];
    assert.ok(broken);
    const baseline = fixture();
    const good = await runCase(testCase, makeContext(adapterWith(baseline), []));
    assert.equal(legacyOutcomeName(good.outcome), "pass", legacyDetail(good));
    assert.ok(good.evidence?.length, `${testCase.caseId} passed without citing the exchange that decided it`);
    const faulty = await runCase(testCase, makeContext(adapterWith(broken(baseline)), []));
    assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
  });
}

it("a refused read is not credited if the captured AS context omitted the intended fault", async () => {
  const testCase = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.includes("separated-malformed-required-fields")
  );
  assert.ok(testCase);
  const mismatched = await runCase(
    testCase,
    makeContext(adapterWith(replaceFault(fixture(), "floor-absent", true)), [])
  );
  assert.equal(legacyOutcomeName(mismatched.outcome), "not-verified", legacyDetail(mismatched));
});

it("AS-29 judges a changed binding even when two captures carry the same issued grant id", async () => {
  const testCase = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-grants-preserve-pairwise-and-cross-source-instance-scope")
  );
  assert.ok(testCase);
  const baseline = fixture();
  assert.ok(baseline.client && baseline.otherSource);
  const sameId = { ...baseline, repeatedClient: issuance(grant(CLIENT, "pairwise-a", SOURCE, STREAM, "g1")) };
  // Equal ids alone leave the distinction unresolved.
  const unresolved = await runCase(testCase, makeContext(adapterWith(sameId), []));
  assert.equal(legacyOutcomeName(unresolved.outcome), "not-verified", legacyDetail(unresolved));
  // The other source's introspection names a different client than the approval: an observed changed binding.
  const changed = {
    ...sameId,
    otherSource: {
      ...baseline.otherSource,
      introspection: {
        status: 200,
        body: { ...(baseline.otherSource.introspection.body as object), client_id: "tampered-client" },
      },
    },
  };
  const result = await runCase(testCase, makeContext(adapterWith(changed), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a client record result carrying RS-only bindings fails even without an observed internal subject", async () => {
  const testCase = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-client-records-omit-internal-subject")
  );
  assert.ok(testCase);
  const baseline = fixture();
  assert.ok(baseline.frozenRead);
  const { internalSubject: _omitted, ...withoutSubject } = baseline.frozenRead;
  const leaked = {
    ...baseline,
    frozenRead: {
      ...withoutSubject,
      control: read(CONTROL, { ...POSITIVE, pdpp_instance_bindings: [BINDING] }, ["title"]),
    },
  };
  const result = await runCase(testCase, makeContext(adapterWith(leaked), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an owner context that carries client grant authority fails even when only one source was captured", async () => {
  const testCase = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-owner-context-is-grantless-and-unique")
  );
  assert.ok(testCase);
  const baseline = fixture();
  assert.ok(baseline.owner);
  const [first] = baseline.owner.bindings;
  assert.ok(first);
  const oneSource = {
    ...baseline,
    owner: {
      ...baseline.owner,
      bindings: [first],
      introspection: {
        status: 200,
        body: {
          active: true,
          pdpp_token_kind: "owner",
          subject_id: OWNER,
          grant_id: "g1",
          pdpp_instance_bindings: [first],
        },
      },
    },
  };
  const result = await runCase(testCase, makeContext(adapterWith(oneSource), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an owner context with no pdpp_instance_bindings member fails (Core line 2014)", async () => {
  const testCase = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-owner-context-is-grantless-and-unique")
  );
  assert.ok(testCase);
  const baseline = fixture();
  assert.ok(baseline.owner);
  const bare = {
    ...baseline,
    owner: {
      ...baseline.owner,
      bindings: [],
      introspection: { status: 200, body: { active: true, pdpp_token_kind: "owner", subject_id: OWNER } },
    },
  };
  const result = await runCase(testCase, makeContext(adapterWith(bare), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

const DID_NOT_SUPPLY = /did not supply/u;
const DIFFERENT_GRANT = /different grant or instance bindings/u;

const caseBySlug = (slug: string) => {
  const found = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) => caseId.endsWith(`/${slug}`));
  assert.ok(found, slug);
  return found;
};

const LEAKY = list({ id: "row", data: { ...PUBLIC_RECORD, note: "Outside the frozen floor" } });
const LATER_GRANT = grant(CLIENT, "pairwise-a", SOURCE, { ...STREAM, required_fields: ["id", "note"] });

function frozenWith(change: (frozen: FrozenReadEvidence) => FrozenReadEvidence): SeparatedIntrospectionFixture {
  const baseline = fixture();
  assert.ok(baseline.frozenRead);
  return { ...baseline, frozenRead: change(baseline.frozenRead) };
}

const SPARSE = "separated-sparse-read-follows-frozen-introspected-floor";
const NO_RECORDS = "separated-client-records-omit-internal-subject";

it("a sparse control read that returned a forbidden field fails even when the later introspection shows another grant", async () => {
  const result = await runCase(
    caseBySlug(SPARSE),
    makeContext(
      adapterWith(
        frozenWith((frozen) => ({
          ...frozen,
          control: read(CONTROL, LEAKY, ["title"]),
          afterDeclarationChange: read(context(LATER_GRANT), POSITIVE, ["title"]),
        }))
      ),
      []
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a sparse control read that returned a forbidden field fails when the later read was never captured", async () => {
  const { afterDeclarationChange: _later, ...rest } = frozenWith((frozen) => ({
    ...frozen,
    control: read(CONTROL, LEAKY, ["title"]),
  })).frozenRead as FrozenReadEvidence;
  const baseline = fixture();
  const result = await runCase(caseBySlug(SPARSE), makeContext(adapterWith({ ...baseline, frozenRead: rest }), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("the sparse read case names a missing later capture and an observed changed grant differently", async () => {
  const missing = await runCase(
    caseBySlug(SPARSE),
    makeContext(
      adapterWith(
        frozenWith((frozen) => ({
          ...frozen,
          afterDeclarationChange: {
            ...read(CONTROL, POSITIVE, ["title"]),
            introspection: { status: 503, body: {} },
          },
        }))
      ),
      []
    )
  );
  const changed = await runCase(
    caseBySlug(SPARSE),
    makeContext(
      adapterWith(
        frozenWith((frozen) => ({
          ...frozen,
          afterDeclarationChange: read(context(LATER_GRANT), POSITIVE, ["title"]),
        }))
      ),
      []
    )
  );
  assert.equal(legacyOutcomeName(missing.outcome), "not-verified", legacyDetail(missing));
  assert.equal(legacyOutcomeName(changed.outcome), "not-verified", legacyDetail(changed));
  assert.match(legacyDetail(missing), DID_NOT_SUPPLY);
  assert.match(legacyDetail(changed), DIFFERENT_GRANT);
});

it("a client response leaf cannot carry the independently captured internal subject inside readable text", async () => {
  const verdict = await runCase(
    caseBySlug(NO_RECORDS),
    makeContext(
      adapterWith(frozenWith((frozen) => ({
        ...frozen,
        control: read(CONTROL, { ...POSITIVE, label: `Fixture label ${OWNER}` }, ["title"]),
      }))),
      []
    )
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
});

it("separated declaration-floor checks leave unobserved active client context unverified", async () => {
  const verdict = await runCase(
    caseBySlug("separated-context-keeps-floor-after-declaration-change"),
    makeContext(adapterWith(frozenWith((frozen) => {
      assert.ok(frozen.afterDeclarationChange);
      return {
        ...frozen,
        afterDeclarationChange: { ...frozen.afterDeclarationChange, introspection: { status: 503, body: {} } },
      };
    })), [])
  );
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified", legacyDetail(verdict));
});

it("separated owner and temporal checks leave non-deciding captures unverified", async () => {
  const baseline = fixture();
  const owner = baseline.owner;
  const date = baseline.timeRead?.date;
  assert.ok(owner && date);

  const ownerResult = await runCase(
    caseBySlug("separated-owner-context-is-grantless-and-unique"),
    makeContext(adapterWith({ ...baseline, owner: { ...owner, introspection: { status: 429, body: {} } } }), [])
  );
  assert.equal(legacyOutcomeName(ownerResult.outcome), "not-verified", legacyDetail(ownerResult));

  const timeResult = await runCase(
    caseBySlug("separated-context-includes-exact-approved-time-type-and-bounds"),
    makeContext(adapterWith({
      ...baseline,
      timeRead: {
        ...baseline.timeRead,
        date: { ...date, constrained: { ...date.constrained, introspection: { status: 503, body: {} } } },
      },
    }), [])
  );
  assert.equal(legacyOutcomeName(timeResult.outcome), "not-verified", legacyDetail(timeResult));
});

it("an internal subject in a refused client read fails instead of being dropped as a missing control", async () => {
  const result = await runCase(
    caseBySlug(NO_RECORDS),
    makeContext(
      adapterWith(
        frozenWith((frozen) => ({
          ...frozen,
          control: read(CONTROL, { error: { code: "server_error" }, subject_id: OWNER }, ["title"], 500),
        }))
      ),
      []
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an undecodable or unsuccessful client read is not credited with omitting the internal subject", async () => {
  for (const control of [
    read(CONTROL, undefined, ["title"]),
    read(CONTROL, "", ["title"], 500),
    read(CONTROL, {}, ["title"]),
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: each capture is judged separately.
    const result = await runCase(
      caseBySlug(NO_RECORDS),
      makeContext(adapterWith(frozenWith((frozen) => ({ ...frozen, control }))), [])
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  }
  it("AS-29 judges each independent capture before it asks for distinct grant IDs", async () => {
    const testCase = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
      caseId.includes("separated-grants-preserve-pairwise")
    );
    assert.ok(testCase);
    const base = fixture();
    const sameGrant = { ...base, repeatedClient: issuance(grant(CLIENT, "pairwise-a", SOURCE, STREAM, "g1")) };
    // The repeated consent returned the same grant ID: the distinction cannot be established.
    const unresolved = await runCase(testCase, makeContext(adapterWith(sameGrant), []));
    assert.equal(legacyOutcomeName(unresolved.outcome), "not-verified", legacyDetail(unresolved));
    // A different, independently approved capture is plainly broken: that observation stands.
    const inactive = {
      ...sameGrant,
      otherClient: {
        ...(sameGrant.otherClient as IntrospectedIssuance),
        introspection: { status: 200, body: { active: false } },
      },
    };
    const observed = await runCase(testCase, makeContext(adapterWith(inactive), []));
    assert.equal(legacyOutcomeName(observed.outcome), "fail", legacyDetail(observed));
  });
});

it("the AS preserves independently approved dates outside the RS boundary fixtures", async () => {
  const testCase = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-context-includes-exact-approved-time-type-and-bounds")
  );
  assert.ok(testCase);
  const source = fixture();
  const date = source.timeRead?.date;
  assert.ok(date);
  const constraint = { ...date.constraint, since: "2024-01-02", until: "2024-02-08" };
  const stream = { ...STREAM, time_constraint: { ...constraint, type: "date" } };
  const changed = read(context(grant(CLIENT, "pairwise-a", SOURCE, stream, "bounded")), date.constrained.result.body);
  const adapter = adapterWith({
    ...source,
    timeRead: { ...source.timeRead, date: { ...date, constraint, constrained: changed } },
  });
  assert.equal(legacyOutcomeName((await runCase(testCase, makeContext(adapter, []))).outcome), "pass");
});

it("a client subject identifier cannot contain its independently captured internal identity as a component", async () => {
  const testCase = caseBySlug("separated-core-client-context-carries-approved-bindings");
  const source = fixture();
  const original = source.client;
  assert.ok(original);
  const delivered = (original.tokenResult.body as { authorization_details: { grant: Record<string, unknown> }[] })
    .authorization_details[0]?.grant;
  assert.ok(delivered);
  const subject = { id: `fixture-client:${original.approved.internalSubject}` };
  const rewritten = { ...delivered, subject };
  const changed = {
    ...original,
    tokenResult: { ...original.tokenResult, body: { authorization_details: [{ type: TYPE, grant: rewritten }] } },
    introspection: {
      ...original.introspection,
      body: { ...(original.introspection.body as object), authorization_details: [{ type: TYPE, grant: rewritten }] },
    },
  };
  const verdict = await runCase(testCase, makeContext(adapterWith({ ...source, client: changed }), []));
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
});
it("a client subject identifier cannot contain its independently captured internal identity after a hyphen", async () => {
  const testCase = caseBySlug("separated-core-client-context-carries-approved-bindings");
  const source = fixture();
  const original = source.client;
  assert.ok(original);
  const delivered = (original.tokenResult.body as { authorization_details: { grant: Record<string, unknown> }[] })
    .authorization_details[0]?.grant;
  assert.ok(delivered);
  const subject = { id: `fixture-client-${original.approved.internalSubject}` };
  const rewritten = { ...delivered, subject };
  const changed = {
    ...original,
    tokenResult: { ...original.tokenResult, body: { authorization_details: [{ type: TYPE, grant: rewritten }] } },
    introspection: {
      ...original.introspection,
      body: { ...(original.introspection.body as object), authorization_details: [{ type: TYPE, grant: rewritten }] },
    },
  };
  const verdict = await runCase(testCase, makeContext(adapterWith({ ...source, client: changed }), []));
  assert.equal(legacyOutcomeName(verdict.outcome), "fail", legacyDetail(verdict));
});
