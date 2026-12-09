// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { needed } from "../harness/case-stop.ts";
import { LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import { unavailableMember } from "../harness/family.ts";
import type { PdppResponse } from "../harness/http.ts";
import {
  capturedWireResponse,
  isNonDecision,
  matchesCapturedResponse,
  request,
  requestFieldOnWire,
  requestHeaderOnWire,
  requestUrlOnWire,
} from "../harness/http.ts";
import type { LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type {
  OwnerCaptureProjection,
  OwnerCaptureView,
  OwnerHistoryFixture,
  OwnerLifecycleFixture,
  OwnerLifecycleGrant,
  OwnerLifecycleHistory,
} from "../harness/owner-lifecycle.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { reason, VERDICT_SEVERITY } from "../report/verdict.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { lifecycleEndpoint, object } from "./lifecycle-case.ts";
import { projectOwnerCapture } from "./owner-capture-projection.ts";
import { joinOutcomes } from "./resource-family-kit.ts";

export { iso, object, time } from "./lifecycle-case.ts";
export const DAY = 86_400_000;
export const MINUTE = 60_000;
export const list = (raw: unknown) => (Array.isArray(raw) ? raw.map(object) : []);
const capturedOwnerKey = Symbol("capturedOwner");
type OwnerReply = PdppResponse & {
  readonly [capturedOwnerKey]?: {
    readonly label: string;
    readonly bound: boolean;
    readonly projected?: Readonly<Record<string, unknown>> | undefined;
  };
};
const capturedOwner = (reply: OwnerReply) => reply[capturedOwnerKey];
export const body = (reply: PdppResponse) => capturedOwner(reply)?.projected ?? object(reply.json);
export const ownerRow = (reply: PdppResponse, id: string) =>
  list(body(reply).grants).find(({ grantId }) => grantId === id) ?? {};
export const answer = (reply: PdppResponse, id: string) =>
  list(body(reply).grants).find(({ grant_id }) => grant_id === id) ?? {};
export const instruction = (reply: PdppResponse, id: string) => object(answer(reply, id).erasure);
export const hasChoices = (row: Readonly<Record<string, unknown>>) =>
  Array.isArray(row.choices) &&
  row.choices.length === 2 &&
  row.choices.includes("keep") &&
  row.choices.includes("delete") &&
  (row.selected === undefined || row.selected === null);
export const status = (reply: PdppResponse, id: string, read: string, held: string) =>
  reply.status === 200 && answer(reply, id).read_state === read && answer(reply, id).held_data === held;

/** Owner controls also use false for an unmet positive observation. */
export function needOwnerEvidence<T>(value: T | false | null | undefined, missing: Reason<NeedCode>): T {
  return needed<T>(value === false ? undefined : value, missing);
}

/** The off-lane legacy aggregator does not yet handle typed stops. Never let one disappear into a Pass. */
export function joinOwnerOutcomes(parts: readonly AssertionOutcome[]): AssertionOutcome {
  if (parts.some(({ outcome }) => outcome === "fail")) {
    return joinOutcomes(parts);
  }
  let worst: Extract<AssertionOutcome, { outcome: "not-run" | "inconclusive" | "error" }> | undefined;
  for (const part of parts) {
    if ("reason" in part && (!worst || VERDICT_SEVERITY[part.outcome] > VERDICT_SEVERITY[worst.outcome])) {
      worst = part;
    }
  }
  return worst ?? joinOutcomes(parts);
}

// The recovery capture uses the same typed helper under its local alias.
const need = needOwnerEvidence;

export const available = (reply: PdppResponse) => !isNonDecision(reply.status) && reply.status < 500;
export const successfulRead = (reply: PdppResponse) =>
  reply.status === 200 && reply.headers.get("pdpp-version") === "0.1" && Array.isArray(body(reply).data);
export const refusedRead = (reply: PdppResponse) => reply.status === 401 && !!reply.headers.get("www-authenticate");
export const decodedOwner = (reply: PdppResponse) => reply.status === 200 && Array.isArray(body(reply).grants);
export const decodedAnswer = (reply: PdppResponse) =>
  available(reply) && (Array.isArray(body(reply).grants) || typeof body(reply).error === "string");

function matchesEndpoint(reply: PdppResponse, endpoint: string | undefined) {
  const actual = URL.parse(requestUrlOnWire(reply.evidence) ?? "");
  const expected = URL.parse(endpoint ?? "");
  return !!actual && !!expected && actual.origin === expected.origin && actual.pathname === expected.pathname;
}

export function issuedArtifact(fixture: OwnerHistoryFixture, grant: OwnerLifecycleGrant) {
  const reply = grant.issuanceCapture;
  if (
    !(
      reply?.status === 200 &&
      matchesEndpoint(reply, fixture.ownerHistory.captures?.endpoints.issuance) &&
      matchesCapturedResponse(reply, "POST") &&
      body(reply).access_token === grant.accessToken
    )
  ) {
    return;
  }
  const artifact = list(body(reply).authorization_details)
    .map((detail) => object(detail.grant))
    .find((entry) => entry.grant_id === grant.grantId && object(entry.client).client_id === grant.clientId);
  return artifact ? { artifact, reply } : undefined;
}

/** A projected owner answer must name the grant the kit bound, and agree with the selector grant when it names one. */
function projectedGrantAgrees(
  projectedGrantId: unknown,
  projected: boolean,
  grantId: string | undefined,
  selectorGrantId: string | undefined
): boolean {
  if (!projected) {
    return true;
  }
  if (grantId !== undefined && projectedGrantId !== grantId) {
    return false;
  }
  return selectorGrantId === undefined || projectedGrantId === undefined || projectedGrantId === selectorGrantId;
}

export function bindOwnerCapture(history: OwnerLifecycleHistory): OwnerLifecycleHistory {
  const { captures } = history;
  const endpoints = captures?.endpoints;
  const used = new WeakSet<PdppResponse["evidence"]>();
  async function captured(
    action: Promise<PdppResponse>,
    endpoint: string | undefined,
    method: string,
    label: string,
    binding?: {
      bearer?: string;
      grantId?: string;
      matches?: (reply: PdppResponse) => boolean;
      projection?: { readonly view: OwnerCaptureView; readonly mapping: OwnerCaptureProjection | undefined };
      selectorGrantId?: string | undefined;
    }
  ) {
    const reply = await action;
    const projection = binding?.projection;
    const mapped = projection?.mapping !== undefined;
    const source = mapped ? capturedWireResponse(reply, method) : reply;
    const correlated =
      source !== undefined &&
      matchesEndpoint(source, endpoint) &&
      !used.has(source.evidence) &&
      (mapped || matchesCapturedResponse(source, method)) &&
      (binding?.bearer === undefined ||
        requestHeaderOnWire(source.evidence, "authorization") === `Bearer ${binding.bearer}`);
    if (source?.evidence) {
      used.add(source.evidence);
    }
    if (projection?.mapping !== undefined) {
      const capture = needOwnerEvidence<PdppResponse>(
        correlated && source,
        reason.fixture("correlated-owner-http-capture", `A matching HTTP capture of ${label}.`)
      );
      const projected =
        capture.status === 200
          ? projectOwnerCapture(
              capture.json,
              projection.mapping,
              projection.view,
              binding?.selectorGrantId ?? binding?.grantId
            )
          : undefined;
      needOwnerEvidence(
        projectedGrantAgrees(projected?.grantId, projected !== undefined, binding?.grantId, binding?.selectorGrantId) &&
          (binding?.matches?.(capture) ?? true),
        reason.fixture("correlated-owner-http-capture", `A matching grant and request for ${label}.`)
      );
      const snapshot: OwnerReply = { ...capture, [capturedOwnerKey]: { label, bound: true, projected } };
      return snapshot;
    }
    const bound =
      correlated &&
      (binding?.grantId === undefined || reply.status !== 200 || object(reply.json).grantId === binding.grantId) &&
      (binding?.matches?.(reply) ?? true);
    const snapshot: OwnerReply = { ...reply, json: structuredClone(reply.json), [capturedOwnerKey]: { label, bound } };
    return snapshot;
  }
  const inventory = captures?.endingInventory;
  const { introspect, openDirectReads } = history;
  return {
    ...history,
    ...(captures && {
      captures: {
        ...captures,
        ...(inventory && {
          endingInventory: () =>
            captured(inventory(), endpoints?.inventory, "GET", "ending interface inventory", {
              projection: { view: "inventory", mapping: captures.projections?.inventory },
            }),
        }),
      },
    }),
    ...(introspect && {
      introspect: (token) =>
        captured(introspect(token), endpoints?.introspection, "POST", "recovery introspection", {
          matches: (reply) => requestFieldOnWire(reply.evidence, "token") === token,
        }),
    }),
    ...(openDirectReads && {
      async openDirectReads() {
        const direct = await openDirectReads();
        const { durability } = direct;
        return {
          ...direct,
          inventory: () =>
            captured(direct.inventory(), direct.endpoints.inventory, "GET", "direct read path inventory"),
          ledger: () => captured(direct.ledger(), direct.endpoints.ledger, "GET", "acknowledged terminal ledger"),
          ...(durability && {
            durability: () =>
              captured(durability(), direct.endpoints.durability, "GET", "direct-read durability statement"),
          }),
          trace: (requestId) =>
            captured(direct.trace(requestId), direct.endpoints.trace, "GET", "direct read decision trace", {
              matches: (reply) =>
                body(reply).requestId === requestId &&
                URL.parse(requestUrlOnWire(reply.evidence) ?? "")?.searchParams.get("request_id") === requestId,
            }),
          paths: direct.paths.map((path) => ({
            ...path,
            read: (grant) =>
              captured(path.read(grant), path.endpoint, "GET", "ordinary direct read", {
                bearer: grant.accessToken,
              }),
          })),
        };
      },
    }),
    endingSurfaces: history.endingSurfaces.map((surface) => {
      const { review } = surface;
      return {
        ...surface,
        ...(review && {
          review: (scope) =>
            captured(review(scope), surface.endpoint, "GET", "owner ending review", {
              projection: { view: "review", mapping: surface.projections?.review },
              selectorGrantId: "grantId" in scope ? scope.grantId : undefined,
            }),
        }),
        submit: (scope, choices) =>
          captured(surface.submit(scope, choices), surface.endpoint, "POST", "owner ending action", {
            projection: { view: "submit", mapping: surface.projections?.submit },
            selectorGrantId: "grantId" in scope ? scope.grantId : undefined,
          }),
      };
    }),
    read: (grant) =>
      captured(history.read(grant), endpoints?.read, "GET", "ordinary protected read", { bearer: grant.accessToken }),
    view: (view) =>
      captured(history.view(view), endpoints?.[view], "GET", `owner ${view} display`, {
        projection: { view, mapping: captures?.projections?.[view] },
      }),
    instruction: (id) =>
      captured(history.instruction(id), endpoints?.instruction, "GET", "independent stored instruction history", {
        grantId: id,
        projection: { view: "instruction", mapping: captures?.projections?.instruction },
      }),
    securityEnd: (id, why) =>
      captured(history.securityEnd(id, why), endpoints?.securityEnd, "POST", "security ending", {
        projection: { view: "securityEnd", mapping: captures?.projections?.securityEnd },
        selectorGrantId: id,
      }),
  };
}

export function unboundCapture(reply: PdppResponse): string | undefined {
  const source = capturedOwner(reply);
  return source && !source.bound ? source.label : undefined;
}

export function stage(value: unknown): string | undefined {
  switch (value) {
    case "requested":
      return "recorded";
    case "receipt reported":
      return "receipt-reported";
    case "completion reported":
      return "completed";
    case "exception reported":
      return "retained";
    case "offered":
    case "recorded":
    case "sent":
    case "receipt-reported":
    case "completed":
    case "retained":
    case "pending":
      return value;
    default:
      return undefined;
  }
}

const dateFields = [
  "receipt",
  "deletionDate",
  "processingStopsBy",
  "firstReturnedAt",
  "accepted_at",
  "effective_at",
  "stop_use_by",
  "reported_at",
  "recorded_at",
] as const;

function capturedValues(reply: PdppResponse): string {
  const data = body(reply);
  const rows = list(data.grants);
  const details = [
    data,
    object(data.instruction),
    ...rows,
    ...rows.map((row) => object(row.erasure)),
    ...list(data.reports),
  ];
  const dates = dateFields.flatMap((name) =>
    details.flatMap((row) =>
      typeof row[name] === "string" && Number.isFinite(Date.parse(row[name]))
        ? [`${name}=${new Date(row[name]).toISOString()}`]
        : []
    )
  );
  const stages = rows.flatMap((row) => stage(row.stage) ?? []);
  const shape = [`HTTP ${reply.status}`];
  if (Array.isArray(data.grants)) {
    shape.push(`${rows.length} grant rows`);
  }
  if (stages.length) {
    shape.push(`stages: ${stages.join(", ")}`);
  }
  if (Array.isArray(data.reports)) {
    shape.push(`${data.reports.length} stored reports`);
  }
  if (Array.isArray(data.events)) {
    shape.push(`${data.events.length} acknowledged terminal positions`);
  }
  if (Array.isArray(data.usedPositions) && ["current", "unknown", "unchecked"].includes(String(data.currency))) {
    shape.push(`history currency ${data.currency}, ${data.usedPositions.length} positions used`);
  }
  const choices = rows.filter(hasChoices).length;
  if (rows.some((row) => row.choices !== undefined)) {
    shape.push(`${choices} rows offer both unselected choices`);
  }
  const retention = rows.flatMap(({ retainedUntil }) => {
    if (retainedUntil === "unknown") {
      return ["unknown"];
    }
    if (typeof retainedUntil !== "string") {
      return [];
    }
    if (retainedUntil.startsWith("event:")) {
      return ["event"];
    }
    return Number.isFinite(Date.parse(retainedUntil)) ? ["date-time"] : ["unrecognized"];
  });
  if (retention.length) {
    shape.push(`retention end forms: ${retention.join(", ")}`);
  }
  if (dates.length) {
    shape.push(dates.join(", "));
  }
  return shape.join("; ");
}

export function sameInstruction(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>) {
  return (
    typeof a.instruction_id === "string" &&
    a.instruction_id === b.instruction_id &&
    ["accepted_at", "effective_at", "stop_use_by"].every(
      (field) =>
        typeof a[field] === "string" &&
        typeof b[field] === "string" &&
        Number.isFinite(Date.parse(a[field])) &&
        Date.parse(a[field]) === Date.parse(b[field])
    )
  );
}

export function matchesClock(fixture: OwnerLifecycleFixture, value: unknown, expected: number): boolean {
  return (
    typeof value === "string" &&
    Math.abs(Date.parse(value) - expected) <= (fixture.ownerHistory?.captures?.clockUncertaintyMs ?? 0)
  );
}

export function immediateClocks(fixture: OwnerLifecycleFixture, entry: Readonly<Record<string, unknown>>, at: number) {
  const effective = typeof entry.effective_at === "string" ? Date.parse(entry.effective_at) : Number.NaN;
  return (
    typeof entry.instruction_id === "string" &&
    entry.instruction_id.length > 0 &&
    matchesClock(fixture, entry.accepted_at, at) &&
    matchesClock(fixture, entry.effective_at, at) &&
    matchesClock(fixture, entry.stop_use_by, effective + 48 * 60 * MINUTE)
  );
}

export function observed(
  predicate: boolean,
  description: string,
  replies: readonly PdppResponse[],
  decoded = replies.every(available)
): AssertionOutcome {
  for (const reply of replies) {
    const unbound = unboundCapture(reply);
    if (unbound || !matchesCapturedResponse(reply)) {
      return {
        outcome: "not-run",
        reason: reason.fixture(
          "correlated-owner-http-capture",
          `A matching HTTP capture of ${unbound ?? "the target exchange"} for ${description}.`
        ),
      };
    }
  }
  const evidence: [AssertionEvidence, ...AssertionEvidence[]] = [
    {
      source: replies.some((reply) => capturedOwner(reply) !== undefined)
        ? "Adapter-observed owner lifecycle"
        : "Protocol-visible lifecycle",
      observation: description,
    },
    ...replies.map((reply) => ({
      source: capturedOwner(reply)?.label ?? reply.evidence.request?.url ?? "Lifecycle exchange",
      observation: capturedValues(reply),
    })),
  ];
  return predicate && decoded ? { outcome: "pass", evidence } : { outcome: "fail", detail: description, evidence };
}

export async function lifecycle(fixture: OwnerLifecycleFixture) {
  const discovery = await request(fixture.metadataUrl, fixture.metadataUrl);
  const endpoint = needOwnerEvidence(
    discovery.status === 200 && lifecycleEndpoint(body(discovery).pdpp_grant_lifecycle_endpoint),
    reason.fixture(
      "discovered-owner-lifecycle-endpoint",
      "A discovered Core lifecycle endpoint for owner-history queries and reports"
    )
  );

  return async (
    grant: LifecycleGrantFixture,
    fields: Readonly<Record<string, string>> = {},
    token = grant.accessToken
  ) => {
    const auth = await grant.lifecycleAuthentication?.(endpoint.href, token);
    return request(fixture.metadataUrl, endpoint.href, {
      method: "POST",
      redirect: "manual",
      headers: { ...auth?.headers, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...auth?.fields, grant_id: grant.grantId, token, ...fields }).toString(),
    });
  };
}

export type Query = Awaited<ReturnType<typeof lifecycle>>;

export const issue = async (
  fixture: OwnerLifecycleFixture,
  options: Parameters<OwnerLifecycleFixture["issue"]>[0] = {}
) =>
  needOwnerEvidence(
    await fixture.issue(options),
    reason.fixture(
      "disposable-owner-lifecycle-grant",
      "An ordinarily issued disposable OAuth grant for the owner lifecycle"
    )
  );

export async function recordedEnding(
  fixture: OwnerHistoryFixture,
  grant: LifecycleGrantFixture,
  choice: "keep" | "delete"
) {
  const surface = needOwnerEvidence(
    fixture.ownerHistory.endingSurfaces.find(({ kind }) => kind === "interactive"),
    reason.fixture(
      "interactive-owner-terminal-event-surface",
      "The owner operation that acknowledges a recorded terminal event"
    )
  );
  const reply = await surface.submit({ grantId: grant.grantId }, { [grant.grantId]: choice });
  return needOwnerEvidence(
    !unboundCapture(reply) &&
      reply.status === 200 &&
      body(reply).complete === true &&
      stage(ownerRow(reply, grant.grantId).stage) === "recorded" &&
      reply,
    reason.fixture(
      "correlated-owner-acknowledgement-capture",
      "A matching capture of the owner's acknowledgement for the tested grant"
    )
  );
}

export function noSeparateClientAuthentication(reply: PdppResponse) {
  return (
    requestHeaderOnWire(reply.evidence, "authorization") === null &&
    requestFieldOnWire(reply.evidence, "client_secret") === undefined &&
    requestFieldOnWire(reply.evidence, "client_assertion") === undefined
  );
}

export async function capturedRecovery(fixture: OwnerHistoryFixture, clientId: string, grantIds: readonly string[]) {
  const reply = await needOwnerEvidence(
    fixture.recoverWithCapture,
    reason.control("tokens.openOwnerLifecycle.recoverWithCapture", "A captured OAuth exchange for lifecycle recovery")
  )(clientId, grantIds);
  needOwnerEvidence(
    reply &&
      matchesEndpoint(reply, fixture.ownerHistory.captures?.endpoints.issuance) &&
      matchesCapturedResponse(reply, "POST") &&
      requestFieldOnWire(reply.evidence, "client_id") === clientId &&
      noSeparateClientAuthentication(reply),
    reason.fixture(
      "correlated-recovery-token-exchange",
      "A matching HTTP capture from the configured recovery token endpoint for the requesting client"
    )
  );
  const capture = needOwnerEvidence(reply, reason.fixture("recovery-token-response", "A recovery token response"));
  const response = body(capture);
  const details = list(response.authorization_details);
  const [detail] = details;
  const ids = detail?.grant_ids;
  const token = need(
    capture.status === 200 &&
      details.length === 1 &&
      detail?.type === LIFECYCLE_RECOVERY &&
      Array.isArray(ids) &&
      ids.length === grantIds.length &&
      grantIds.every((id) => ids.includes(id)) &&
      typeof response.access_token === "string" &&
      response.access_token &&
      response.refresh_token === undefined &&
      response.access_token,
    reason.fixture(
      "exactly-approved-lifecycle-only-credential",
      "A captured lifecycle-only token issued for exactly the approved grant set"
    )
  );
  return { capture, token };
}

export async function recover(fixture: OwnerLifecycleFixture, grant: LifecycleGrantFixture) {
  const reply = await fixture.recover?.(grant.clientId, [grant.grantId]);
  const token = object(reply?.body).access_token;
  return reply?.status === 200 && typeof token === "string" && token ? token : undefined;
}

export function ownerCase(
  slug: string,
  records: readonly [string, ...string[]],
  run: (fixture: OwnerHistoryFixture, query: Query) => Promise<Readonly<Record<string, AssertionOutcome>>>
): FamilyCase<"tokens"> {
  return ownerFixtureCase(slug, records, (fixture, query) => {
    const ownerHistory = needOwnerEvidence(
      fixture.ownerHistory,
      reason.control(
        "tokens.openOwnerLifecycle.ownerHistory",
        "Owner action, disclosure and stored instruction readback on the target"
      )
    );
    return run({ ...fixture, ownerHistory: bindOwnerCapture(ownerHistory) }, query);
  });
}

export function ownerFixtureCase(
  slug: string,
  records: readonly [string, ...string[]],
  run: (fixture: OwnerLifecycleFixture, query: Query) => Promise<Readonly<Record<string, AssertionOutcome>>>
): FamilyCase<"tokens"> {
  return {
    caseId: `${records[0]}/${slug}`,
    family: "tokens",
    requirements: requirementRecords(records),
    verdict: "per-record",
    async run(family) {
      const open = needOwnerEvidence(
        family.openOwnerLifecycle,
        reason.control(
          "tokens.openOwnerLifecycle",
          unavailableMember(
            family,
            "openOwnerLifecycle",
            "The target exposes no owner-ending and erasure-history operation."
          )
        )
      );
      const fixture = await open();
      try {
        return { byRecord: await run(fixture, await lifecycle(fixture)) };
      } finally {
        await fixture.close();
      }
    },
  };
}
