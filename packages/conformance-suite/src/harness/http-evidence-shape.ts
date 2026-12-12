// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { EVIDENCE_BODY_LIMIT } from "../report/result.ts";

const REDACTED = "<redacted>";
const MEDIA_TYPES = new Set([
  "application/json",
  "application/problem+json",
  "application/octet-stream",
  "application/pdf",
  "application/x-www-form-urlencoded",
  "text/plain",
  "text/html",
  "image/jpeg",
  "image/png",
]);

/** Keep header names, not values. Content-type is reduced to a public media-type token. */
export function captureHeaders(headers: Headers | Record<string, string>): Record<string, string> {
  const entries = headers instanceof Headers ? [...headers.entries()] : Object.entries(headers);
  return Object.fromEntries(
    entries.map(([key, value]) => {
      const name = key.toLowerCase();
      const mediaType = name === "content-type" ? value.split(";", 1)[0]?.trim().toLowerCase() : undefined;
      return [name, mediaType && MEDIA_TYPES.has(mediaType) ? mediaType : REDACTED];
    })
  );
}

// Keys from the public exchange grammar. A target can put secret text in a
// property name as well as in its value, so all other keys share one anonymous
// bucket. Its entries still retain presence, boolean values and nested types.
const FIELDS = new Set([
  "access_token",
  "declaration_version",
  "instance_id",
  "instance_ids",
  "resources",
  "since",
  "source_declaration",
  "time_constraint",
  "until",
  "version",
  "active",
  "authorization_details",
  "authorization_endpoint",
  "blob_ref",
  "client_id",
  "client_secret",
  "code",
  "connector_id",
  "cursor",
  "data",
  "detail",
  "error",
  "error_description",
  "expanded",
  "expires_in",
  "fetch_url",
  "grant",
  "has_more",
  "id",
  "id_token",
  "issuer",
  "message",
  "next",
  "next_changes_since",
  "next_cursor",
  "object",
  "param",
  "pdpp_core_query_base",
  "pdpp_grant_lifecycle_endpoint",
  "pdpp_processing_permissions_supported",
  "pushed_authorization_request_endpoint",
  "records",
  "refresh_token",
  "registration_endpoint",
  "request_uri",
  "resource",
  "revocation_endpoint",
  "scope",
  "state",
  "status",
  "streams",
  "token_endpoint",
  "token_type",
  "type",
]);
const ERROR_CODES = new Set([
  "access_denied",
  "cursor_expired",
  "field_not_granted",
  "invalid_client",
  "invalid_cursor",
  "invalid_expand",
  "invalid_grant",
  "invalid_request",
  "invalid_scope",
  "invalid_token",
  "rate_limit_exceeded",
  "temporarily_unavailable",
  "unauthorized_client",
  "unsupported_grant_type",
]);
const ERROR_TYPES = new Set([
  "api_error",
  "authentication_error",
  "gone_error",
  "invalid_request_error",
  "permission_error",
]);
// Members whose text decides cases and holds no credential: a declaration version, an instance handle, a stream or
// field name, a resource key, a time bound. Their short plain strings are kept; a credential-shaped run is not.
const PUBLIC_VALUE_KEYS = new Set([
  "declaration_version",
  "instance_id",
  "instance_ids",
  "resources",
  "since",
  "until",
  "version",
]);
const PLAIN_VALUE = /^[\w .:@/+=,%"[\]\\-]{1,96}$/u;
const SECRET_SHAPE = /(?:^eyJ|[A-Za-z0-9+/_-]{40,}|bearer\s)/iu;
// A protocol error code outside the closed list is a short lowercase snake_case phrase (grant_expired). A bare
// word or free text is not kept.
const ERROR_CODE_WORD = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/u;
const MAX_SHAPE_NODES = 256;
const MAX_SHAPE_DEPTH = 12;

function allowedEnum(value: string, key: string, parent: string): boolean {
  if (parent === "error") {
    return (key === "code" && isErrorCodeWord(value)) || (key === "type" && ERROR_TYPES.has(value));
  }
  return parent === "" && key === "error" && isErrorCodeWord(value);
}

function isErrorCodeWord(value: string): boolean {
  return ERROR_CODES.has(value) || (value.length <= 64 && ERROR_CODE_WORD.test(value));
}

const BEARER_OR_JWT = /^eyJ|bearer\s/iu;

/**
 * An opaque handle (an instance handle too long to show) is named by its length and a short digest, so two of them can
 * be told apart or found equal without copying either. A bearer or JWT shape gets no fingerprint.
 */
export function handleFingerprint(value: string): string | undefined {
  if (BEARER_OR_JWT.test(value) || value.length > 512) {
    return;
  }
  return `<handle ${value.length} chars sha256:${createHash("sha256").update(value).digest("hex").slice(0, 8)}>`;
}
const FINGERPRINT = /^<handle \d+ chars sha256:[0-9a-f]{8}>$/u;
const HANDLE_KEYS = new Set(["instance_id", "instance_ids"]);

function publicValue(value: string, key: string): boolean {
  return PUBLIC_VALUE_KEYS.has(key) && PLAIN_VALUE.test(value) && !SECRET_SHAPE.test(value);
}

function shownString(value: string, key: string): string {
  if (publicValue(value, key)) {
    return value;
  }
  if (HANDLE_KEYS.has(key)) {
    return FINGERPRINT.test(value) ? value : (handleFingerprint(value) ?? "<string>");
  }
  return "<string>";
}

interface ShapeContext {
  remaining: number;
}

function arrayShape(value: unknown[], context: ShapeContext, depth: number, key: string): unknown[] {
  const entries: unknown[] = [];
  // The members of a list of plain public values keep the list's name, so they are read like the list.
  const itemKey = PUBLIC_VALUE_KEYS.has(key) ? key : "<item>";
  for (const member of value) {
    entries.push(visit(member, context, itemKey, "<array>", depth + 1));
    if (context.remaining <= 0) {
      break;
    }
  }
  return entries;
}

function objectShape(value: object, context: ShapeContext, key: string, depth: number): object {
  const entries: [string, unknown][] = [];
  const other: unknown[] = [];
  for (const [name, member] of Object.entries(value)) {
    if (FIELDS.has(name)) {
      entries.push([name, visit(member, context, name, key, depth + 1)]);
    } else {
      other.push(visit(member, context, "<field>", key, depth + 1));
    }
    if (context.remaining <= 0) {
      break;
    }
  }
  if (other.length) {
    entries.push(["<fields>", other]);
  }
  return Object.fromEntries(entries);
}

function visit(value: unknown, context: ShapeContext, key = "", parent = "", depth = 0): unknown {
  if (context.remaining <= 0 || depth >= MAX_SHAPE_DEPTH) {
    return "<truncated>";
  }
  context.remaining -= 1;
  if (typeof value === "string") {
    return allowedEnum(value, key, parent) ? value : shownString(value, key);
  }
  if (typeof value === "number") {
    return key === "version" ? value : "<number>";
  }
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return arrayShape(value, context, depth, key);
  }
  return typeof value === "object" ? objectShape(value, context, key, depth) : "<unknown>";
}

