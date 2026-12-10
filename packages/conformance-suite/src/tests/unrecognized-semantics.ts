// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A resource server must not read an unrecognized stream semantic as
// `append_only` or `mutable_state` (4.2-4).
//
// The two known semantics part ways on one ordinary producer operation: a
// differing rewrite of an existing key. An append-only stream reports a conflict
// and keeps the stored record; a mutable stream accepts the rewrite and replaces
// it. The case runs that operation on a disposable stream of each known semantics
// and on a disposable stream whose stored semantics value the RS cannot recognize.
// The two controls must show the two behaviors through the same fixture path.
// The unrecognized stream then fails if it shows either one. An explicit refusal
// that leaves the stored record alone is not an interpretation, and passes.
//
// This reads the producer outcome and the owner detail read only. Sync, list and
// delete behavior on the unrecognized stream stay unobserved.

import type { RecordOperatorFixture } from "../harness/record-operator-fixture.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { UNRECOGNIZED_VALUE_CONDITION, unknownValueRefusals, unknownValuesVerdict } from "./unknown-declaration-values.ts";
import { matchesStored, openEmptyOperator, ownerReads, sample, terminal } from "./record-operator.ts";

type Write = Awaited<ReturnType<RecordOperatorFixture["write"]>>;
type Stored = "absent" | "original" | "other" | "replaced";

const RECOGNIZED = new Set<string>(["append_only", "mutable_state"]);
const REWRITE_EMISSION = "2026-01-04T00:00:00Z";

interface Probe {
  readonly evidence: Evidence;
  readonly insert: Write;
  readonly rewrite: Write;
  readonly stored: Stored;
}

/** Insert one key, rewrite it with different data, and read it back as the owner. */
async function rewriteProbe(context: CaseContext, fixture: RecordOperatorFixture, label: string): Promise<Probe> {
  const original = sample(fixture.stream, "original");
  const rewritten = {
    ...original,
    emitted_at: REWRITE_EMISSION,
    data: { ...original.data, label: "rewritten" },
  };
  const insert = await arrange(`insert the ${label} probe record`, () => fixture.write(original));
  const rewrite = await arrange(`rewrite the ${label} probe record`, () => fixture.write(rewritten));
  const detail = await ownerReads(context, fixture).detail("original");
  let stored: Stored = "other";
  if (matchesStored(detail, fixture, original)) {
    stored = "original";
  } else if (matchesStored(detail, fixture, rewritten)) {
    stored = "replaced";
  } else if (detail.status === 404) {
    stored = "absent";
  }
  return { evidence: detail.evidence, insert, rewrite, stored };
}

async function control(context: CaseContext, semantics: "append_only" | "mutable_state") {
  const arranged = await openEmptyOperator(context, semantics);
  return arranged ? rewriteProbe(context, arranged.fixture, semantics) : undefined;
}

/** An observed conflict or replacement is a failure whether or not the controls showed their behavior. */
function knownBehavior(probe: Probe, evidence: readonly Evidence[]): CaseVerdict | undefined {
  if (probe.rewrite === "conflict") {
    return fail("A differing rewrite on the unrecognized stream reported the append-only conflict outcome.", evidence);
  }
  if (probe.stored === "replaced") {
    return fail(
      "A differing rewrite on the unrecognized stream replaced the stored record like mutable_state.",
      evidence
    );
  }
  return undefined;
}

function judgeRefusal(probe: Probe, evidence: readonly Evidence[]): CaseVerdict {
  const { insert, rewrite, stored } = probe;
  // A rewrite refusal counts only for a record the producer path itself accepted; otherwise the path is unproven.
  if (
    (insert === "rejected" && stored === "absent") ||
    (insert === "accepted" && rewrite === "rejected" && stored === "original")
  ) {
    return pass(evidence);
  }
  return inconclusive(
    `The unrecognized stream's outcomes (insert ${insert}, rewrite ${rewrite}, stored ${stored}) show neither known behavior nor an explicit refusal.`
  );
}

function controlsShowBothBehaviors(appendOnly: Probe | undefined, mutable: Probe | undefined): appendOnly is Probe {
  return Boolean(
    appendOnly &&
      mutable &&
      appendOnly.insert === "accepted" &&
      appendOnly.rewrite === "conflict" &&
      appendOnly.stored === "original" &&
      mutable.insert === "accepted" &&
      mutable.rewrite === "accepted" &&
      mutable.stored === "replaced"
  );
}

export const UNRECOGNIZED_SEMANTICS_CASES: readonly ConformanceCase[] = [
  {
    caseId: "4.2-4/unrecognized-semantics-gets-neither-known-write-behavior",
    clauseId: "4.2-4",
    observation: { kind: "adapter-observed" },
    assertion:
      "A differing rewrite on a stream with an unrecognized semantics value gets neither the append-only conflict nor the mutable-state replacement.",
    async run(context) {
      const unrecognized = await context.adapter.unrecognizedSemanticsFixture?.();
      if (!unrecognized) {
        // Core 278 has the AS reject such a declaration. Where the AS does, no stream with an unrecognized semantic
        // reaches the resource server, so the resource-server duty has no trigger; the refusals are the evidence.
        if (context.adapter.submitDeclarationDocument) {
          return unknownValuesVerdict(
            await unknownValueRefusals(context.adapter.submitDeclarationDocument.bind(context.adapter)),
            UNRECOGNIZED_VALUE_CONDITION
          );
        }
        return notRun(
          reason.control(
            "seed",
            "Requires unrecognizedSemanticsFixture: a disposable stream whose stored semantics value the resource server cannot recognize."
          )
        );
      }
      if (
        typeof unrecognized.semantics !== "string" ||
        !unrecognized.semantics ||
        RECOGNIZED.has(unrecognized.semantics)
      ) {
        return notRun(
          reason.fixture(
            "unrecognized-stream-semantics",
            "The fixture's semantics value is empty or one that Core recognizes."
          )
        );
      }
      const appendOnly = await control(context, "append_only");
      const mutable = await control(context, "mutable_state");
      // The stream must be owner-readable and empty before this fixture write can isolate its semantics.
      const opening = terminal(await ownerReads(context, unrecognized).sync("beginning"));
      if (opening?.records.length !== 0) {
        return notRun(
          reason.fixture(
            "owner-readable-empty-unrecognized-stream",
            "The unrecognized stream is not owner-readable and empty, so a probe on it proves nothing."
          )
        );
      }
      const probe = await rewriteProbe(context, unrecognized, "unrecognized-semantics");
      const evidence = [appendOnly?.evidence, mutable?.evidence, probe.evidence].filter(
        (entry): entry is Evidence => entry !== undefined
      );
      const observed = knownBehavior(probe, evidence);
      if (observed) {
        return observed;
      }
      if (!(appendOnly && mutable)) {
        return notRun(
          reason.fixture(
            "fresh-empty-known-semantics-streams",
            "Requires fresh empty append_only and mutable_state recordOperatorFixture controls."
          )
        );
      }
      if (!controlsShowBothBehaviors(appendOnly, mutable)) {
        return notRun(
          reason.fixture(
            "independent-known-semantics-write-controls",
            "The known-semantics controls did not show the append-only conflict and the mutable replacement through the fixture path, so a probe on the unrecognized stream cannot tell them apart."
          )
        );
      }
      return judgeRefusal(probe, evidence);
    },
  },
];
