// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Absence in a version 3 run (contract section 7.1). A declaration item answered `false` says a feature is not offered.
// The answer never decides a record. It selects a check: the suite sends the request the contract names for that
// item, reads the answer itself, and decides from what it saw.
//
//   probe passed          the feature is not offered as observed: the item's records are Not applicable, each with the
//                         cited source line and the observed answer as evidence
//   probe failed          the product answered as if it offers the feature: the claim is incomplete and the records
//                         are selected as for `true`
//   probe not a reading   a refusal, an empty list, a missing arrangement: nothing is shown, the records are not-run
//   no probe written      the records are not-run, with the reason intake gives
//
// A cited source line that does not resolve (missing, past the end, blank) fails the declaration; no record of that
// item is made Not applicable. `decideAbsence` is pure over what it is handed: how the request leaves the machine
// (`world.send`) and where the product's files are (`readRepoFile`) belong to the run.

import type {
  AbsenceCheck,
  AbsenceProbeAnswer,
  AbsenceProbeRequest,
  AbsenceProbeRow,
  RequestedAbsenceProbe,
} from "../harness/absence-probes.ts";
import { judgeAbsenceProbe } from "../harness/absence-probes.ts";
import { CaseStop, stopOutcomeOf } from "../harness/case-stop.ts";
import type { CoreCondition, RequirementRecord } from "../requirements/catalog.ts";
import { type DeclaredInapplicability, inapplicabilityProblem } from "../requirements/declared-outcomes.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import { capabilityItemOf } from "../report/result.ts";
import { type ReadRepoFile, type ResolvedCitation, checkCitations } from "./citations-3.ts";
import { PROCEDURE_PROBES } from "./flip-decl-probes.ts"; // flip:decl

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});

/** The Core lines each declaration item derives from: the contract's table in section 7.1, line for line. */
export const ITEM_CORE_LINES: Readonly<Record<string, readonly number[]>> = {
  "separated-topology": [107, 2014, 2534, 2581, 2603],
  "multi-instance": [914, 1398, 2336],
  views: [914],
  "localized-review": [49, 1075, 2175],
  "processing-permissions": [143, 1146],
  "representative-approval": [1390, 2539],
  "confidential-clients": [1714, 1717],
  "refresh-tokens": [1484, 2742],
  "token-revocation": [2541, 2779],
  "extension-profiles": [143, 2896],
  "evidence-profiles": [416, 466],
  "provider-actions": [1975, 1977],
  "live-passthrough": [231],
  "multiple-http-contracts": [2482, 2492],
  "non-expiring-tokens": [2000],
  "multi-grant-credentials": [1421, 2243, 2542, 2777],
  expansions: [2243],
  "multi-resource": [2038],
  "signed-blob-redirect": [2597],
  "owner-narrowing": [1250],
  "declaration-retrieval": [934, 942, 944],
  "freshness-metadata": [2175],
};

/** What the suite can observe of the product while it runs. */
export interface ProbeWorld {
  readonly addresses: { readonly as?: string; readonly rs?: string };
  /** If the shared client-grant fixture stopped, keep its typed reason for the probes that need it. */
  readonly clientGrantStop?: CaseStop;
  /** Values the run arranged before the probes: a stream with records, the token response of a grant it made. */
  readonly arrangement?: {
    readonly blobFetchUrl?: string;
    readonly blobMediaType?: string;
    readonly instance?: string;
    readonly recordId?: string;
    readonly stream?: string;
    readonly tokenResponse?: AbsenceProbeAnswer;
  };
  /**
   * flip:decl. Probes whose answer takes more than one request (a second instance, two grants, a selection request the
   * product may refuse): each is one named procedure the run built from the kit's routes and the target's members. It
   * returns the request that decides and the answer to judge, or undefined when the run cannot make the arrangement.
   * Run once per probe, before any case; nothing a procedure needs is kept after it returns.
   */
  readonly procedures?: Readonly<Record<string, ProbeProcedure>>;
  /** Send one request as the suite and return the product's answer. The credential is a kind; the run holds the value. */
  readonly send: (request: AbsenceProbeRequest & { readonly body?: string; readonly headers?: Readonly<Record<string, string>> }) => Promise<AbsenceProbeAnswer>;
}

