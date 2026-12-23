// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { measuredCoLocation } from "./resource-family-introspection.ts";
import { localFrozenFloor } from "./separated-local-sepb.ts";
import { isDeepStrictEqual } from "node:util";
import type { TargetAdapter } from "../harness/adapter.ts";
import { unavailableHook } from "../harness/adapter.ts";
import { grantSchemaViolations } from "../harness/grant-schema.ts";
import type { ResourceGrant, ResourcesFamily } from "../harness/families/resources.ts";
import { capturedExchanges, evidenceOf, isNonDecision, requestCore } from "../harness/http.ts";
import { grantOf } from "./resource-family-kit.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type {
  FrozenReadEvidence,
  IntrospectedIssuance,
  IntrospectedRead,
  IntrospectionExchange,
  IntrospectionFault,
  SeparatedIntrospectionFixture,
  TimeReadEvidence,
} from "../harness/separated-introspection.ts";
import { INTROSPECTION_TIME_VECTORS } from "../harness/separated-introspection.ts";
import { cannotDecideFromWire } from "../harness/verdict-policy.ts";
import type { CaseScope, Evidence } from "../report/result.ts";
import { INPUT, isUndecidedOutcome, reason } from "../report/verdict.ts";
import { topologyDecision } from "../requirements/applicability.ts";
import type { CoreCondition } from "../requirements/catalog.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { normalizeGrant } from "./authorization-server.ts";
import { object, rows } from "./record-wire.ts";
import { localApprovedConstraints, localGrantMajor, localMalformedFloor, localTimeWindow } from "./separated-local.ts";

type Json = Record<string, unknown>;
const DATA_ACCESS = "https://pdpp.dev/data-access";
const MISSING_FIXTURE = "Requires actual ordinary AS/RS captures from separatedIntrospectionFixture.";

/**
 * The separated-deployment gate, citing the Core condition the record it decides states. A co-located target with
 * topology evidence is Not applicable under that condition; a record whose own condition differs from `cite` is not
 * excused by it.
 */
function separatedGate(adapter: Parameters<typeof topologyDecision>[1], cite?: CoreCondition): CaseVerdict | undefined {
  const decision = topologyDecision("separated-deployment", adapter, cite);
  switch (decision.outcome) {
    case "applies":
      return;
    case "not-applicable":
      if (!cite) {
        return notRun(
          reason.fixture(
            "local-equivalent-capture",
            "Skipped: the adapter has no capture of the co-located local-equivalent lookup (the RS resolving the token in process) that decides this duty. That lookup is not served over any HTTP endpoint; the verified co-located topology only rules out the separated introspection exchange, so no separated exchange or injected context is available."
          )
        );
      }
      return {
        outcome: "not-applicable",
        detail: `Core line ${decision.condition.coreLine}: ${decision.condition.condition}. Not applicable on this evidence.`,
        applicability: {
          condition: decision.condition,
          evidence: decision.evidence,
          recordEvidenceGap:
            "A correlated local-equivalent observation of this Core duty; topology only excludes the separated exchange.",
        },
      };
    default:
      return notRun(
        reason.input(
          INPUT.roleManifest,
          `${decision.reason.text} Set applicability.topology with the observed topology evidence, or expose a separatedIntrospectionFixture when the separated boundary exists.`
        )
      );
  }
}

/** The Core condition a separated-only record states, read from that record. */
const recordCondition = (id: string): CoreCondition => {
  const { trigger } = requirementRecord(id);
  if (trigger.kind !== "core-condition") {
    throw new Error(`${id} has no Core condition.`);
  }
  return { coreLine: trigger.coreLine, condition: trigger.condition };
};

/** The Core condition 8.3-10 states for the separated RS: a co-located deployment's evidence shows it false. */
const separatedFloorCondition = (): CoreCondition => recordCondition("8.3-10");

/**
 * Core 2013-2015 (8.3-5, 8.3-6): handles are unique across sources, and a bindings answer never lists one instance under two
 * sources. The owner's connections in two sources are read through each source's own owner token (owner tokens are issued
 * per source); the two answers are the product's own, and the union of their bindings is what is judged.
 */
function ownerAcrossSources(first: IntrospectionExchange, second: IntrospectionExchange, subject: string): CaseVerdict {
  const exchanges = capturedExchanges(first, second);
  if (isNonDecision(second.status)) {
    return inconclusive("The second source's owner introspection did not return a decision.", exchanges);
  }
  const context = object(second.body);
  const wrong = [
    ["it was not an active 200", second.status === 200 && context?.active === true],
    ["it did not name an owner token", context?.pdpp_token_kind === "owner"],
    ["its subject_id was not the first source's", context?.subject_id === subject],
    ["it carried a grant_id", context?.grant_id === undefined],
    ["it carried no pdpp_instance_bindings list", Array.isArray(context?.pdpp_instance_bindings)],
  ].flatMap(([what, held]) => (held ? [] : [what as string]));
  if (wrong.length > 0) {
    return fail(`The second source's owner context was not a grantless owner context for the same subject: ${wrong.join("; ")}.`, exchanges);
  }
  const listed: Json[] = [first, second].flatMap(({ body }) => {
    const bindings = object(body)?.pdpp_instance_bindings;
    return Array.isArray(bindings) ? bindings.map(object).filter((entry): entry is Json => entry !== undefined) : [];
  });
  const sources = new Set(listed.map(({ source_id }) => source_id));
  if (sources.size < 2) {
    return notRun(
      reason.fixture(
        "multi-source-owner-token",
        `Requires an ordinary owner token with independently observed connections in two sources (the two owner contexts listed ${listed.length} binding(s) under ${sources.size} source(s)).`
      ),
      exchanges
    );
  }
  const entries = new Map<unknown, Set<unknown>>();
  const stored = new Map<unknown, Set<unknown>>();
  for (const { instance_id, source_id, rs_instance } of listed) {
    entries.set(instance_id, (entries.get(instance_id) ?? new Set()).add(source_id));
    stored.set(rs_instance, (stored.get(rs_instance) ?? new Set()).add(`${String(source_id)}/${String(instance_id)}`));
  }
  const unique = [...entries.values()].every((owners) => owners.size === 1) && [...stored.values()].every((owners) => owners.size === 1);
  return unique
    ? pass(exchanges)
    : fail("An instance handle or stored instance appeared under more than one source in the owner's contexts.", exchanges);
}

/**
 * Whether a case with a local-equivalent route should take it. A separated-introspection fixture alone does not show
 * a second server: a co-located kit can capture one on its single server. So the fixture is set aside here, and the
 * route depends on valid co-location evidence with no separated-deployment flag. Every other caller of
 * topologyDecision keeps treating the fixture as observable separation.
 */
function declaresColocation(adapter: TargetAdapter, cite: CoreCondition | undefined): boolean {
  const target = {
    capabilities: adapter.capabilities,
    ...(adapter.applicability ? { applicability: adapter.applicability } : {}),
  };
  return topologyDecision("separated-deployment", target, cite).outcome === "not-applicable";
}

/**
 * A co-located resource server shown by measurement rather than by a manifest: the target runs this case on a server whose
 * outbound connections were traced, and while it decided client reads it opened none, so it asked no authorization server
 * (resource-family-introspection.ts, measuredCoLocation). Nothing is taken from the target's word.
 */
async function measuredLocalRoute(adapter: TargetAdapter): Promise<boolean> {
  const family = adapter.families?.resources;
  if (!family || family.openSeparatedResources || family.resourceTopology === "separated") {
    return false;
  }
  return family.introspection?.localEquivalent === true && (await measuredCoLocation(family)) !== undefined;
}

