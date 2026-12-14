// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The co-located route for duties a separated-named case states unconditionally (Core 1957, 2006: a co-located AS and
// RS resolve the token context "through a local equivalent"). The deciding answers are the product's own: the grant the
// AS issued to an ordinary client request, and the list the RS served under it. Nothing here forges a grant, edits an
// introspection answer, moves a clock or reads a store.

import { randomUUID } from "node:crypto";
import { decidingRun } from "../harness/case-exchanges.ts";
import { isStop } from "../harness/case-stop.ts";
import type { TargetAdapter } from "../harness/adapter.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import { evidenceOf, isNonDecision, requestCore } from "../harness/http.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { compareConsentTimes, isConsentTimeValue } from "../source/consent-time.ts";
import { declaration, hasDecision } from "./declaration-admission.ts";
import { dataOf, decodedListReply, errorOf, grantOf, object } from "./resource-family-kit.ts";

type TimeType = "date" | "date-time";
type Evidence = NonNullable<CaseVerdict["evidence"]>[number];

const NO_FAMILY = "The resources family: client grants with a time window, and the list read under each.";

function resourcesOf(adapter: Pick<TargetAdapter, "families">): ResourcesFamily | CaseVerdict {
  return adapter.families?.resources ?? notRun(reason.control("families.resources", NO_FAMILY));
}

const isVerdict = (value: ResourcesFamily | CaseVerdict): value is CaseVerdict => "outcome" in value;

/** The fixture probes whose window bounds are of this type: a stream, its time field and a stated window. */
function probesOf(family: ResourcesFamily, type: TimeType) {
  return family.fixture.cast.time.probes.filter(
    ({ range }) => isConsentTimeValue(range.since, type) && isConsentTimeValue(range.until, type)
  );
}

const noProbe = (type: TimeType) =>
  notRun(
    reason.fixture(
      "time-window-fixture",
      `A fixture stream with a ${type} consent-time field and records inside and outside a stated window.`
    )
  );

function listPath(family: ResourcesFamily, stream: string): string {
  return `${family.queryBase}/streams/${encodeURIComponent(stream)}/records`;
}

/**
 * Core 1508, on the co-located RS: a client grant carrying a `type` window is read as an ordinary list, and the
 * membership is compared with what the same stream holds under an otherwise equal grant with no window. The expected
 * members come from the product's own unbounded answer, compared by the grant's frozen type, never from the kit.
 */
export async function localTimeWindow(adapter: Pick<TargetAdapter, "families">, type: TimeType): Promise<CaseVerdict> {
  const comparison = await localWindowMembership(adapter, type);
  const family = resourcesOf(adapter);
  const validity = isVerdict(family) ? family : await localInvalidTimeExcluded(family, type);
  // 7.10-1 rests on the exact-membership comparison, 7.10-2 on the withheld invalid values. The case's own verdict is
  // a pass only when both pass, so neither record is decided by the other's observation.
  const [first, second] = [comparison, validity];
  const overall =
    first.outcome === "pass" && second.outcome === "pass"
      ? pass([...(first.evidence ?? []), ...(second.evidence ?? [])])
      : [first, second].find(({ outcome }) => outcome === "fail") ?? (first.outcome === "pass" ? second : first);
  return { ...overall, byRecord: { "7.10-1": comparison, "7.10-2": validity } };
}

/**
 * Core 1510 (7.10-2): the RS applies the date and instant format rules itself. A list under a window of this type must
 * hold the fixture's valid witness and none of its invalid values (an invalid leap second; a date-time or null in a
 * date field). The RS is the only party that can exclude them: a schema `format` annotation does not.
 */
