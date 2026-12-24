// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { CaseStop, needed } from "../harness/case-stop.ts";
import { LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import { unavailableMember } from "../harness/family.ts";
import type { PdppResponse } from "../harness/http.ts";
import {
  isNonDecision,
  matchesCapturedResponse,
  request,
  requestFieldOnWire,
  requestHeaderOnWire,
  requestUrlOnWire,
} from "../harness/http.ts";
import type { DeploymentLifetimes, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type {
  OwnerHistoryFixture,
  OwnerIssueDiagnostic,
  OwnerLifecycleFixture,
  OwnerLifecycleGrant,
  OwnerLifecycleHistory,
} from "../harness/owner-lifecycle.ts";
import { declarationFor, decodeOwnerView } from "../harness/owner-view-decoder.ts";
import type { FamilyCase, FamilyRunContext } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { reason, VERDICT_SEVERITY } from "../report/verdict.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { lifecycleDiscoveryBlock, lifecycleEndpoint, object } from "./lifecycle-case.ts";
import { CLOCK_SLACK_MS } from "./lifecycle-real-expiry.ts";
import { joinOutcomes } from "./resource-family-kit.ts";

export { iso, object, time } from "./lifecycle-case.ts";
export const DAY = 86_400_000;
export const MINUTE = 60_000;

/**
 * A short real pause that separates two recorded times without moving any clock. At most 2 s. Unit tests replace `wait`
 * to model the passing time on their stand-in.
 */
export const REAL_PAUSE = {
  ms: 1100,
  wait: (ms: number, _fixture: OwnerLifecycleFixture): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms)),
};
export const pauseReal = (fixture: OwnerLifecycleFixture): Promise<void> => REAL_PAUSE.wait(REAL_PAUSE.ms, fixture);
export const list = (raw: unknown) => (Array.isArray(raw) ? raw.map(object) : []);
/**
 * What a captured owner answer decoded to. The raw body stays on `reply.json` and the wire capture
 * (the evidence); `body()` reads the decoded facts when a declaration applied.
 */
const decodedBodies = new WeakMap<PdppResponse, Readonly<Record<string, unknown>>>();
const decodeProblems = new WeakMap<PdppResponse, { missing: readonly string[]; undeclared: boolean }>();
export const body = (reply: PdppResponse) => decodedBodies.get(reply) ?? object(reply.json);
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
export const decodedOwner = (reply: PdppResponse) =>
  reply.status === 200 && Array.isArray(body(reply).grants) && !decodeProblems.get(reply)?.missing.length;
export const decodedAnswer = (reply: PdppResponse) =>
  available(reply) && (Array.isArray(body(reply).grants) || typeof body(reply).error === "string");

const ownerSources = new WeakMap<PdppResponse, { label: string; bound: boolean; expected?: string | undefined; reused?: boolean }>();