export function separatedCase(
  scope: CaseScope,
  slug: string,
  assertion: string,
  check: (fixture: SeparatedIntrospectionFixture) => CaseVerdict,
  cite?: CoreCondition,
  /**
   * The duty is unconditional in Core, and a co-located deployment resolves the token context through a local
   * equivalent (Core 1957, 2006). A target that verifiably declares co-location is judged here, on its own answers.
   * A separated or undeclared target never takes this route: its gate and fixture are unchanged.
   */
  local?: (adapter: TargetAdapter) => Promise<CaseVerdict>
): ConformanceCase {
  const id = scope.requirementId ?? scope.clauseId;
  return {
    ...scope,
    caseId: `${id}/${slug}`,
    assertion,
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      if (local && (declaresColocation(adapter, cite) || (await measuredLocalRoute(adapter)))) {
        return local(adapter);
      }
      // A duty that Core states only for a separated deployment (it cites a condition) is Not applicable on a target
      // that declares co-location. The introspection capture the adapter also exposes is taken on the one server, so
      // it is not evidence of separation here; the same rule the local route above relies on.
      const declared = cite !== undefined && declaresColocation(adapter, cite);
      const gate = separatedGate(
        declared
          ? { capabilities: adapter.capabilities, ...(adapter.applicability ? { applicability: adapter.applicability } : {}) }
          : adapter,
        cite
      );
      if (gate) {
        return gate;
      }
      const fixture = await adapter.separatedIntrospectionFixture?.();
      return fixture
        ? check(fixture)
        : notRun(
            reason.control(
              "separatedIntrospectionFixture",
              unavailableHook(adapter, "separatedIntrospectionFixture", MISSING_FIXTURE)
            )
          );
    },
  };
}

function coreGrant(body: unknown): Json | undefined {
  const details = object(body)?.authorization_details;
  if (!Array.isArray(details) || details.length !== 1) {
    return;
  }
  const entry = object(details[0]);
  return entry?.type === DATA_ACCESS ? object(entry.grant) : undefined;
}

function sameSet(found: unknown, expected: readonly string[]): boolean {
  return (
    Array.isArray(found) &&
    found.length === expected.length &&
    new Set(found).size === found.length &&
    expected.every((member) => found.includes(member))
  );
}

function equalGrant(left: Json | undefined, right: Json | undefined): boolean {
  return (
    !!left &&
    !!right &&
    !grantSchemaViolations(left).length &&
    !grantSchemaViolations(right).length &&
    isDeepStrictEqual(normalizeGrant(left), normalizeGrant(right))
  );
}

function sortedRows(rowsToSort: readonly Json[], keys: readonly string[]) {
  return rowsToSort.map((row) => JSON.stringify(keys.map((key) => row[key]))).sort();
}

const OWNER_BINDING = ["source_id", "instance_id", "rs_instance"];
const CLIENT_BINDING = [...OWNER_BINDING, "stream"];

function bindingsMatch(actual: unknown, expected: readonly Json[], keys: readonly string[]): boolean {
  return (
    Array.isArray(actual) &&
    actual.every((row) => object(row)) &&
    isDeepStrictEqual(sortedRows(actual, keys), sortedRows(expected, keys))
  );
}

/** Which members of the bindings differ, by name only: the values are stored handles, which a report does not carry. */
function bindingDifference(actual: unknown, expected: readonly Json[], keys: readonly string[]): string {
  if (!Array.isArray(actual)) return "no list of bindings";
  if (!actual.every((row) => object(row))) return "a row is not an object";
  if (actual.length !== expected.length) return `${actual.length} rows for ${expected.length} approved`;
  const members = keys.filter((key) => !isDeepStrictEqual(sortedRows(actual, [key]), sortedRows(expected, [key])));
  return members.length > 0 ? `different ${members.join(" and ")}` : "the members are paired differently";
}

function includesPrivate(value: unknown, syntheticInternalId?: string): boolean {
  if (Array.isArray(value)) {
    return value.some((member) => includesPrivate(member, syntheticInternalId));
  }
  const node = object(value);
  return node
    ? Object.hasOwn(node, "pdpp_instance_bindings") ||
        Object.values(node).some((member) => includesPrivate(member, syntheticInternalId))
    : typeof value === "string" && exposesIdentity(value, syntheticInternalId);
}

const PUBLIC_LINK_HEADERS = new Set(["content-location", "link", "location"]);

function capturedDisclosure(evidence: FrozenReadEvidence): boolean {
  const { control, internalSubject, afterDeclarationChange, clientResults = [] } = evidence;
  const before = includesPrivate(control.result.body, internalSubject);
  const later =
    afterDeclarationChange &&
    sameFrozenContext(control, afterDeclarationChange) &&
    includesPrivate(afterDeclarationChange.result.body, internalSubject);
  return (
    before ||
    later === true ||
    clientResults.some(
      ({ result }) =>
        includesPrivate(result.body, internalSubject) ||
        // Inspect only the supplied, readable pointer against the known fixture marker. Never
        // decode an opaque cursor or credential, make a subsequent request, or report its value.
        exposesIdentity(String(object(result.body)?.next_cursor ?? ""), internalSubject) ||
        result.headers?.some(
          ([name, value]) => PUBLIC_LINK_HEADERS.has(name.toLowerCase()) && exposesIdentity(value, internalSubject)
        )
    )
  );
}

/** Check disclosed components against independently observed synthetic identities. */
function exposesIdentity(disclosed: string, internal: string | undefined): boolean {
  return (
    !!internal &&
    (disclosed === internal ||
      disclosed.split(":").includes(internal) ||
      (internal.length >= 8 && disclosed.includes(internal)))
  );
}

/** The first way an issuance capture disagrees with its independent approval, named; undefined when it agrees. */
function issuanceProblem(capture: IntrospectedIssuance): string | undefined {
  const { approved, introspection, tokenResult } = capture;
  const context = object(introspection.body);
  const delivered = coreGrant(tokenResult.body);
  const resolved = coreGrant(context);
  const pairwise = object(delivered?.subject)?.id;
  const checks: readonly (readonly [string, boolean])[] = [
    ["the introspection answer was not an active 200", introspection.status === 200 && context?.active === true],
    ["the token response was not a 200", tokenResult.status === 200],
    ["the answer did not name a client token", context?.pdpp_token_kind === "client"],
    ["the token response grant carried no client subject id", typeof pairwise === "string" && !!pairwise],
    [
      "the client subject id exposed the internal subject",
      !exposesIdentity(String(pairwise), approved.internalSubject),
    ],
    [
      "a grantor id exposed the internal subject",
      !(
        Array.isArray(delivered?.grantors) &&
        delivered.grantors.some((grantor) => {
          const id = object(grantor)?.id;
          return typeof id === "string" && exposesIdentity(id, approved.internalSubject);
        })
      ),
    ],
    [
      "an instance handle was the stored instance",
      !approved.streams.some(({ instances }) =>
        instances.some(({ alias, handle, stored }) => exposesIdentity(handle, stored) || exposesIdentity(handle, alias))
      ),
    ],
    [
      "the answer's subject_id was not the internal subject",
      context?.subject_id === (approved.internalSubject ?? pairwise),
    ],
    ["the answer's grant_id differed from the token response's", context?.grant_id === delivered?.grant_id],
    ["the answer's client_id was not the approved client", context?.client_id === approved.clientId],
    ["the token response grant named another client", object(delivered?.client)?.client_id === approved.clientId],
    ["the token response grant named another source", object(delivered?.source)?.id === approved.sourceId],
    [
      "the grant's declaration version was not the approved one",
      object(delivered?.source_declaration)?.version === approved.revision,
    ],
    ["the answer's grant differed from the token response's grant", equalGrant(delivered, resolved)],
    [
      "the token response disclosed the internal subject or RS-only bindings",
      !includesPrivate(tokenResult.body, approved.internalSubject),
    ],
  ];
  const broken = checks.find(([, holds]) => !holds);
  if (broken) {
    return broken[0];
  }
  const streams = delivered?.streams as Json[];
  const scopeMatches =
    sameSet(
      streams.map((stream) => stream.name),
      approved.streams.map((stream) => stream.name)
    ) &&
    approved.streams.every((expected) => {
      const found = streams.find(({ name }) => name === expected.name);
      return (
        sameSet(found?.required_fields, expected.requiredFields) &&
        sameSet(
          found?.instance_ids,
          expected.instances.map(({ handle }) => handle)
        )
      );
    });
  if (!scopeMatches) {
    return "the grant's streams, required fields or instance handles differed from the approval";
  }
  // Core 2002: `rs_instance` is the server's own name for the stored instance. The kit can know it by two names: the one in
  // the rows, and the one it writes to (`connectionAliases`). Either one identifies the approved instance.
  const answered = new Set(Array.isArray(context?.pdpp_instance_bindings) ? context.pdpp_instance_bindings.map((row) => object(row)?.rs_instance) : []);
  const expectedBindings = approved.streams.flatMap((stream) =>
    stream.instances.map(({ alias, handle, stored }) => ({
      source_id: approved.sourceId,
      stream: stream.name,
      instance_id: handle,
      rs_instance: alias !== undefined && answered.has(alias) ? alias : stored,
    }))
  );
  const storesByHandle = new Map<string, unknown>();
  const consistent = expectedBindings.every((binding) => {
    const previous = storesByHandle.get(binding.instance_id);
    storesByHandle.set(binding.instance_id, binding.rs_instance);
    return previous === undefined || previous === binding.rs_instance;
  });
  if (!consistent) {
    return "one handle was approved for two stored instances";
  }
  return bindingsMatch(context?.pdpp_instance_bindings, expectedBindings, CLIENT_BINDING)
    ? undefined
    : `the answer's pdpp_instance_bindings differed from the approved handle-to-stored mapping (${bindingDifference(context?.pdpp_instance_bindings, expectedBindings, CLIENT_BINDING)})`;
}