async function localInvalidTimeExcluded(family: ResourcesFamily, type: TimeType): Promise<CaseVerdict> {
  const entries = family.fixture.cast.time.constrained.filter(
    ({ range }) => isConsentTimeValue(range.since, type) && isConsentTimeValue(range.until, type)
  );
  if (entries.length === 0) {
    return noProbe(type);
  }
  const { instances } = family.fixture.cast;
  const evidence: Evidence[] = [];
  for (const entry of entries) {
    // biome-ignore lint/performance/noAwaitInLoops: each entry reads under its own grant, in order.
    const grant = await grantOf(family, [
      { name: entry.stream, fields: ["id", entry.field], instanceIds: [instances.first], timeRange: entry.range },
    ]);
    const list = await requestCore(family.queryBase, listPath(family, entry.stream), {
      token: grant.token,
      query: { limit: "100" },
    });
    evidence.push(...evidenceOf(list));
    if (isNonDecision(list.status)) {
      return inconclusive("A protocol decision for the list under the constrained grant.", evidence);
    }
    if (!decodedListReply(list)) {
      return fail(
        `The client list under a ${type} window grant was not served (HTTP ${list.status}).`,
        evidence
      );
    }
    const returned = dataOf(list).map((row) => String(row.id));
    if (!returned.includes(entry.valid)) {
      return notRun(
        reason.fixture(
          "time-window-fixture",
          `The valid ${type} witness ${entry.valid} in the list under its window; without it the exclusion cannot be attributed to the format rule.`
        ),
        evidence
      );
    }
    const leaked = entry.invalid.filter(({ id }) => returned.includes(id));
    if (leaked.length > 0) {
      return fail(
        `The list under a ${type} window grant disclosed a record whose time is not a valid ${type} (${leaked.map(({ why }) => why).join("; ")}).`,
        evidence
      );
    }
  }
  return pass(evidence);
}

async function localWindowMembership(adapter: Pick<TargetAdapter, "families">, type: TimeType): Promise<CaseVerdict> {
  const family = resourcesOf(adapter);
  if (isVerdict(family)) {
    return family;
  }
  const probes = probesOf(family, type);
  if (probes.length === 0) {
    return noProbe(type);
  }
  const { instances } = family.fixture.cast;
  const evidence: Evidence[] = [];
  let undecided: CaseVerdict | undefined;
  for (const { stream, field, range } of probes) {
    const base = { name: stream, fields: ["id", field], instanceIds: [instances.first] };
    // biome-ignore lint/performance/noAwaitInLoops: each probe reads under its own two grants, in order.
    const open = await grantOf(family, [base]);
    const bounded = await grantOf(family, [{ ...base, timeRange: range }]);
    const control = await requestCore(family.queryBase, listPath(family, stream), {
      token: open.token,
      query: { limit: "100" },
    });
    const read = await requestCore(family.queryBase, listPath(family, stream), {
      token: bounded.token,
      query: { limit: "100" },
    });
    evidence.push(...evidenceOf(control), ...evidenceOf(read));
    if (isNonDecision(control.status) || isNonDecision(read.status)) {
      undecided = inconclusive("A protocol decision for the unbounded control and the window read.", evidence);
      continue;
    }
    if (!(decodedListReply(control) && object(control.json).has_more === false)) {
      return notRun(
        reason.fixture("unbounded-control-list", "A complete, unbounded client list of the stream to compare against."),
        evidence
      );
    }
    const stored = dataOf(control).map((row) => ({ id: String(row.id), value: object(row.data)[field] }));
    const inside = (value: unknown) =>
      isConsentTimeValue(value, type) &&
      (compareConsentTimes(value, range.since, type) ?? -1) >= 0 &&
      (compareConsentTimes(value, range.until, type) ?? 1) < 0;
    const expected = stored.filter(({ value }) => inside(value)).map(({ id }) => id);
    const outside = stored.filter(({ value }) => isConsentTimeValue(value, type) && !inside(value));
    if (expected.length === 0 || outside.length === 0) {
      return notRun(
        reason.fixture(
          "time-window-fixture",
          `A ${type} window with one valid record inside it and one valid record outside it, as the unbounded answer shows.`
        ),
        evidence
      );
    }
    if (!decodedListReply(read)) {
      return fail(
        `The client list under a ${type} window grant was not served (HTTP ${read.status}), though the same stream is served without the window.`,
        evidence
      );
    }
    const returned = dataOf(read).map((row) => String(row.id));
    if (returned.length !== expected.length || !expected.every((id) => returned.includes(id))) {
      return fail(
        `The list under a ${type} window grant did not hold exactly the records the window admits, compared by the grant's frozen type.`,
        evidence
      );
    }
  }
  return undecided ?? pass(evidence);
}

