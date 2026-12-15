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
//     `disclosure_unavailable`, the `permission_error` type, no `data`), and a read served from the permitted members alone leaves
//     the three records Not run on the capability `projection-meaning`: the product has no refusal to judge, and no declaration
//     stands in for it.

import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { object, rows } from "./record-wire.ts";

export const PROJECTION_MEANING_CAPABILITY = "projection-meaning";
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
      if (refused) {
        const defect = refusalDefect(probe);
        refusalDuty =
          defect === undefined
            ? pass(evidence)
            : fail(
                `The refusal of the projection was not the Core refusal (${defect}): it needs HTTP 403, code disclosure_unavailable and no data.`,
                evidence
              );
        const typeDefect = refusalTypeDefect(probe);
        tableDuty =
          refusalDuty.outcome === "fail" || typeDefect === undefined
            ? refusalDuty
            : fail(
                `The refusal named the code but not the Core error type (${typeDefect}): the error table gives disclosure_unavailable the type permission_error.`,
                evidence
              );
      } else if (served) {
        // Served from the permitted members. Whether the RS was "unable" to serve it is the RS's own knowledge.
        refusalDuty = notRun(
          reason.control(
            INPUT.capability(PROJECTION_MEANING_CAPABILITY),
            "The restricted read of the amount was served from the permitted members alone, so there is no refusal to judge. A resource server owes the refusal only when it cannot serve the projection without changing its meaning, and Core names no way for it to know that; this server gave none."
          ),
          evidence
        );
        tableDuty = refusalDuty;
      } else {
        refusalDuty = undecided;
        tableDuty = undecided;
      }
      const aggregate = [noRepair, refusalDuty, tableDuty].find(({ outcome }) => outcome === "fail") ?? noRepair;
      return {
        ...aggregate,
        byRecord: {
          "4.3-8": noRepair,
          "4.3-7": refusalDuty,
          "8.L2427a": tableDuty,
          "RS-26b": refusalDuty,
        },
      };
    },
  },
];