function scopeHandles(capture: IntrospectedIssuance) {
  return new Set(capture.approved.streams.flatMap(({ instances }) => instances.map(({ handle }) => handle)));
}

function storedBindings(capture: IntrospectedIssuance, includeHandle: boolean) {
  const rowsToCompare = capture.approved.streams.flatMap(({ name, instances }) =>
    instances.map(({ handle, stored }) => ({ name, stored, handle }))
  );
  return sortedRows(rowsToCompare, includeHandle ? ["name", "stored", "handle"] : ["name", "stored"]);
}

function clientSubject(capture: IntrospectedIssuance): unknown {
  return object(coreGrant(capture.tokenResult.body)?.subject)?.id;
}

/** The two exchanges one read rests on: the AS context the RS used, and the RS result the client got. */
const readExchanges = ({ introspection, result }: IntrospectedRead) => capturedExchanges(introspection, result);

function queryMatches(left: IntrospectedRead, right: IntrospectedRead): boolean {
  return left.contract === right.contract && isDeepStrictEqual(left.selection, right.selection);
}

function controlRow(evidence: FrozenReadEvidence): Json | undefined {
  const { control, record } = evidence;
  if (!(control.introspection.status === 200 && control.result.status === 200 && control.contract === "0.1")) {
    return;
  }
  const context = object(control.introspection.body);
  const grant = coreGrant(context);
  if (context?.active !== true || context.pdpp_token_kind !== "client" || grantSchemaViolations(grant).length) {
    return;
  }
  const targetStream = ((grant?.streams ?? []) as Json[]).find(({ name }) => name === control.selection.stream);
  return targetStream &&
    rows(control.result.body)?.some((row) => row.id === record.id && row.instance_id === record.instance)
    ? targetStream
    : undefined;
}

function allowedRead(read: IntrospectedRead): boolean {
  return (
    read.result.status === 200 &&
    read.introspection.status === 200 &&
    read.contract === "0.1" &&
    object(read.introspection.body)?.active === true &&
    object(read.introspection.body)?.pdpp_token_kind === "client"
  );
}

function refused(read: IntrospectionExchange, status: number, code: string): boolean {
  return read.status === status && object(object(read.body)?.error)?.code === code && !rows(read.body)?.length;
}

/** Validate the recorded fixture perturbation, then read the actual RS verdict. */
function faultOutcome(
  evidence: FrozenReadEvidence,
  fault: IntrospectionFault,
  expected: Json,
  judgment: (result: IntrospectionExchange) => boolean
): CaseVerdict {
  const capture = evidence.faults?.[fault];
  if (
    !(capture && queryMatches(evidence.control, capture)) ||
    capture.introspection.status !== 200 ||
    !isDeepStrictEqual(capture.introspection.body, expected)
  ) {
    return notRun(
      reason.fixture(
        "paired-read-fault-captures",
        `Requires a captured ${fault} result with the same ordinary read and the declared local fault.`
      )
    );
  }
  return judgment(capture.result)
    ? pass(readExchanges(capture))
    : fail(`The RS did not reject the captured ${fault} context with the required outcome.`);
}

function contextWithStream(control: IntrospectedRead, override: Json): Json {
  const original = object(control.introspection.body);
  const grant = coreGrant(original);
  const streams = ((grant?.streams ?? []) as Json[]).map((row) =>
    row.name === control.selection.stream ? override : row
  );
  return { ...original, authorization_details: [{ type: DATA_ACCESS, grant: { ...grant, streams } }] };
}

function schemaFaults(evidence: FrozenReadEvidence, stream: Json): CaseVerdict {
  const floor = stream.required_fields as string[];
  if (!floor.length) {
    return notRun(
      reason.fixture(
        "frozen-required-field-floor",
        "Requires a non-empty approved required-field floor for the local fault controls."
      )
    );
  }
  const { required_fields: _, ...absent } = stream;
  const variants: readonly [IntrospectionFault, Json][] = [
    ["floor-absent", absent],
    ["floor-not-array", { ...stream, required_fields: floor[0] }],
    ["floor-duplicate", { ...stream, required_fields: [...floor, floor[0]] }],
    ["floor-not-string", { ...stream, required_fields: [...floor, false] }],
    ["floor-not-granted", { ...stream, required_fields: [...floor, "conformance_ungranted_field"] }],
  ];
  return faultsResult(
    variants.map(([fault, row]) =>
      faultOutcome(evidence, fault, contextWithStream(evidence.control, row), (result) =>
        refused(result, 403, "grant_invalid")
      )
    )
  );
}

function faultsResult(verdicts: readonly CaseVerdict[]): CaseVerdict {
  return (
    verdicts.find((verdict) => verdict.outcome === "fail") ??
    verdicts.find(isUndecidedOutcome) ??
    pass(verdicts.flatMap((verdict) => (verdict.outcome === "pass" ? (verdict.evidence ?? []) : [])))
  );
}

function bindingFaults(evidence: FrozenReadEvidence, stream: Json): CaseVerdict {
  const { control, absentStorage, record } = evidence;
  const context = object(control.introspection.body);
  const bindings = context?.pdpp_instance_bindings;
  const handles = stream.instance_ids as string[];
  if (!(Array.isArray(bindings) && handles.length === 1 && handles[0] === record.instance)) {
    return notRun(
      reason.fixture(
        "ordinary-read-instance-bindings",
        "Requires one approved instance and observed AS-to-RS bindings for the normal read."
      )
    );
  }
  const binding = bindings
    .map(object)
    .find((row) => row?.stream === stream.name && row?.instance_id === record.instance);
  if (!binding || typeof binding.rs_instance !== "string" || typeof binding.source_id !== "string") {
    return notRun(
      reason.fixture(
        "ordinary-read-instance-bindings",
        "The control had no observed binding for the synthetic stored instance."
      )
    );
  }
  const variants: readonly [IntrospectionFault, unknown[]][] = [
    ["binding-missing", bindings.filter((row) => !isDeepStrictEqual(row, binding))],
    ["binding-conflict", [...bindings, { ...binding, rs_instance: `${binding.rs_instance}-fixture-conflict` }]],
    ["binding-cross-source", [...bindings, { ...binding, source_id: "https://fixture.invalid/alternate-source" }]],
  ];
  const verdicts = variants.map(([fault, replacement]) =>
    faultOutcome(evidence, fault, { ...context, pdpp_instance_bindings: replacement }, (result) =>
      refused(result, 403, "grant_invalid")
    )
  );
  if (absentStorage && bindings.every((row) => object(row)?.rs_instance !== absentStorage)) {
    const replacement = bindings.map((row) =>
      isDeepStrictEqual(row, binding) ? { ...binding, rs_instance: absentStorage } : row
    );
    verdicts.push(
      faultOutcome(evidence, "binding-unknown-storage", { ...context, pdpp_instance_bindings: replacement }, (result) =>
        refused(result, 403, "grant_invalid")
      )
    );
  } else {
    verdicts.push(
      notRun(
        reason.fixture(
          "independent-selector-absence",
          "Requires an independently absent storage selector for the last binding variation."
        )
      )
    );
  }
  return faultsResult(verdicts);
}