/** Core 1501: the grant the AS issued freezes the approved field, type and bounds of a window it was asked for. */
const WINDOWS = {
  date: { since: "2026-01-05", until: "2026-02-05" },
  "date-time": { since: "2026-01-01T01:00:00.123456789+01:00", until: "2026-01-01T00:00:00.123456791Z" },
} as const;

export async function localApprovedConstraints(adapter: Pick<TargetAdapter, "families">): Promise<CaseVerdict> {
  const family = resourcesOf(adapter);
  if (isVerdict(family)) {
    return family;
  }
  const evidence: Evidence[] = [];
  for (const type of ["date", "date-time"] as const) {
    const [probe] = probesOf(family, type);
    if (!probe) {
      return noProbe(type);
    }
    const window = WINDOWS[type];
    // biome-ignore lint/performance/noAwaitInLoops: one issuance per temporal type
    const issued = await decidingRun(() =>
      grantOf(family, [
      {
        name: probe.stream,
        fields: ["id", probe.field],
        instanceIds: [family.fixture.cast.instances.first],
        timeRange: window,
      },
    ])
    );
    evidence.push(...evidenceOf(issued.issuanceCapture));
    const grant = object(issued.issuedGrant);
    const streams = Array.isArray(grant.streams) ? grant.streams.map(object) : undefined;
    if (!streams) {
      return notRun(
        reason.fixture("issued-grant-readback", "The grant the AS issued, read back from its own token response."),
        evidence
      );
    }
    const entry = streams.filter(({ name }) => name === probe.stream);
    const frozen = object(entry[0]?.time_constraint);
    if (entry.length !== 1 || Object.keys(frozen).length === 0) {
      return fail(
        "The issued grant did not freeze a time constraint for the stream the window was approved for.",
        evidence
      );
    }
    const kept =
      frozen.field === probe.field &&
      frozen.type === type &&
      compareConsentTimes(frozen.since, window.since, type) === 0 &&
      compareConsentTimes(frozen.until, window.until, type) === 0;
    if (!kept) {
      return fail(`The issued grant changed or omitted the approved ${type} field, type or bound.`, evidence);
    }
  }
  return pass(evidence);
}

const FLOOR_PROBES = [
  ["a schema listing a required field twice", ["id", "id", "title"]],
  ["a schema listing a non-string required entry", ["id", 7]],
] as const;

/**
 * Core 2010 (RS-30), on a co-located target. The only ordinary way a StreamGrant can carry a malformed
 * `required_fields` is for the AS to freeze one from a malformed declaration. The case publishes such a declaration
 * on the target's admission route (after a valid baseline), and the verdict never rests on the AS's refusal: the
 * record is unconditional, and a refusal is the AS's duty, not the RS's. A refusal is recorded and the case stays
 * not-run (needs suite peer AS). An acceptance still gives the kit no ordinary control that issues a grant for that
 * declaration, so that is not-run too. Only a grant that really issued with a malformed floor could be judged on the
 * RS read, and no ordinary route reaches one here.
 */
export async function localMalformedFloor(
  adapter: Pick<TargetAdapter, "submitDeclarationDocument">
): Promise<CaseVerdict> {
  const submit = adapter.submitDeclarationDocument?.bind(adapter);
  if (!submit) {
    return notRun(
      reason.control(
        "submitDeclarationDocument",
        "Requires an admission surface that submits the exact Core declaration document."
      )
    );
  }
  const baseline = await submit(declaration(randomUUID()));
  if (!hasDecision(baseline) || !baseline.accepted) {
    return inconclusive(
      "The valid baseline declaration was not accepted, so a probe's refusal cannot be attributed to it."
    );
  }
  const refusals: string[] = [];
  for (const [description, required] of FLOOR_PROBES) {
    const document = declaration(randomUUID());
    const [books, ...others] = document.streams as { schema: Record<string, unknown> }[];
    const probe = { ...document, streams: [{ ...books, schema: { ...books?.schema, required } }, ...others] };
    // biome-ignore lint/performance/noAwaitInLoops: Admission is serial within one authority and source.
    const outcome = await submit(probe);
    if (!hasDecision(outcome)) {
      return inconclusive(`No admission decision was observed for ${description}.`);
    }
    if (outcome.accepted) {
      return notRun(
        reason.control(
          "resources.grant",
          `The AS accepted a declaration with ${description}, but no ordinary control issues a client grant for that declaration, so the RS read of a malformed required_fields cannot be arranged.`
        )
      );
    }
    refusals.push(`${description}: HTTP ${outcome.status}${outcome.errorCode ? ` (${outcome.errorCode})` : ""}`);
  }
  return notRun(
    reason.productAnswered(
      "submitDeclarationDocument",
      `Needs suite peer AS: the AS refused every declaration that could freeze a malformed required_fields (${refusals.join("; ")}), so no grant carries one for the RS to read. RS-30 is unconditional and the AS refusal is not the RS duty.`
    )
  );
}

