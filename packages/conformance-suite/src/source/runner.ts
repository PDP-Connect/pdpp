// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { validateListEnvelope } from "@pdpp/list-envelope";
import suitePackage from "../../package.json" with { type: "json" };
import { isProductAnswerNonDecision } from "../harness/product-answer.ts";
import type { ErrorCode, NeedCode, Reason, RerunCode } from "../report/verdict.ts";
import { reason } from "../report/verdict.ts";
import { SPEC_SOURCE } from "../requirements/catalog.ts";
import { SUITE_SHA256 } from "../suite-identity.ts";
import { isConsentTimeValue } from "./consent-time.ts";
import type { DeclarationCheck, Issue } from "./declaration.ts";
import { checkDeclaration, isObject } from "./declaration.ts";
import type { SourceDeclarationEvidence } from "./declaration-evidence.ts";
import { declarationEvidence } from "./declaration-evidence.ts";
import { repeatedLanguageKeyPointers } from "./raw-language-keys.ts";
import type { SourceTarget } from "./target.ts";
import { parseJson, readTarget, sha256 } from "./target.ts";

type Status = "pass" | "fail" | "not-tested";
type SourceCheckReason = Reason<ErrorCode | NeedCode | RerunCode>;
interface Check {
  code?: string;
  diagnostic?: true;
  http_status?: number;
  reason?: SourceCheckReason;
  status: Status;
}
type StreamCheck = Check & {
  stream: string;
  pages_checked: number;
  records_checked: number;
  page?: number;
  record?: number;
};

interface SourceReport {
  data: SourceTarget["data"];
  declaration: Check & { source_id?: string; declaration_version?: string; issues?: Issue[] };
  declaration_evidence: readonly SourceDeclarationEvidence[];
  declaration_sha256: string;
  deployment_revision: string;
  deployment_revision_basis: "declared";
  endpoint_inventory: Check & { probes: Array<Check & { index: number }> };
  governance: "review-and-registration-external";
  not_tested_reasons?: {
    readonly declaration?: SourceCheckReason;
    readonly endpoint_inventory?: SourceCheckReason;
    readonly endpoint_probes?: readonly { readonly index: number; readonly reason: SourceCheckReason }[];
    readonly records?: SourceCheckReason;
    readonly record_streams?: readonly { readonly index: number; readonly reason: SourceCheckReason }[];
  };
  protocol_version: "0.1.0";
  records: Check & { streams: StreamCheck[] };
  spec_sha256: string;
  status: Status;
  suite: "source";
  suite_sha256: string;
  suite_version: string;
  target_sha256: string;
}

type CheckedStream = Extract<DeclarationCheck, { status: "pass" }>["streams"][number];

const MAX_RECORD_PAGES = 20;
const PAGE_SIZE = "25";
const trailingSlash = /\/$/u;

/** The typed reason only describes an undecided check. Existing verdicts, counters and diagnostics are unchanged. */
export function sourceCheckWithReason<T extends Check>(check: T): T & { readonly reason?: SourceCheckReason } {
  if (check.status !== "not-tested" || check.reason) {
    return check;
  }
  return { ...check, reason: sourceCheckReason(check.code, check.http_status) };
}

function stripCheckReason<T extends Check>({ reason: _why, ...check }: T): Omit<T, "reason"> {
  return check;
}

// Report suite-authored actions and numeric status only, never the response body or deployment URL.
function sourceCheckReason(code: string | undefined, status: number | undefined): SourceCheckReason {
  switch (code) {
    case "owner-read-not-configured":
      return reason.control("source.owner-read", "Configure an owner read for this run.");
    case "owner-record-scope-unconfirmed":
      return reason.input("owner-record-scope", "Provide a record whose owner-read scope can be confirmed.");
    case "endpoint-inventory-incomplete":
      return reason.input("endpoint-inventory", "Provide a complete inventory of the source endpoints.");
    case "unsupported-protocol-version":
      return reason.input("core-version", "Supply a deployment using the Core version this suite checks.");
    case "no-served-records":
      return reason.fixture("served-records", "Seed a record that the owner read can serve.");
    case "declared-endpoint-inaccessible":
      return status !== undefined && !isProductAnswerNonDecision(status)
        ? reason.productAnswered(
            "source.endpoint",
            `The declared endpoint answered HTTP ${status}. Make that check reachable before running again.`
          )
        : reason.rerun("The declared endpoint did not give a deciding answer. Run the check again.");
    case "owner-read-unavailable":
      return reason.rerun("The owner read did not give a deciding answer. Run the check again.");
    case "declaration-unavailable":
    case "declaration-unavailable-for-record-check":
      return reason.rerun("The published declaration could not be read. Run the check again.");
    case "public-endpoint-response-unverified":
      return reason.rerun("The public endpoint response did not decide this check. Run it again.");
    case "transport-error":
      return reason.rerun("The source connection did not complete. Run the check again.");
    case "body-limit":
      return reason.suiteError("The source response exceeded the suite's observation limit.");
    case "record-page-limit":
    case "cursor-size-limit":
      return reason.suiteError("The suite's pagination limits prevented it from finishing the record check.");
    case "record-validator-error":
    case "declaration-validator-undecided":
      return reason.suiteError("The suite's schema validator could not decide this check.");
    case "repeated-record-identity":
      return reason.suiteError("The suite could not account for distinct records across all pages.");
    case "unsupported-stream-path":
      return reason.suiteError("The suite cannot address this stream with its record-path builder.");
    default:
      return reason.suiteError("The suite did not classify why this check could not finish.");
  }
}

