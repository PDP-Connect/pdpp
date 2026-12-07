// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Evidence } from "../report/result.ts";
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
const MAX_SHAPE_NODES = 256;
const MAX_SHAPE_DEPTH = 12;

function allowedEnum(value: string, key: string, parent: string): boolean {
  if (parent === "error") {
    return (key === "code" && ERROR_CODES.has(value)) || (key === "type" && ERROR_TYPES.has(value));
  }
  return parent === "" && key === "error" && ERROR_CODES.has(value);
}

interface ShapeContext {
  remaining: number;
}

function arrayShape(value: unknown[], context: ShapeContext, depth: number): unknown[] {
  const entries: unknown[] = [];
  for (const member of value) {
    entries.push(visit(member, context, "<item>", "<array>", depth + 1));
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
    return allowedEnum(value, key, parent) ? value : "<string>";
  }
  if (typeof value === "number") {
    return "<number>";
  }
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return arrayShape(value, context, depth);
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
 * A response that a case did not receive as a suite request, but that the target's adapter captured
 * and handed back: its status, header names and media types, and body shape. The request line is the
 * caller's label, because the suite did not send the request. An absent body is marked, never shown
 * as an empty one.
 */
export function capturedResponseEvidence(
  label: string,
  response: {
    readonly status: number;
    readonly body?: unknown;
    readonly headers?: readonly (readonly [string, string])[];
  }
): Evidence {
  return {
    request: { method: "CAPTURED", url: label, headers: {} },
    response: {
      status: response.status,
      headers: captureHeaders(
        new Headers((response.headers ?? []).map(([name, value]): [string, string] => [name, value]))
      ),
      body: response.body === undefined ? "<not-captured>" : captureBodyShape(response.body, true),
    },
  };
}
