// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Absence probes: one ordinary request whose answer shows an optional feature is not offered.
//
// A target that declares "not offered" for an optional feature (a capability item) can add a probe for it: the
// request a client would make to use the feature, and the checks the answer must pass. The target sends the request
// once in setup and hands over what came back. The suite makes the judgment here, from the answer, never from a
// verdict the target supplies. This follows ISO/IEC 9646: the signed statement of what is not offered stays, and a
// run-time check supports it wherever an ordinary request can show it.
//
// A probe is not a proof that no code path anywhere offers the feature. It is one request whose answer would differ
// if the product offered the feature in the way Core describes. Every probe therefore carries `control` checks that
// show the answer is a real reading (right status, the member the absence is judged against is there); when a
// control fails the probe is `unobserved`, which never confirms anything.
//
// A target states an item that no ordinary request can show as `not-observable`, with the reason and the product
// reference. That keeps the signed declaration as the only basis for those items, and says so in the report.

import { createHash } from "node:crypto";

/** The request the target sent. The credential is a kind, never a value. */
export interface AbsenceProbeRequest {
  readonly credential: "none" | "owner" | "client" | "operator";
  readonly method: string;
  readonly url: string;
}

/** What the product answered. Only the digest of the body is kept in a report. */
export interface AbsenceProbeAnswer {
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly status: number;
}

/**
 * One check of an answer. A `control` check shows the answer is a real reading of the route; an `absence` check is the
 * one the feature's absence is judged by. Paths are dotted member names; a trailing `[]` names an array, and `[]` inside
 * a path applies the rest to every element.
 */
export type AbsenceCheck = { readonly role: "control" | "absence"; readonly why: string } & (
  | { readonly anyOf: readonly number[]; readonly kind: "status" }
  | { readonly kind: "member-present"; readonly path: string }
  | { readonly kind: "member-absent"; readonly path: string }
  | { readonly kind: "member-finite-number"; readonly path: string }
  | { readonly kind: "member-not-jwt"; readonly path: string }
  | { readonly kind: "member-empty-array"; readonly path: string }
  | { readonly kind: "member-nonempty-array"; readonly path: string }
  // flip:decl: a member the suite composed from several requests (run/flip-decl-procedures.ts) holds one scalar value.
  | { readonly kind: "member-equals"; readonly path: string; readonly value: boolean | number | string }
  | { readonly kind: "member-absent-or-empty-array"; readonly path: string }
  | { readonly kind: "header-absent"; readonly name: string }
  | { readonly kind: "header-present"; readonly name: string }
);

/** The common part of a probe row: which capability items it speaks for, and where the claim comes from. */
interface AbsenceProbeBase {
  /** The Core line that makes the feature optional. */
  readonly coreLine: number;
  /** The suite capability items (`basis.item` of a Not applicable record) this row speaks for. */
  readonly items: readonly [string, ...string[]];
  /** The declaration item as the target's declaration names it. */
  readonly pics: string;
  /** The product source that shows the feature is not offered, as `path:line`. */
  readonly productRef: string;
}

/** A probe the target sent: the request, the answer and the checks to judge it by. */
export interface RequestedAbsenceProbe extends AbsenceProbeBase {
  readonly answer: AbsenceProbeAnswer;
  readonly checks: readonly [AbsenceCheck, ...AbsenceCheck[]];
  readonly kind: "request";
  readonly label: string;
  readonly request: AbsenceProbeRequest;
}

/** An item no ordinary request can show. The signed declaration stays its only basis. */
export interface UnobservableAbsenceProbe extends AbsenceProbeBase {
  readonly kind: "not-observable";
  readonly reason: string;
}

/** A probe the target tried to send and could not (no credential, no seeded record). It confirms nothing. */
export interface UnsentAbsenceProbe extends AbsenceProbeBase {
  readonly kind: "unsent";
  readonly label: string;
  readonly why: string;
}

export type AbsenceProbeRow = RequestedAbsenceProbe | UnobservableAbsenceProbe | UnsentAbsenceProbe;

export type AbsenceProbeState = "passed" | "failed" | "unobserved" | "not-observable";

/** What a report says of one probe row. */
export interface AbsenceProbeFinding {
  readonly bodySha256?: string;
  readonly coreLine: number;
  readonly detail: string;
  readonly items: readonly string[];
  readonly label?: string;
  readonly pics: string;
  readonly productRef: string;
  readonly request?: AbsenceProbeRequest;
  /** Records Not applicable under one of the items in this report. They are confirmed only when the state is `passed`. */
  readonly rules: readonly string[];
  readonly state: AbsenceProbeState;
  readonly status?: number;
}

/** A Not applicable capability item in the report with no probe row at all: its rules are not confirmed. */
export interface OwedAbsenceProbe {
  readonly item: string;
  readonly rules: readonly string[];
}

export interface AbsenceProbeReport {
  readonly findings: readonly AbsenceProbeFinding[];
  readonly owed: readonly OwedAbsenceProbe[];
}

type Json = unknown;

function parseJson(text: string): Json {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return undefined;
  }
}

/** The values a path names. A trailing `[]` yields the array itself; an inner `[]` fans out over its elements. */
function valuesAt(root: Json, path: string): readonly Json[] | undefined {
  const parts = path.split(".");
  let current: readonly Json[] = [root];
  for (const [index, raw] of parts.entries()) {
    const fans = raw.endsWith("[]") && index < parts.length - 1;
    const name = raw.endsWith("[]") ? raw.slice(0, -2) : raw;
    const next: Json[] = [];
    for (const value of current) {
      if (typeof value !== "object" || value === null || Array.isArray(value) || !Object.hasOwn(value, name)) {
        return undefined;
      }
      const member = (value as Record<string, Json>)[name];
      if (!fans) {
        next.push(member);
      } else if (Array.isArray(member)) {
        next.push(...member);
      } else {
        return undefined;
      }
    }
    current = next;
  }
  return current;
}

