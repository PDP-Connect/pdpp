// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { performControl } from "../controls/perform.ts";
import type { FieldRefusalFixture } from "../harness/adapter.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { object, rows } from "./record-wire.ts";

const FIXTURE_FIELD = /^pdpp_fixture_[a-z0-9_]+$/u;
const MESSAGE_WORD = /[\p{L}\p{N}_-]+/gu;
// HTTP transport framing and explicitly known intermediary telemetry are not
// the resource server's refusal. Do not blanket-exempt extensions or their values.
const VOLATILE_REPLY_HEADERS = new Set([
  "connection",
  "content-length",
  "date",
  "keep-alive",
  "proxy-connection",
  "request-id",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "via",
  // Per-request correlation and trace ids are the Request-Id of Core 2611 under other names (traceparent: W3C trace
  // context; cf-ray and x-amzn-trace-id: edge request ids). Other extension headers are still compared.
  "cf-ray",
  "traceparent",
  "tracestate",
  "x-amzn-trace-id",
  "x-correlation-id",
  "x-envoy-upstream-service-time",
  "x-request-id",
]);

export function refusalHeaders(response: PdppResponse): Record<string, string> {
  return Object.fromEntries([...response.headers.entries()].filter(([name]) => !VOLATILE_REPLY_HEADERS.has(name)));
}

const PAYLOAD_MEMBERS = new Set(["data", "records", "record", "items", "results", "evidence"]);
const PREREQUISITES = ["syntax", "active-grant", "stream-authorized"] as const;

function isFixtureReady(fixture: FieldRefusalFixture | null | undefined): fixture is FieldRefusalFixture {
  if (!fixture) {
    return false;
  }
  const { grantedField, deniedFields, frozenFields } = fixture;
  const names = [grantedField, ...deniedFields];
  return (
    new Set(names).size === names.length &&
    names.every((name) => FIXTURE_FIELD.test(name)) &&
    frozenFields.includes(grantedField) &&
    deniedFields.every((name) => !frozenFields.includes(name))
  );
}

function carriesPayload(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(carriesPayload);
  }
  const members = object(value);
  return (
    members !== undefined &&
    Object.entries(members).some(([name, member]) => PAYLOAD_MEMBERS.has(name) || carriesPayload(member))
  );
}