function capturedRead(
  scope: CaseScope,
  slug: string,
  assertion: string,
  check: (evidence: FrozenReadEvidence, stream: Json) => CaseVerdict,
  cite?: CoreCondition,
  local?: (adapter: TargetAdapter) => Promise<CaseVerdict>
): ConformanceCase {
  return separatedCase(
    scope,
    slug,
    assertion,
    ({ frozenRead }) => {
      const stream = frozenRead && controlRow(frozenRead);
      return frozenRead && stream
        ? check(frozenRead, stream)
        : notRun(
            reason.fixture(
              "authenticated-bounded-read",
              "Requires a successful bounded synthetic read control with authenticated AS context."
            )
          );
    },
    cite,
    local
  );
}

function frozenProjection(evidence: FrozenReadEvidence, stream: Json): CaseVerdict {
  const { control, afterDeclarationChange, currentRequiredFields, record } = evidence;
  const requested = control.selection.fields;
  const floor = stream.required_fields as string[];
  const granted = stream.fields as string[];
  const projected = (capture: IntrospectedRead) =>
    rows(capture.result.body)?.find((row) => row.id === record.id && row.instance_id === record.instance)?.data;
  const expected = Object.fromEntries(
    Object.entries(record.data).filter(([name]) => floor.includes(name) || requested?.includes(name))
  );
  // The original read is judged against its own frozen grant, whatever later captures show or lack.
  if (requested?.length && !isDeepStrictEqual(projected(control), expected)) {
    return fail("The captured sparse read did not return exactly the frozen floor and the requested fields.");
  }
  const distinguishes = currentRequiredFields?.some(
    (name) =>
      Object.hasOwn(record.data, name) && granted.includes(name) && !floor.includes(name) && !requested?.includes(name)
  );
  if (
    !(
      afterDeclarationChange &&
      distinguishes &&
      requested?.length &&
      floor.some((name) => Object.hasOwn(record.data, name) && !requested.includes(name))
    )
  ) {
    return notRun(
      reason.fixture(
        "distinguishable-declaration-floors",
        "Requires observed current schema changes that distinguish the old and new floors on a populated sparse read."
      )
    );
  }
  if (!sameFrozenContext(control, afterDeclarationChange)) {
    return inconclusive(
      laterContextCaptured(afterDeclarationChange)
        ? "The AS reported a different grant or instance bindings after the declaration change, so the later read cannot be judged against the original frozen floor."
        : "The AS did not supply the original grant and bindings after the declaration change."
    );
  }
  if (
    !queryMatches(control, afterDeclarationChange) ||
    isNonDecision(afterDeclarationChange.result.status) ||
    afterDeclarationChange.result.status >= 500 ||
    (afterDeclarationChange.result.status === 410 &&
      object(object(afterDeclarationChange.result.body)?.error)?.code === "cursor_expired")
  ) {
    return inconclusive("A decided post-change sparse list using the same query and frozen grant.", [
      ...readExchanges(control),
      ...readExchanges(afterDeclarationChange),
    ]);
  }
  return allowedRead(afterDeclarationChange) && isDeepStrictEqual(projected(afterDeclarationChange), expected)
    ? pass([...readExchanges(control), ...readExchanges(afterDeclarationChange)])
    : fail("The captured sparse read or its authorization context changed the grant's frozen projection.");
}

/** Whether the later introspection was captured as an active client context, so a mismatch is an observed change. */
function laterContextCaptured(read: IntrospectedRead): boolean {
  const context = object(read.introspection.body);
  return read.introspection.status === 200 && context?.active === true && context.pdpp_token_kind === "client";
}

function sameFrozenContext(before: IntrospectedRead, after: IntrospectedRead): boolean {
  const first = object(before.introspection.body);
  const latest = object(after.introspection.body);
  const bindings = latest?.pdpp_instance_bindings;
  return (
    after.introspection.status === 200 &&
    latest?.active === true &&
    latest.pdpp_token_kind === "client" &&
    latest.subject_id === first?.subject_id &&
    equalGrant(coreGrant(first), coreGrant(latest)) &&
    Array.isArray(bindings) &&
    bindings.every((row) => object(row)) &&
    bindingsMatch(first?.pdpp_instance_bindings, bindings, CLIENT_BINDING)
  );
}

type TimeType = keyof typeof INTROSPECTION_TIME_VECTORS;

function capturedConstraint(evidence: TimeReadEvidence, type: TimeType) {
  const { constrained, constraint } = evidence;
  const context = object(constrained.introspection.body);
  const grant = coreGrant(context);
  if (
    constrained.introspection.status !== 200 ||
    context?.active !== true ||
    context.pdpp_token_kind !== "client" ||
    grantSchemaViolations(grant).length
  ) {
    return;
  }
  const stream = ((grant?.streams ?? []) as Json[]).find(({ name }) => name === constrained.selection.stream);
  return isDeepStrictEqual(stream?.time_constraint, { ...constraint, type }) ? stream : undefined;
}

/** Read only the approved stream's temporal member; unrelated decoded grant members are not this verdict. */
function approvedConstraintDecision(evidence: TimeReadEvidence, type: TimeType): boolean | undefined {
  const { constrained, constraint } = evidence;
  if (!laterContextCaptured(constrained)) {
    return undefined;
  }
  const streams = coreGrant(constrained.introspection.body)?.streams;
  if (!Array.isArray(streams)) {
    return undefined;
  }
  const approved = streams.map(object).filter((stream) => stream?.name === constrained.selection.stream);
  return approved.length === 1 ? isDeepStrictEqual(approved[0]?.time_constraint, { ...constraint, type }) : undefined;
}

function timeRecordResult(overall: CaseVerdict, comparison: CaseVerdict, validity: CaseVerdict): CaseVerdict {
  return { ...overall, byRecord: { "7.10-1": comparison, "7.10-2": validity } };
}

function timeContextMatches(control: IntrospectedRead, constrained: IntrospectedRead): boolean {
  const controlGrant = coreGrant(control.introspection.body);
  const boundedGrant = coreGrant(constrained.introspection.body);
  if (!(controlGrant && boundedGrant)) {
    return false;
  }
  const unbounded = (normalizeGrant(controlGrant).streams as Json[]).find(
    ({ name }) => name === control.selection.stream
  );
  const bounded = (normalizeGrant(boundedGrant).streams as Json[]).find(
    ({ name }) => name === constrained.selection.stream
  );
  const { time_constraint: _, ...scope } = bounded ?? {};
  return (
    !!unbounded &&
    unbounded.time_constraint === undefined &&
    isDeepStrictEqual(scope, unbounded) &&
    ["client", "subject", "source", "source_declaration"].every((key) =>
      isDeepStrictEqual(controlGrant[key], boundedGrant[key])
    )
  );
}

