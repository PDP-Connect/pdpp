// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { FieldRefusalFixture } from "../src/harness/adapter.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { FixtureRecordWrite, RecordOperatorFixture } from "../src/harness/record-operator-fixture.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import type { CapturedClientResult, FrozenReadEvidence } from "../src/harness/separated-introspection.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { recordedExample } from "../src/report/tested-example.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { FIELD_REFUSAL_CASES } from "../src/tests/field-refusal.ts";
import { RECORD_CONTINUATION_CASES } from "../src/tests/record-continuation.ts";
import { RECORD_OPERATOR_CASES } from "../src/tests/record-operator.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import type { Answer, Edit } from "./fixtures/edit-proxy.ts";
import { behind, json, parsed, rowsOf } from "./fixtures/resource-front.ts";
import { runWire } from "./fixtures/wire-case.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const PRIMARY_LIST = /\/streams\/[^/]+\/records$/u;
const UTC_SUFFIX = /(?:\.\d+)?Z$/u;
const LIST_AND_DETAIL = /list and (?:record )?detail/u;
const FLOOR_SAMPLE = /sample:.*current schema.*sparse separated list/iu;
const primaryList = (pathname: string) => PRIMARY_LIST.test(pathname);

async function familyRecord(id: string, family: ResourcesFamily) {
  const probe = RESOURCE_CASES.find(({ requirements }) => requirements.some(({ id: name }) => name === id));
  assert.ok(probe, id);
  const results = await runFamilyAssertions(probe, { families: { resources: family } });
  const result = results.find(({ caseId }) => caseId.endsWith(`@${id}`)) ?? results[0];
  assert.ok(result, id);
  return result;
}

async function outcome(id: string, edit: Edit | ((peer: ResourcesFamily) => Edit)) {
  let result = "missing";
  await behind(edit, async (family) => {
    result = (await familyRecord(id, family)).outcome;
  });
  return result;
}

function toRequiredFloor(drop: boolean) {
  // The disposable peer holds the values. The synthetic adapter below presents one
  // other pre-approved required member while this loopback front projects it.
  const values = new Map<unknown, unknown>();
  return {
    edit: ({ url }, answer) => {
      if (!primaryList(url.pathname) || answer.status !== 200) {
        return answer;
      }
      const body = parsed(answer);
      const data = rowsOf(body).map((row) => {
        const stored = row.data as Record<string, unknown>;
        if (url.searchParams.get("fields") === "title") {
          return drop ? row : { ...row, data: { ...stored, body: values.get(row.id) } };
        }
        const member = "Synthetic required value";
        values.set(row.id, member);
        return { ...row, data: { ...stored, body: member } };
      });
      return json(answer, { ...body, data });
    },
  } satisfies Edit;
}

async function floorVerdict(drop: boolean) {
  let result = "missing";
  await behind(toRequiredFloor(drop), async (family, peer) => {
    const { primary } = family.fixture.cast.streams;
    const configured: ResourcesFamily = {
      ...family,
      fixture: {
        ...family.fixture,
        streams: family.fixture.streams.map((stream) =>
          stream.name === primary ? { ...stream, requiredFields: ["id", "body"] } : stream
        ),
      },
      async grant(streams) {
        const issued = await peer.grant(streams);
        const raw = issued.issuedGrant as { streams: readonly Record<string, unknown>[] };
        return {
          ...issued,
          issuedGrant: {
            ...raw,
            streams: raw.streams.map((row) =>
              row.name === primary ? { ...row, required_fields: ["id", "body"] } : row
            ),
          },
        };
      },
    };
    const actual = await familyRecord("RS-30c", configured);
    assert.notEqual(legacyOutcomeName(actual.outcome), "not-verified", JSON.stringify(actual));
    result = actual.outcome;
  });
  return result;
}

test("a sparse list preserves the whole synthetic required floor, not just id; dropping it still fails", async () => {
  assert.equal(await floorVerdict(false), "pass");
  assert.equal(await floorVerdict(true), "fail");
});

function refusal(overwrite: (answer: Answer, alternate: boolean) => Answer): Edit {
  return {
    edit: ({ url }, answer) =>
      primaryList(url.pathname) && answer.status === 403
        ? overwrite(answer, url.searchParams.get("fields") !== "title,body")
        : answer,
  };
}