/** The ungranted fixture data a refusal must not carry outside its error message. */
function deniedDataOutsideMessage(
  body: Readonly<Record<string, unknown>>,
  fixture: FieldRefusalFixture
): string | undefined {
  const { error, ...rest } = body;
  const { message: _message, ...otherError } = object(error) ?? {};
  const denied = new Set<string>(fixture.deniedFields);
  const search = (value: unknown): string | undefined => {
    if (typeof value === "string") {
      return [...denied, fixture.recordId].find((needle) => value.includes(needle));
    }
    if (Array.isArray(value)) {
      return value.map(search).find((hit) => hit !== undefined);
    }
    for (const [name, member] of Object.entries(object(value) ?? {})) {
      const found = denied.has(name) ? name : search(member);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  const found = search({ ...rest, error: otherError });
  return found === undefined ? undefined : `"${found}"`;
}

function denialFault(response: PdppResponse, fixture: FieldRefusalFixture): string | undefined {
  const error = errorBody(response);
  if (response.status !== 403 || error?.code !== "field_not_granted" || error.param !== "fields") {
    return "Expected HTTP 403 field_not_granted identifying the fields parameter.";
  }
  const body = object(response.json);
  if (!body || carriesPayload(body) || JSON.stringify(body).includes(fixture.recordId)) {
    return "The whole read must be refused without a record or list payload.";
  }
  const leaked = deniedDataOutsideMessage(body, fixture);
  if (leaked) {
    return `The refusal carried ${leaked} outside error.message, so the whole read was not refused without data.`;
  }
  const names = new Set(
    (typeof error.message === "string" ? (error.message.match(MESSAGE_WORD) ?? []) : []).filter((name) =>
      FIXTURE_FIELD.test(name)
    )
  );
  if (names.size !== fixture.deniedFields.length || !fixture.deniedFields.every((name) => names.has(name))) {
    return "The error message did not name exactly the ungranted fixture fields.";
  }
  return undefined;
}

/** The value with every object's members in key order, so two bodies compare by content, not by emission order. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  const members = object(value);
  return members
    ? Object.fromEntries(
        Object.entries(members)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([name, member]) => [name, canonical(member)])
      )
    : value;
}

function compareDenials(response: PdppResponse): string {
  const body = object(response.json) ?? {};
  const { request_id: _responseId, error, ...otherBody } = body;
  const { request_id: _errorId, ...otherError } = object(error) ?? {};
  return JSON.stringify([
    response.status,
    canonical(refusalHeaders(response)),
    canonical({ ...otherBody, error: otherError }),
  ]);
}

type CurrentSchema =
  | { readonly fields: ReadonlySet<string>; readonly evidence: Evidence }
  | { readonly verdict: (earlier: readonly Evidence[]) => CaseVerdict };

/**
 * The property names the product serves as the stream's current schema (Core 2100: the owner-token metadata document
 * carries the full current schema). Read in this run from the product's own metadata route.
 */
async function readCurrentSchema(
  { adapter, path }: CaseContext,
  fixture: FieldRefusalFixture
): Promise<CurrentSchema> {
  const stream = fixture.stream;
  const token = await arrange("read the owner token", () =>
    fixture.ownerToken ? fixture.ownerToken() : adapter.ownerToken()
  );
  if (!token) {
    return {
      verdict: (earlier) =>
        notRun(
          reason.control("identities", "Requires an owner token to read the product's current stream metadata."),
          earlier
        ),
    };
  }
  const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream)}`), {
    token,
    query: { ...adapter.ownerReadParams },
  });
  if (isNonDecision(response.status)) {
    return {
      verdict: (earlier) =>
        inconclusive(`The stream metadata read answered ${response.status}, which does not show the current schema.`, [
          ...earlier,
          response.evidence,
        ]),
    };
  }
  const body = object(response.json);
  const properties = object(object(body?.schema)?.properties);
  if (response.status !== 200 || body?.object !== "stream_metadata" || !properties) {
    return {
      verdict: (earlier) =>
        notRun(
          reason.fixture(
            "owner-stream-metadata",
            "The product's owner stream metadata did not carry a current schema to confirm the declaration change."
          ),
          [...earlier, response.evidence]
        ),
    };
  }
  return { fields: new Set(Object.keys(properties)), evidence: response.evidence };
}

async function prepare({ adapter, path }: CaseContext) {
  const fixture = await adapter.fieldRefusalFixture?.();
  if (!isFixtureReady(fixture)) {
    return {
      verdict: notRun(
        reason.control(
          "seed",
          "Requires fieldRefusalFixture with a frozen same-client grant and three distinct generated pdpp_fixture_ field names."
        )
      ),
    };
  }
  const endpoint = path(`/streams/${encodeURIComponent(fixture.stream)}/records`);
  const read = (fields: string) =>
    requestCore(adapter.baseUrl, endpoint, {
      token: fixture.grant.accessToken,
      query: { fields, limit: "100" },
      redirect: "manual",
    });
  const control = await read(fixture.grantedField);
  if (
    control.status !== 200 ||
    !rows(control.json)?.some(
      (row) => row.id === fixture.recordId && Object.hasOwn(object(row.data) ?? {}, fixture.grantedField)
    )
  ) {
    return {
      verdict: fail("The same client's granted-only sparse read did not return the seeded record and field.", [
        control.evidence,
      ]),
    };
  }
  return { fixture, control, deny: () => read([fixture.grantedField, ...fixture.deniedFields].join(",")) };
}

const EXCHANGE_ORDER_NOTE =
  "Lookup order shown by exchanges: a read that needs the record or the declaration answers not-found, and the same read with an outside field still answers the field refusal.";

/**
 * Show from exchanges alone that the field refusal comes before the record-data and source-schema lookups (Core RS
 * item 32). Each lookup is given a state in which it would change the answer, and a control read proves it does:
 *  - record data: a detail read of a record the store does not hold answers 404 `not_found`; the same read with an
 *    outside field must still answer the field refusal.
 *  - source schema: after the fixture stream's declaration is withdrawn through the ordinary declaration route, a
 *    granted-only read answers an error; the same read with an outside field must still answer the same refusal as
 *    before the withdrawal.
 * A state whose control read shows no effect proves nothing, so the case is Not run for it, never a pass.
 */
async function orderByExchanges(
  { adapter, path }: CaseContext,
  prepared: Exclude<Awaited<ReturnType<typeof prepare>>, { verdict: CaseVerdict }>,
  baseline: PdppResponse,
  earlier: readonly Evidence[]
): Promise<CaseVerdict> {
  const { fixture, deny } = prepared;
  const withdraw = fixture.withdrawStream;
  if (!withdraw) {
    return notRun(reason.control("fieldRefusalFixture.withdrawStream", "A declaration withdrawal control."), earlier);
  }
  const evidence = [...earlier];
  const token = fixture.grant.accessToken;
  const streamPath = path(`/streams/${encodeURIComponent(fixture.stream)}/records`);
  const detail = (id: string, fields: readonly string[]) =>
    requestCore(adapter.baseUrl, `${streamPath}/${encodeURIComponent(id)}`, {
      token,
      query: { fields: fields.join(",") },
      redirect: "manual",
    });
  const isNotFound = (response: PdppResponse) => response.status === 404 && errorBody(response)?.code === "not_found";

  // Record data: the record does not exist, so a lookup that ran first would answer not-found.
  const absentId = `pdpp_fixture_absent_${crypto.randomUUID()}`;
  const lookedUp = await detail(absentId, [fixture.grantedField]);
  evidence.push(lookedUp.evidence);
  if (isNonDecision(lookedUp.status)) {
    return inconclusive(`The absent-record control read answered ${lookedUp.status}, which decides nothing.`, evidence);
  }
  if (!isNotFound(lookedUp)) {
    return notRun(
      reason.fixture(
        "absent-record-lookup-control",
        "A granted-only detail read of a record the store does not hold did not answer 404 not_found, so the record lookup has no visible effect to order against."
      ),
      evidence
    );
  }
  const refusedAbsent = await detail(absentId, [fixture.grantedField, ...fixture.deniedFields]);
  evidence.push(refusedAbsent.evidence);
  const absentFault = denialFault(refusedAbsent, fixture);
  if (absentFault) {
    return fail(`With the record absent: ${absentFault}`, evidence);
  }

  // Source schema: the stream is no longer declared, so a lookup that ran first would answer not-found.
  const withdrawn = await arrange("withdraw the fixture stream declaration", () => withdraw(true));
  try {
    if (!withdrawn || withdrawn.includes(fixture.stream)) {
      return notRun(
        reason.fixture(
          "withdrawn-stream-declaration",
          "The product did not report the fixture stream as withdrawn from its retained declaration."
        ),
        evidence
      );
    }
    const unreadable = await requestCore(adapter.baseUrl, streamPath, {
      token,
      query: { fields: fixture.grantedField, limit: "100" },
      redirect: "manual",
    });
    evidence.push(unreadable.evidence);
    if (isNonDecision(unreadable.status)) {
      return inconclusive(
        `The withdrawn-declaration control read answered ${unreadable.status}, which decides nothing.`,
        evidence
      );
    }
    if (unreadable.status < 400 || errorBody(unreadable)?.code === "field_not_granted") {
      return notRun(
        reason.fixture(
          "withdrawn-declaration-lookup-control",
          "A granted-only read after the declaration was withdrawn still succeeded, so the declaration lookup has no visible effect to order against."
        ),
        evidence
      );
    }
    const refused = await deny();
    evidence.push(refused.evidence);
    const fault = denialFault(refused, fixture);
    if (fault) {
      return fail(`With the stream's declaration withdrawn: ${fault}`, evidence);
    }
    if (compareDenials(baseline) !== compareDenials(refused)) {
      return fail(
        "The denial status, headers or body changed when the stream's declaration was withdrawn, so the declaration was consulted before the refusal.",
        evidence
      );
    }
  } finally {
    await withdraw(false).catch(() => undefined);
  }
  return { ...pass(evidence), observation: { kind: "protocol-visible", provenanceNote: EXCHANGE_ORDER_NOTE } };
}