function timedRead(evidence: TimeReadEvidence, type: TimeType): CaseVerdict {
  const { control, constrained, constraint, records } = evidence;
  const { since, until, values: expectedValues } = INTROSPECTION_TIME_VECTORS[type];
  if (constraint.since !== since || constraint.until !== until) {
    return notRun(
      reason.fixture(
        "independently-seeded-time-boundaries",
        "The exact independently seeded boundary vectors for the resource-server read."
      )
    );
  }
  const controlRows = rows(control.result.body);
  const observedValues = Object.entries(records).every(([name, id]) => {
    const row = controlRows?.find((entry) => entry.id === id);
    const data = object(row?.data);
    return !!data && data[constraint.field] === expectedValues[name as keyof typeof expectedValues];
  });
  const distinct = Object.values(records);
  if (
    !(
      allowedRead(control) &&
      object(control.result.body)?.has_more === false &&
      new Set(distinct).size === distinct.length &&
      observedValues &&
      queryMatches(control, constrained)
    )
  ) {
    return notRun(
      reason.fixture(
        "independently-seeded-time-boundaries",
        "The unbounded control did not observe the independently seeded boundary values and missing-value records."
      )
    );
  }
  const exchanges = [...readExchanges(control), ...readExchanges(constrained)];
  if (grantSchemaViolations(coreGrant(control.introspection.body)).length) {
    return notRun(
      reason.fixture("unbounded-control-grant", "The AS did not supply the expected unbounded control grant."),
      exchanges
    );
  }
  if (!capturedConstraint(evidence, type)) {
    return notRun(
      reason.fixture("approved-time-constraint", "Requires the exact owner-approved typed constraint from the AS."),
      exchanges
    );
  }
  if (!timeContextMatches(control, constrained)) {
    return notRun(
      reason.fixture(
        "comparable-active-grants",
        "Requires comparable active grants from the AS: the bounded grant must match the unbounded control except for its time constraint."
      ),
      exchanges
    );
  }

  const boundedIds = rows(constrained.result.body)?.map(({ id }) => id);
  const unresolved = inconclusive("A decoded separated read with the independently observed window.", exchanges);
  if (cannotDecideFromWire(constrained.result.status)) {
    return timeRecordResult(unresolved, unresolved, unresolved);
  }
  if (!(allowedRead(constrained) && boundedIds)) {
    return timeRecordResult(
      fail("The independently authorized bounded read did not return its normal record-list response.", exchanges),
      unresolved,
      unresolved
    );
  }

  return judgeTimeSelection(
    boundedIds,
    records,
    object(constrained.result.body)?.has_more === false,
    unresolved,
    exchanges
  );
}

function judgeTimeSelection(
  boundedIds: readonly unknown[],
  records: TimeReadEvidence["records"],
  terminal: boolean,
  unresolved: CaseVerdict,
  exchanges: NonNullable<CaseVerdict["evidence"]>
): CaseVerdict {
  const returned = new Set(boundedIds);
  const atSince = returned.has(records.atSince);
  const inside = returned.has(records.inside);
  const wrongSide = returned.has(records.before) || returned.has(records.atUntil);
  const invalid = returned.has(records.invalid);
  let comparison = unresolved;
  if (wrongSide || (terminal && !(atSince && inside))) {
    comparison = fail(
      "The bounded read did not apply the sampled start and end boundaries in their calendar or instant order.",
      exchanges
    );
  } else if (atSince && inside && terminal) {
    comparison = pass(exchanges);
  }
  let validity = inconclusive(
    "A completed bounded result that serves a valid control and excludes the invalid value.",
    exchanges
  );
  if (invalid) {
    validity = fail(
      "The bounded read returned the independently observed invalid value of the grant's frozen temporal type.",
      exchanges
    );
  } else if (terminal && (atSince || inside)) {
    validity = pass(exchanges);
  }
  let overall = unresolved;
  if (terminal && sameSet(boundedIds, [records.atSince, records.inside])) {
    overall = pass(exchanges);
  } else if (terminal || comparison.outcome === "fail" || validity.outcome === "fail") {
    overall = fail(
      "The separated RS did not produce the exact membership for the captured typed constraint.",
      exchanges
    );
  }
  return timeRecordResult(overall, comparison, validity);
}


// ---- Co-located routes for the four duties that need a capture of the token's resolved context ----------------------
//
// A co-located product resolves the token context in its own process (Core 1957, 2006), but it still answers the owner's
// question "what do you say of this token?" (the facet's `introspect`). Each route below takes an ordinary grant through
// the family's own approval, asks that question, and judges the answer against the token response the client received and
// the fixture's own facts. A product without the question stops with the control named.

interface LocalCapture {
  readonly family: ResourcesFamily;
  readonly grant: ResourceGrant;
  readonly introspection: IntrospectionExchange;
  readonly tokenResult: IntrospectionExchange;
  readonly issuedAt: number;
  readonly answeredAt: number;
}

const isVerdictValue = (value: LocalCapture | CaseVerdict): value is CaseVerdict => "outcome" in value;

async function localCapture(adapter: TargetAdapter): Promise<LocalCapture | CaseVerdict> {
  const family = adapter.families?.resources;
  if (!family) {
    return notRun(reason.control("families.resources", "The resources family: an ordinary client grant and the read under it."));
  }
  const facet = family.introspection;
  if (!facet?.introspect) {
    return notRun(
      reason.control(
        "resources.introspection.introspect",
        "The product's own answer to a token question (parameters.routes.introspect), asked with the owner's credential"
      )
    );
  }
  const { streams } = family.fixture.cast;
  const stream = family.fixture.streams.find(({ name }) => name === streams.primary);
  const issuedAt = Date.now();
  const grant = await grantOf(family, [
    {
      name: streams.primary,
      fields: [...new Set([...(stream?.requiredFields ?? []), "id", "title"])],
      instanceIds: [family.fixture.cast.instances.first],
    },
  ]);
  const issued = grant.issuanceCapture;
  if (!issued) {
    return notRun(
      reason.fixture("issuance-capture", "The token response the client received for the grant, to compare with the product's own answer.")
    );
  }
  const answer = await facet.introspect(grant.token);
  return {
    family,
    grant,
    introspection: { status: answer.status, body: answer.body },
    tokenResult: { status: issued.status, body: issued.json },
    issuedAt,
    answeredAt: Date.now(),
  };
}

/** Core 8.15-10: the positive answer for an expiring client token reports its expiry as an integer matching the token response. */
async function localKnownExpiry(adapter: TargetAdapter): Promise<CaseVerdict> {
  const captured = await localCapture(adapter);
  if (isVerdictValue(captured)) {
    return captured;
  }
  const { introspection, tokenResult, issuedAt, answeredAt } = captured;
  const evidence = capturedExchanges(introspection, tokenResult);
  if (isNonDecision(introspection.status)) {
    return inconclusive("A deciding introspection response for the issued client token.", evidence);
  }
  const context = object(introspection.body);
  const lifetime = object(tokenResult.body)?.expires_in;
  if (!(typeof lifetime === "number" && Number.isFinite(lifetime) && lifetime > 0)) {
    return notRun(
      reason.fixture(
        "independent-client-token-expiry",
        "Requires an expiring client token: the token response named no positive expires_in to compare the reported expiry with."
      ),
      evidence
    );
  }
  // The product stamped the token between the request to issue it and its answer; one second absorbs the integer rounding.
  const earliest = Math.floor(issuedAt / 1000 + lifetime) - 1;
  const latest = Math.ceil(answeredAt / 1000 + lifetime) + 1;
  return introspection.status === 200 &&
    context?.active === true &&
    Number.isSafeInteger(context.exp) &&
    (context.exp as number) >= earliest &&
    (context.exp as number) <= latest
    ? pass(evidence)
    : fail(
        `Positive introspection did not report the client access token's expiry as an integer within [${earliest}, ${latest}] (expires_in ${lifetime}).`,
        evidence
      );
}