/** One arrangement of several requests, answered as the single answer its probe's checks judge (run/flip-decl-procedures.ts). */
export type ProbeProcedure = () => Promise<{ readonly answer: AbsenceProbeAnswer; readonly request: AbsenceProbeRequest } | undefined>;

type Needs = "none" | "stream" | "record" | "blob" | "token-response" | "procedure";

export interface ProbeSpec {
  readonly checks: readonly [AbsenceCheck, ...AbsenceCheck[]];
  readonly credential: AbsenceProbeRequest["credential"];
  readonly headers?: Readonly<Record<string, string>>;
  readonly label: string;
  readonly needs: Needs;
  /** The name of the world's procedure, when `needs` is `procedure`. */
  readonly procedure?: string;
  /** `{stream}`, `{id}` and `{instance}` are filled in from the arrangement. */
  readonly path: string;
  readonly target: "as" | "rs";
}

const ok200: AbsenceCheck = { role: "control", kind: "status", anyOf: [200], why: "the route answered 200" };
const issuedStatus: AbsenceCheck = { role: "control", kind: "status", anyOf: [200], why: "the token endpoint issued the grant's token" };
const issuedToken: AbsenceCheck = { role: "control", kind: "member-present", path: "access_token", why: "the response carries an access token" };

/**
 * The suite's own probes, by declaration item. An item with no entry has no probe written: its `false` answer leaves
 * its records not-run. Each probe is one ordinary request whose answer would differ if the product offered the feature
 * the way Core describes, with controls that show the answer is a real reading.
 */
const PROBES: Readonly<Record<string, readonly ProbeSpec[]>> = {
  ...PROCEDURE_PROBES, // flip:decl
  "freshness-metadata": [
    {
      label: "a stream listing carries no freshness array",
      target: "rs",
      credential: "client",
      needs: "none",
      path: "/v1/streams",
      checks: [
        ok200,
        { role: "control", kind: "member-nonempty-array", path: "data", why: "the listing returned streams" },
        { role: "absence", kind: "member-absent", path: "data[].freshness", why: "no stream item carries a freshness member" },
      ],
    },
    {
      label: "a record list carries no freshness array",
      target: "rs",
      credential: "client",
      needs: "stream",
      path: "/v1/streams/{stream}/records?limit=5",
      checks: [
        ok200,
        { role: "control", kind: "member-nonempty-array", path: "data", why: "the list returned records" },
        { role: "absence", kind: "member-absent", path: "freshness", why: "no top-level freshness member" },
      ],
    },
  ],
  "evidence-profiles": [
    {
      label: "a record list carries no evidence member",
      target: "rs",
      credential: "client",
      needs: "stream",
      path: "/v1/streams/{stream}/records?limit=5",
      checks: [
        ok200,
        { role: "control", kind: "member-nonempty-array", path: "data", why: "the list returned records" },
        { role: "absence", kind: "member-absent", path: "data[].evidence", why: "no served record carries an evidence member" },
      ],
    },
  ],
  "refresh-tokens": [
    {
      label: "the token response of the grant carries no refresh token",
      target: "as",
      credential: "none",
      needs: "token-response",
      path: "the token endpoint's response to the grant",
      checks: [issuedStatus, issuedToken, { role: "absence", kind: "member-absent", path: "refresh_token", why: "no refresh_token member" }],
    },
  ],
  "non-expiring-tokens": [
    {
      label: "the token response of the grant gives a finite lifetime",
      target: "as",
      credential: "none",
      needs: "token-response",
      path: "the token endpoint's response to the grant",
      checks: [issuedStatus, issuedToken, { role: "absence", kind: "member-finite-number", path: "expires_in", why: "expires_in is a finite number" }],
    },
  ],
  "signed-blob-redirect": [
    {
      label: "a blob read is answered with the bytes, not a redirect",
      target: "rs",
      credential: "client",
      needs: "blob",
      path: "{blobFetchUrl}",
      checks: [
        { role: "control", kind: "member-present", path: "delivery", why: "the authorized fixture blob returned its expected media or a valid redirect" },
        { role: "absence", kind: "member-equals", path: "delivery", value: "direct", why: "the response directly served the fixture blob rather than redirecting" },
      ],
    },
  ],
  "multiple-http-contracts": [
    {
      label: "a request naming a later HTTP contract is refused with unsupported_version",
      target: "rs",
      credential: "owner",
      needs: "none",
      path: "/v1/streams",
      headers: { "PDPP-Version": "0.2" },
      checks: [
        { role: "control", kind: "status", anyOf: [200, 400], why: "the route answered, not refused for another reason" },
        { role: "absence", kind: "status", anyOf: [400], why: "the later contract was refused, not selected" },
        { role: "absence", kind: "member-present", path: "error.code", why: "the refusal carries an error code" },
      ],
    },
  ],
};