test("sampled field refusals ignore per-reply metadata but leave stable differences unverified", async () => {
  assert.equal(
    await outcome(
      "RS-32a",
      refusal((answer, alternate) => ({
        ...json(answer, { ...parsed(answer), request_id: alternate ? "second" : "first" }),
        headers: {
          ...answer.headers,
          date: alternate ? "Tue, 01 Dec 2026 00:00:01 GMT" : "Tue, 01 Dec 2026 00:00:00 GMT",
          "x-envoy-upstream-service-time": alternate ? "2" : "1",
        },
      }))
    ),
    "pass"
  );
  assert.equal(
    await outcome(
      "RS-32a",
      refusal((answer, alternate) => json(answer, { ...parsed(answer), fixture: alternate }))
    ),
    "not-run"
  );
  assert.equal(
    await outcome(
      "RS-32a",
      refusal((answer, alternate) => ({
        ...answer,
        headers: { ...answer.headers, "x-fixture-protocol-header": alternate ? "second" : "first" },
      }))
    ),
    "not-run"
  );
});

test("the staged same-request field refusal compares stable end-to-end headers, not just an allowlist", async () => {
  const staged = FIELD_REFUSAL_CASES.find(({ caseId }) => caseId.startsWith("RS-32/staged-current-schema"));
  assert.ok(staged);
  const allowed = "pdpp_fixture_allowed";
  const denied = ["pdpp_fixture_first", "pdpp_fixture_second"] as const;
  const stream = "proof_items";
  const recordId = "proof-row";
  async function run(varyStableHeader: boolean) {
    let present = false;
    const fixture: FieldRefusalFixture = {
      stream,
      recordId,
      grantedField: allowed,
      deniedFields: denied,
      frozenFields: [allowed],
      grant: { accessToken: "fixture-client", grantId: "synthetic-grant", streams: [] },
      stageSchema(value) {
        present = value;
        return Promise.resolve(present ? [allowed, denied[0]] : [allowed]);
      },
    };
    return await runWire(
      staged as NonNullable<typeof staged>,
      (url, _token, reply) => {
        if (url.pathname.endsWith(`/streams/${stream}`)) {
          const declared = present ? [allowed, denied[0]] : [allowed];
          return reply(200, {
            object: "stream_metadata",
            name: stream,
            schema: { properties: Object.fromEntries(declared.map((name) => [name, { type: "string" }])) },
          });
        }
        if (url.searchParams.get("fields") === allowed) {
          return reply(200, {
            object: "list",
            data: [
              {
                object: "record",
                id: recordId,
                stream,
                instance_id: "fixture-instance",
                data: { [allowed]: "Allowed" },
              },
            ],
          });
        }
        assert.equal(url.searchParams.get("fields"), [allowed, ...denied].join(","));
        const step = present ? "second" : "first";
        return reply(
          403,
          {
            request_id: step,
            error: {
              code: "field_not_granted",
              param: "fields",
              message: `Outside the grant: ${denied.join(", ")}.`,
              request_id: step,
            },
          },
          {
            "request-id": step,
            "x-envoy-upstream-service-time": present ? "2" : "1",
            "x-fixture-protocol-header": varyStableHeader ? step : "same",
          }
        );
      },
      { fieldRefusalFixture: () => Promise.resolve(fixture) }
    );
  }
  assert.equal((await run(false)).outcome, "pass");
  assert.equal((await run(true)).outcome, "fail");
});

test("freshness accepts an RFC 3339 zero offset with an unknown local zone, but not a nonzero offset or subsecond boundary", async () => {
  const timestamp = (tail: string): Edit => ({
    edit: ({ url }, answer) => {
      if (answer.status !== 200 || !primaryList(url.pathname)) {
        return answer;
      }
      const body = parsed(answer);
      if (!Array.isArray(body.freshness)) {
        return answer;
      }
      return json(answer, {
        ...body,
        freshness: body.freshness.map((row) => ({
          ...row,
          last_success_at:
            typeof row.last_success_at === "string"
              ? row.last_success_at.replace(UTC_SUFFIX, tail)
              : row.last_success_at,
        })),
      });
    },
  });
  assert.equal(await outcome("8.L2195a", timestamp(".0000-00:00")), "pass");
  assert.equal(await outcome("8.L2195a", timestamp("+01:00")), "fail");
  assert.equal(await outcome("8.L2195a", timestamp(".0001Z")), "fail");
});