/** Core AS-9: the context for a client token is the issued grant and the approved bindings, with no private identity. */
async function localClientContext(adapter: TargetAdapter): Promise<CaseVerdict> {
  const captured = await localCapture(adapter);
  if (isVerdictValue(captured)) {
    return captured;
  }
  const { family, grant, introspection, tokenResult } = captured;
  const { streams, instances } = family.fixture.cast;
  const delivered = coreGrant(tokenResult.body);
  const handle = grant.handles?.[instances.first];
  const requiredFields = family.fixture.streams.find(({ name }) => name === streams.primary)?.requiredFields;
  const clientId = object(delivered?.client)?.client_id;
  const revision = object(delivered?.source_declaration)?.version;
  if (!(handle && requiredFields && typeof clientId === "string" && typeof revision === "string")) {
    return notRun(
      reason.fixture(
        "seeded-streams",
        "Requires a normal issued Core client grant with the handle the client was given for the stored instance."
      ),
      capturedExchanges(introspection, tokenResult)
    );
  }
  const problem = issuanceProblem({
    approved: {
      clientId,
      ...(family.fixture.internalSubjectId ? { internalSubject: family.fixture.internalSubjectId } : {}),
      revision,
      sourceId: family.fixture.productSourceId ?? family.fixture.sourceId,
      streams: [{ name: streams.primary, requiredFields, instances: [{ handle, stored: instances.first, ...(family.fixture.firstInstanceAlias !== undefined && { alias: family.fixture.firstInstanceAlias }) }] }],
    },
    introspection,
    tokenResult,
  });
  const evidence = capturedExchanges(introspection, tokenResult);
  return problem === undefined
    ? pass(evidence)
    : fail(`The product's own context for the client token disagreed with its issued grant or the seeded facts: ${problem}.`, evidence);
}

/** Core AS-29 on a co-located target: the four grants through the facet's local-equivalent route, judged as separated. */
async function localPairwise(adapter: TargetAdapter): Promise<CaseVerdict> {
  const facet = adapter.families?.resources?.introspection;
  if (!facet?.pairwiseCaptures) {
    return notRun(
      reason.control(
        "resources.introspection.pairwiseCaptures",
        "Ordinary grants for repeated consent, another client sector and a different source, each with the product's own answer for its token (parameters.routes.introspect, a second client, and a second source in sourceAliases with seed.foreign)"
      )
    );
  }
  return judgePairwise(await facet.pairwiseCaptures());
}

/** Core 7.4-6: a client's list read discloses neither the internal subject nor an RS-only binding. */
async function localRecordsOmitInternalSubject(adapter: TargetAdapter): Promise<CaseVerdict> {
  const captured = await localCapture(adapter);
  if (isVerdictValue(captured)) {
    return captured;
  }
  const { family, grant, introspection } = captured;
  const internal = family.fixture.internalSubjectId;
  const context = object(introspection.body);
  if (!(internal && context?.subject_id === internal)) {
    return notRun(
      reason.fixture(
        "distinct-internal-subject",
        "Requires a distinct synthetic internal subject, which the product's own answer for the client token names as its subject."
      )
    );
  }
  const list = await requestCore(
    family.queryBase,
    // The query base is a URL with its own path (`/v1`); a bare `/streams/...` would resolve against the origin and lose it.
    `${family.queryBase}/streams/${encodeURIComponent(family.fixture.cast.streams.primary)}/records`,
    { token: grant.token, query: { limit: "100" } }
  );
  const evidence = evidenceOf(list);
  if (isNonDecision(list.status)) {
    return inconclusive("A protocol decision for the client's list read.", evidence);
  }
  const listed = object(list.json);
  const leaked =
    includesPrivate(list.json, internal) ||
    exposesIdentity(String(listed?.next_cursor ?? ""), internal) ||
    [...list.headers].some(([name, value]) => PUBLIC_LINK_HEADERS.has(name.toLowerCase()) && exposesIdentity(value, internal));
  if (leaked) {
    return fail("The client's list read exposed the internal subject or RS-only bindings.", evidence);
  }
  return list.status === 200 && Array.isArray(listed?.data)
    ? pass(evidence)
    : notRun(
        reason.fixture("authenticated-bounded-read", "Requires a successful bounded read under the client's grant."),
        evidence
      );
}

/**
 * Core 2013-2015 (AS-9, 8.3-5, 8.3-6): the owner's token carries only the owner's subject and the per-source instance
 * bindings, without a client grant; handles are unique across sources. The product's own answers for the owner's token of
 * each source it holds are the evidence; one source alone cannot show cross-source uniqueness.
 */
async function localOwnerContext(adapter: TargetAdapter): Promise<CaseVerdict> {
  const family = adapter.families?.resources;
  const facet = family?.introspection;
  if (!(family && facet?.ownerContexts)) {
    return notRun(
      reason.control(
        "resources.introspection.ownerContexts",
        "The owner's token for each of two sources, and the product's own answer for each (routes.introspect, with a second source in sourceAliases, and an owner bearer: identities.owner or parameters.routes.ownerTokenMint)"
      )
    );
  }
  const answers = await facet.ownerContexts();
  const [first, second] = answers;
  if (!(first && second)) {
    return notRun(
      reason.fixture(
        "multi-source-owner-token",
        "Requires an ordinary owner token with independently observed connections in two sources."
      ),
      capturedExchanges(...answers)
    );
  }
  const exchanges = capturedExchanges(first, second);
  if (isNonDecision(first.status)) {
    return inconclusive("The owner-token introspection did not return a decision.", exchanges);
  }
  const context = object(first.body);
  const grantless =
    first.status === 200 &&
    context?.active === true &&
    context.pdpp_token_kind === "owner" &&
    typeof context.subject_id === "string" &&
    (family.fixture.ownerSubjectId === undefined || context.subject_id === family.fixture.ownerSubjectId) &&
    context.grant_id === undefined &&
    (context.authorization_details === undefined || isDeepStrictEqual(context.authorization_details, []));
  if (!grantless) {
    return fail("The owner context changed the subject or included client grant authority.", exchanges);
  }
  if (!Array.isArray(context.pdpp_instance_bindings)) {
    return fail("The owner context carried no pdpp_instance_bindings member (Core line 2014).", exchanges);
  }
  return ownerAcrossSources(first, second, context.subject_id as string);
}

type PairwiseRole = "client" | "repeatedClient" | "otherClient" | "otherSource";

export function pairwiseComparisons(captures: Readonly<Record<PairwiseRole, IntrospectedIssuance>>) {
  const { client, repeatedClient, otherClient, otherSource } = captures;
  const primarySubject = clientSubject(client);
  const original = scopeHandles(client);
  const disjoint = (capture: IntrospectedIssuance) => [...scopeHandles(capture)].every((handle) => !original.has(handle));
  const checks = [
    ["repeat: client subject stays equal", primarySubject === clientSubject(repeatedClient)],
    ["other source: client subject stays equal", primarySubject === clientSubject(otherSource)],
    ["other client sector: client subject differs", primarySubject !== clientSubject(otherClient)],
    ["repeat: the same stored bindings keep their handles", isDeepStrictEqual(storedBindings(client, true), storedBindings(repeatedClient, true))],
    ["other client sector: no handle is reused", disjoint(otherClient)],
    ["other source: no handle is reused", disjoint(otherSource)],
  ] as const;
  const subjects = new Map<string, number>();
  const handles = new Map<string, number>();
  const alias = (value: unknown, labels: Map<string, number>, kind: string) => {
    if (typeof value !== "string" || value === "") return "missing";
    if (!labels.has(value)) labels.set(value, labels.size + 1);
    return `${kind}-${labels.get(value)}`;
  };
  // Case-local aliases retain equality and collision evidence without writing identifiers or reusable hashes.
  const values = (Object.keys(captures) as PairwiseRole[]).map((role) => {
    const capture = captures[role];
    const subject = alias(clientSubject(capture), subjects, "subject");
    const visibleHandles = [...scopeHandles(capture)].map((handle) => alias(handle, handles, "handle"));
    return `${role}: ${subject}; [${visibleHandles.join(", ")}]`;
  });
  const evidence = {
    source: "AS-29 pairwise comparisons",
    observation: [...checks.map(([label, matched]) => `${matched ? "matched" : "mismatch"}: ${label}`), ...values].join("; "),
  };
  return { failed: checks.flatMap(([label, matched]) => matched ? [] : [label]), evidence };
}

const pairwiseExchanges = (captures: readonly IntrospectedIssuance[]): Evidence[] =>
  captures.flatMap(({ redactedExchanges, introspection, tokenResult }) => (redactedExchanges?.length ? redactedExchanges : capturedExchanges(introspection, tokenResult)));