/** The declaration items the suite sends a probe for. Intake reads this as the probes written. */
export const PROBES_WRITTEN: ReadonlySet<string> = new Set(Object.keys(PROBES));

/** Why an item answered `false` leaves its records not-run. The same words intake prints for an item with no probe. */
export const notRunReason = (item: string): string => `item ${item} answered false and its probe is not written: records not-run (section 7.1)`;

export interface AbsenceDecision {
  /** The claim is incomplete: the product answered as if it offers a feature the declaration says it does not. */
  readonly contradictions: readonly string[];
  /** The declaration fails: a cited line does not resolve. */
  readonly declarationFailures: readonly string[];
  /** Records the suite observed to stand Not applicable, for `TargetDeclarations.inapplicable`. */
  readonly inapplicable: readonly DeclaredInapplicability[];
  /** One reason per item whose records are not-run. */
  readonly notRun: readonly string[];
  /** The probes the suite sent, in the form the report joins to its Not applicable records. */
  readonly rows: readonly AbsenceProbeRow[];
}

export interface AbsenceInput {
  readonly readRepoFile?: ReadRepoFile;
  readonly records?: readonly RequirementRecord[];
  readonly world?: ProbeWorld;
}

const sharedLines = (item: string): ReadonlySet<number> => {
  const lines = new Set<number>();
  for (const [other, otherLines] of Object.entries(ITEM_CORE_LINES)) {
    if (other !== item) {
      for (const line of otherLines) lines.add(line);
    }
  }
  return lines;
};

/**
 * The records an item answered `false` may excuse. A record is tied to an item by its trigger's Core line, one of the
 * item's lines in section 7.1. Where another item names the same line, the record must also name the item as its
 * capability: a line two items share does not say which of them a record belongs to.
 */
export function recordsForItem(item: string, records: readonly RequirementRecord[], roles: ReadonlySet<string>): readonly RequirementRecord[] {
  const lines = new Set(ITEM_CORE_LINES[item] ?? []);
  const shared = sharedLines(item);
  const separatedConditions = new Set(["A separated RS", "For a separated AS and RS", "In a separated deployment"]);
  return records.filter(({ trigger, role }) => {
    if (trigger.kind === "unconditional" || !lines.has(trigger.coreLine) || !roles.has(role)) {
      return false;
    }
    // Discovery describes the deployed topology. It cannot excuse unconditional or co-located duties
    // and says nothing about local caching or whether a particular action happened.
    if (item === "separated-topology") return separatedConditions.has(trigger.condition);
    return !shared.has(trigger.coreLine) || (trigger.kind === "optional-capability" && trigger.capability.includes(item));
  });
}