function matchesEndpoint(reply: PdppResponse, endpoint: string | undefined) {
  const actual = URL.parse(requestUrlOnWire(reply.evidence) ?? "");
  const expected = URL.parse(endpoint ?? "");
  if (!(actual && expected && actual.origin === expected.origin)) return false;
  // A `*` segment in the expected path stands for one segment of the address (the grant a route names).
  const segments = actual.pathname.split("/");
  const wanted = expected.pathname.split("/");
  return segments.length === wanted.length && wanted.every((part, index) => part === segments[index] || (part === "*" && segments[index] !== ""));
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

/**
 * Whether an owner answer can show each named fact: the built-in shape carries every fact under its own name, and a
 * declared shape only those it declares. An undeclared fact always reads as absent, so its absence is no observation.
 */
export function ownerViewDeclares(fixture: OwnerHistoryFixture, reply: PdppResponse, names: readonly string[]): boolean {
  const declaration = declarationFor(fixture.ownerHistory.captures?.ownerLifecycleView, requestUrlOnWire(reply.evidence));
  if (!declaration) {
    return true;
  }
  const facts = { ...declaration.top, ...declaration.grants?.facts };
  return names.every((name) => name in facts);
}

/**
 * Apply the deployment's declared decoder to an owner answer. The built-in shape needs no declaration.
 * Any other 200 answer without a matching declaration is undeclared, which `observed` reports as Not run.
 */
function decodeOwnerAnswer(snapshot: PdppResponse, declarations: Parameters<typeof declarationFor>[0]) {
  if (snapshot.status !== 200) {
    return;
  }
  const declaration = declarationFor(declarations, requestUrlOnWire(snapshot.evidence));
  if (declaration) {
    const { json, missing, invalidBinding } = decodeOwnerView(declaration, snapshot.json);
    decodedBodies.set(snapshot, json);
    decodeProblems.set(snapshot, { missing, undeclared: invalidBinding === true });
    return;
  }
  const raw = object(snapshot.json);
  if (!(Array.isArray(raw.grants) || Array.isArray(raw.reports) || raw.instruction !== undefined)) {
    decodeProblems.set(snapshot, { missing: [], undeclared: true });
  }
}

function bindOwnerCapture(history: OwnerLifecycleHistory): OwnerLifecycleHistory {
  const { captures } = history;
  const endpoints = captures?.endpoints;
  const used = new WeakSet<PdppResponse["evidence"]>();
  async function captured(
    action: Promise<PdppResponse>,
    endpoint: string | undefined,
    method: string,
    label: string,
    binding?: { bearer?: string; grantId?: string; matches?: (reply: PdppResponse) => boolean; decodable?: true }
  ) {
    const reply = await action;
    const snapshot = { ...reply, json: structuredClone(reply.json) };
    if (binding?.decodable) {
      decodeOwnerAnswer(snapshot, captures?.ownerLifecycleView);
    }
    const bound =
      matchesEndpoint(reply, endpoint) &&
      !used.has(reply.evidence) &&
      matchesCapturedResponse(reply, method) &&
      (binding?.bearer === undefined ||
        requestHeaderOnWire(reply.evidence, "authorization") === `Bearer ${binding.bearer}`) &&
      (binding?.grantId === undefined || reply.status !== 200 || body(snapshot).grantId === binding.grantId) &&
      (binding?.matches?.(reply) ?? true);
    const reused = reply.evidence ? used.has(reply.evidence) : false;
    if (reply.evidence) {
      used.add(reply.evidence);
    }
    ownerSources.set(snapshot, { label, bound, expected: endpoint, reused });
    return snapshot;
  }
  const inventory = captures?.endingInventory;
  const { introspect, openDirectReads, historyCurrency } = history;
  return {
    ...history,
    ...(captures && {
      captures: {
        ...captures,
        ...(inventory && {
          endingInventory: () => captured(inventory(), endpoints?.inventory, "GET", "ending interface inventory"),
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
          review: (scope) => {
            if (!surface.reviewEndpointFor) {
              return captured(review(scope), surface.endpoint, "GET", "owner ending review", { decodable: true });
            }
            const expected = URL.parse(surface.reviewEndpointFor(scope) ?? "");
            const path = expected ? `${expected.origin}${expected.pathname}` : undefined;
            return captured(review(scope), path, "GET", "owner ending review", {
              decodable: true,
              matches: (reply) => {
                const actual = URL.parse(requestUrlOnWire(reply.evidence) ?? "");
                if (!actual || !expected) return false;
                expected.searchParams.sort();
                actual.searchParams.sort();
                return actual.search === expected.search;
              },
            });
          },
        }),
        submit: (scope, choices) =>
          captured(
            surface.submit(scope, choices),
            surface.submitEndpoint ?? surface.endpoint,
            "POST",
            "owner ending action",
            {
              decodable: true,
            }
          ),
      };
    }),
    ...(historyCurrency && {
      historyCurrency: () => captured(historyCurrency(), endpoints?.historyCurrency, "GET", "owner history currency"),
    }),
    read: (grant) =>
      captured(history.read(grant), endpoints?.read, "GET", "ordinary protected read", { bearer: grant.accessToken }),
    view: (view, grantId) =>
      captured(history.view(view, grantId), endpoints?.[view], "GET", `owner ${view} display`, { decodable: true }),
    instruction: (id) =>
      captured(history.instruction(id), endpoints?.instruction, "GET", "independent stored instruction history", {
        grantId: id,
        decodable: true,
      }),
    securityEnd: (id, why) => captured(history.securityEnd(id, why), endpoints?.securityEnd, "POST", "security ending"),
    ...(history.unrequestedEnd && {
      unrequestedEnd: (grant) =>
        captured(history.unrequestedEnd!(grant), endpoints?.unrequestedEnd, "POST", "client revocation", {
          matches: (reply) =>
            requestFieldOnWire(reply.evidence, "token") === (grant.refreshToken ?? grant.accessToken),
        }),
    }),
  };
}

/** Not run, naming `ownerLifecycleView`, when this owner answer is not the built-in shape and has no declared decoder. */
export function undeclaredView(replies: readonly PdppResponse[], description: string) {
  return replies.some((reply) => decodeProblems.get(reply)?.undeclared)
    ? ({
        outcome: "not-run",
        reason: reason.input(
          "ownerLifecycleView",
          `A declared decoder (captures.ownerLifecycleView) with distinct captured sources for the facts for ${description}.`
        ),
      } as const)
    : undefined;
}

export function unboundCapture(reply: PdppResponse): string | undefined {
  const source = ownerSources.get(reply);
  return source && !source.bound ? source.label : undefined;
}

export function stage(value: unknown): string | undefined {
  // Core names the stages, not their spelling: accept the same words joined by "_" or "-".
  switch (typeof value === "string" ? value.replaceAll("_", "-") : value) {
    case "requested":
      return "recorded";
    case "receipt reported":
    case "receipt-reported":
      return "receipt-reported";
    case "completion reported":
    case "completion-reported":
      return "completed";
    case "exception reported":
    case "exception-reported":
      return "retained";
    case "offered":
    case "recorded":
    case "sent":
    case "completed":
    case "retained":
    case "pending":
      return String(value);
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

type ErasureRequestWindow = { readonly sentAt: number; readonly receivedAt: number };

const FRACTION_PAST_MILLISECONDS = /\.\d{3}(\d+)(?:[Zz]|[+-]\d{2}:\d{2})$/u;
const TRAILING_ZEROES = /0+$/u;

function fractionPastMilliseconds(value: string): string {
  return (FRACTION_PAST_MILLISECONDS.exec(value)?.[1] ?? "").replace(TRAILING_ZEROES, "");
}

export function immediateClocks(
  fixture: OwnerLifecycleFixture,
  entry: Readonly<Record<string, unknown>>,
  { sentAt, receivedAt }: ErasureRequestWindow
) {
  const { instruction_id: id, accepted_at: acceptance, effective_at: effect, stop_use_by: stop } = entry;
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    typeof acceptance !== "string" ||
    typeof effect !== "string" ||
    typeof stop !== "string"
  ) {
    return false;
  }
  const effective = Date.parse(effect);
  const fraction = fractionPastMilliseconds(effect);
  const uncertainty = fixture.ownerHistory?.captures?.clockUncertaintyMs ?? CLOCK_SLACK_MS;
  if (!(Number.isFinite(sentAt) && Number.isFinite(receivedAt) && Number.isFinite(uncertainty) && uncertainty >= 0)) {
    return false;
  }
  if (
    sentAt > receivedAt ||
    !Number.isFinite(effective) ||
    Date.parse(acceptance) !== effective ||
    fractionPastMilliseconds(acceptance) !== fraction
  ) {
    return false;
  }
  // Compare within the millisecond so sub-millisecond differences are not lost when added to an epoch-sized number.
  const subMillisecond = Number(`0.${fraction || "0"}`);
  const lower = sentAt - uncertainty - effective;
  const upper = receivedAt + uncertainty - effective;
  const deadline = effective + 48 * 60 * MINUTE;
  return (
    lower < 1 &&
    subMillisecond >= lower &&
    subMillisecond <= upper &&
    (upper !== 0 || fraction === "") &&
    matchesClock(fixture, stop, deadline) &&
    Date.parse(stop) === deadline &&
    fractionPastMilliseconds(stop) === fraction
  );
}

export function observed(
  predicate: boolean,
  description: string,
  replies: readonly PdppResponse[],
  decoded = replies.every(available)
): AssertionOutcome {
  for (const reply of replies) {
    const undeclared = undeclaredView([reply], description);
    if (undeclared) {
      return undeclared;
    }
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
      source: replies.some((reply) => ownerSources.has(reply))
        ? "Adapter-observed owner lifecycle"
        : "Protocol-visible lifecycle",
      observation: description,
    },
    ...replies.map((reply) => ({
      source: ownerSources.get(reply)?.label ?? reply.evidence.request?.url ?? "Lifecycle exchange",
      observation: capturedValues(reply),
    })),
  ];
  const missing = replies.flatMap((reply) => decodeProblems.get(reply)?.missing ?? []);
  if (missing.length) {
    return {
      outcome: "fail",
      detail: `${description}: the product's answer shows no value at the declared path for ${missing.join("; ")}`,
      evidence,
    };
  }
  return predicate && decoded ? { outcome: "pass", evidence } : { outcome: "fail", detail: description, evidence };
}

export async function lifecycle(fixture: OwnerLifecycleFixture) {
  const discovery = await request(fixture.metadataUrl, fixture.metadataUrl);
  const blocked = lifecycleDiscoveryBlock(
    discovery,
    fixture.metadataUrl,
    "A discovered Core lifecycle endpoint for owner-history queries and reports"
  );
  if (blocked) throw blocked;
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

const ISSUE_STAGES: Readonly<Record<OwnerIssueDiagnostic["stage"], string>> = {
  "fixture-client": "the fixture client was not available",
  authorization: "owner authorization did not produce a usable callback",
  redeem: "ordinary code redemption did not succeed",
  "issued-grant": "the successful exchange lacked required grant evidence",
};
const ISSUE_ERRORS = new Set([
  "access_denied", "invalid_client", "invalid_grant", "invalid_request", "invalid_scope", "server_error",
  "temporarily_unavailable", "unauthorized_client", "unsupported_grant_type", "unsupported_response_type",
]);

function ownerIssueDetail(failure: OwnerIssueDiagnostic): string {
  const { stage, status, error } = failure;
  const knownError = typeof error === "string" && ISSUE_ERRORS.has(error);
  const code = knownError ? `OAuth ${error}` : error == null ? "no OAuth code reported" : "unrecognized OAuth error";
  const validStatus = typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599;
  const step = Object.hasOwn(ISSUE_STAGES, stage) ? ISSUE_STAGES[stage] : "unrecognized issuance stage";
  return `${step}; ${validStatus ? `HTTP ${status}` : "no HTTP status observed"}; ${code}`;
}

export const issue = async (
  fixture: Pick<OwnerLifecycleFixture, "issue">,
  options: Parameters<OwnerLifecycleFixture["issue"]>[0] = {}
) => {
  const present = typeof fixture.issue === "function";
  let detail = present ? "fixture.issue returned no grant and supplied no stage diagnostic" : "fixture.issue absent";
  const grant = present ? await fixture.issue(options, (failure) => { detail = ownerIssueDetail(failure); }) : null;
  return needOwnerEvidence(
    grant,
    reason.fixture(
      "disposable-owner-lifecycle-grant",
      `An ordinarily issued disposable OAuth grant for the owner lifecycle (${detail})`
    )
  );
};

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
  const undeclared = undeclaredView([reply], "the owner's acknowledgement of the ending");
  if (undeclared) {
    needOwnerEvidence(undefined, undeclared.reason);
  }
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
  run: (
    fixture: OwnerHistoryFixture,
    query: Query,
    context?: FamilyRunContext
  ) => Promise<Readonly<Record<string, AssertionOutcome>>>,
  lifetimes?: DeploymentLifetimes
): FamilyCase<"tokens"> {
  return ownerFixtureCase(slug, records, (fixture, query, context) => {
    const ownerHistory = needOwnerEvidence(
      fixture.ownerHistory,
      reason.control(
        "tokens.openOwnerLifecycle.ownerHistory",
        "Owner action, disclosure and stored instruction readback on the target"
      )
    );
    return run({ ...fixture, ownerHistory: bindOwnerCapture(ownerHistory) }, query, context);
  }, lifetimes);
}

export function ownerFixtureCase(
  slug: string,
  records: readonly [string, ...string[]],
  run: (
    fixture: OwnerLifecycleFixture,
    query: Query,
    context?: FamilyRunContext
  ) => Promise<Readonly<Record<string, AssertionOutcome>>>,
  lifetimes?: DeploymentLifetimes,
  timeLimitMs?: number
): FamilyCase<"tokens"> {
  return {
    caseId: `${records[0]}/${slug}`,
    family: "tokens",
    requirements: requirementRecords(records),
    verdict: "per-record",
    ...(timeLimitMs !== undefined && { timeLimitMs }),
    async run(family, context) {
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
      const fixture = await (lifetimes ? open({ lifetimes }) : open());
      try {
        return { byRecord: await run(fixture, await lifecycle(fixture), context) };
      } finally {
        await fixture.close();
      }
    },
  };
}

const INSTRUCTION_READBACK = "control:tokens.openOwnerLifecycle.ownerHistory.instruction";

/** The stored instruction record, or undefined when the deployment serves no such readback. Other stops propagate. */
export async function storedInstruction(fixture: OwnerHistoryFixture, grantId: string) {
  try {
    return await fixture.ownerHistory.instruction(grantId);
  } catch (error) {
    if (error instanceof CaseStop && error.outcome.reason.code === INSTRUCTION_READBACK) {
      return;
    }
    throw error;
  }
}
