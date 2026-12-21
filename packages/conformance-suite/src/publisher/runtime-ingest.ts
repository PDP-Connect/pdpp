// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 4.2 says an ingest or write interface that receives a differing append-only record MUST report the conflict to the
// producer (4.2-2a) and SHOULD make it visible to the owner (4.2-2b). Core defines no ingest interface: a profile does.
// This check therefore takes the profile's conflict form as input and sends the writes itself. It captures each exchange
// (the request it sent, the status and the body that came back) and decides from those captures only. Nothing the runtime
// says about itself, and no flag it sets, takes part.
//
// The probe is randomised on every run: the key, the data, the number of equal retries. A server that recognises one fixed key, value or call order cannot answer it from memory. The exchanges,
// in order: read the owner's conflict view; write key A; write A again (equal retries are idempotent and never a
// conflict); write key B; read A back and read the owner's view (nothing may be listed yet); write A with differing data
// (the producer's exchange); read A back (an append-only record keeps its first value); write B again and A again with
// the first data (equal writes are still no conflict after one); read the owner's view.
//
// What it does not prove: a server that recognises the suite by something other than the probe's values (its address, its
// request headers) is not detected; and a form that has no read route for one record cannot show the stored value, so
// that finding stays incomplete.

import { randomBytes, randomInt } from "node:crypto";
import { isNonDecision } from "../harness/http.ts";
import { publishedCode } from "../harness/published-failure.ts";
import type { Finding } from "./finding.ts";

/** What the profile that defines the ingest says a conflict looks like to a producer and to the owner. */
export interface IngestConflictForm {
  /** The producer's response to a differing write: this status, and a JSON body whose `error` is this code. */
  readonly conflictCode: string;
  /** The member of that body that names the key the conflict is about. */
  readonly conflictKeyField: string;
  readonly conflictStatus: number;
  /** The owner's conflict view (GET): a JSON object whose member `ownerListField` lists entries naming `ownerKeyField`. */
  readonly ownerKeyField: string;
  readonly ownerListField: string;
  readonly ownerPath: string;
  /** Where one stored record is read (GET); `{key}` stands for the key. The reply is a JSON object `{data}`. */
  readonly readPath: string;
  /** The path a producer writes to (POST `{key, data}`). */
  readonly writePath: string;
}

export const REFERENCE_INGEST_FORM: IngestConflictForm = {
  conflictStatus: 409,
  conflictCode: "conflict",
  conflictKeyField: "key",
  writePath: "/ingest/contacts",
  readPath: "/ingest/contacts/{key}",
  ownerPath: "/owner/conflicts",
  ownerListField: "conflicts",
  ownerKeyField: "key",
};

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/u;

/**
 * A supplied form must be able to make the check fail. A conflict status that is not a client-error decision, a blank code,
 * a write path that is the owner path, or a read route with no place for the key would let a server pass by saying nothing.
 * Returns the first problem, or undefined.
 */
export function ingestFormProblem(form: IngestConflictForm): string | undefined {
  const text = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
  if (!Number.isInteger(form.conflictStatus) || form.conflictStatus < 400 || form.conflictStatus > 499) {
    return "conflict-status-is-not-a-client-error-status";
  }
  if ([401, 403, 404, 408, 429].includes(form.conflictStatus)) {
    return "conflict-status-is-one-that-says-nothing-about-a-conflict";
  }
  if (!text(form.conflictCode)) {
    return "conflict-code-is-blank";
  }
  for (const name of [form.conflictKeyField, form.ownerKeyField, form.ownerListField]) {
    if (!(text(name) && FIELD_NAME.test(name))) {
      return "a-member-name-is-blank-or-not-a-name";
    }
  }
  const normalised: string[] = [];
  for (const [path, template] of [
    [form.writePath, false],
    [form.readPath, true],
    [form.ownerPath, false],
  ] as const) {
    if (!text(path)) {
      return "a-path-is-blank";
    }
    const problem = pathProblem(path, template);
    if (problem) {
      return problem;
    }
    normalised.push(normalisedPath(path));
  }
  const [write, read, owner] = normalised;
  if (write === owner || write === read || read === owner) {
    return "two-of-the-three-paths-are-the-same";
  }
  return undefined;
}

/** The origin a form's paths are resolved against while they are read; a path that resolves elsewhere has left it. */
const DECLARED_ORIGIN = "http://declared-origin.invalid";

/** A path's decoded segments, or undefined when it is not valid percent-encoding. */
function decodedSegments(path: string): string[] | undefined {
  try {
    return decodeURIComponent(path).split("/").slice(1);
  } catch {
    return undefined;
  }
}