export function outcome(checks: readonly Check[]): Status {
  if (checks.some(({ status }) => status === "fail")) {
    return "fail";
  }
  return checks.length > 0 && checks.every(({ status }) => status === "pass") ? "pass" : "not-tested";
}

function checkRecord(
  value: unknown,
  { stream, validate, consentTime }: CheckedStream
): { status: "pass"; identity: string } | { status: "not-tested" | "fail"; code: string } {
  if (
    !isObject(value) ||
    value.object !== "record" ||
    value.stream !== stream.name ||
    value.deleted === true ||
    !isObject(value.data) ||
    typeof value.instance_id !== "string" ||
    !value.instance_id ||
    typeof value.id !== "string" ||
    !value.id
  ) {
    return { status: "fail", code: "invalid-record-envelope" };
  }
  // An unconfirmed scope is only the answer when nothing else in the record is wrong: a failure observed in
  // the same record wins over it.
  const scopeUnconfirmed = typeof value.emitted_at !== "string" || !value.emitted_at;
  const { data } = value;
  if (consentTime && Object.hasOwn(data, consentTime.field)) {
    const time = data[consentTime.field];
    if (time !== null && !isConsentTimeValue(time, consentTime.format)) {
      return { status: "fail", code: "invalid-record-consent-time" };
    }
  }
  const key = stream.primary_key.map((field) => (Object.hasOwn(data, field) ? data[field] : undefined));
  if (
    key.some((part) => typeof part !== "string" || part.length === 0) ||
    value.id !== (key.length === 1 ? key[0] : JSON.stringify(key))
  ) {
    return { status: "fail", code: "invalid-record-primary-key" };
  }
  try {
    if (validate(data) !== true) {
      return { status: "fail", code: "record-data-schema-mismatch" };
    }
  } catch {
    return { status: "not-tested", code: "record-validator-error" };
  }
  return scopeUnconfirmed
    ? { status: "not-tested", code: "owner-record-scope-unconfirmed" }
    : { status: "pass", identity: JSON.stringify([value.instance_id, value.id]) };
}

function recordListUrl(base: URL, name: string): URL | undefined {
  try {
    const segment = encodeURIComponent(name);
    if (segment === "." || segment === "..") {
      return;
    }
    const url = new URL(base);
    url.pathname = `${base.pathname.replace(trailingSlash, "")}/streams/${segment}/records`;
    url.searchParams.set("limit", PAGE_SIZE);
    return url;
  } catch {
    return undefined;
  }
}

async function readRecordPage(url: URL, ownerToken: string) {
  const read = await readTarget(url, "GET", { readBody: true, ownerToken });
  if (read.kind === "unavailable") {
    return { status: "not-tested", code: read.code } as const;
  }
  // An observed contract fault wins over an unavailable read: the response was decoded far enough to judge it.
  if (read.contractIssue) {
    return read.status === 200
      ? ({ status: "fail", code: read.contractIssue } as const)
      : ({ status: "fail", code: read.contractIssue, http_status: read.status } as const);
  }
  if (read.status !== 200) {
    return { status: "not-tested", code: "owner-read-unavailable", http_status: read.status } as const;
  }
  const body = parseJson(read.body);
  const list = isObject(body) ? validateListEnvelope<unknown>(body) : undefined;
  return list?.kind === "valid"
    ? ({ status: "pass", list } as const)
    : ({ status: "fail", code: "invalid-record-page" } as const);
}

function enumerationOutcome(uniqueRecords: number, servedRecords: number): Check {
  if (uniqueRecords !== servedRecords) {
    return { status: "not-tested", code: "repeated-record-identity" };
  }
  return uniqueRecords > 0 ? { status: "pass" } : { status: "not-tested", code: "no-served-records" };
}

interface PageFinding {
  code: string;
  record: number;
  status: "fail" | "not-tested";
}

/**
 * Judge every record of one already-read page. A failure anywhere on the page wins; an unconfirmed record
 * (not-tested) is reported only when no record on the page failed.
 */