/** AS-29's judgment over its four captures, shared by the separated fixture and the co-located local route. */
function judgePairwise({ client, repeatedClient, otherClient, otherSource }: {
  readonly client?: IntrospectedIssuance;
  readonly repeatedClient?: IntrospectedIssuance;
  readonly otherClient?: IntrospectedIssuance;
  readonly otherSource?: IntrospectedIssuance;
}): CaseVerdict {
  // Each capture is judged on its own approval and introspection first: an observed changed binding
  // wins over a cross-capture distinction (distinct grant ids, sources, sectors) that could not be shown.
  const captured = [client, repeatedClient, otherClient, otherSource].filter(
    (capture): capture is IntrospectedIssuance => capture !== undefined
  );
  const labelled = { client, repeatedClient, otherClient, otherSource };
  const problems = Object.entries(labelled).flatMap(([role, capture]) => {
    const problem = capture && issuanceProblem(capture);
    return problem && capture ? [`${role}: ${problem} (issuance HTTP ${capture.tokenResult.status}; introspection HTTP ${capture.introspection.status})`] : [];
  });
  const evidence = pairwiseExchanges(captured);
  if (problems.length) {
    return fail(
      `At least one consent or introspection capture changed its independent grant or instance binding: ${problems.join("; ")}.`,
      evidence
    );
  }
  if (!(client && repeatedClient && otherClient && otherSource)) {
    // Name exactly which capture the kit could not arrange, so the next live round shows whether the second
    // client, the second source, or a grant's own handle/issuance capture is the missing input.
    const missing = [
      ...(!client ? ["client"] : []),
      ...(!repeatedClient ? ["repeatedClient"] : []),
      ...(!otherClient ? ["otherClient"] : []),
      ...(!otherSource ? ["otherSource"] : []),
    ].join(", ");
    return notRun(
      reason.fixture(
        "separated-client-source-grants",
        `Requires ordinary grants for repeated consent, another client sector and a different source; missing capture(s): ${missing}.`
      ),
      evidence
    );
  }
  const sameSource = [repeatedClient, otherClient].every(
    (capture) =>
      capture.approved.sourceId === client.approved.sourceId &&
      isDeepStrictEqual(storedBindings(capture, false), storedBindings(client, false))
  );
  const undistinguished = [
    ...(!sameSource ? ["repeated/other-client source or stored bindings differ from the client's"] : []),
    ...(otherSource.approved.sourceId === client.approved.sourceId ? ["other-source sourceId equals the client's"] : []),
    ...(otherClient.approved.clientId === client.approved.clientId ? ["other-client clientId equals the client's"] : []),
    ...([repeatedClient, otherSource].some(({ approved }) => approved.clientId !== client.approved.clientId)
      ? ["repeated/other-source clientId differs from the client's"]
      : []),
  ];
  if (undistinguished.length) {
    return notRun(
      reason.fixture(
        "distinguishable-source-and-pairwise-scopes",
        `The independent fixture did not distinguish the stated source, instance and pairwise scopes: ${undistinguished.join("; ")}.`
      ),
      evidence
    );
  }
  if (coreGrant(client.tokenResult.body)?.grant_id === coreGrant(repeatedClient.tokenResult.body)?.grant_id) {
    return notRun(
      reason.fixture(
        "distinct-repeat-consent-grant",
        "The repeated-consent capture did not contain a distinct issued grant."
      ),
      evidence
    );
  }
  const compared = pairwiseComparisons({ client, repeatedClient, otherClient, otherSource });
  return compared.failed.length
    ? fail(`AS-29 mismatched comparisons: ${compared.failed.join("; ")}. ${compared.evidence.observation}`, evidence)
    : pass(evidence);
}

