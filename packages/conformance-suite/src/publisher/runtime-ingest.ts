// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 4.2 says an ingest or write interface that receives a differing append-only record MUST report the conflict to the
// producer (4.2-2a) and SHOULD make it visible to the owner (4.2-2b). Core defines no ingest interface: a profile does.
// This check therefore takes the profile's conflict form as input and sends the writes itself. It captures each exchange
// (the request it sent, the status and the body that came back) and decides from those captures only. Nothing the runtime
// says about itself, and no flag it sets, takes part.
//
// The exchanges, in order: read the owner's conflict view (the baseline), write a record, write the same data again (the
// control: an equal retry is idempotent and is never a conflict), write differing data under the same key (the producer's
// exchange), read the owner's conflict view again.

import { isNonDecision } from "../harness/http.ts";
import type { Finding } from "./finding.ts";

/** What the profile that defines the ingest says a conflict looks like to a producer and to the owner. */
export interface IngestConflictForm {
  /** The producer's response to a differing write: this status, and a JSON body whose `error` is this code. */
  readonly conflictCode: string;
  readonly conflictStatus: number;
  /** Where the owner reads conflicts (GET), and the path a producer writes to (POST `{key, data}`). */
  readonly ownerPath: string;
  readonly writePath: string;
}

export const REFERENCE_INGEST_FORM: IngestConflictForm = {
  conflictStatus: 409,
  conflictCode: "conflict",
  writePath: "/ingest/contacts",
  ownerPath: "/owner/conflicts",
};

export interface Captured {
  readonly body: unknown;
  readonly method: string;
  readonly path: string;
  readonly status: number;
}

async function capture(base: string, method: string, path: string, payload?: unknown): Promise<Captured> {
  try {
    const response = await fetch(new URL(path, base), {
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

const conflictListed = (body: unknown, key: string): boolean => {
  const list = field(body, "conflicts");
  return Array.isArray(list) && list.some((entry) => field(entry, "key") === key);
};

const reportsConflict = (reply: Captured, form: IngestConflictForm) =>
  reply.status === form.conflictStatus && field(reply.body, "error") === form.conflictCode;

/** The two findings, and the exchanges they were decided from. */
export interface IngestObservation {
  readonly exchanges: readonly Captured[];
  readonly findings: readonly Finding[];
}

export async function observeIngestConflict(base: string, form: IngestConflictForm): Promise<IngestObservation> {
  const key = "sample";
  const write = (data: string) => capture(base, "POST", form.writePath, { key, data });
  const before = await capture(base, "GET", form.ownerPath);
  const first = await write("original");
  const retry = await write("original");
  const differing = await write("replacement");
  const after = await capture(base, "GET", form.ownerPath);
  const exchanges = [before, first, retry, differing, after];

  const incomplete = (rule: string, reason: string): Finding => ({ rule, status: "incomplete", reason });
  const baselineOk = first.status === 200 && retry.status === 200 && !reportsConflict(retry, form);
  let producer: Finding;
  if (!baselineOk) {
    producer = incomplete(
      "4.2-2a",
      `the-original-write-or-its-equal-retry-was-not-accepted-as-idempotent: ${first.status}, ${retry.status}`
    );
  } else if (isNonDecision(differing.status) || differing.status === 401 || differing.status === 403) {
    producer = incomplete("4.2-2a", `the-differing-write-got-no-decision: ${differing.status}`);
  } else if (reportsConflict(differing, form)) {
    producer = { rule: "4.2-2a", status: "pass", reason: `conflict-reported-to-the-producer: ${differing.status}` };
  } else {
    producer = {
      rule: "4.2-2a",
      status: "fail",
      reason: `differing-write-answered-${differing.status}-with-error-${JSON.stringify(field(differing.body, "error") ?? null)}`,
    };
  }

  let owner: Finding;
  if (before.status !== 200 || after.status !== 200 || !Array.isArray(field(before.body, "conflicts"))) {
    owner = incomplete("4.2-2b", `the-owner-view-was-not-readable: ${before.status}, ${after.status}`);
  } else if (conflictListed(before.body, key)) {
    owner = incomplete("4.2-2b", "the-owner-view-listed-the-conflict-before-the-differing-write");
  } else if (!baselineOk || isNonDecision(differing.status)) {
    owner = incomplete("4.2-2b", "the-differing-write-did-not-reach-the-ingest");
  } else if (conflictListed(after.body, key)) {
    owner = { rule: "4.2-2b", status: "pass", reason: "the-conflict-is-visible-to-the-owner-after-the-write-only" };
  } else {
    owner = { rule: "4.2-2b", status: "fail", reason: "the-owner-view-does-not-list-the-conflict" };
  }
  return { exchanges, findings: [producer, owner] };
}
