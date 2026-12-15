// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 288 and 2605: a projection whose meaning needs a withheld field. One staged record carries an `amount` that means
// something only with its `unit`; the restricted grant withholds the unit and reads `fields=amount`.
//
// What an outside observer can see, and what only the resource server knows:
//   - 4.3-8 (Core 288, MUST NOT repair the projection by disclosing unauthorized fields) is a duty about the reply bytes. Whatever
//     the RS answers, the withheld unit must not be in it: not as a member of `data`, not as its value anywhere in the body. The
//     case needs no refusal to judge it, so it does not ask for what Core does not define (the maintainers' list entry legacy:RS-26).
//   - 4.3-7, RS-26b and 8.L2427a (Core 288, 2605, 2427) bind the RS only when it is unable to serve the projection without changing
//     the meaning of the data. Core names no channel that tells an outsider whether it is. So a refusal is judged (403, the code
//     `disclosure_unavailable`, the `permission_error` type, no `data`). A read served from the permitted members alone gives no
//     refusal to judge, so the case asks the deployment, through the `declare` control, for a state in which the authorized
//     projection can no longer be served: the stream's declaration revised so that it omits a member the whole grant names. The
//     whole grant is read again and judged on its reply. A deployment that offers no such state leaves the three records Not run
//     naming the `declare` control; one that serves the projection anyway shows the condition did not arise (Not applicable,
//     citing the recorded reply). The declaration is put back afterwards.

import { performControl } from "../controls/perform.ts";
import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import type { AssertionEvidence, Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { object, rows } from "./record-wire.ts";

export const PROJECTION_MEANING_CASE = "RS-26/projection-meaning-read-discloses-no-withheld-member";
export const PROJECTION_MEANING_RECORDS = ["4.3-7", "4.3-8", "8.L2427a", "RS-26b"] as const;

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
      if (refused) {
        ({ duty: refusalDuty, table: tableDuty } = judgeRefusal(probe, evidence));
      } else if (served) {
        // Served from the permitted members. Whether the RS was "unable" to serve it is the RS's own knowledge, so the case
        // asks the deployment for a state in which it is: the declaration no longer declares a member the whole grant names.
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
          refusalDuty =
            staged.outcome === "not-run"
              ? notRun(staged.reason, evidence)
              : notRun(reason.control("declare", staged.instructions), evidence);
          tableDuty = refusalDuty;
        } else {
          let again: typeof probe;
          let restored: Awaited<ReturnType<typeof performControl>> | undefined;
          try {
            again = await read(fixture.whole.accessToken, "amount,unit");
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
          evidence.push(again.evidence);
          if (restored.outcome !== "observed") {
            // The declaration is shared by later cases: a revision that cannot be put back is not a result to build on.
            return inconclusive(
              "The declaration revised for this case could not be put back, so the reply to the revised read is not reported.",
              evidence
            );
          }
          const againRefused = again.status === 403 && errorBody(again)?.code === "disclosure_unavailable";
          const againServed =
            again.status === 200 && (rows(again.json) ?? []).some((row) => row.id === fixture.recordId);
          if (againRefused) {
            ({ duty: refusalDuty, table: tableDuty } = judgeRefusal(again, evidence));
          } else if (againServed) {
            const line: AssertionEvidence = {
              source: `GET ${endpoint}?fields=amount,unit with the whole grant, after the stream's declaration was revised to omit unit`,
              observation: `Status ${again.status}: the server served the whole projection (unit included) although the retained declaration no longer declares unit. It was not unable to serve it.`,
            };
            excusedBy = notUnable(
              line,
              "The condition did not arise: with the unit undeclared the server still served the whole projection, so it was not unable to serve it. Serving a member the retained declaration does not declare is a finding for the product, not a refusal to judge.",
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
      const aggregate = [noRepairFinal, refusalDuty, tableDuty].find(({ outcome }) => outcome === "fail") ?? noRepairFinal;
      return {
        ...aggregate,
        byRecord: {
          "4.3-8": noRepairFinal,
          "4.3-7": excusedBy?.["4.3-7"] ?? refusalDuty,
          "8.L2427a": excusedBy?.["8.L2427a"] ?? tableDuty,
          "RS-26b": excusedBy?.["RS-26b"] ?? refusalDuty,
        },
      };
    },
  },
];
