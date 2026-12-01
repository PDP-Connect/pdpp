// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { validateListEnvelope } from "@pdpp/list-envelope";
import { EVIDENCE_BODY_LIMIT } from "../report/result.ts";
import { CORE_HTTP_VERSION, expansionValidationUnavailable } from "./http.ts";
import type { Evaluation, Finding } from "./passive-findings.ts";
import { unobserved, verified, violated } from "./passive-findings.ts";

type CredentialKind = "client" | "owner";
type JsonObject = Record<string, unknown>;

/** An inert HTTP capture with disposable record data and a stable alias in place of the credential. */
export interface RecordedDetailExpansionExchange {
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
    readonly version: string;
  };
}

interface DetailComparison {
  readonly expanded: RecordedDetailExpansionExchange;
  readonly plain: RecordedDetailExpansionExchange;
}

/** Capture each comparison with stable records, metadata and authorization. */
export interface DetailExpansionTranscript {
  readonly client?: DetailComparison;
  readonly owner?: DetailComparison & {
    /** Ordinary owner list showing the same parent and one eligible related record. */
    readonly expandedList?: RecordedDetailExpansionExchange;
  };
}

const EXPAND = "expand[]";
const DETAIL_PATH = /\/streams\/(?<stream>[^/]+)\/records\/(?<id>[^/]+)$/u;
const MAX_URL_BYTES = 4096;

function object(value: unknown): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : undefined;
}

function capture(exchange: RecordedDetailExpansionExchange | undefined, kind: CredentialKind) {
  const request = exchange?.request;
  const response = exchange?.response;
  if (
    request?.credentialKind !== kind ||
    typeof request.credentialAlias !== "string" ||
    !request.credentialAlias.trim() ||
    request.method !== "GET" ||
    request.version !== CORE_HTTP_VERSION ||
    typeof request.url !== "string" ||
    request.url.length > MAX_URL_BYTES ||
    Buffer.byteLength(request.url) > MAX_URL_BYTES ||
    response?.version !== CORE_HTTP_VERSION ||
    !Number.isInteger(response.status) ||
    response.status < 100 ||
    response.status > 599 ||
    typeof response.body !== "string" ||
    response.body.length > EVIDENCE_BODY_LIMIT ||
    Buffer.byteLength(response.body) > EVIDENCE_BODY_LIMIT
  ) {
    return;
  }
  const url = URL.parse(request.url);
  if (!(url && ["http:", "https:"].includes(url.protocol)) || url.username || url.password || url.hash) {
    return;
  }
  url.searchParams.sort();
  let body: JsonObject | undefined;
  try {
    body = object(JSON.parse(response.body));
  } catch {
    // A complete but malformed wire body cannot satisfy a structured response assertion.
  }
  return { url, body, status: response.status, alias: request.credentialAlias };
}

function record(value: unknown) {
  const row = object(value);
  return row?.object === "record" &&
    typeof row.id === "string" &&
    row.id.length > 0 &&
    typeof row.stream === "string" &&
    row.stream.length > 0 &&
    typeof row.instance_id === "string" &&
    row.instance_id.length > 0 &&
    row.deleted !== true &&
    object(row.data)
    ? { id: row.id, stream: row.stream, instance: row.instance_id, expanded: object(row.expanded) }
    : undefined;
}

type RecordIdentity = NonNullable<ReturnType<typeof record>>;

function sameRecord(left: RecordIdentity, right: RecordIdentity) {
  return left.id === right.id && left.stream === right.stream && left.instance === right.instance;
}

function identifies(parent: RecordIdentity, url: URL, streamsUrl: URL): boolean {
  const path = DETAIL_PATH.exec(url.pathname)?.groups;
  const instances = url.searchParams.getAll("instance_id");
  if (
    new URL("../../", url).href !== streamsUrl.href ||
    !path ||
    instances.length > 1 ||
    [...url.searchParams.keys()].some((key) => key !== "instance_id")
  ) {
    return false;
  }
  try {
    return (
      decodeURIComponent(path.stream ?? "") === parent.stream &&
      decodeURIComponent(path.id ?? "") === parent.id &&
      (instances.length === 0 || instances[0] === parent.instance)
    );
  } catch {
    return false;
  }
}

