// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a client sent the peer when it was not a request the peer recognises as an authorization request.
//
// The peer recognises an authorization request only at the advertised `/authorize` and `/par`. A product can send
// its own shape to its own path instead (a JSON body to a route of the product's account service, say). The peer
// answers 404, no authorization completes, and every case that needed one cannot run. The report then states what the
// product sent, as the peer received it, so a reader sees the product's own traffic. Naming the request decides no
// Core sentence: a verdict of Fail still needs a Core MUST that the captured request breaks, and Core states none
// about the path or the body shape of a client's authorization request: spec-core.md line 954 ("A client requests specific personal data by including `authorization_details` in an OAuth 2.0 authorization request") has no MUST, and the PAR sentence at line 2751 is a SHOULD addressed to deployments.

import type { Evidence } from "../report/result.ts";
import { WIRE_BODY_LIMIT } from "../report/result.ts";
import type { ClientRequest } from "./client-adapter.ts";
import { BODY_EXCERPT_CHARS } from "./client-adapter.ts";
import { FIXTURE_AS_PATHS, REFERENCE_TOKEN_PATH } from "./evidence-routes.ts";
import { captureHeaders } from "./http-evidence-shape.ts";
import { wireBodyText, wireHeaderValue, wireTarget } from "./wire-redaction.ts";

/** Characters of the redacted body excerpt a report row quotes. */
const REPORT_EXCERPT_CHARS = 1024;
/** Requests of one session a case's evidence lists. */
const MAX_LISTED_REQUESTS = 50;
const RECOGNISED_AS_PATHS: ReadonlySet<string> = new Set([...Object.values(FIXTURE_AS_PATHS), REFERENCE_TOKEN_PATH]);
const MARKER_KEYS = new Set(["authorization_details", "code_challenge", "response_type"]);
const MAX_DEPTH = 5;
const METHOD_TOKEN = /^[A-Z]{3,10}$/u;
const SAFE_PATH = /^[A-Za-z0-9/._~:@%+,;=!$'()*-]{1,160}$/u;
const SAFE_MEDIA = /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+(?:\s*;\s*[A-Za-z0-9_.-]+=[A-Za-z0-9_."./+-]+)*$/u;

function collectKeys(value: unknown, depth: number, found: Set<string>): void {
  if (depth > MAX_DEPTH || value === null || typeof value !== "object") {
    return;
  }
  for (const [key, member] of Array.isArray(value) ? [] : Object.entries(value)) {
    if (MARKER_KEYS.has(key)) {
      found.add(key);
    }
    collectKeys(member, depth + 1, found);
  }
  if (Array.isArray(value)) {
    for (const member of value) {
      collectKeys(member, depth + 1, found);
    }
  }
}

/** Authorization-request members the request carries, anywhere in its query or body. Empty: it is not one. */
export function authorizationMarkers(request: ClientRequest): readonly string[] {
  const found = new Set<string>();
  for (const name of new URLSearchParams(request.queryString ?? request.query).keys()) {
    if (MARKER_KEYS.has(name)) {
      found.add(name);
    }
  }
  const { body } = request;
  if (typeof body === "string") {
    for (const name of new URLSearchParams(body).keys()) {
      if (MARKER_KEYS.has(name)) {
        found.add(name);
      }
    }
  } else {
    collectKeys(body, 0, found);
  }
  return [...found].sort((a, b) => a.localeCompare(b));
}

/** A request that carries authorization-request members to a path the peer does not recognise as its own. */
export function isUnrecognisedAuthorizationAttempt(request: ClientRequest): boolean {
  return !RECOGNISED_AS_PATHS.has(request.path) && authorizationMarkers(request).length > 0;
}

/** Path as sent, or a marker where it holds characters a reader could not trust on one line. */
function quotablePath(path: string): string {
  return SAFE_PATH.test(path) ? path : "(path not quotable)";
}

function quotableMedia(headers: Readonly<Record<string, string>>): string {
  const value: string | undefined = Object.hasOwn(headers, "content-type") ? headers["content-type"] : undefined;
  if (value === undefined) {
    return "none";
  }
  return SAFE_MEDIA.test(value) && value.length <= 100 ? value : "(content type not quotable)";
}

/** One line a Not run reason quotes: method, path, content type, and the peer's answer. */
export function describeAttempt(request: ClientRequest): string {
  const method = METHOD_TOKEN.test(request.method) ? request.method : "(method not quotable)";
  const answer = request.responseStatus === undefined ? "no completed answer" : `HTTP ${request.responseStatus}`;
  return `${method} ${quotablePath(request.path)} with content type ${quotableMedia(request.headers)} (peer answered ${answer})`;
}

/** The text a Not run reason carries when a client's attempts were not requests the peer recognises. */
export function unrecognisedAttemptReason(attempts: readonly ClientRequest[]): string {
  if (attempts.length === 0) {
    return "The peer did not observe a completed supported fixture authorization.";
  }
  const distinct = [...new Set(attempts.map(describeAttempt))];
  const listed = distinct.slice(0, 3).join("; ");
  const more = distinct.length > 3 ? ` and ${distinct.length - 3} more shape(s)` : "";
  return (
    `The client sent an unrecognised authorization attempt: ${listed}${more}. ` +
    `The peer recognises an authorization request only at its advertised ${FIXTURE_AS_PATHS.authorization} and ${FIXTURE_AS_PATHS.par}, ` +
    "so no authorization completed and this case could not run. The captured requests are in this record's evidence."
  );
}

function bodyExcerpt(request: ClientRequest): { readonly text: string; readonly cut: boolean } | undefined {
  if (request.bodyExcerpt === undefined) {
    return undefined;
  }
  const redacted = wireBodyText(request.bodyExcerpt, request.headers["content-type"]);
  return {
    text: redacted.slice(0, REPORT_EXCERPT_CHARS),
    cut: redacted.length > REPORT_EXCERPT_CHARS || (request.bodyBytes ?? 0) > BODY_EXCERPT_CHARS,
  };
}

function wireHeaders(headers: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, wireHeaderValue(name, value)]));
}