function checkPage(
  records: readonly unknown[],
  checked: CheckedStream,
  identities: Set<string>
): PageFinding | undefined {
  // One page is one snapshot, so the same record twice in it is a malformed list, not a moving walk.
  const pageIdentities = new Set<string>();
  let unresolved: PageFinding | undefined;
  for (const [index, value] of records.entries()) {
    const result = checkRecord(value, checked);
    const record = index + 1;
    if (result.status === "fail") {
      return { status: "fail", code: result.code, record };
    }
    if (result.status !== "pass") {
      unresolved ??= { status: "not-tested", code: result.code, record };
      continue;
    }
    if (pageIdentities.has(result.identity)) {
      return { status: "fail", code: "repeated-record-identity-in-page", record };
    }
    pageIdentities.add(result.identity);
    identities.add(result.identity);
  }
  return unresolved;
}

async function checkStream(
  checked: CheckedStream,
  base: URL | undefined,
  ownerToken: string | undefined
): Promise<StreamCheck> {
  const evidence: Pick<StreamCheck, "stream" | "pages_checked" | "records_checked"> = {
    stream: checked.stream.name,
    pages_checked: 0,
    records_checked: 0,
  };
  if (!(base && ownerToken)) {
    return { ...evidence, status: "not-tested", code: "owner-read-not-configured" };
  }

  const url = recordListUrl(base, checked.stream.name);
  if (!url) {
    return { ...evidence, status: "not-tested", code: "unsupported-stream-path" };
  }

  const cursors = new Set<string>();
  const identities = new Set<string>();
  let servedRecords = 0;
  while (evidence.pages_checked < MAX_RECORD_PAGES) {
    // biome-ignore lint/performance/noAwaitInLoops: Each page needs the previous page's cursor.
    const read = await readRecordPage(url, ownerToken);
    if (read.status !== "pass") {
      return { ...evidence, ...read, page: evidence.pages_checked + 1 };
    }
    const { list } = read;

    evidence.pages_checked += 1;
    const judged = checkPage(list.data, checked, identities);
    evidence.records_checked = identities.size;
    if (judged) {
      return { ...evidence, ...judged, page: evidence.pages_checked };
    }
    servedRecords += list.data.length;
    const cursor = list.nextCursor;
    if (cursor === undefined) {
      return { ...evidence, ...enumerationOutcome(identities.size, servedRecords) };
    }
    if (cursors.has(cursor)) {
      return { ...evidence, status: "fail", code: "repeated-pagination-cursor" };
    }
    if (cursor.length > 2048) {
      return { ...evidence, status: "not-tested", code: "cursor-size-limit" };
    }
    cursors.add(cursor);
    url.searchParams.set("cursor", cursor);
  }
  return { ...evidence, status: "not-tested", code: "record-page-limit" };
}

async function probeEndpoint(endpoint: SourceTarget["endpoints"][number]): Promise<Check> {
  const read = await readTarget(endpoint.url, endpoint.method, {
    readBody: endpoint.public && endpoint.method === "GET",
  });
  if (read.kind === "unavailable") {
    return { status: "not-tested", diagnostic: true, code: read.code };
  }
  const http_status = read.status;
  if (http_status >= 200 && http_status < 300) {
    if (endpoint.public && http_status === 200) {
      const payload = parseJson(read.body);
      if (!isObject(payload) || Object.keys(payload).length === 0 || "error" in payload) {
        return { status: "not-tested", diagnostic: true, code: "public-endpoint-response-unverified", http_status };
      }
    }
    return { status: "pass", diagnostic: true, http_status };
  }
  if (endpoint.public && (http_status === 404 || http_status === 410)) {
    return { status: "fail", diagnostic: true, code: "declared-public-endpoint-missing", http_status };
  }
  return { status: "not-tested", diagnostic: true, code: "declared-endpoint-inaccessible", http_status };
}

async function checkServedDeclaration(target: SourceTarget): Promise<{
  check: SourceReport["declaration"];
  streams: CheckedStream[];
}> {
  const read = await readTarget(target.declarationUrl, "GET", { readBody: true });
  if (read.kind === "unavailable") {
    return { check: { status: "not-tested", code: read.code }, streams: [] };
  }
  if (read.status !== 200) {
    return {
      check: { status: "not-tested", code: "declaration-unavailable", http_status: read.status },
      streams: [],
    };
  }
  if (!read.body || sha256(read.body) !== target.declarationSha256) {
    return { check: { status: "fail", code: "declaration-digest-mismatch" }, streams: [] };
  }
  const value = parseJson(read.body);
  if (isObject(value) && typeof value.protocol_version === "string" && value.protocol_version !== "0.1.0") {
    return { check: { status: "not-tested", code: "unsupported-protocol-version" }, streams: [] };
  }
  const result = checkDeclaration(value);
  const repeated: Issue[] = isObject(value)
    ? repeatedLanguageKeyPointers(new TextDecoder().decode(read.body)).map((path) => ({
        path,
        code: "duplicate-display-language",
        clauses: ["5.5-2"],
      }))
    : [];
  if (repeated.length > 0) {
    return {
      check: { status: "fail", issues: [...repeated, ...(result.status === "pass" ? [] : result.issues)] },
      streams: [],
    };
  }
  if (result.status !== "pass") {
    return { check: { status: result.status, issues: result.issues }, streams: [] };
  }
  return {
    check: {
      status: "pass",
      source_id: result.sourceId,
      declaration_version: result.declarationVersion,
    },
    streams: result.streams,
  };
}