function filled(spec: ProbeSpec, world: ProbeWorld): string | undefined {
  const { arrangement = {}, addresses } = world;
  if (spec.needs === "procedure") {
    return spec.procedure !== undefined && world.procedures?.[spec.procedure] !== undefined ? spec.path : undefined;
  }
  const need: Readonly<Record<Needs, string | undefined>> = {
    none: "",
    stream: arrangement.stream,
    record: arrangement.recordId !== undefined && arrangement.stream !== undefined ? "" : undefined,
    blob: arrangement.blobFetchUrl,
    "token-response": arrangement.tokenResponse === undefined ? undefined : "",
    procedure: "",
  };
  if (need[spec.needs] === undefined) {
    return undefined;
  }
  if (spec.needs === "token-response") {
    return spec.path;
  }
  const base = addresses[spec.target];
  const path = spec.path
    .replace("{stream}", encodeURIComponent(arrangement.stream ?? ""))
    .replace("{id}", encodeURIComponent(arrangement.recordId ?? ""))
    .replace("{instance}", encodeURIComponent(arrangement.instance ?? ""))
    .replace("{blobFetchUrl}", arrangement.blobFetchUrl ?? "");
  if (/^https?:\/\//u.test(path)) {
    return path;
  }
  return base === undefined ? undefined : `${base.replace(/\/$/u, "")}${path}`;
}

/**
 * Project the response to closed observations; do not follow or retain a redirect destination,
 * and do not treat an error or negotiation response as direct blob delivery.
 */
function blobDeliveryReading(
  observed: AbsenceProbeAnswer, requestedUrl: string, expectedMedia: string | undefined
): AbsenceProbeAnswer {
  const header = (name: string) => Object.entries(observed.headers).find(([key]) => key.toLowerCase() === name)?.[1];
  const location = header("location");
  const destination = location === undefined ? null : URL.parse(location, requestedUrl);
  const media = (value: string | undefined) => value?.split(";", 1)[0]?.trim().toLowerCase();
  const redirect = [302, 303, 307, 308].includes(observed.status) && destination?.protocol === "https:";
  const direct = observed.status === 200 && !location && Boolean(media(expectedMedia)) &&
    media(header("content-type")) === media(expectedMedia) && observed.body.length > 0;
  return {
    status: observed.status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(redirect ? { delivery: "redirect" } : direct ? { delivery: "direct" } : {}),
  };
}

type Sent = { readonly state: "passed" | "failed" | "unobserved"; readonly detail: string; readonly row: AbsenceProbeRow };

async function sendProbe(
  spec: ProbeSpec,
  world: ProbeWorld,
  meta: { coreLine: number; items: [string, ...string[]]; pics: string; productRef: string }
): Promise<Sent> {
  if (world.clientGrantStop && (spec.needs === "token-response" || (spec.needs !== "procedure" && spec.credential === "client"))) {
    throw world.clientGrantStop;
  }
  const url = filled(spec, world);
  if (url === undefined) {
    const why = `the run arranged nothing this request needs (${spec.needs})`;
    return { state: "unobserved", detail: why, row: { kind: "unsent", label: spec.label, why, ...meta } };
  }
  if (spec.needs === "procedure") {
    // flip:decl
    const made = await world.procedures?.[spec.procedure ?? ""]?.();
    if (made === undefined) {
      const why = `the run could not make the arrangement ${spec.procedure} needs`;
      return { state: "unobserved", detail: why, row: { kind: "unsent", label: spec.label, why, ...meta } };
    }
    const row: RequestedAbsenceProbe = { kind: "request", label: spec.label, request: made.request, answer: made.answer, checks: spec.checks, ...meta };
    const { state, detail } = judgeAbsenceProbe(row);
    return { state, detail, row };
  }
  const request: AbsenceProbeRequest = { credential: spec.credential, method: "GET", url };
  const observed = spec.needs === "token-response" ? (world.arrangement?.tokenResponse as AbsenceProbeAnswer) : await world.send({ ...request, ...(spec.headers && { headers: spec.headers }) });
  const answer = spec.needs === "blob" ? blobDeliveryReading(observed, url, world.arrangement?.blobMediaType) : observed;
  const row: RequestedAbsenceProbe = { kind: "request", label: spec.label, request, answer, checks: spec.checks, ...meta };
  const { state, detail } = judgeAbsenceProbe(row);
  return { state, detail, row };
}

/** The capability items of the records an item stands for: what `basis.item` of their Not applicable record is. */
const capabilityItems = (records: readonly RequirementRecord[]): [string, ...string[]] => {
  const items = [...new Set(records.map((record) => capabilityItemOf(record)))];
  return items.length > 0 ? (items as [string, ...string[]]) : ["(none)"];
};