export const SEPARATED_INTROSPECTION_CASES = [
  separatedCase(
    { requirementId: "AS-9" },
    "separated-core-client-context-carries-approved-bindings",
    "Authenticated introspection returns the exact issued Core grant and approved stream/instance bindings without disclosing RS-only bindings to the client.",
    ({ client }) => {
      if (!client?.approved.streams.length) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            "Requires a normal issued Core client grant with independently observed approval and stored-instance association."
          )
        );
      }
      const problem = issuanceProblem(client);
      return problem === undefined
        ? pass(capturedExchanges(client.introspection, client.tokenResult))
        : fail(
            `The separated context disagreed with the approved floor, instance mapping, client or issued grant: ${problem}.`,
            capturedExchanges(client.introspection, client.tokenResult)
          );
    },
    undefined,
    localClientContext
  ),
  separatedCase(
    { requirementId: "AS-29" },
    "separated-grants-preserve-pairwise-and-cross-source-instance-scope",
    "Repeated grants preserve pairwise identity, different client sectors receive different IDs, and the same client receives distinct instance handles across sources.",
    judgePairwise,
    undefined,
    localPairwise
  ),
  separatedCase(
    { requirementId: "AS-9" },
    "separated-owner-context-is-grantless-and-unique",
    "A normal owner token carries only the owner's subject and independent per-source instance mappings, without a client grant.",
    ({ owner }) => {
      if (!owner) {
        return notRun(
          reason.fixture(
            "multi-source-owner-token",
            "Requires an ordinary owner token with independently observed connections in two sources."
          )
        );
      }
      const { introspection, bindings, subject } = owner;
      if (isNonDecision(introspection.status)) {
        return inconclusive(
          "The owner-token introspection did not return a decision.",
          capturedExchanges(introspection)
        );
      }
      const context = object(introspection.body);
      const grantless =
        introspection.status === 200 &&
        context?.active === true &&
        context.pdpp_token_kind === "owner" &&
        context.subject_id === subject &&
        context.grant_id === undefined &&
        (context.authorization_details === undefined || isDeepStrictEqual(context.authorization_details, []));
      const failure = fail(
        "The owner context changed the subject or bindings, reused a handle, or included client grant authority."
      );
      // Client grant authority or a changed subject is an observed failure even with fewer than two sources.
      if (!grantless) {
        return failure;
      }
      // Core line 2014: an owner token's context includes `pdpp_instance_bindings`. An answer with no such member
      // cannot be resolved by a separated RS, whatever the owner's sources are.
      if (!Array.isArray(context.pdpp_instance_bindings)) {
        return fail(
          "The owner context carried no pdpp_instance_bindings member (Core line 2014).",
          capturedExchanges(introspection)
        );
      }
      if (new Set(bindings.map(({ source_id }) => source_id)).size < 2) {
        if (owner.otherSourceOwner) {
          return ownerAcrossSources(introspection, owner.otherSourceOwner, subject);
        }
        return notRun(
          reason.fixture(
            "multi-source-owner-token",
            "Requires an ordinary owner token with independently observed connections in two sources."
          )
        );
      }
      return new Set(bindings.map(({ instance_id }) => instance_id)).size === bindings.length &&
        bindingsMatch(context.pdpp_instance_bindings, bindings, OWNER_BINDING)
        ? pass(capturedExchanges(introspection))
        : failure;
    },
    undefined,
    localOwnerContext
  ),
  separatedCase(
    { clauseId: "8.15-10" },
    "positive-client-context-includes-known-expiry",
    "Authenticated separated introspection reports the independently recorded expiry for an expiring client token.",
    ({ client, tokenExpiry }) => {
      if (!(client && Number.isSafeInteger(tokenExpiry))) {
        return notRun(
          reason.fixture(
            "independent-client-token-expiry",
            "Requires the independently recorded Unix expiry of the same issued client token."
          )
        );
      }
      const { introspection } = client;
      if (isNonDecision(introspection.status)) {
        return inconclusive(
          "A deciding authenticated introspection response for the independently identified expiring token."
        );
      }
      const context = object(introspection.body);
      return introspection.status === 200 && context?.active === true && context.exp === tokenExpiry
        ? pass(capturedExchanges(introspection))
        : fail("Positive introspection did not report the recorded client access token expiry as an integer.");
    },
    undefined,
    localKnownExpiry
  ),
  separatedCase(
    { requirementId: "AS-51" },
    "separated-context-keeps-floor-after-declaration-change",
    "The same Core grant and its instance bindings survive a current declaration floor change in separated introspection.",
    ({ frozenRead }) => {
      const stream = frozenRead && controlRow(frozenRead);
      if (
        !(
          stream &&
          frozenRead.afterDeclarationChange &&
          frozenRead.currentRequiredFields &&
          !sameSet(stream.required_fields, frozenRead.currentRequiredFields)
        )
      ) {
        return notRun(
          reason.fixture(
            "frozen-declaration-change",
            "Requires the original grant, an independently read changed declaration floor, and later introspection of the same grant."
          )
        );
      }
      const later = frozenRead.afterDeclarationChange;
      const evidence = capturedExchanges(frozenRead.control.introspection, later.introspection);
      if (!(laterContextCaptured(later) && coreGrant(later.introspection.body))) {
        return inconclusive("The later introspection did not return an active client's Core grant.", evidence);
      }
      return sameFrozenContext(frozenRead.control, later)
        ? pass(evidence)
        : fail(
            "The AS changed the old grant's approval context or instance bindings after the declaration changed.",
            evidence
          );
    }
  ),
  separatedCase(
    { clauseId: "7.4-6" },
    "separated-client-records-omit-internal-subject",
    "Sample: the observed client list and any already-captured detail or continuation results omit the distinct internal subject; available public location and link headers are checked without replay.",
    ({ frozenRead }) => {
      // A leaked RS-only binding or seeded internal subject is an observed failure whatever else could not be shown,
      // including a refused read whose body carries it.
      if (frozenRead && capturedDisclosure(frozenRead)) {
        return fail(
          "A captured client record, continuation or public link exposed the internal subject or RS-only bindings."
        );
      }
      const stream = frozenRead && controlRow(frozenRead);
      if (!(frozenRead && stream)) {
        return notRun(
          reason.fixture(
            "authenticated-bounded-read",
            "Requires a successful bounded synthetic read control with authenticated AS context."
          )
        );
      }
      const { control, internalSubject } = frozenRead;
      const context = object(control.introspection.body);
      const client = object(coreGrant(context)?.subject)?.id;
      return internalSubject && context?.subject_id === internalSubject && client !== internalSubject
        ? pass([
            ...readExchanges(control),
            ...capturedExchanges(
              ...(frozenRead.clientResults ?? []).map(({ result }) => ({
                body: result.body,
                status: result.status,
                request: result.request,
              }))
            ),
          ])
        : notRun(
            reason.fixture(
              "distinct-internal-subject",
              "Requires a distinct synthetic internal subject observed only in the authenticated context."
            )
          );
    },
    undefined,
    localRecordsOmitInternalSubject
  ),
  // 8.3-16 binds every RS, and a co-located RS takes the local route that measures it. 8.3-10 states the separated RS
  // only (Core 1991), so it has its own case below and the target's `separated-topology` declaration can close exactly it.
  capturedRead(
    { requirementId: "RS-30" },
    "separated-sparse-read-follows-frozen-introspected-floor",
    "Sample: change the current schema's required-field floor for a sparse separated list only; the same frozen grant still governs the result. Does not test other fallback inputs or read surfaces.",
    frozenProjection,
    undefined,
    localFrozenFloor
  ),
  capturedRead(
    { requirementId: "RS-30" },
    "separated-sparse-read-takes-the-floor-only-from-the-introspected-grant",
    "Sample: change the current schema's required-field floor for a sparse separated list only; the separated RS still takes the floor from the grant in the authenticated introspection response. Does not test other fallback inputs or read surfaces.",
    frozenProjection,
    separatedFloorCondition()
  ),
  capturedRead(
    { requirementId: "RS-30" },
    "separated-malformed-required-fields-fail-closed",
    "The separated RS refuses missing, malformed, duplicate, non-string or ungranted required_fields in a locally captured context.",
    schemaFaults,
    undefined,
    localMalformedFloor
  ),
  capturedRead(
    { requirementId: "RS-24" },
    "separated-instance-binding-faults-fail-closed",
    "The separated RS rejects missing, conflicting, cross-source and unknown-storage instance bindings.",
    bindingFaults,
    recordCondition("RS-24a")
  ),
  capturedRead(
    { requirementId: "RS-4" },
    "separated-kind-fault-does-not-authorize-read",
    "A normal read fails with an authorization error when its local captured context carries an unrecognized token kind.",
    (evidence) =>
      faultOutcome(
        evidence,
        "unknown-kind",
        {
          ...object(evidence.control.introspection.body),
          pdpp_token_kind: "https://fixture.invalid/unrecognized-kind",
        },
        (result) =>
          (result.status === 401 || result.status === 403) &&
          !!object(object(result.body)?.error) &&
          !rows(result.body)?.length
      )
  ),
  capturedRead(
    { requirementId: "RS-3" },
    "separated-unknown-detail-type-does-not-authorize-read",
    "A normal read fails with an authorization error when its local captured context carries an unrecognized authorization detail type.",
    (evidence) => {
      const context = object(evidence.control.introspection.body);
      const [entry] = Array.isArray(context?.authorization_details) ? context.authorization_details : [];
      return faultOutcome(
        evidence,
        "unknown-detail-type",
        {
          ...context,
          authorization_details: [{ ...object(entry), type: "https://fixture.invalid/unrecognized-detail-type" }],
        },
        (result) =>
          (result.status === 401 || result.status === 403) &&
          !!object(object(result.body)?.error) &&
          !rows(result.body)?.length
      );
    },
    recordCondition("RS-3a")
  ),
  capturedRead(
    { requirementId: "RS-11" },
    "separated-grant-major-is-independent-of-request-contract",
    "An unsupported major version in captured introspection is rejected even when the same request sends a supported HTTP contract.",
    (evidence) => {
      const context = object(evidence.control.introspection.body);
      const grant = coreGrant(context);
      const expected = {
        ...context,
        authorization_details: [{ type: DATA_ACCESS, grant: { ...grant, version: "9000.1.0" } }],
      };
      return faultOutcome(evidence, "unknown-grant-major", expected, (result) =>
        refused(result, 400, "unsupported_version")
      );
    },
    undefined,
    localGrantMajor
  ),
  separatedCase(
    { requirementId: "AS-27" },
    "separated-context-includes-exact-approved-time-type-and-bounds",
    "Authenticated separated introspection preserves the approved calendar and instant constraints, including full precision and offsets.",
    ({ timeRead }) => {
      const date = timeRead?.date;
      const instant = timeRead?.["date-time"];
      if (!(date && instant)) {
        return notRun(
          reason.fixture(
            "approved-temporal-constraints",
            "Requires independently approved and captured constraints for both supported temporal types."
          )
        );
      }
      const decisions = [approvedConstraintDecision(date, "date"), approvedConstraintDecision(instant, "date-time")];
      const evidence = capturedExchanges(date.constrained.introspection, instant.constrained.introspection);
      if (decisions.includes(false)) {
        return fail(
          "Authenticated introspection changed or omitted an approved field, temporal type or bound.",
          evidence
        );
      }
      return decisions.includes(undefined)
        ? inconclusive("An approved stream's active client introspection context was unobserved.", evidence)
        : pass(evidence);
    },
    undefined,
    localApprovedConstraints
  ),
  ...(["date", "date-time"] as const).map((type) =>
    separatedCase(
      { requirementId: "RS-22" },
      `separated-${type}-window-uses-introspected-constraint`,
      `The separated RS applies the approved ${type} constraint to exact boundary and missing-value fixtures.`,
      ({ timeRead }) =>
        timeRead?.[type]
          ? timedRead(timeRead[type], type)
          : notRun(
              reason.fixture(
                "paired-temporal-read-captures",
                `Requires unbounded and ${type}-bounded ordinary read captures.`
              )
            ),
      undefined,
      (adapter) => localTimeWindow(adapter, type)
    )
  ),
] as const;