test("sync sorts the record-key tuples by Unicode code point, not UTF-16", async () => {
  function ordered(reverse: boolean): Edit {
    return {
      edit: ({ url }, answer) => {
        if (
          !primaryList(url.pathname) ||
          url.searchParams.get("changes_since") !== "beginning" ||
          answer.status !== 200
        ) {
          return answer;
        }
        const body = parsed(answer);
        const [one, two] = rowsOf(body);
        assert.ok(one && two);
        // The two values sort differently by scalar value and UTF-16. The order
        // is part of the stand-in reply; no live source or opaque value is used.
        const data = [
          { ...one, id: "row-\u{10000}" },
          { ...two, id: "row-\uE000" },
        ];
        return json(answer, { ...body, data: reverse ? data.reverse() : data });
      },
    };
  }
  assert.equal(await outcome("RS-21b", ordered(false)), "pass");
  assert.equal(await outcome("RS-21b", ordered(true)), "fail");
});

test("a nondecision cannot establish either a good or a bad owner self-export", async () => {
  assert.equal(
    legacyOutcomeName(
      await outcome("RS-13", {
        edit: ({ url }, answer) =>
          primaryList(url.pathname) && answer.status === 200 ? { ...answer, status: 500 } : answer,
      })
    ),
    "not-verified"
  );
});

test("RS-33a orders same-key rows by the served instance handle and its unambiguous direction", async () => {
  async function run(reverseDefault: boolean) {
    let result = "missing";
    const handles = new Map<string, string>();
    await behind(
      (peer) => {
        const { first, second } = peer.fixture.cast.instances;
        handles.set(first, "served-z");
        handles.set(second, "served-a");
        return {
          edit: ({ url }, answer) => {
            if (!primaryList(url.pathname) || answer.status !== 200) {
              return answer;
            }
            const body = parsed(answer);
            const existing = rowsOf(body);
            if (existing.some((row) => Object.hasOwn(row.data as object, "created_at"))) {
              return answer;
            }
            const asc = url.searchParams.get("order") === "asc";
            const data = existing
              .map((row) => ({
                ...row,
                instance_id: handles.get(String(row.instance_id)) ?? row.instance_id,
                id: String(row.id),
              }))
              .sort(
                (a, b) =>
                  (asc ? 1 : -1) *
                  (String(a.instance_id).localeCompare(String(b.instance_id)) || a.id.localeCompare(b.id))
              );
            return json(answer, {
              ...body,
              data: reverseDefault && url.searchParams.get("order") === null ? data.reverse() : data,
            });
          },
        };
      },
      async (family) => {
        const scoped = {
          ...family,
          async grant(streams: Parameters<ResourcesFamily["grant"]>[0]) {
            const issued = await family.grant(streams);
            return streams.some(({ fields }) => fields.includes("created_at"))
              ? issued
              : { ...issued, handles: Object.fromEntries(handles) };
          },
        };
        result = (await familyRecord("RS-33a", scoped)).outcome;
      }
    );
    return result;
  }
  assert.equal(await run(false), "pass");
  assert.equal(await run(true), "fail");
});

test("single-AS-lookup evidence names the actually observed client list and detail; duplicate lookup still fails", async () => {
  const family = await startResourceStandIn();
  try {
    const observed = await familyRecord("8.L2006c", family);
    assert.equal(observed.outcome, "pass");
    assert.match(JSON.stringify(observed.outcome === "pass" ? observed.testedOn : undefined), LIST_AND_DETAIL);
    family.fault("8.L2006c");
    assert.equal((await familyRecord("8.L2006c", family)).outcome, "fail");
  } finally {
    await family.close();
  }
});

test("one-lookup evidence remains a named list-only sample when synthetic detail is unavailable", async () => {
  await behind(
    {
      edit: ({ url }, answer) =>
        !primaryList(url.pathname) && url.pathname.includes("/records/") && answer.status === 200
          ? { ...answer, status: 503 }
          : answer,
    },
    async (family) => {
      const sample = await familyRecord("8.L2006c", family);
      assert.equal(sample.outcome, "pass");
      assert.ok(
        JSON.stringify(sample.outcome === "pass" ? sample.testedOn : undefined).includes("no qualifying record detail")
      );
    }
  );
});

const WIRE_STREAM = "fixture-items";
const WIRE_INSTANCE = "fixture-instance";
const operatorProbe = (prefix: string) => {
  const probe = [...RECORD_OPERATOR_CASES, ...RECORD_CONTINUATION_CASES].find(({ caseId }) =>
    caseId.startsWith(`${prefix}/`)
  );
  assert.ok(probe, prefix);
  return probe;
};