export const FIELD_REFUSAL_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-31/mixed-fieldset-refuses-the-whole-read",
    requirementId: "RS-31",
    assertion: "Mixed granted and ungranted fixture fields produce a whole-read 403 naming only the ungranted fields.",
    async run(context) {
      const prepared = await prepare(context);
      if ("verdict" in prepared) {
        return prepared.verdict;
      }
      const response = await prepared.deny();
      const fault = denialFault(response, prepared.fixture);
      const evidence = [prepared.control.evidence, response.evidence];
      return fault ? fail(fault, evidence) : pass(evidence);
    },
  },
  {
    caseId: "RS-32/staged-current-schema-does-not-affect-denial",
    requirementId: "RS-32",
    assertion:
      "The same Core request and grant produce the same field denial before and after changing only a denied field's declaration.",
    async run(context) {
      const prepared = await prepare(context);
      if ("verdict" in prepared) {
        return prepared.verdict;
      }
      const { fixture, control, deny } = prepared;
      const { adapter } = context;
      const [changed] = fixture.deniedFields;
      // The declaration change is arranged through the ordinary `declare` revise control. What the product now serves
      // as its current schema is read from its own stream metadata, never from what the arranging step reports.
      const stage = (present: boolean) =>
        performControl(
          "declare",
          {
            action: "revise",
            source: fixture.stream,
            revision: present ? "denied-field-declared" : "denied-field-undeclared",
            declaration: { stream: fixture.stream, field: changed, declared: present },
          },
          {
            adapter,
            declared: adapter.controls,
            bindings: {
              declare: {
                kind: "binding",
                run: async ({ source, revision }) => {
                  await fixture.stageSchema(present);
                  return { source, ...(revision === undefined ? {} : { revision }) };
                },
              },
            },
          }
        );
      const staged = await stage(false);
      if (staged.outcome !== "observed") {
        return staged.outcome === "not-run"
          ? notRun(staged.reason, [control.evidence])
          : notRun(reason.control("declare", staged.instructions), [control.evidence]);
      }
      const absent = await readCurrentSchema(context, fixture);
      const first = await deny();
      // A bad refusal already observed fails before a missing confirmation can limit the verdict.
      const firstFault = denialFault(first, fixture);
      if (firstFault) {
        return fail(firstFault, [control.evidence, first.evidence]);
      }
      if ("verdict" in absent) {
        return absent.verdict([control.evidence, first.evidence]);
      }
      // Only the changed field's declaration moves; any other denied field may stay declared in both states.
      if (absent.fields.has(changed)) {
        return notRun(
          reason.fixture(
            "declared-fixture-field-absence",
            "The product's current stream metadata still declares a fixture field after the staging step."
          ),
          [control.evidence, first.evidence, absent.evidence]
        );
      }
      const restaged = await stage(true);
      if (restaged.outcome !== "observed") {
        return restaged.outcome === "not-run"
          ? notRun(restaged.reason, [control.evidence, first.evidence])
          : notRun(reason.control("declare", restaged.instructions), [control.evidence, first.evidence]);
      }
      const present = await readCurrentSchema(context, fixture);
      const second = await deny();
      const evidence = [control.evidence, first.evidence, absent.evidence, second.evidence];
      const fault = denialFault(second, fixture);
      if (fault) {
        return fail(fault, evidence);
      }
      if ("verdict" in present) {
        return present.verdict(evidence);
      }
      evidence.push(present.evidence);
      if (
        present.fields.size !== absent.fields.size + 1 ||
        !present.fields.has(changed) ||
        ![...absent.fields].every((field) => present.fields.has(field))
      ) {
        return notRun(
          reason.fixture(
            "independently-observed-fixture-field-addition",
            "The product's current stream metadata did not show an isolated addition of the chosen fixture field."
          ),
          evidence
        );
      }
      return compareDenials(first) === compareDenials(second)
        ? pass(evidence)
        : fail("The denial status, headers or body changed when only the current schema changed.", evidence);
    },
  },
  {
    caseId: "RS-32/field-denial-precedes-source-schema-and-record-reads",
    requirementId: "RS-32",
    assertion:
      "A correlated refusal trace checks syntax, grant and stream before fields, with no schema or record lookup.",
    observation: { kind: "adapter-observed" },
    async run(context) {
      const prepared = await prepare(context);
      if ("verdict" in prepared) {
        return prepared.verdict;
      }
      const { fixture, control, deny } = prepared;
      const response = await deny();
      const evidence = [control.evidence, response.evidence];
      const fault = denialFault(response, fixture);
      if (fault) {
        return fail(fault, evidence);
      }
      const { readTrace } = fixture;
      if (!readTrace) {
        return fixture.withdrawStream
          ? await orderByExchanges(context, prepared, response, evidence)
          : notRun(
              reason.control(
                "fieldRefusalFixture.readTrace",
                "Requires independently instrumented schema and record-data boundaries on the fixture deployment, or fieldRefusalFixture.withdrawStream to show the order from exchanges."
              ),
              evidence
            );
      }
      const controlId = control.headers.get("request-id");
      const denialId = response.headers.get("request-id");
      if (!(controlId && denialId) || controlId === denialId) {
        return notRun(
          reason.fixture(
            "distinct-correlated-field-read-traces",
            "The two requests did not produce distinct trace correlations."
          ),
          evidence
        );
      }
      const positiveTrace = await arrange("read the granted-only lookup trace", () => readTrace(controlId));
      const denialTrace = await arrange("read the correlated denial trace", () => readTrace(denialId));
      // A trace that shows a forbidden lookup is evidence on its own; only a clean trace needs the control that
      // shows the instrument can see a lookup at all.
      if (denialTrace?.some((step) => step === "source-schema" || step === "record-data")) {
        return fail(`The field denial performed a forbidden lookup: ${denialTrace.join(", ")}.`, evidence);
      }
      // A field comparison observed before an observed prerequisite is likewise a witnessed inversion.
      const firstCompare = denialTrace?.indexOf("field-comparison") ?? -1;
      if (denialTrace && firstCompare >= 0 && PREREQUISITES.some((step) => denialTrace.indexOf(step) > firstCompare)) {
        return fail(
          `The refusal trace placed a field comparison before a required check: ${denialTrace.join(", ")}.`,
          evidence
        );
      }
      if (!(positiveTrace?.includes("record-data") && denialTrace)) {
        return notRun(
          reason.fixture(
            "granted-read-and-refusal-lookup-traces",
            "Independent traces did not establish the control record lookup and a correlated refusal."
          ),
          evidence
        );
      }
      const compare = denialTrace.indexOf("field-comparison");
      return PREREQUISITES.every((step) => denialTrace.indexOf(step) >= 0 && denialTrace.indexOf(step) < compare)
        ? pass(evidence)
        : fail(
            `The refusal trace placed a field comparison before a required check: ${denialTrace.join(", ")}.`,
            evidence
          );
    },
  },
];
