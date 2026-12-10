// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The co-located route for duties a separated-named case states unconditionally (Core 1957, 2006: a co-located AS and
// RS resolve the token context "through a local equivalent"). The deciding answers are the product's own: the grant the
// AS issued to an ordinary client request, and the list the RS served under it. Nothing here forges a grant, edits an
// introspection answer, moves a clock or reads a store.

import type { TargetAdapter } from "../harness/adapter.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import { evidenceOf, isNonDecision, requestCore } from "../harness/http.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { compareConsentTimes, isConsentTimeValue } from "../source/consent-time.ts";
import { dataOf, decodedListReply, grantOf, object } from "./resource-family-kit.ts";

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
    const issued = await grantOf(family, [
      {
        name: probe.stream,
        fields: ["id", probe.field],
        instanceIds: [family.fixture.cast.instances.first],
        timeRange: window,
      },
    ]);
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