async function operatorVerdict(prefix: string, fault: "clean" | "unavailable" | "contradiction") {
  let stored: FixtureRecordWrite | undefined;
  let sawInvalid = false;
  let removed = false;
  let serial = 0;
  let lost = "";
  const fixture: RecordOperatorFixture = {
    instanceId: WIRE_INSTANCE,
    ownerToken: "fixture-owner",
    stream: WIRE_STREAM,
    removeHistory(checkpoint) {
      lost = checkpoint;
      return Promise.resolve(true);
    },
    write(value) {
      if (value.op === "delete") {
        removed = true;
        return Promise.resolve("accepted");
      }
      const validKey = typeof value.key === "string" && value.key.length > 0 && value.data.id === value.key;
      const validLabel = typeof value.data.label === "string";
      const fields = Object.values((value.data.metadata ?? {}) as object);
      const validMetadata = fields.every((member) => typeof member === "string" || typeof member === "number");
      if (!(validKey && validLabel && validMetadata)) {
        sawInvalid = true;
        return Promise.resolve(fault === "contradiction" ? "accepted" : "rejected");
      }
      stored = value;
      return Promise.resolve("accepted");
    },
  };
  const row = () => ({
    object: "record",
    id: stored?.key,
    instance_id: WIRE_INSTANCE,
    stream: WIRE_STREAM,
    data: stored?.data,
    emitted_at: stored?.emitted_at,
  });
  const result = await runWire(
    operatorProbe(prefix),
    (url, _token, reply) => {
      if (!url.pathname.endsWith("/records")) {
        if (sawInvalid && fault === "unavailable") {
          reply(500, { error: { code: "api_error" } });
          return;
        }
        return url.pathname.split("/").at(-1) === stored?.key ? row() : undefined;
      }
      const checkpoint = url.searchParams.get("changes_since");
      if (lost && checkpoint === lost && fault !== "contradiction") {
        reply(fault === "unavailable" ? 503 : 410, {
          error: { code: fault === "unavailable" ? "temporarily_unavailable" : "cursor_expired" },
        });
        return;
      }
      serial += 1;
      const data: Record<string, unknown>[] = [];
      if (stored && (!sawInvalid || prefix === "4.6-6") && !lost) {
        data.push(
          removed && checkpoint !== "beginning"
            ? { object: "record", id: stored.key, instance_id: WIRE_INSTANCE, deleted: true }
            : row()
        );
      }
      return { data, object: "list", has_more: false, next_changes_since: `fixture-checkpoint-${serial}` };
    },
    { recordOperatorFixture: () => Promise.resolve(fixture) }
  );
  return result.outcome;
}

for (const prefix of ["4.6-6", "4.6-12", "4.4-7"]) {
  test(`${prefix}: unavailable readback stays not verified without erasing a decided violation`, async () => {
    assert.equal(await operatorVerdict(prefix, "clean"), "pass");
    assert.equal(legacyOutcomeName(await operatorVerdict(prefix, "unavailable")), "not-verified");
    assert.equal(await operatorVerdict(prefix, "contradiction"), "fail");
  });
}

test("freshness timing is not decided when the observed HTTP clock and receiver straddle a boundary", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-01T10:59:58Z") });
  const at = (date: string, lastTime: string): Edit => ({
    edit: ({ url }, answer) => {
      if (answer.status !== 200 || !primaryList(url.pathname)) {
        return answer;
      }
      const body = parsed(answer);
      return Array.isArray(body.freshness)
        ? {
            ...json(answer, {
              ...body,
              freshness: body.freshness.map((row) => ({ ...row, last_success_at: lastTime })),
            }),
            headers: { ...answer.headers, date },
          }
        : answer;
    },
  });
  assert.equal(
    legacyOutcomeName(await outcome("8.10-6", at("Tue, 01 Dec 2026 11:00:00 GMT", "2026-12-01T10:00:00Z"))),
    "not-verified"
  );
  assert.equal(await outcome("8.10-6", at("Tue, 01 Dec 2026 10:59:57 GMT", "2026-12-01T10:00:00Z")), "fail");
  assert.equal(await outcome("8.10-6", at("Tue, 01 Dec 2026 10:59:57 GMT", "2026-12-01T09:00:00Z")), "pass");
});

const PRIVATE_MARKER = "independent-synthetic-subject";
const CAPTURE_REQUEST = {
  method: "GET",
  url: "https://fixture.invalid/v1/streams/items/records",
  headerNames: ["pdpp-version"],
};

