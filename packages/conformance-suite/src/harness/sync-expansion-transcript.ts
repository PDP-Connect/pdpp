// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { validateListEnvelope } from "@pdpp/list-envelope";
import { EVIDENCE_BODY_LIMIT } from "../report/result.ts";
import { CORE_EXPAND_QUERY as EXPAND } from "./evidence-routes.ts";
import { CORE_HTTP_VERSION, expansionValidationUnavailable } from "./http.ts";
import type { Evaluation, Finding } from "./passive-findings.ts";
import { unobserved, verified, violated } from "./passive-findings.ts";

type CredentialKind = "client" | "owner";

/** One sanitized HTTP capture. Use locally assigned aliases and disposable record data. */
export interface RecordedListExchange {
  readonly request: {
    readonly credentialAlias: string;
    readonly credentialKind: CredentialKind;
    readonly method: string;
    readonly url: string;
    readonly version: string;
  };
  readonly response: {
    readonly body: string;
    readonly status: number;
    readonly version?: string;
  };
}

interface SyncExpansionComparison {
  readonly sync: RecordedListExchange;
  readonly withExpand?: RecordedListExchange;
  readonly withExpandLimit?: RecordedListExchange;
}

export interface SyncExpansionTranscript {
  readonly client?: SyncExpansionComparison;
  readonly owner?: SyncExpansionComparison & {
    /** Optional ordinary owner list with both expansion parameters for the same has_many relation. */
    readonly ordinaryExpanded?: RecordedListExchange;
  };
}

const EXPAND_LIMIT = /^expand_limit\[[^[\]]+\]$/u;
const POSITIVE_INTEGER = /^[1-9][0-9]*$/u;
const LIST_PATH = /\/streams\/[^/]+\/records$/u;
const MAX_URL_BYTES = 4096;