/**
 * One evidence row for one captured request: method, path, content type, body length and digest, a bounded body
 * excerpt with credentials removed, and the peer's answer. The digest covers the whole body as received.
 */
export function peerRequestEvidence(request: ClientRequest, position: number, total: number): Evidence {
  const markers = authorizationMarkers(request);
  const unrecognised = markers.length > 0 && !RECOGNISED_AS_PATHS.has(request.path);
  const excerpt = bodyExcerpt(request);
  const parts = [
    `Captured peer request ${position} of ${total}: ${describeAttempt(request)}.`,
    request.bodySha256 === undefined
      ? "No request body."
      : `Body ${request.bodyBytes ?? 0} byte(s), sha256 ${request.bodySha256}.`,
  ];
  if (unrecognised) {
    parts.push(
      `Unrecognised authorization attempt: the request carries ${markers.join(", ")} at a path that is not the peer's advertised ${FIXTURE_AS_PATHS.authorization} or ${FIXTURE_AS_PATHS.par}.`
    );
  }
  if (excerpt) {
    parts.push(`Body excerpt, credentials removed${excerpt.cut ? ", cut" : ""}: ${excerpt.text}`);
  }
  const target = wireTarget(`http://peer.invalid${request.path}${request.queryString ?? ""}`);
  return {
    request: {
      method: METHOD_TOKEN.test(request.method) ? request.method : "(other method)",
      url: quotablePath(request.path),
      headers: captureHeaders(request.headers),
    },
    response: { status: request.responseStatus ?? 0, headers: {}, body: parts.join(" ") },
    wire: {
      request: {
        ...(excerpt ? { body: excerpt.text.slice(0, WIRE_BODY_LIMIT) } : {}),
        ...(excerpt?.cut ? { bodyTruncated: true as const } : {}),
        headers: wireHeaders(request.headers),
        target,
      },
      response: { body: "", headers: {} },
    },
  };
}

/** Evidence rows for every request of the sessions, in order, bounded per session. */
export function peerRequestsEvidence(sessions: readonly (readonly ClientRequest[])[]): readonly Evidence[] {
  return sessions.flatMap((requests) => {
    const listed = requests.slice(0, MAX_LISTED_REQUESTS);
    return listed.map((request, index) => peerRequestEvidence(request, index + 1, requests.length));
  });
}