function capturedSet() {
  const record = {
    id: "sample-row",
    instance: "client-instance",
    data: { id: "sample-row", title: "Selected", note: "Other" },
  };
  const grant = {
    version: "0.1.0",
    grant_id: "demo-grant",
    issued_at: "2026-01-01T00:00:00Z",
    subject: { id: "client-subject" },
    client: { client_id: "fixture-client" },
    purpose_code: "https://pdpp.dev/purpose/personalization",
    source: { id: "https://fixture.invalid/items", kind: "connector" },
    source_declaration: { version: "revision" },
    access_mode: "continuous",
    streams: [
      { name: "items", fields: ["id", "title", "note"], required_fields: ["id"], instance_ids: [record.instance] },
    ],
  };
  const row = {
    object: "record",
    id: record.id,
    instance_id: record.instance,
    data: { id: record.id, title: record.data.title },
  };
  const introspection = {
    status: 200,
    body: {
      active: true,
      pdpp_token_kind: "client",
      subject_id: PRIVATE_MARKER,
      authorization_details: [{ type: "https://pdpp.dev/data-access", grant }],
      pdpp_instance_bindings: [
        { source_id: grant.source.id, instance_id: record.instance, rs_instance: "local-instance" },
      ],
    },
    request: { ...CAPTURE_REQUEST, method: "POST", url: "https://fixture.invalid/introspect" },
  };
  const control = {
    contract: "0.1",
    selection: { stream: "items", fields: ["title"] },
    introspection,
    result: { status: 200, body: { object: "list", data: [row], has_more: false }, request: CAPTURE_REQUEST },
  };
  return {
    record,
    row,
    control,
    frozen: {
      record,
      internalSubject: PRIVATE_MARKER,
      control,
      currentRequiredFields: ["id", "note"],
      afterDeclarationChange: control,
    },
  };
}

async function capturedVerdict(slug: string, evidence: FrozenReadEvidence) {
  const testCase = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) => caseId.endsWith(slug));
  assert.ok(testCase, slug);
  const target = new SelfTestAdapter();
  const adapter = Object.assign(target, {
    capabilities: { ...target.capabilities, separatedDeployment: true },
    separatedIntrospectionFixture: () => Promise.resolve({ frozenRead: evidence }),
  });
  return await runCase(testCase, makeContext(adapter, []));
}

test("7.4-6 judges already captured client detail, continuation and permitted header values without publishing the synthetic identity", async () => {
  const { frozen, row } = capturedSet();
  const slug = "/separated-client-records-omit-internal-subject";
  async function observed(sample: CapturedClientResult) {
    const supplied = { ...frozen, clientResults: [sample] };
    const verdict = await capturedVerdict(slug, supplied);
    assert.ok(!JSON.stringify(verdict).includes(PRIVATE_MARKER));
    return verdict.outcome;
  }
  assert.equal(
    await observed({
      surface: "record detail",
      result: { status: 200, body: row, request: CAPTURE_REQUEST },
    }),
    "pass"
  );
  assert.equal(
    await observed({
      surface: "record detail",
      result: { status: 200, body: { ...row, fixture_subject: PRIVATE_MARKER }, request: CAPTURE_REQUEST },
    }),
    "fail"
  );
  assert.equal(
    await observed({
      surface: "page continuation",
      result: {
        status: 200,
        body: { data: [row], next_cursor: `readable:${PRIVATE_MARKER}` },
        request: CAPTURE_REQUEST,
      },
    }),
    "fail"
  );
  assert.equal(
    await observed({
      surface: "record detail",
      result: {
        status: 200,
        body: row,
        request: CAPTURE_REQUEST,
        headers: [["Link", `<https://fixture.invalid/${PRIVATE_MARKER}>; rel="alternate"`]],
      },
    }),
    "fail"
  );
});

test("8.3-16 reports the exact sparse-list sample and does not grade an unavailable post-change record read", async () => {
  const { frozen, control } = capturedSet();
  const slug = "/separated-sparse-read-follows-frozen-introspected-floor";
  const sampled = await capturedVerdict(slug, frozen);
  assert.equal(sampled.outcome, "pass", sampled.detail ?? "");
  assert.match(sampled.assertion, FLOOR_SAMPLE);
  assert.equal(recordedExample(sampled)?.exchanges.length, 4);
  const unavailable = await capturedVerdict(slug, {
    ...frozen,
    afterDeclarationChange: { ...control, result: { status: 503, body: {}, request: CAPTURE_REQUEST } },
  });
  assert.equal(legacyOutcomeName(unavailable.outcome), "not-verified", unavailable.detail ?? "");
});