export function sourceReportPins(target: SourceTarget) {
  return {
    suite: "source",
    protocol_version: "0.1.0",
    suite_sha256: SUITE_SHA256,
    spec_sha256: SPEC_SOURCE.sha256,
    suite_version: suitePackage.version,
    deployment_revision: target.deploymentRevision,
    declaration_sha256: target.declarationSha256,
    target_sha256: sha256(JSON.stringify(target)),
    data: target.data,
  } as const;
}

export async function runSourceSuite(target: SourceTarget, ownerToken?: string): Promise<SourceReport> {
  const { check, streams } = await checkServedDeclaration(target);
  const declaration = sourceCheckWithReason(
    check.status === "not-tested" && !check.code && check.issues?.length
      ? { ...check, reason: sourceCheckReason("declaration-validator-undecided", undefined) }
      : check
  );
  const probes: SourceReport["endpoint_inventory"]["probes"] = [];
  for (const [index, endpoint] of target.endpoints.entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: Keep probes serial to bound load on the deployment.
    probes.push({ index, ...sourceCheckWithReason(await probeEndpoint(endpoint)) });
  }
  const publicProbes = probes.filter(({ index }) => target.endpoints[index]?.public === true);
  let inventory: Check = { status: "pass" };
  if (publicProbes.some((probe) => probe.status === "fail")) {
    inventory = { status: "fail", code: "declared-public-endpoint-missing" };
  } else if (!target.endpointInventoryComplete) {
    inventory = { status: "not-tested", code: "endpoint-inventory-incomplete" };
  } else if (publicProbes.some((probe) => probe.status !== "pass")) {
    inventory = { status: "not-tested", code: "public-endpoint-response-unverified" };
  }
  const endpoint_inventory = { ...sourceCheckWithReason(inventory), probes };

  const recordChecks: StreamCheck[] = [];
  for (const stream of streams) {
    // biome-ignore lint/performance/noAwaitInLoops: Keep owner reads serial to bound load on the deployment.
    recordChecks.push(sourceCheckWithReason(await checkStream(stream, target.queryBase, ownerToken)));
  }
  const statusOfRecords = outcome(recordChecks);
  const recordReason =
    statusOfRecords === "not-tested"
      ? (recordChecks.find(({ reason: why }) => why !== undefined)?.reason ??
        reason.fixture("served-records", "Supply a declared stream and a record the owner read can serve."))
      : undefined;
  const records: SourceReport["records"] =
    declaration.status === "pass"
      ? { status: statusOfRecords, streams: recordChecks, ...(recordReason && { reason: recordReason }) }
      : sourceCheckWithReason({
          status: "not-tested",
          code: "declaration-unavailable-for-record-check",
          streams: recordChecks,
        });
  const status = outcome([declaration, endpoint_inventory, records]);
  // Keep the former check objects intact. The additive inventory points to their stable
  // positions and carries only the suite's action, not endpoint or record contents.
  const probeReasons = probes.flatMap(({ index, reason: why }) => (why ? [{ index, reason: why }] : []));
  const streamReasons = recordChecks.flatMap(({ reason: why }, index) => (why ? [{ index, reason: why }] : []));
  const reasons = {
    ...(declaration.reason && { declaration: declaration.reason }),
    ...(endpoint_inventory.reason && { endpoint_inventory: endpoint_inventory.reason }),
    ...(probeReasons.length > 0 && { endpoint_probes: probeReasons }),
    ...(records.reason && { records: records.reason }),
    ...(streamReasons.length > 0 && { record_streams: streamReasons }),
  };
  return {
    ...sourceReportPins(target),
    status,
    ...(Object.keys(reasons).length > 0 && { not_tested_reasons: reasons }),
    declaration: stripCheckReason(declaration),
    declaration_evidence: declarationEvidence(declaration),
    deployment_revision_basis: "declared",
    endpoint_inventory: { ...stripCheckReason(endpoint_inventory), probes: probes.map(stripCheckReason) },
    records: { ...stripCheckReason(records), streams: recordChecks.map(stripCheckReason) },
    governance: "review-and-registration-external",
  };
}
