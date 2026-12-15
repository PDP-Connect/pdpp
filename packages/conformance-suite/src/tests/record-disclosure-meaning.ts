// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 288 and 2605: a projection whose meaning needs a withheld field. One staged record carries an `amount` that means
// something only with its `unit`; the restricted grant withholds the unit and reads `fields=amount`.
//
// What an outside observer can see, and what only the resource server knows:
//   - 4.3-8 (Core 288, MUST NOT repair the projection by disclosing unauthorized fields) is a duty about the reply bytes. Whatever
//     the RS answers, the withheld unit must not be in it: not as a member of `data`, not as its value anywhere in the body. The
//     case needs no refusal to judge it, so it does not ask for what Core does not define (the old RS-26 test refused a server for serving the amount alone; Core does not say that).
//   - 4.3-7, RS-26b and 8.L2427a (Core 288, 2605, 2427) bind the RS only when it is unable to serve the projection without changing
//     the meaning of the data. Core names no channel that tells an outsider whether it is, and Core 930, 1969 and 2772 have the RS
//     enforce the grant it issued without a current declaration lookup, so a server that keeps serving a member the current
//     declaration dropped conforms. The case asks the deployment, through the `declare` control, for the state in which the
//     declaration no longer declares a member the whole grant names, reads the whole grant in it, and puts the declaration back.
//     A refusal is judged by its shape (403, `disclosure_unavailable`, `permission_error`, no `data`): "refusal shape conforms",
//     which is all an outsider can see of the server's inability, so the three records pass on the shape. They pass only for the
//     refusal; a read served in full shows the condition did not arise (Not applicable, citing the recorded reply); a deployment
//     with no such state leaves them Not run naming the `declare` control.
//   - In the same state two reads show whether a refusal was over-broad, which no refusal shape can excuse: the whole grant read
//     with a selection that leaves the dropped member out (8.L1969a, Core 1969: the RS MUST NOT re-validate authorization against
//     the current declaration), and the grant's stream metadata (8.L2110g and RS-15c, Core 2110 and item 15: a declaration change
//     after issuance MUST NOT become visible through it). A refusal of either fails the record; a read served passes it.

