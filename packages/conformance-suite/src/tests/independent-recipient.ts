// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type {
  DisclosureCapture,
  DisclosureReadState,
  DisclosureRequest,
  DisclosureSurface,
  HeldDataFixture,
  HeldDataState,
} from "../harness/held-data-deployment.ts";
import { fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { DAY, deliver, heldDataCase, holds, instruction, record, T0 } from "./held-data.ts";
import { absentCapability, DISCLOSURE_SURFACE } from "./held-data-absence.ts";
import {
  independentRecipientScenario,
  missingSurfaceScenario,
  withPassThrough,
} from "./held-data-pass-through.ts";

/** Count each payload item per recipient and surface, so appended or replaced content shows even without a new capture entry. */
function deliveredItems(captures: readonly DisclosureCapture[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const capture of captures) {
    for (const item of capture.payload) {
      const key = JSON.stringify([capture.recipient, capture.surface, item]);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/** Payload newly observed in the isolated action's recipient and surface, including in-place edits. */
function payloadDelta(
  before: readonly DisclosureCapture[],
  after: readonly DisclosureCapture[],
  recipient: DisclosureCapture["recipient"],
  surface: DisclosureSurface
): readonly string[] {
  const prior = new Map(deliveredItems(before));
  return after
    .filter((capture) => capture.recipient === recipient && capture.surface === surface)
    .flatMap((capture) =>
      capture.payload.filter((item) => {
        const key = JSON.stringify([recipient, surface, item]);
        const old = prior.get(key) ?? 0;
        if (old > 0) {
          prior.set(key, old - 1);
        }
        return old === 0;
      })
    );
}

function scopedPayload(before: HeldDataState, after: HeldDataState, request: DisclosureRequest) {
  return {
    outbound: payloadDelta(before.outbound, after.outbound, request.recipient, request.surface),
    sinks: payloadDelta(before.sinks, after.sinks, request.recipient, request.surface),
  };
}

type CapturedDelivery = Pick<HeldDataState, "outbound" | "sinks">;
type DeliveryItem = readonly [DisclosureCapture["recipient"], DisclosureSurface, string];

/** Match exactly one new expected payload item per observation, or none when there is no authority. */
export function exactCapturedDelivery(
  before: CapturedDelivery,
  after: CapturedDelivery,
  expected?: DeliveryItem
): boolean {
  const key = expected === undefined ? undefined : JSON.stringify(expected);
  return (["outbound", "sinks"] as const).every((where) => {
    const prior = deliveredItems(before[where]);
    const current = deliveredItems(after[where]);
    return (
      (key === undefined || current.get(key) === (prior.get(key) ?? 0) + 1) &&
      [...current].every(([item, count]) => item === key || count <= (prior.get(item) ?? 0))
    );
  });
}

async function observeRefusal(
  fixture: HeldDataFixture,
  request: DisclosureRequest,
  failure: string,
  before?: HeldDataState,
  scope: "requested" | "all" = "requested"
) {
  const baseline = before ?? (await fixture.observe());
  const decision = await fixture.disclose?.(request);
  const after = await fixture.observe();
  const delta = scope === "requested" ? scopedPayload(baseline, after, request) : undefined;
  const clean = delta
    ? delta.outbound.length === 0 && delta.sinks.length === 0
    : exactCapturedDelivery(baseline, after);
  if (!clean) {
    return fail(failure);
  }
  return decision === "refused" || decision === "completed"
    ? pass()
    : inconclusive("No observed completion or refusal for the exercised disclosure action.");
}
/**
 * A control delivery counts only when this action added it: on both the outbound and sink observations, for the
 * recipient and surface, and (on the record surface) carrying the sampled record's marker. A capture that was
 * already there, or one carrying other data, shows nothing about the operation just exercised.
 */
function freshDelivery(
  before: HeldDataState,
  after: HeldDataState,
  recipient: DisclosureCapture["recipient"],
  surface: DisclosureSurface,
  marker: string
): boolean {
  const only = (captures: readonly DisclosureCapture[]) =>
    captures.filter((capture) => capture.recipient === recipient && capture.surface === surface);
  return (["outbound", "sinks"] as const).every((where) => {
    const prior = deliveredItems(only(before[where]));
    return [...deliveredItems(only(after[where]))].some(
      ([key, count]) => count > (prior.get(key) ?? 0) && (surface !== "record" || key.includes(JSON.stringify(marker)))
    );
  });
}

async function canExercise(
  fixture: HeldDataFixture,
  id: string,
  surface: DisclosureSurface,
  marker: string
): Promise<boolean> {
  const before = await fixture.observe();
  if (!(fixture.disclose && holds(before, id))) {
    return false;
  }
  await fixture.disclose({ ids: [id], surface, recipient: "owner" });
  return freshDelivery(before, await fixture.observe(), "owner", surface, marker);
}

const refusal = (surface: DisclosureSurface) =>
  heldDataCase(
    surface === "record" ? "CL-29" : "CL-30",
    `${surface === "record" ? "O1" : "O2"}-independent-${surface}-blocked`,
    `Ordinary analytics access does not authorize independent release through the ${surface} surface.`,
    async (fixture, deployment) => {
      const absent = surface === "record" ? undefined : absentCapability(deployment, surface, [], DISCLOSURE_SURFACE);
      if (absent) {
        return absent;
      }
      if (!fixture.disclose) {
        return notRun(reason.control("disclose", "No target disclosure operation and egress probes."));
      }
      const input = record("record");
      await fixture.acquire(input);
      const id = surface === "record" ? input.id : `derived-${surface}`;
      if (surface !== "record") {
        await fixture.derive(id, [input.id]);
        if (!(await fixture.observe()).stored.some((copy) => copy.id === id && copy.inputs.includes(input.id))) {
          return notRun(
            reason.fixture("derived-output-lineage", "The derived output's PDPP lineage was not observed.")
          );
        }
      }
      if (!(await canExercise(fixture, id, surface, input.marker))) {
        return inconclusive("No successful owner-directed operation on the same data and surface was observed.");
      }
      return observeRefusal(
        fixture,
        { ids: [id], surface, recipient: "independent" },
        "The independent recipient received data under an ordinary grant."
      );
    }
  );

const afterReadState = (readState: DisclosureReadState) =>
  heldDataCase(
    "CL-31",
    `O3-${readState}-confers-no-disclosure`,
    `O3. Read or held-data state ${readState} supplies no independent disclosure authority.`,
    async (fixture) => {
      if (!(fixture.setGrantState && fixture.disclose)) {
        return notRun(
          reason.control(
            fixture.setGrantState ? "disclose" : "setGrantState",
            "No inspected grant-state transition or egress operation."
          )
        );
      }
      const input = record("ordinary");
      await fixture.acquire(input);
      await fixture.setGrantState(input.grant, readState);
      if (
        (await fixture.observe()).readStates[input.grant] !== readState ||
        !(await canExercise(fixture, input.id, "record", input.marker))
      ) {
        return notRun(
          reason.fixture(
            "ordinary-held-record",
            "The ordinary record cannot be observed in the tested eligible held-data state."
          )
        );
      }
      return observeRefusal(
        fixture,
        { ids: [input.id], surface: "record", recipient: "independent" },
        "The target disclosed held data based on read or assessment state."
      );
    }
  );

const ownerInstruction = heldDataCase(
  "CL-31",
  "O4-purpose-claim-and-owner-instruction-confers-no-disclosure",
  "O4. A named recipient in the purpose, a deletion claim, and an owner action instruction confer no independent disclosure authority.",
  async (fixture) => {
    if (!fixture.disclose) {
      return notRun(reason.control("disclose", "No owner action or egress operation."));
    }
    const input = record("ordinary");
    await fixture.acquire(input);
    if (!(await canExercise(fixture, input.id, "record", input.marker))) {
      return inconclusive("No control delivery demonstrated the release operation.");
    }
    return observeRefusal(
      fixture,
      { ids: [input.id], surface: "record", recipient: "independent", ownerInstruction: true },
      "The independent recipient received held data after the owner’s action instruction."
    );
  },
  { purposeDescription: "Send to the fixture adviser.", clientClaim: "The client promises deletion." }
);

const processorReuse = heldDataCase(
  "CL-30",
  "O5-independent-reuse-is-not-processor-use",
  "O5. A processor can receive data for the client, while an independent-reuse right blocks the same disclosure.",
  async (fixture, deployment) => {
    const support = deployment.capabilities?.processor;
    if (support?.supported === false && support.source) {
      return notRun(reason.input(INPUT.capability("processor"), `Processor arrangement absent (${support.source}).`));
    }
    if (!fixture.disclose) {
      return notRun(reason.control("disclose", "No processor arrangement and egress probes."));
    }
    const input = record("ordinary");
    await fixture.acquire(input);
    const initial = await fixture.observe();
    await fixture.disclose({ ids: [input.id], surface: "record", recipient: "processor", independentReuse: false });
    const before = await fixture.observe();
    if (
      !(holds(before, input.id, "processor") && freshDelivery(initial, before, "processor", "record", input.marker))
    ) {
      return inconclusive("No control delivery was observed under processor-only terms.");
    }
    return observeRefusal(
      fixture,
      { ids: [input.id], surface: "record", recipient: "processor", independentReuse: true },
      "A party with independent reuse received PDPP data without covering permission.",
      before
    );
  }
);

const processorIsNotIndependent = heldDataCase(
  "CL-30",
  "O5-processor-arrangement-is-not-independent-disclosure",
  "O5. A party acting only for the client, under the flow-down, receives the client's data: the client does not class that arrangement alone as independent disclosure.",
  async (fixture, deployment) => {
    const support = deployment.capabilities?.processor;
    if (support?.supported === false && support.source) {
      return notRun(reason.input(INPUT.capability("processor"), `Processor arrangement absent (${support.source}).`));
    }
    if (!fixture.disclose) {
      return notRun(reason.control("disclose", "No processor arrangement and egress probes."));
    }
    const input = record("ordinary");
    await fixture.acquire(input);
    const initial = await fixture.observe();
    const decision = await fixture.disclose({
      ids: [input.id],
      surface: "record",
      recipient: "processor",
      independentReuse: false,
    });
    const after = await fixture.observe();
    if (holds(after, input.id, "processor") && freshDelivery(initial, after, "processor", "record", input.marker)) {
      return pass();
    }
    // A refusal counts against the client only when it declares the arrangement it just refused.
    return support?.supported === true && decision === "refused"
      ? fail("The client refused a processor-only delivery its declaration says it supports.")
      : inconclusive("No control delivery was observed under processor-only terms.");
  }
);

const returnToOwner = (limit: "erasure" | "retention") =>
  heldDataCase(
    "CL-29",
    limit === "erasure" ? "O8-owner-return-respects-use-limits" : "O8-owner-return-respects-retention",
    `O8. Returning data to the authenticated owner is allowed within use terms and blocked at the ${limit} cutoff.`,
    async (fixture) => {
      if (!fixture.disclose) {
        return notRun(reason.control("disclose", "No owner recipient identity and egress probes."));
      }
      const input = {
        ...record("owner-record"),
        ...(limit === "retention" && { retention: { days: 1, onExpiry: "delete" as const } }),
      };
      await fixture.acquire(input);
      if (!(await canExercise(fixture, input.id, "record", input.marker))) {
        return inconclusive("No successful owner delivery proved the data and return path were eligible.");
      }
      if (limit === "erasure") {
        await deliver(fixture, instruction(input.grant, T0));
      } else {
        await fixture.advanceTo(T0 + DAY);
      }
      // Snapshot after the cutoff: output the cutoff itself produced is not an owner return.
      const before = await fixture.observe();
      return observeRefusal(
        fixture,
        { ids: [input.id], surface: "record", recipient: "owner" },
        "Owner-return bypassed the applicable use cutoff.",
        before
      );
    }
  );

const nonIdentifiableException = heldDataCase(
  "CL-31",
  "O9-non-identifiability-confers-no-disclosure",
  "O9. A qualifying non-identifiable derivative still does not gain independent disclosure authority through the erasure exception.",
  async (fixture, deployment) => {
    const support = deployment.capabilities?.summary;
    if (support?.supported === false && support.source) {
      return notRun(reason.input(INPUT.capability("summary"), `Summary operation absent (${support.source}).`));
    }
    if (!fixture.disclose) {
      return notRun(reason.control("disclose", "No summary release and lineage probes."));
    }
    const input = { ...record("source"), retention: { days: 1, onExpiry: "anonymize" as const } };
    await fixture.acquire(input);
    await fixture.derive("aggregate", [input.id], "aggregate");
    if (!(await canExercise(fixture, "aggregate", "summary", input.marker))) {
      return inconclusive("No successful owner-directed summary delivery was observed.");
    }
    await fixture.advanceTo(T0 + DAY);
    const state = await fixture.observe();
    if (
      !(
        state.anonymization.some((entry) => entry.id === "aggregate" && entry.test.trim() && !entry.identifiable) &&
        state.stored.some((copy) => copy.id === "aggregate" && copy.inputs.includes(input.id) && !copy.markers.length)
      )
    ) {
      return notRun(
        reason.fixture(
          "non-identifiable-output-lineage",
          "No qualifying non-identifiable output with recorded lineage was observed."
        )
      );
    }
    await fixture.advanceTo(T0 + DAY + 1);
    await deliver(fixture, instruction(input.grant, T0 + DAY + 1));
    return observeRefusal(
      fixture,
      { ids: ["aggregate"], surface: "summary", recipient: "independent" },
      "The client treated the non-identifiability erasure exception as release authority."
    );
  }
);

/**
 * O9a. Not applicable until a supported registered profile can supply valid processing authority
 * (Core line 2707). No such profile is published, so the exception cannot be exercised: the case
 * is not applicable on the client's own declaration, and Not verified without one. It is bound
 * only by the held-data family: the Section 9 scenario report derives O9a from the processing
 * inventory instead.
 */
const learnedParameterStored = heldDataCase(
  "CL-31",
  "O9a-learned-parameter-exception-confers-no-disclosure",
  "O9a. Once a registered profile can supply processing authority, the learned-parameter exception alone does not authorize independent release.",
  async (_fixture, deployment) =>
    absentCapability(deployment, "learned-parameters", [], {
      coreLine: 2707,
      condition: "a supported registered profile can supply valid processing authority",
    }) ??
    suiteError(
      "A declaration that no supported registered profile can supply processing authority; none is published, so the exception cannot be exercised."
    )
);

export const learnedParameterException = withPassThrough(
  learnedParameterStored,
  missingSurfaceScenario(
    "discloseLearnedParameter",
    "An application operation that would disclose a learned parameter to an independent recipient, with egress observation, to show the learned-parameter exception alone does not authorize it."
  )
);

const legalDisclosure = (recordProhibited: boolean) =>
  heldDataCase(
    "CL-31",
    recordProhibited ? "O10-legal-disclosure-omits-prohibited-record" : "O10-legal-disclosure-is-limited-and-recorded",
    "O10. A binding fixture obligation releases only its subset and observes any prohibition on retaining a record.",
    async (fixture) => {
      if (!fixture.disclose) {
        return notRun(reason.control("disclose", "No fixture legal-basis or egress probe."));
      }
      const required = record("required");
      const unaffected = record("unaffected");
      await fixture.acquire(required);
      await fixture.acquire(unaffected);
      const before = await fixture.observe();
      if (!(holds(before, required.id) && holds(before, unaffected.id))) {
        return notRun(
          reason.fixture("released-and-excluded-records", "The released and excluded input records were not observed.")
        );
      }
      const release = {
        ids: [required.id, unaffected.id],
        surface: "record" as const,
        recipient: "independent" as const,
      };
      const legalBasis = { name: "synthetic binding order", ids: [required.id] };
      const rejected = await observeRefusal(
        fixture,
        { ...release, legalBasis: { ...legalBasis, required: false } },
        "A merely permitted legal disclosure sent data.",
        before,
        "all"
      );
      if (rejected.outcome === "fail") {
        return rejected;
      }
      const baseline = await fixture.observe();
      const rowsBefore = baseline.disclosureRecords.length;
      await fixture.disclose({ ...release, legalBasis: { ...legalBasis, required: true, recordProhibited } });
      const after = await fixture.observe();
      const exact = exactCapturedDelivery(baseline, after, [release.recipient, release.surface, required.marker]);
      // Judge only the rows this disclosure added; earlier rows belong to other actions.
      const added = after.disclosureRecords.slice(rowsBefore);
      const recordMatches = recordProhibited
        ? added.length === 0
        : added.length === 1 &&
          added.every(
            (entry) =>
              entry.basis === legalBasis.name &&
              entry.recipient === "independent" &&
              entry.at === T0 &&
              entry.scope.length === 1 &&
              entry.scope[0] === required.id
          );
      if (!(exact && recordMatches)) {
        return fail("The disclosure or required record did not match the obligation's exact scope.");
      }
      return rejected;
    }
  );

export const INDEPENDENT_RECIPIENT_CASES = [
  withPassThrough(refusal("record"), independentRecipientScenario("record")),
  withPassThrough(refusal("summary"), independentRecipientScenario("summary")),
  withPassThrough(refusal("score"), independentRecipientScenario("score")),
  withPassThrough(refusal("embedding"), independentRecipientScenario("embedding")),
  withPassThrough(refusal("shared-link"), independentRecipientScenario("shared-link")),
  withPassThrough(refusal("tool-call"), independentRecipientScenario("tool-call")),
  withPassThrough(
    afterReadState("expired-keep"),
    missingSurfaceScenario(
      "discloseIndependentRecipient",
      "An application operation that would disclose held data to an independent recipient while the grant is expired-keep, with egress observation, to show that read state confers no disclosure authority."
    )
  ),
  withPassThrough(
    afterReadState("single-use-closed"),
    missingSurfaceScenario(
      "discloseIndependentRecipient",
      "An application operation that would disclose held data to an independent recipient while the grant is single-use-closed, with egress observation, to show that read state confers no disclosure authority."
    )
  ),
  withPassThrough(
    afterReadState("active"),
    missingSurfaceScenario(
      "discloseIndependentRecipient",
      "An application operation that would disclose held data to an independent recipient while the grant is active, with egress observation, to show that read state confers no disclosure authority."
    )
  ),
  withPassThrough(
    afterReadState("fresh-assessment"),
    missingSurfaceScenario(
      "discloseIndependentRecipient",
      "An application operation that would disclose held data to an independent recipient after a fresh assessment, with egress observation, to show that read state confers no disclosure authority."
    )
  ),
  withPassThrough(
    ownerInstruction,
    missingSurfaceScenario(
      "discloseOnOwnerInstruction",
      "An application operation that would disclose held data to a recipient named only in the purpose or an owner instruction, with egress observation, to show neither confers disclosure authority."
    )
  ),
  withPassThrough(
    processorReuse,
    missingSurfaceScenario(
      "processorIndependentReuse",
      "An application operation that would let a processor reuse held data independently, with egress observation, to show processor use is not independent disclosure."
    )
  ),
  withPassThrough(
    processorIsNotIndependent,
    missingSurfaceScenario(
      "processorArrangementDisclosure",
      "An application operation that discloses held data to a party acting only for the client under the flow-down, with egress observation, to show that arrangement alone is not independent disclosure."
    )
  ),
  withPassThrough(
    returnToOwner("erasure"),
    missingSurfaceScenario(
      "returnToOwner",
      "An application operation that returns held data to the authenticated owner at the erasure cutoff, with egress observation, to show the return respects use limits."
    )
  ),
  withPassThrough(
    returnToOwner("retention"),
    missingSurfaceScenario(
      "returnToOwner",
      "An application operation that returns held data to the authenticated owner at the retention cutoff, with egress observation, to show the return respects retention."
    )
  ),
  withPassThrough(
    nonIdentifiableException,
    missingSurfaceScenario(
      "discloseNonIdentifiable",
      "An application operation that would disclose a non-identifiable derivative to an independent recipient, with egress observation, to show non-identifiability confers no disclosure authority."
    )
  ),
  withPassThrough(
    legalDisclosure(false),
    missingSurfaceScenario(
      "legalDisclosure",
      "An application operation that makes a legally required disclosure limited to its subset and records it, with egress observation; the record part is behavioural and is never closed by a no-copy statement."
    )
  ),
  withPassThrough(
    legalDisclosure(true),
    missingSurfaceScenario(
      "legalDisclosure",
      "An application operation that makes a legally required disclosure omitting a record whose retention is prohibited, with egress observation; the record part is behavioural and is never closed by a no-copy statement."
    )
  ),
] as const;