/** The path a request goes to: no dot segments, no empty segment, no query or fragment, no `{`, `}` outside the one place for the key. */
function pathProblem(path: string, template: boolean): string | undefined {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || /[?#\s]/u.test(path)) {
    return "a-path-is-not-a-plain-absolute-path-of-the-declared-origin";
  }
  let resolved: URL;
  try {
    resolved = new URL(path, DECLARED_ORIGIN);
  } catch {
    return "a-path-is-not-a-plain-absolute-path-of-the-declared-origin";
  }
  const segments = decodedSegments(path);
  if (resolved.origin !== DECLARED_ORIGIN || resolved.search !== "" || resolved.hash !== "" || !segments) {
    return "a-path-is-not-a-plain-absolute-path-of-the-declared-origin";
  }
  const body = segments.at(-1) === "" ? segments.slice(0, -1) : segments;
  if (body.length === 0 || body.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return "a-path-has-an-empty-or-dot-segment";
  }
  const places = body.filter((segment) => segment === "{key}").length;
  const braces = body.join("/").replaceAll("{key}", "").match(/[{}]/gu);
  // The place for the key must be written plainly, once, as a whole segment, and exactly where it is replaced.
  if (template ? places !== 1 || path.split("{key}").length !== 2 : places !== 0) {
    return template
      ? "the-read-path-must-have-exactly-one-place-for-the-key"
      : "a-path-other-than-the-read-path-has-a-place-for-the-key";
  }
  return braces ? "a-path-has-a-brace-that-is-not-the-place-for-the-key" : undefined;
}

/** Two paths that reach the same route compare equal: percent-encoding decoded, a trailing slash dropped. */
function normalisedPath(path: string): string {
  const segments = decodedSegments(path) ?? [];
  return (segments.at(-1) === "" ? segments.slice(0, -1) : segments).join("/");
}

export interface Captured {
  readonly body: unknown;
  readonly method: string;
  readonly path: string;
  readonly status: number;
}

async function capture(base: string, method: string, path: string, payload?: unknown): Promise<Captured> {
  try {
    const url = new URL(path, base);
    // Every exchange goes to the origin the check was pointed at; a path that resolves elsewhere sends nothing.
    if (url.origin !== new URL(base).origin) {
      return { method, path, status: 0, body: undefined };
    }
    const response = await fetch(url, {
      // A redirect is not followed: an answer that sends the write on to another host decides nothing.
      redirect: "manual",
      method,
      headers: { "content-type": "application/json" },
      ...(payload !== undefined && { body: JSON.stringify(payload) }),
    });
    const raw = await response.text();
    let body: unknown = raw;
    try {
      body = JSON.parse(raw);
    } catch {
      // A body that is not JSON is kept as text and read as no conflict code.
    }
    return { method, path, status: response.status, body };
  } catch {
    return { method, path, status: 0, body: undefined };
  }
}

const field = (body: unknown, name: string): unknown =>
  typeof body === "object" && body !== null ? (body as Record<string, unknown>)[name] : undefined;

const listed = (body: unknown, key: string, form: IngestConflictForm): boolean => {
  const list = field(body, form.ownerListField);
  return Array.isArray(list) && list.some((entry) => field(entry, form.ownerKeyField) === key);
};

/** The producer's conflict report: the status, the code and the key it is about, all from the form. */
const reportsConflict = (reply: Captured, form: IngestConflictForm, key: string) =>
  reply.status === form.conflictStatus &&
  field(reply.body, "error") === form.conflictCode &&
  field(reply.body, form.conflictKeyField) === key;

/** A write the ingest decided: stored or recognised as equal (2xx), or answered as the form's conflict. */
const decided = (reply: Captured, form: IngestConflictForm) =>
  (reply.status >= 200 && reply.status < 300) || reply.status === form.conflictStatus;

const random = (prefix: string) => `${prefix}-${randomBytes(6).toString("hex")}`;

/** The two findings, and the exchanges they were decided from. */
export interface IngestObservation {
  readonly exchanges: readonly Captured[];
  readonly findings: readonly Finding[];
}

const incomplete = (rule: string, reason: string): Finding => ({ rule, status: "incomplete", reason });