function related(parent: RecordIdentity, relation: string): RecordIdentity[] {
  const value = parent.expanded?.[relation];
  return (Array.isArray(value) ? value : [value])
    .map(record)
    .filter((row): row is RecordIdentity => row !== undefined && row.instance === parent.instance);
}

function ownerListChild(
  exchange: RecordedDetailExpansionExchange | undefined,
  alias: string,
  detailUrl: URL,
  parent: RecordIdentity,
  relation: string
) {
  const list = capture(exchange, "owner");
  const expected = new URL(detailUrl);
  expected.pathname = expected.pathname.slice(0, expected.pathname.lastIndexOf("/"));
  expected.search = "";
  expected.searchParams.set(EXPAND, relation);
  if (list?.url.href !== expected.href || list.alias !== alias || list.status !== 200 || !list.body) {
    return;
  }
  const page = validateListEnvelope(list.body);
  if (page.kind !== "valid") {
    return;
  }
  const matchingParent = page.data.map(record).find((row) => row && sameRecord(row, parent));
  const relationValue = matchingParent?.expanded?.[relation];
  const child = record(Array.isArray(relationValue) && relationValue.length === 1 ? relationValue[0] : relationValue);
  return child?.instance === parent.instance ? child : undefined;
}

function compareDetail(transcript: DetailExpansionTranscript, kind: CredentialKind, streamsUrl: URL): Finding {
  const facet = `${kind} detail expand[]`;
  const comparison = transcript[kind];
  const plain = capture(comparison?.plain, kind);
  const parent = record(plain?.body);
  if (plain?.status !== 200 || !parent || !identifies(parent, plain.url, streamsUrl) || parent.expanded) {
    return unobserved(facet, "No working ordinary detail control for this credential and record.");
  }
  const expanded = capture(comparison?.expanded, kind);
  const relations = expanded?.url.searchParams.getAll(EXPAND);
  const relation = relations?.[0];
  if (!expanded || expanded.alias !== plain.alias || relations?.length !== 1 || !relation?.trim()) {
    return unobserved(facet, "No same-credential Core detail capture with one named expansion.");
  }
  expanded.url.searchParams.delete(EXPAND);
  if (expanded.url.href !== plain.url.href) {
    return unobserved(facet, "The detail request changed more than adding expand[].");
  }
  if (expansionValidationUnavailable(expanded.status)) {
    return unobserved(facet, `HTTP ${expanded.status} did not establish an authenticated expansion decision.`);
  }
  if (kind === "client") {
    const error = object(expanded.body?.error);
    if (
      expanded.status === 400 &&
      error?.param !== undefined &&
      error.param !== null &&
      !["expand", "expand[]", "expand[0]"].includes(String(error.param))
    ) {
      return unobserved(facet, "The refusal identifies a different request parameter.");
    }
    return expanded.status === 400 &&
      error?.code === "invalid_request" &&
      error.type === "invalid_request_error" &&
      !Object.hasOwn(expanded.body ?? {}, "data") &&
      !Object.hasOwn(expanded.body ?? {}, "expanded")
      ? verified(facet, "The recorded client detail returned HTTP 400 invalid_request.")
      : violated(facet, `Expected HTTP 400 invalid_request without record data. Recorded HTTP ${expanded.status}.`);
  }

  const child = ownerListChild(transcript.owner?.expandedList, plain.alias, plain.url, parent, relation);
  if (!child) {
    return unobserved(
      facet,
      "No ordinary owner list established support for this relation and a single related record."
    );
  }
  const row = record(expanded.body);
  return expanded.status === 200 &&
    row &&
    sameRecord(row, parent) &&
    related(row, relation).some((r) => sameRecord(r, child))
    ? verified(facet, "The owner detail returned the same parent and related record as the ordinary list.")
    : violated(
        facet,
        `Expected the owner detail to return the parent and observed related record. Recorded HTTP ${expanded.status}.`
      );
}

export function evaluateClientDetailExpansion(transcript: DetailExpansionTranscript, streamsUrl: URL): Evaluation {
  return { findings: [compareDetail(transcript, "client", streamsUrl)], problems: [] };
}

export function evaluateOwnerDetailExpansion(transcript: DetailExpansionTranscript, streamsUrl: URL): Evaluation {
  return { findings: [compareDetail(transcript, "owner", streamsUrl)], problems: [] };
}
