// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ClientDisconnectCapture, ClientUnderTest } from "../harness/client-adapter.ts";
import type { CaseRecords, ConformanceCase, FamilyCase } from "../harness/runner.ts";
import { fail, suiteError } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { finishHeldDataScenario } from "./held-data.ts";
import { absentCapability, DISCONNECT_OR_END_ACCESS } from "./held-data-absence.ts";
import { outcomeOf } from "./held-data-family-legacy.ts";

type DisconnectOutcome =
  | Extract<AssertionOutcome, { outcome: "pass" | "fail" }>
  | { readonly outcome: "not-run"; readonly reason: ReturnType<typeof reason.control> };

const source = "Independent capture of the target client disconnect controls";
const captureNeeded = (text: string): DisconnectOutcome => ({
  outcome: "not-run",
  reason: reason.control("captureDisconnectFlow", text),
});
const evidencePass = (observation: string): DisconnectOutcome => ({
  outcome: "pass",
  evidence: [{ source, observation }],
});
const evidenceFail = (detail: string): DisconnectOutcome => ({
  outcome: "fail",
  detail,
  evidence: [{ source, observation: detail }],
});

interface DisconnectOracle {
  readonly assertion: string;
  readonly caseId: string;
  readonly id: "7.16-1" | "7.16-2";
  readonly judge: (flow: ClientDisconnectCapture | null | undefined) => DisconnectOutcome;
}

const ORACLES: readonly DisconnectOracle[] = [
  {
    id: "7.16-1",
    caseId: "CL-25/disconnect-states-held-data-consequences",
    assertion: "The observed disconnect flow states what happens to held data before the owner chooses.",
    judge(flow) {
      if (!flow || flow.heldDataConsequences === undefined) {
        return captureNeeded("Independent capture of a client disconnect flow and its visible held-data explanation.");
      }
      if (flow.heldDataConsequences?.keep === "retained" && flow.heldDataConsequences.delete === "deleted") {
        return evidencePass("The displayed flow explained that keep retains held data and delete removes it.");
      }
      return evidenceFail("The captured disconnect flow did not explain both held-data consequences.");
    },
  },
  {
    id: "7.16-2",
    caseId: "CL-25/disconnect-offers-unselected-choices",
    assertion: "The observed disconnect flow enables both choices and initially selects neither.",
    judge(flow) {
      if (!flow) {
        return captureNeeded(
          "Independent capture of disconnect controls before interaction and both submitted choices."
        );
      }
      if (
        !(
          flow.choices.some(({ choice }) => choice === "keep") && flow.choices.some(({ choice }) => choice === "delete")
        ) ||
        flow.choices.some(({ selected }) => selected) ||
        flow.submittedChoices?.keep === false ||
        flow.submittedChoices?.delete === false
      ) {
        return evidenceFail("A captured choice was absent, preselected or refused when exercised.");
      }
      if (flow.submittedChoices?.none === "defaulted") {
        return evidenceFail("Proceeding without a selection silently applied a disposition.");
      }
      if (!(flow.submittedChoices?.keep && flow.submittedChoices.delete)) {
        return captureNeeded("Independently completed submissions of both keep and delete in fresh disconnect flows.");
      }
      if (flow.submittedChoices.none !== "blocked") {
        return captureNeeded(
          "A fresh disconnect attempt that shows whether the flow proceeds without an explicit choice."
        );
      }
      return evidencePass(
        "Both choices were initially unselected and worked independently. The flow did not choose a disposition on its own."
      );
    },
  },
];

function sourcedAbsence(client: ClientUnderTest | undefined) {
  const deployment = client?.heldDataDeployment;
  if (!deployment || deployment.capabilities?.["client-disconnect"]?.supported === true) {
    return;
  }
  return absentCapability(deployment, "disconnect-or-end-access", [], DISCONNECT_OR_END_ACCESS);
}

export const CLIENT_DISCONNECT_CASES: readonly ConformanceCase[] = ORACLES.map(({ caseId, assertion, judge }) => ({
  caseId,
  requirementId: "CL-25",
  assertion,
  async run({ client }) {
    const flow = await client?.captureDisconnectFlow?.();
    const absence = flow === null || flow === undefined ? sourcedAbsence(client) : undefined;
    if (absence) {
      return absence;
    }
    const observed = judge(flow);
    if (observed.outcome === "fail") {
      return fail(observed.detail);
    }
    if (observed.outcome === "not-run") {
      return observed;
    }
    // Legacy evidence is HTTP-shaped. The atomic family below can preserve the
    // actual captured control as evidence without inventing a peer exchange.
    return suiteError("The atomic held-data assessment records the non-HTTP disconnect capture.");
  },
}));

export const CLIENT_DISCONNECT_FAMILY_CASES: readonly FamilyCase<"heldData">[] = ORACLES.map(
  ({ id, caseId, judge }) => ({
    caseId,
    family: "heldData",
    requirements: [requirementRecord(id)] satisfies CaseRecords,
    async run(family) {
      const client = await family.openClient({ caseId, requirementId: id });
      return finishHeldDataScenario(
        () => client.fixture.close(),
        async () => {
          const flow = await client.captureDisconnectFlow?.();
          const absence = flow === null || flow === undefined ? sourcedAbsence(client) : undefined;
          return absence ? outcomeOf([requirementRecord(id)], caseId, absence) : judge(flow);
        }
      );
    },
  })
);

/**
 * CL-25a: a client that offers its own disconnect states the held-data consequences and offers keep and delete
 * with neither preselected. Both 7.16 oracles judge the same captured flow, so one flow decides this record:
 * a failure wins, then a missing input, and a pass needs both oracles to pass.
 */
export const CLIENT_DISCONNECT_OFFER_CASE: FamilyCase<"heldData"> = {
  caseId: "CL-25/disconnect-offer-states-and-offers-unselected-choices",
  family: "heldData",
  requirements: [requirementRecord("CL-25a")] satisfies CaseRecords,
  async run(family) {
    const caseId = "CL-25/disconnect-offer-states-and-offers-unselected-choices";
    const client = await family.openClient({ caseId, requirementId: "CL-25a" });
    return finishHeldDataScenario(
      () => client.fixture.close(),
      async () => {
        const flow = await client.captureDisconnectFlow?.();
        const absence = flow === null || flow === undefined ? sourcedAbsence(client) : undefined;
        if (absence) {
          return outcomeOf([requirementRecord("CL-25a")], caseId, absence);
        }
        const outcomes = ORACLES.map(({ judge }) => judge(flow));
        const failed = outcomes.find((outcome) => outcome.outcome === "fail");
        if (failed) {
          return failed;
        }
        const unverifiedOutcome = outcomes.find((outcome) => outcome.outcome !== "pass");
        if (unverifiedOutcome) {
          return unverifiedOutcome;
        }
        const [first, ...rest] = outcomes.flatMap((outcome) => (outcome.outcome === "pass" ? outcome.evidence : []));
        return first
          ? { outcome: "pass", evidence: [first, ...rest] }
          : { outcome: "error", reason: reason.suiteError("The disconnect judges passed without an observation.") };
      }
    );
  },
};