/** Project decoded JSON only. No body string is copied except a closed protocol enum. */
export function captureBodyShape(json: unknown, hadBody: boolean): string {
  if (json === undefined) {
    return hadBody ? "<non-json>" : "";
  }
  const shape = JSON.stringify(visit(json, { remaining: MAX_SHAPE_NODES }));
  return shape.length <= EVIDENCE_BODY_LIMIT ? shape : JSON.stringify("<truncated>");
}

/**
 * The request an adapter itself made to obtain a capture: the method, the URL it sent to, and the
 * names (never the values) of the headers it sent. No body and no header value is recorded here, so a
 * capture cannot carry a credential. Where an adapter reaches the exchange through a library call that
 * hides the final URL, it records the URL it configured for that call.
 */
export interface CapturedRequest {
  readonly headerNames?: readonly string[];
  readonly method: string;
  readonly url: string;
}

/**
 * One exchange an adapter made and handed back: the request it made beside the status and the body.
 * Every capture contract that returns a parsed status and body extends this, so a verdict that rests
 * on the capture can cite the exchange rather than a label. A capture without `request` is not a
 * recorded exchange and cannot back a verdict.
 */
export interface CapturedExchange {
  readonly body?: unknown;
  readonly headers?: readonly (readonly [string, string])[];
  readonly request?: CapturedRequest | undefined;
  readonly status: number;
}

/** Header names only; every value is redacted, and a content type reduces to a public media type. */
export function captureHeaderNames(names: readonly string[] | undefined): Record<string, string> {
  return captureHeaders(Object.fromEntries((names ?? []).map((name) => [name, ""])));
}