/** For `absent`: is the path missing on every element it reaches? Elements that cannot hold the member count as missing. */
function absentEverywhere(root: Json, path: string): boolean {
  const parts = path.split(".");
  let current: readonly Json[] = [root];
  for (const [index, raw] of parts.entries()) {
    const last = index === parts.length - 1;
    const fans = raw.endsWith("[]") && !last;
    const name = raw.endsWith("[]") ? raw.slice(0, -2) : raw;
    const next: Json[] = [];
    for (const value of current) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        continue;
      }
      if (!Object.hasOwn(value, name)) {
        continue;
      }
      if (last) {
        return false;
      }
      const member = (value as Record<string, Json>)[name];
      if (fans) {
        if (Array.isArray(member)) {
          next.push(...member);
        }
      } else {
        next.push(member);
      }
    }
    current = next;
  }
  return true;
}

const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/u;

function headerValue(answer: AbsenceProbeAnswer, name: string): string | undefined {
  const wanted = name.toLowerCase();
  return Object.entries(answer.headers).find(([key]) => key.toLowerCase() === wanted)?.[1];
}

function holds(check: AbsenceCheck, answer: AbsenceProbeAnswer, body: Json): boolean {
  switch (check.kind) {
    case "status":
      return check.anyOf.includes(answer.status);
    case "header-present":
      return headerValue(answer, check.name) !== undefined;
    case "header-absent":
      return headerValue(answer, check.name) === undefined;
    case "member-present": {
      const found = valuesAt(body, check.path);
      return found !== undefined && found.length > 0 && found.every((value) => value !== null && value !== undefined);
    }
    case "member-absent":
      return absentEverywhere(body, check.path);
    case "member-finite-number": {
      const found = valuesAt(body, check.path);
      return found !== undefined && found.length > 0 && found.every((value) => typeof value === "number" && Number.isFinite(value));
    }
    case "member-not-jwt": {
      const found = valuesAt(body, check.path);
      return found !== undefined && found.length > 0 && found.every((value) => typeof value === "string" && value.length > 0 && !JWT_SHAPE.test(value));
    }
    case "member-nonempty-array": {
      const found = valuesAt(body, check.path);
      return found !== undefined && found.length > 0 && found.every((value) => Array.isArray(value) && value.length > 0);
    }
    case "member-equals": {
      const found = valuesAt(body, check.path);
      return found !== undefined && found.length > 0 && found.every((value) => value === check.value);
    }
    case "member-absent-or-empty-array": {
      // Core 1144: an absent list and an empty list both say "none supported". Anything else is a list that names a value.
      if (absentEverywhere(body, check.path)) return true;
      const found = valuesAt(body, check.path);
      return found !== undefined && found.length > 0 && found.every((value) => Array.isArray(value) && value.length === 0);
    }
    case "member-empty-array": {
      const found = valuesAt(body, check.path);
      return found !== undefined && found.length > 0 && found.every((value) => Array.isArray(value) && value.length === 0);
    }
    default:
      throw new Error("Unknown absence check.");
  }
}

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * Judge one answer by its own checks. A failed control makes the probe `unobserved`: the answer was not a real reading,
 * so it shows nothing either way. A failed absence check, with every control held, is the finding that matters: the
 * product answered as if it offers the feature.
 */
export function judgeAbsenceProbe(probe: RequestedAbsenceProbe): { readonly detail: string; readonly state: "passed" | "failed" | "unobserved" } {
  const body = parseJson(probe.answer.body);
  const line = `${probe.request.method} ${probe.request.url} answered ${probe.answer.status}`;
  const controls = probe.checks.filter(({ role }) => role === "control");
  const missed = controls.find((check) => !holds(check, probe.answer, body));
  if (missed) {
    return { state: "unobserved", detail: `${line}; the control "${missed.why}" did not hold, so the answer shows nothing.` };
  }
  const failed = probe.checks.filter(({ role }) => role === "absence").find((check) => !holds(check, probe.answer, body));
  if (failed) {
    return { state: "failed", detail: `${line}; the product offers the feature: "${failed.why}" did not hold.` };
  }
  const absences = probe.checks.filter(({ role }) => role === "absence");
  if (absences.length === 0) {
    return { state: "unobserved", detail: `${line}; the probe has no absence check.` };
  }
  return { state: "passed", detail: `${line}; ${absences.map(({ why }) => why).join("; ")}.` };
}

/** One finding per row. `rules` is filled in by the report, which knows which records stand Not applicable. */
export function findingOf(row: AbsenceProbeRow): Omit<AbsenceProbeFinding, "rules"> {
  const base = { coreLine: row.coreLine, items: row.items, pics: row.pics, productRef: row.productRef };
  switch (row.kind) {
    case "request": {
      const { state, detail } = judgeAbsenceProbe(row);
      return {
        ...base,
        state,
        detail,
        label: row.label,
        request: row.request,
        status: row.answer.status,
        bodySha256: sha256(row.answer.body),
      };
    }
    case "not-observable":
      return { ...base, state: "not-observable", detail: row.reason };
    case "unsent":
      return { ...base, state: "unobserved", detail: `Not sent: ${row.why}`, label: row.label };
    default:
      throw new Error("Unknown absence probe row.");
  }
}