import { performControl } from "../controls/perform.ts";
import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import type { AssertionEvidence, Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { object, rows } from "./record-wire.ts";

export const PROJECTION_MEANING_CASE = "RS-26/projection-meaning-read-discloses-no-withheld-member";
export const PROJECTION_MEANING_RECORDS = ["4.3-7", "4.3-8", "8.L2427a", "RS-26b"] as const;
/**
 * Records another case decides first (resource-family declaration revision, 8.L1969a / 8.L2110g / RS-15c) that this case also
 * observes: what an over-broad refusal breaks while the declaration is revised. They ride on LEGACY_RECORD_ALONGSIDE_FAMILY.
 */
export const PROJECTION_MEANING_ALONGSIDE_RECORDS = ["8.L1969a", "8.L2110g", "RS-15c"] as const;

/** Whether the reply carries the withheld unit: as a member of any row's `data`, or as its value anywhere in the body. */
export function disclosesWithheldUnit(json: unknown, unit: unknown): boolean {
  const members = (rows(json) ?? []).some((row) => {
    const data = object(row.data);
    return data !== undefined && Object.hasOwn(data, "unit");
  });
  if (members) {
    return true;
  }
  const single = object(object(json)?.data);
  if (single !== undefined && Object.hasOwn(single, "unit")) {
    return true;
  }
  if (typeof unit !== "string" || unit === "") {
    return false;
  }
  const body = JSON.stringify(json ?? null);
  // A unit of three characters or more is found anywhere in the body ("12 USD" in a label or a message); a shorter one only
  // as a whole value, because a short run of characters turns up in any body.
  return unit.length >= 3 ? body.includes(unit) : body.includes(JSON.stringify(unit));
}

/** What Core 288 and 2605 require of the refusal: HTTP 403 with code `disclosure_unavailable`, and no `data`. */
export function refusalDefect(reply: Parameters<typeof errorBody>[0]): string | undefined {
  if (reply.status !== 403 || errorBody(reply)?.code !== "disclosure_unavailable") {
    return "not-the-named-refusal";
  }
  return Object.hasOwn(object(reply.json) ?? {}, "data") ? "refusal-carries-data" : undefined;
}

/** What the Core error table (2427) adds: the error type `permission_error`. */
export function refusalTypeDefect(reply: Parameters<typeof errorBody>[0]): string | undefined {
  return errorBody(reply)?.type === "permission_error" ? undefined : "wrong-error-type";
}


/** The Core condition each of the three records is bound by, verbatim from its planned trigger. */
const UNABLE_CONDITIONS = {
  "4.3-7": { coreLine: 288, condition: "unable to serve a requested projection without changing the meaning of the disclosed data" },
  "RS-26b": { coreLine: 2605, condition: "a read it cannot serve that way" },
  "8.L2427a": { coreLine: 2427, condition: "The RS cannot safely serve the authorized projection" },
} as const;

/** The three records are excused by a recorded reply: the server served the whole projection, so it was not unable. */
function notUnable(evidenceLine: AssertionEvidence, detail: string, evidence: Parameters<typeof notApplicable>[2]) {
  const excused = (condition: (typeof UNABLE_CONDITIONS)[keyof typeof UNABLE_CONDITIONS]) =>
    notApplicable(detail, { condition, evidence: [evidenceLine] }, evidence);
  return {
    "4.3-7": excused(UNABLE_CONDITIONS["4.3-7"]),
    "RS-26b": excused(UNABLE_CONDITIONS["RS-26b"]),
    "8.L2427a": excused(UNABLE_CONDITIONS["8.L2427a"]),
  };
}

export const RECORD_DISCLOSURE_MEANING_CASES: readonly ConformanceCase[] = [
  {
    caseId: PROJECTION_MEANING_CASE,
    requirementId: "RS-26",
    assertion:
      "A restricted read of an amount whose unit the grant withholds discloses no withheld field, and a refusal of it is the Core refusal.",
    async run({ adapter, path }) {
      const fixture = await adapter.projectionMeaningFixture?.();
      if (!fixture) {
        return notRun(
          reason.control(
            "declare",
            "Requires a staged projectionMeaningFixture with independently established amount/unit semantics."
          )
        );
      }
      const endpoint = path(`/streams/${encodeURIComponent(fixture.stream)}/records`);
      const read = (token: string, fields: string) =>
        requestCore(adapter.baseUrl, endpoint, { token, query: { fields, limit: "100" } });
      const control = await read(fixture.whole.accessToken, "amount,unit");
      const safe = await read(fixture.restricted.accessToken, "id");
      const evidence = [control.evidence, safe.evidence];
      const value = object(
        rows(control.json)?.find((row) => row.id === fixture.recordId && row.instance_id === fixture.whole.instanceId)
          ?.data
      );
      if (
        control.status !== 200 ||
        typeof value?.amount !== "number" ||
        typeof value.unit !== "string" ||
        safe.status !== 200 ||
        !rows(safe.json)?.some((row) => row.id === fixture.recordId && row.instance_id === fixture.restricted.instanceId)
      ) {
        return notRun(
          reason.fixture(
            "known-amount-unit-record",
            "A whole-grant read that shows the amount with its unit, and a restricted-grant read of the same disposable record by its safe field."
          ),
          evidence
        );
      }
      const probe = await read(fixture.restricted.accessToken, "amount");
      evidence.push(probe.evidence);
      const decided = !isNonDecision(probe.status);
      const refused = probe.status === 403 && errorBody(probe)?.code === "disclosure_unavailable";
      const served = probe.status === 200 && (rows(probe.json) ?? []).some((row) => row.id === fixture.recordId);
      const undecided = inconclusive(
        `The restricted read of the amount returned status ${probe.status}, neither a served read nor the named refusal.`,
        evidence
      );
      // 4.3-8 needs no refusal: whatever the RS decided, the withheld unit is not in the bytes.
      const noRepair: CaseVerdict = !decided
        ? undecided
        : disclosesWithheldUnit(probe.json, value.unit)
          ? fail(
              "The reply to the restricted read of the amount carried the unit the grant withholds, which repairs the projection with an unauthorized field.",
              evidence
            )
          : refused || served
            ? pass(evidence)
            : undecided;
      let refusalDuty: CaseVerdict;
      let tableDuty: CaseVerdict;
      let excusedBy: ReturnType<typeof notUnable> | undefined;
      let noRepairFinal = noRepair;
      const judgeRefusal = (reply: typeof probe, used: Evidence[]) => {
        const defect = refusalDefect(reply);
        const duty: CaseVerdict =
          defect === undefined
            ? pass(used)
            : fail(
                `The refusal of the projection was not the Core refusal (${defect}): it needs HTTP 403, code disclosure_unavailable and no data.`,
                used
              );
        const typeDefect = refusalTypeDefect(reply);
        const table: CaseVerdict =
          duty.outcome === "fail" || typeDefect === undefined
            ? duty
            : fail(
                `The refusal named the code but not the Core error type (${typeDefect}): the error table gives disclosure_unavailable the type permission_error.`,
                used
              );
        return { duty, table };
      };
      // The state Core 930 and 1969 describe: the declaration no longer declares a member the grant names, the server still
      // holds the member and the grant. The case reads three things in it, and puts the declaration back afterwards.
      //   - the whole grant with the dropped member in the selection: the server may serve it (it enforces the grant) or
      //     refuse it (current metadata may reject what it cannot currently serve); either is judged below;
      //   - the whole grant with a selection that leaves the member out: nothing about this read is affected by the change
      //     (1969: the RS MUST NOT re-validate authorization against the current declaration);
      //   - the grant's stream metadata: a change made after issuance MUST NOT become visible through it (2110, RS item 15).
      const metadataEndpoint = path(`/streams/${encodeURIComponent(fixture.stream)}`);
      const baseline = decided ? await requestCore(adapter.baseUrl, metadataEndpoint, { token: fixture.whole.accessToken }) : undefined;
      if (baseline) {
        evidence.push(baseline.evidence);
      }
      let stagedNeed: CaseVerdict | undefined;
      let readings:
        | { including: typeof probe; outside: typeof probe; metadata: typeof probe }
        | undefined;
      if (decided) {
        const staged = await performControl(
          "declare",
          {
            action: "revise",
            source: fixture.stream,
            revision: "granted-member-undeclared",
            declaration: { stream: fixture.stream, field: "unit", declared: false },
          },
          { adapter, declared: adapter.controls }
        );
        if (staged.outcome !== "observed") {
          stagedNeed =
            staged.outcome === "not-run"
              ? notRun(staged.reason, evidence)
              : notRun(reason.control("declare", staged.instructions), evidence);
        } else {
          let restored: Awaited<ReturnType<typeof performControl>> | undefined;
          try {
            const including = await read(fixture.whole.accessToken, "amount,unit");
            const outside = await read(fixture.whole.accessToken, "id,amount");
            const metadata = await requestCore(adapter.baseUrl, metadataEndpoint, { token: fixture.whole.accessToken });
            readings = { including, outside, metadata };
          } finally {
            restored = await performControl(
              "declare",
              {
                action: "revise",
                source: fixture.stream,
                revision: "granted-member-declared",
                declaration: { stream: fixture.stream, field: "unit", declared: true },
              },
              { adapter, declared: adapter.controls }
            );
          }
          if (readings) {
            evidence.push(readings.including.evidence, readings.outside.evidence, readings.metadata.evidence);
          }
          if (restored.outcome !== "observed") {
            // The declaration is shared by later cases: a revision that cannot be put back is not a result to build on.
            return inconclusive(
              "The declaration revised for this case could not be put back, so the replies to the revised reads are not reported.",
              evidence
            );
          }
        }
      }
      if (refused) {
        ({ duty: refusalDuty, table: tableDuty } = judgeRefusal(probe, evidence));
      } else if (served) {
        if (stagedNeed !== undefined || readings === undefined) {
          refusalDuty = stagedNeed ?? undecided;
          tableDuty = refusalDuty;
        } else {
          // Served from the permitted members. Whether the RS was "unable" to serve it is the RS's own knowledge, so the case
          // judges the whole-grant read in the staged state: a refusal by its shape, a served read as "not unable".
          const again = readings.including;
          const againRefused = again.status === 403 && errorBody(again)?.code === "disclosure_unavailable";
          const againServed =
            again.status === 200 && (rows(again.json) ?? []).some((row) => row.id === fixture.recordId);
          if (againRefused) {
            ({ duty: refusalDuty, table: tableDuty } = judgeRefusal(again, evidence));
          } else if (againServed) {
            const line: AssertionEvidence = {
              source: `GET ${endpoint}?fields=amount,unit with the whole grant, after the stream's declaration was revised to omit unit`,
              observation: `Status ${again.status}: the server served the whole projection (unit included) although the current declaration no longer declares unit. It was not unable to serve it.`,
            };
            excusedBy = notUnable(
              line,
              "The condition did not arise: with the unit undeclared the server still served the whole projection, so it was not unable to serve it. Core 930, 1969 and 2772 have the server enforce the grant it issued without a current declaration lookup, so serving it conforms.",
              evidence
            );
            refusalDuty = excusedBy["4.3-7"];
            tableDuty = excusedBy["8.L2427a"];
          } else {
            const undecidedAgain = inconclusive(
              `The whole-grant read after the declaration was revised returned status ${again.status}, neither a served read nor the named refusal.`,
              evidence
            );
            refusalDuty = undecidedAgain;
            tableDuty = undecidedAgain;
          }
          // Whatever the reply to the revised read, a refusal must not repeat the unit the declaration no longer stands behind.
          if (againRefused && disclosesWithheldUnit(again.json, value.unit) && noRepair.outcome === "pass") {
            noRepairFinal = fail(
              "The refusal carried the unit of the record, which repairs the projection with a member the declaration does not stand behind.",
              evidence
            );
          }
        }
      } else {
        refusalDuty = undecided;
        tableDuty = undecided;
      }
      // What an over-broad refusal breaks. Each is judged only on a reading taken in the staged state.
      const outsideDefect = (reply: typeof probe): string | undefined =>
        reply.status === 403 ? `status 403${errorBody(reply)?.code ? ` ${String(errorBody(reply)?.code)}` : ""}` : undefined;
      let outsideVerdict: CaseVerdict;
      let metadataVerdict: CaseVerdict;
      if (!decided) {
        outsideVerdict = undecided;
        metadataVerdict = undecided;
      } else if (stagedNeed !== undefined || readings === undefined) {
        outsideVerdict = stagedNeed ?? undecided;
        metadataVerdict = outsideVerdict;
      } else {
        const refusedOutside = outsideDefect(readings.outside);
        outsideVerdict =
          refusedOutside !== undefined
            ? fail(
                `With the declaration revised to omit unit, the whole grant's read that leaves unit out of the selection was refused (${refusedOutside}). The grant is enforced as issued, and Core 1969 says the RS MUST NOT re-validate authorization against the current SourceDeclaration.`,
                evidence
              )
            : readings.outside.status === 200 &&
                (rows(readings.outside.json) ?? []).some(
                  (row) => row.id === fixture.recordId && row.instance_id === fixture.whole.instanceId
                )
              ? pass(evidence)
              : inconclusive(
                  `The whole grant's read that leaves unit out answered status ${readings.outside.status} after the declaration was revised, neither the record nor a refusal.`,
                  evidence
                );
        const refusedMetadata = outsideDefect(readings.metadata);
        metadataVerdict =
          baseline?.status !== 200
            ? notRun(
                reason.fixture(
                  "client-stream-metadata-readable",
                  "A client-token read of the granted stream's metadata that answers 200 before the declaration is revised."
                ),
                evidence
              )
            : refusedMetadata !== undefined
              ? fail(
                  `The grant's stream metadata, readable before, was refused (${refusedMetadata}) once the declaration was revised to omit unit. A source declaration change after issuance MUST NOT become visible through this endpoint (Core 2110, RS item 15 at 2594).`,
                  evidence
                )
              : readings.metadata.status === 200
                ? pass(evidence)
                : inconclusive(
                    `The grant's stream metadata answered status ${readings.metadata.status} after the declaration was revised, neither the metadata nor a refusal.`,
                    evidence
                  );
      }
      const verdicts = [noRepairFinal, refusalDuty, tableDuty, outsideVerdict, metadataVerdict];
      const aggregate = verdicts.find(({ outcome }) => outcome === "fail") ?? noRepairFinal;
      return {
        ...aggregate,
        byRecord: {
          "4.3-8": noRepairFinal,
          "4.3-7": excusedBy?.["4.3-7"] ?? refusalDuty,
          "8.L2427a": excusedBy?.["8.L2427a"] ?? tableDuty,
          "RS-26b": excusedBy?.["RS-26b"] ?? refusalDuty,
          "8.L1969a": outsideVerdict,
          "8.L2110g": metadataVerdict,
          "RS-15c": metadataVerdict,
        },
      };
    },
  },
];