function evidenceOf(
  citation: ResolvedCitation,
  sent: readonly Sent[]
): readonly [{ source: string; observation: string }, ...{ source: string; observation: string; origin?: "product-capture" }[]] {
  const observed = sent.flatMap(({ row, detail }) =>
    row.kind === "request" ? [{ source: `${row.request.method} ${row.request.url}`, observation: detail, origin: "product-capture" as const }] : []
  );
  return [{ source: citation.source, observation: citation.lines.map((line) => line.trim()).join(" ") }, ...observed];
}

/**
 * Decide what an answered-false item does to its records, from what the suite observes. With no `world`, nothing is
 * sent and every answered-false probe item keeps the not-run reason intake gives today.
 */
export async function decideAbsence(declaration: Json, input: AbsenceInput): Promise<AbsenceDecision> {
  const records = input.records ?? CORE_RECORDS;
  const roles = new Set((Array.isArray(declaration.roles) ? declaration.roles : []).filter((role): role is string => typeof role === "string"));
  const citations = checkCitations(declaration, input.readRepoFile ?? (() => undefined));
  const declarationFailures = [...citations.problems];
  const contradictions: string[] = [];
  const notRun: string[] = [];
  const rows: AbsenceProbeRow[] = [];
  const inapplicable: DeclaredInapplicability[] = [];
  const failedCitation = new Set(declarationFailures.map((problem) => /^item ([a-z0-9-]+) /u.exec(problem)?.[1]));

  for (const [item, value] of Object.entries(obj(declaration.items))) {
    const answer = obj(value);
    if (answer.answer !== false) {
      continue;
    }
    const source = typeof answer.source === "string" ? answer.source : "";
    if (failedCitation.has(item)) {
      continue;
    }
    const probes = PROBES[item];
    if (!probes || !input.world) {
      notRun.push(notRunReason(item));
      continue;
    }
    const itemRecords = recordsForItem(item, records, roles);
    const meta = (spec: ProbeSpec, coreLine: number) => ({ coreLine, items: capabilityItems(itemRecords), pics: item, productRef: source || spec.label });
    const coreLine = ITEM_CORE_LINES[item]?.[0] ?? 0;
    const sent: Sent[] = [];
    for (const spec of probes) {
      const probeMeta = meta(spec, coreLine);
      try {
        sent.push(await sendProbe(spec, input.world, probeMeta));
      } catch (error) {
        // Probes run before the case runner, so contain a missing control at the probe that uses it.
        if (!(error instanceof CaseStop)) throw error;
        const stopped = stopOutcomeOf(error);
        if (stopped.outcome !== "not-run") throw error;
        const why = `${stopped.reason.code}: ${stopped.reason.text}`;
        sent.push({ state: "unobserved", detail: why, row: { kind: "unsent", label: spec.label, why, ...probeMeta } });
      }
    }
    rows.push(...sent.map(({ row }) => row));
    const failed = sent.filter(({ state }) => state === "failed");
    if (failed.length > 0) {
      contradictions.push(`item ${item} answered false and the product answered as if it offers the feature: ${failed.map(({ detail }) => detail).join("; ")} (section 3.4)`);
      continue;
    }
    if (sent.some(({ state }) => state !== "passed")) {
      notRun.push(`item ${item} answered false and its probe showed nothing (${sent.filter(({ state }) => state !== "passed").map(({ detail }) => detail).join("; ")}): records not-run (section 7.1)`);
      continue;
    }
    const citation = citations.resolved.get(item);
    for (const record of itemRecords) {
      if (record.trigger.kind === "unconditional") {
        continue;
      }
      const condition: CoreCondition = { coreLine: record.trigger.coreLine, condition: record.trigger.condition };
      const declared: DeclaredInapplicability = {
        recordId: record.id,
        condition,
        evidence: (citation ? evidenceOf(citation, sent) : evidenceOf({ source, lines: [source] }, sent)) as DeclaredInapplicability["evidence"],
      };
      if (inapplicabilityProblem(record, declared) === undefined) {
        inapplicable.push(declared);
      }
    }
  }
  return { rows, inapplicable, contradictions, declarationFailures, notRun };
}