function listUrl(exchange: RecordedListExchange | undefined, kind: CredentialKind): URL | undefined {
  const request = exchange?.request;
  if (
    request?.credentialKind !== kind ||
    typeof request.credentialAlias !== "string" ||
    !request.credentialAlias.trim() ||
    request.method !== "GET" ||
    request.version !== CORE_HTTP_VERSION ||
    typeof request.url !== "string" ||
    request.url.length > MAX_URL_BYTES ||
    Buffer.byteLength(request.url) > MAX_URL_BYTES
  ) {
    return undefined;
  }
  const url = URL.parse(request.url);
  if (
    !url ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    !LIST_PATH.test(url.pathname) ||
    url.username ||
    url.password ||
    url.hash
  ) {
    return undefined;
  }
  url.searchParams.sort();
  return url;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function bodyFits(exchange: RecordedListExchange): boolean {
  const raw = exchange.response.body;
  return typeof raw === "string" && raw.length <= EVIDENCE_BODY_LIMIT && Buffer.byteLength(raw) <= EVIDENCE_BODY_LIMIT;
}

function parseBody(exchange: RecordedListExchange) {
  if (!bodyFits(exchange)) {
    return;
  }
  let value: unknown;
  try {
    value = JSON.parse(exchange.response.body);
  } catch {
    // An invalid captured JSON body cannot establish a structured response.
  }
  return object(value);
}

function coreResponse(exchange: RecordedListExchange): boolean {
  const response = object(exchange.response);
  const status = response?.status;
  return (
    typeof status === "number" &&
    Number.isInteger(status) &&
    status >= 100 &&
    status <= 599 &&
    response?.version === CORE_HTTP_VERSION
  );
}

function syncControl(exchange: RecordedListExchange, url: URL): boolean {
  const { searchParams } = url;
  const since = searchParams.getAll("changes_since");
  if (
    since.length !== 1 ||
    !since[0]?.trim() ||
    [...searchParams.keys()].some((key) => key === EXPAND || EXPAND_LIMIT.test(key)) ||
    !coreResponse(exchange) ||
    exchange.response.status !== 200
  ) {
    return false;
  }
  const page = parseBody(exchange);
  if (!page) {
    return false;
  }
  const envelope = validateListEnvelope(page);
  if (envelope.kind === "invalid" || !envelope.data.every(object)) {
    return false;
  }
  return envelope.hasMore
    ? !Object.hasOwn(page, "next_changes_since")
    : typeof page.next_changes_since === "string" && page.next_changes_since.trim().length > 0;
}

function compare(
  kind: CredentialKind,
  base: RecordedListExchange,
  controlUrl: URL,
  trial: RecordedListExchange | undefined,
  parameter: typeof EXPAND | RegExp
): Finding {
  const facet = `${kind} ${parameter === EXPAND ? EXPAND : "expand_limit[...]"}`;
  const url = trial && listUrl(trial, kind);
  if (!(trial && url) || trial.request.credentialAlias !== base.request.credentialAlias) {
    return unobserved(facet, "No comparable Core list trial using the sync control credential.");
  }
  const keys = [...new Set(url.searchParams.keys())].filter((name) =>
    parameter === EXPAND ? name === EXPAND : parameter.test(name)
  );
  const [key] = keys;
  const values = key ? url.searchParams.getAll(key) : [];
  if (
    keys.length !== 1 ||
    !key ||
    values.length !== 1 ||
    !values[0]?.trim() ||
    (parameter !== EXPAND && !POSITIVE_INTEGER.test(values[0]))
  ) {
    return unobserved(facet, "The trial did not add one well-formed expansion parameter.");
  }
  url.searchParams.delete(key);
  if (url.href !== controlUrl.href || !coreResponse(trial)) {
    return unobserved(facet, "The trial changed another part of the sync request or did not confirm Core 0.1.");
  }
  const { status } = trial.response;
  if (expansionValidationUnavailable(status)) {
    return unobserved(facet, `HTTP ${status} did not establish an authenticated sync validation decision.`);
  }
  if (status === 400 && !bodyFits(trial)) {
    return unobserved(facet, "The recorded error body is missing or exceeds the observation limit.");
  }
  const result = parseBody(trial);
  const error = object(result?.error);
  if (
    status !== 400 ||
    error?.code !== "invalid_request" ||
    error.type !== "invalid_request_error" ||
    Object.hasOwn(result ?? {}, "data")
  ) {
    return violated(
      facet,
      `Expected HTTP 400 invalid_request (invalid_request_error) without list data. Recorded HTTP ${status}.`
    );
  }
  if (error.param !== undefined && error.param !== null && !expansionParamMatches(error.param, key)) {
    return violated(facet, `The refusal names ${String(error.param)} instead of the added ${key} parameter.`);
  }
  return verified(facet, "The recorded sync refusal matched the required status and structured error.");
}

/**
 * A trial that succeeded with a decoded list is a failure on its own evidence. It needs the sync control only to be
 * credited as a refusal, so a missing control cannot hide it. Only a trial at the configured endpoint, for this
 * credential kind, carrying one well-formed expansion parameter and a Core 0.1 reply is judged.
 */
function observedSuccess(
  kind: CredentialKind,
  trial: RecordedListExchange | undefined,
  parameter: typeof EXPAND | RegExp,
  streamsUrl: URL
): Finding | undefined {
  const url = trial && listUrl(trial, kind);
  if (!(trial && url) || new URL("../", url).href !== streamsUrl.href || !coreResponse(trial)) {
    return;
  }
  const keys = [...new Set(url.searchParams.keys())].filter((name) =>
    parameter === EXPAND ? name === EXPAND : parameter.test(name)
  );
  const [key] = keys;
  const values = key ? url.searchParams.getAll(key) : [];
  const { status } = trial.response;
  const page = parseBody(trial);
  if (
    keys.length !== 1 ||
    values.length !== 1 ||
    !values[0]?.trim() ||
    (parameter !== EXPAND && !POSITIVE_INTEGER.test(values[0])) ||
    status < 200 ||
    status > 299 ||
    !page ||
    validateListEnvelope(page).kind !== "valid"
  ) {
    return;
  }
  return violated(
    `${kind} ${parameter === EXPAND ? EXPAND : "expand_limit[...]"}`,
    `Expected HTTP 400 invalid_request (invalid_request_error) without list data. Recorded HTTP ${status} with a list.`
  );
}

function expansionParamMatches(param: unknown, key: string): boolean {
  if (param === key || param === "changes_since") {
    return true;
  }
  return key === EXPAND ? param === "expand" || param === "expand[0]" : param === "expand_limit";
}

/** A relation value decodes when it is one related record or a list of them, each an object with an `id` string. */
function decodesAsRelation(value: unknown): boolean {
  const rows = Array.isArray(value) ? value : [value];
  return rows.every((row) => {
    const id = object(row)?.id;
    return typeof id === "string" && id.length > 0;
  });
}

function ordinaryControl(
  comparison: NonNullable<SyncExpansionTranscript["owner"]>,
  controlUrl: URL,
  ordinary: RecordedListExchange
): Finding {
  const facet = "owner ordinary expansion control";
  const url = listUrl(ordinary, "owner");
  const expandUrl = comparison.withExpand && listUrl(comparison.withExpand, "owner");
  const limitUrl = comparison.withExpandLimit && listUrl(comparison.withExpandLimit, "owner");
  const relation = expandUrl?.searchParams.get(EXPAND);
  const limitKey = relation && `expand_limit[${relation}]`;
  const limit = limitKey && limitUrl?.searchParams.get(limitKey);
  if (
    !(
      url &&
      relation &&
      limitKey &&
      limit &&
      ordinary.request.credentialAlias === comparison.sync.request.credentialAlias
    )
  ) {
    return unobserved(facet, "No comparable ordinary list for the owner credential and expansion inputs.");
  }
  const expected = new URL(controlUrl);
  expected.searchParams.delete("changes_since");
  expected.searchParams.append(EXPAND, relation);
  expected.searchParams.append(limitKey, limit);
  expected.searchParams.sort();
  if (url.href !== expected.href || !coreResponse(ordinary)) {
    return unobserved(facet, "The ordinary list changed more than removing sync and selecting both expansion inputs.");
  }
  const page = parseBody(ordinary);
  const error = object(page?.error);
  if (
    ordinary.response.status === 400 &&
    error?.type === "invalid_request_error" &&
    (error.code === "invalid_request" || error.code === "invalid_expand")
  ) {
    return verified(facet, "The optional ordinary expansion was refused. The sync comparison still applies.");
  }
  const envelope = page && validateListEnvelope(page);
  const expanded =
    envelope?.kind === "valid" &&
    envelope.data.some((row) => {
      const members = object(object(row)?.expanded) ?? {};
      return Object.hasOwn(members, relation) && decodesAsRelation(members[relation]);
    });
  return ordinary.response.status === 200 && expanded
    ? verified(facet, "The ordinary owner list returned the requested relation.")
    : unobserved(facet, "The ordinary owner list did not show the requested relation or a structured refusal.");
}

export function evaluateSyncExpansion(transcript: SyncExpansionTranscript, streamsUrl: URL): Evaluation {
  const clientAlias = transcript.client?.sync?.request?.credentialAlias;
  if (clientAlias && clientAlias === transcript.owner?.sync?.request?.credentialAlias) {
    return { findings: [], problems: ["Client and owner sync controls use the same credential alias"] };
  }
  const findings: Finding[] = [];
  for (const kind of ["client", "owner"] as const) {
    const comparison = transcript[kind];
    const url = comparison && listUrl(comparison.sync, kind);
    if (!(comparison && url && new URL("../", url).href === streamsUrl.href && syncControl(comparison.sync, url))) {
      findings.push(
        unobserved(
          `${kind} sync control`,
          "No working same-credential changes_since list without expansion at the target query base."
        )
      );
      // An observed successful expansion stands without the control; only a refusal needs it.
      for (const found of [
        observedSuccess(kind, comparison?.withExpand, EXPAND, streamsUrl),
        observedSuccess(kind, comparison?.withExpandLimit, EXPAND_LIMIT, streamsUrl),
      ]) {
        if (found) {
          findings.push(found);
        }
      }
      continue;
    }
    findings.push(
      compare(kind, comparison.sync, url, comparison.withExpand, EXPAND),
      compare(kind, comparison.sync, url, comparison.withExpandLimit, EXPAND_LIMIT)
    );
    if (kind === "owner" && transcript.owner?.ordinaryExpanded) {
      findings.push(ordinaryControl(transcript.owner, url, transcript.owner.ordinaryExpanded));
    }
  }
  return { findings, problems: [] };
}