const UNSUPPORTED_MAJOR = "9000.1.0";

/**
 * Core 1473 (7.7-2), on a co-located target. The RS "MUST reject grants with unsupported major versions, returning 400
 * `unsupported_version`", and the case asks it with the supported HTTP contract named on the request, so the two version
 * axes cannot be confused. A co-located RS resolves the grant from its own stored state (Core 1957, 2006), and the product's
 * AS writes only supported majors, so the unsupported one is an isolated control: the facet's `answer("grant-major")` stops the
 * throwaway server, gives the stored grant of the bearer's own grant a major this build does not know, and starts it again.
 * The positive control is a read under an unchanged grant of the same selection on the same server, made first. What decides is the product's answer to the second read.
 */
export async function localGrantMajor(adapter: Pick<TargetAdapter, "families">): Promise<CaseVerdict> {
  const family = resourcesOf(adapter);
  if (isVerdict(family)) {
    return family;
  }
  const facet = family.introspection;
  if (!facet?.localEquivalent) {
    return notRun(
      reason.control(
        "resources.introspection.localEquivalent",
        "A throwaway co-located server whose stored grant the operator may give an unsupported major while it is stopped"
      )
    );
  }
  const { instances, streams } = family.fixture.cast;
  const declared = family.fixture.streams.find(({ name }) => name === streams.primary);
  const fields = [...new Set([...(declared?.requiredFields ?? []), "id", "title"])];
  const headers = { "PDPP-Version": "0.1" };
  const read = (token: string) =>
    requestCore(family.queryBase, listPath(family, streams.primary), { token, headers, query: { limit: "1" } });
  try {
    const { token } = await grantOf(family, [{ name: streams.primary, fields, instanceIds: [instances.first] }]);
    const control = await read(token);
    if (isNonDecision(control.status)) {
      return inconclusive("A protocol decision for the read under the supported grant.", evidenceOf(control));
    }
    if (!decodedListReply(control)) {
      return notRun(
        reason.fixture(
          "read-unchanged-grant-rs-serves",
          `A read under the supported grant that the RS serves, with the supported HTTP contract named (it answered ${control.status}).`
        ),
        evidenceOf(control)
      );
    }
    // A second grant of the same selection takes the change, so the control and the refusal differ only in the stored major.
    const changed = await grantOf(family, [{ name: streams.primary, fields, instanceIds: [instances.first] }]);
    await facet.answer(changed.token, "grant-major", UNSUPPORTED_MAJOR);
    const refused = await read(changed.token);
    const evidence = [...evidenceOf(control), ...evidenceOf(refused)];
    if (isNonDecision(refused.status)) {
      return inconclusive("A protocol decision for the read under the grant of an unsupported major.", evidence);
    }
    return refused.status === 400 && errorOf(refused).code === "unsupported_version"
      ? pass(evidence)
      : fail(
          `The read under a grant whose stored schema major is ${UNSUPPORTED_MAJOR} answered HTTP ${refused.status}, not 400 unsupported_version, though the request named the supported HTTP contract.`,
          evidence
        );
  } catch (error) {
    if (!isStop(error)) {
      throw error;
    }
    return notRun(reason.fixture("grant-major-control", error.message));
  }
}