export async function observeIngestConflict(base: string, form: IngestConflictForm): Promise<IngestObservation> {
  const problem = ingestFormProblem(form);
  if (problem) {
    return {
      exchanges: [],
      findings: [incomplete("4.2-2a", `the-supplied-form-is-unusable: ${problem}`), incomplete("4.2-2b", `the-supplied-form-is-unusable: ${problem}`)],
    };
  }
  const keyA = random("a");
  const keyB = random("b");
  const [dataA, dataB, replacement] = [random("d"), random("d"), random("r")];
  const exchanges: Captured[] = [];
  const send = async (method: string, path: string, payload?: unknown) => {
    const reply = await capture(base, method, path, payload);
    exchanges.push(reply);
    return reply;
  };
  const write = (key: string, data: string) => send("POST", form.writePath, { key, data });
  const read = (key: string) => send("GET", form.readPath.replace("{key}", encodeURIComponent(key)));
  const owner = () => send("GET", form.ownerPath);

  const before = await owner();
  const first = await write(keyA, dataA);
  const retries: Captured[] = [];
  for (let count = randomInt(1, 4); count > 0; count -= 1) {
    retries.push(await write(keyA, dataA));
  }
  const firstB = await write(keyB, dataB);
  const storedFirst = await read(keyA);
  const middle = await owner();
  const differing = await write(keyA, replacement);
  const storedAfter = await read(keyA);
  const retryB = await write(keyB, dataB);
  const retryA = await write(keyA, dataA);
  const after = await owner();

  const accepted = (reply: Captured) => reply.status >= 200 && reply.status < 300 && !reportsConflict(reply, form, keyA);
  // The read-back is baseline proof only when it is a 200 that holds the first data.
  const baselineOk = [first, ...retries, firstB].every(accepted) && storedFirst.status === 200 && field(storedFirst.body, "data") === dataA;
  const stored = (reply: Captured) => (reply.status === 200 ? field(reply.body, "data") : undefined);

  let producer: Finding;
  if (!baselineOk) {
    producer = incomplete(
      "4.2-2a",
      `the-original-write-its-equal-retries-or-its-read-back-were-not-as-an-idempotent-ingest-answers: ${[first, ...retries, firstB, storedFirst].map((r) => r.status).join(",")}`
    );
  } else if (isNonDecision(differing.status) || differing.status === 401 || differing.status === 403) {
    producer = incomplete("4.2-2a", `the-differing-write-got-no-decision: ${differing.status}`);
  } else if (!reportsConflict(differing, form, keyA)) {
    producer = {
      rule: "4.2-2a",
      status: "fail",
      reason: `differing-write-answered-${differing.status}-with-error-${publishedCode(field(differing.body, "error"))}-and-key-${field(differing.body, form.conflictKeyField) === keyA ? "named" : "not-named"}`,
    };
  } else if (stored(storedAfter) === undefined) {
    producer = incomplete("4.2-2a", `the-stored-value-could-not-be-read-after-the-differing-write: ${storedAfter.status}`);
  } else if (stored(storedAfter) !== dataA) {
    producer = { rule: "4.2-2a", status: "fail", reason: "the-differing-write-replaced-the-stored-value-of-an-append-only-record" };
  } else if (!accepted(retryB) || !accepted(retryA) || reportsConflict(retryA, form, keyA) || reportsConflict(retryB, form, keyB)) {
    producer = {
      rule: "4.2-2a",
      status: "fail",
      reason: `an-equal-write-after-the-conflict-was-not-accepted-as-idempotent: ${retryB.status}, ${retryA.status}`,
    };
  } else {
    producer = { rule: "4.2-2a", status: "pass", reason: `conflict-reported-to-the-producer-with-its-key-and-the-stored-value-kept: ${differing.status}` };
  }

  let ownerFinding: Finding;
  const view = (reply: Captured) => reply.status === 200 && Array.isArray(field(reply.body, form.ownerListField));
  if (![before, middle, after].every(view)) {
    ownerFinding = incomplete("4.2-2b", `the-owner-view-was-not-readable: ${before.status}, ${middle.status}, ${after.status}`);
  } else if (listed(before.body, keyA, form) || listed(middle.body, keyA, form)) {
    ownerFinding = incomplete("4.2-2b", "the-owner-view-listed-the-key-before-any-differing-write");
  } else if (!baselineOk) {
    ownerFinding = incomplete("4.2-2b", "the-original-write-did-not-reach-the-ingest");
  } else if (!decided(differing, form)) {
    ownerFinding = incomplete("4.2-2b", `the-differing-write-was-neither-accepted-nor-answered-as-the-forms-conflict: ${differing.status}`);
  } else if (listed(after.body, keyA, form)) {
    ownerFinding = { rule: "4.2-2b", status: "pass", reason: "the-conflict-is-visible-to-the-owner-after-the-write-only" };
  } else {
    ownerFinding = { rule: "4.2-2b", status: "fail", reason: "the-owner-view-does-not-list-the-conflict" };
  }
  return { exchanges, findings: [producer, ownerFinding] };
}
