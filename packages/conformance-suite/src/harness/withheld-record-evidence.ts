// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { ObjectContract } from "./artifact-contract.ts";
import { contractProblems } from "./artifact-contract.ts";
import type { Evaluation } from "./passive-findings.ts";
import { unobserved, verified, violated } from "./passive-findings.ts";
import type { FixtureSemantics } from "./record-operator-fixture.ts";

interface ReadContext {
  /** Origin of the resource server's actual list endpoint. */
  readonly origin: string;
  /** Digest of the owner subject and effective scope, independently resolved at request time. */
  readonly ownerScopeSha256: string;
  /** Path of the actual list endpoint, including the query base. */
  readonly path: string;
  /** Digest of the full request context including PDPP version, excluding the sync checkpoint and page cursor. */
  readonly querySha256: string;
  readonly source: string;
  readonly stream: string;
}

interface RecordIdentity {
  readonly id: string;
  readonly instanceId: string;
  readonly stream: string;
}

interface CapturedRow extends RecordIdentity {
  readonly dataSha256?: string;
  readonly deleted?: boolean;
  readonly deletedAt?: number;
  readonly emittedAt?: number;
  readonly object: string;
  readonly removal?: string;
}

interface CapturedPage {
  readonly checkpointSha256: string;
  readonly context: ReadContext;
  readonly cursorSha256?: string;
  readonly hasMore?: boolean;
  readonly nextCheckpointSha256?: string;
  readonly nextCursorSha256?: string;
  readonly receivedAt: number;
  readonly rows?: readonly CapturedRow[];
  readonly sentAt: number;
  readonly status: number;
}

/** A committed producer or storage event from the disposable namespace's own log. */
interface CommittedMutation extends RecordIdentity {
  readonly committedAt: number;
  /** Projected data from the accepted upsert in the captured owner context. */
  readonly dataSha256?: string;
  readonly emittedAt?: number;
  readonly operation: "delete" | "upsert";
  readonly source: string;
}

/**
 * Archived owner reads over a fresh synthetic stream with two eligible records
 * and page limit one. Read and commit timestamps use the same clock. Each
 * checkpoint and cursor digest hashes the exact opaque string, and each data
 * digest hashes canonical JSON of the complete returned data object.
 */
export interface WithheldRecordCapture {
  readonly baseline: readonly CapturedPage[];
  readonly current: readonly CapturedPage[];
  /** Complete log of committed changes in the seeded instance over this capture window. */
  readonly mutations: {
    readonly from: number;
    readonly through: number;
    readonly entries: readonly CommittedMutation[];
  };
  readonly namespace: "synthetic-disposable";
  readonly next: readonly CapturedPage[];
  readonly origin: "operator-ordinary-requests";
  readonly original: readonly CapturedPage[];
  /** Independent provisioning and seed facts, including both controls' canonical keys. */
  readonly seed: {
    readonly context: ReadContext;
    readonly instanceId: string;
    readonly stableId: string;
    readonly victimDataSha256: string;
    readonly victimId: string;
  };
  readonly semantics: FixtureSemantics;
  readonly unchanged: CapturedPage;
}

const CONTEXT: ObjectContract = {
  origin: "label",
  path: "path",
  ownerScopeSha256: "sha256",
  querySha256: "sha256",
  source: "label",
  stream: "label",
};
const IDENTITY: ObjectContract = { id: "label", instanceId: "label", stream: "label" };
const MUTATION: ObjectContract = {
  ...IDENTITY,
  source: "label",
  operation: { oneOf: ["delete", "upsert"] },
  committedAt: "epoch-ms",
  dataSha256: { optional: "sha256" },
  emittedAt: { optional: "epoch-ms" },
};
const ROW: ObjectContract = {
  ...IDENTITY,
  object: "label",
  dataSha256: { optional: "sha256" },
  deleted: { optional: "boolean" },
  deletedAt: { optional: "epoch-ms" },
  emittedAt: { optional: "epoch-ms" },
  removal: { optional: "label" },
};
const PAGE: ObjectContract = {
  context: { fields: CONTEXT },
  sentAt: "epoch-ms",
  receivedAt: "epoch-ms",
  checkpointSha256: "sha256",
  cursorSha256: { optional: "sha256" },
  status: "integer",
  hasMore: { optional: "boolean" },
  nextCheckpointSha256: { optional: "sha256" },
  nextCursorSha256: { optional: "sha256" },
  rows: { optional: { list: { fields: ROW } } },
};
const PAGES = { list: { fields: PAGE } } as const;
const CONTRACT: ObjectContract = {
  namespace: { literal: "synthetic-disposable" },
  origin: { literal: "operator-ordinary-requests" },
  semantics: { oneOf: ["append_only", "mutable_state"] },
  seed: {
    fields: {
      context: { fields: CONTEXT },
      instanceId: "label",
      stableId: "label",
      victimDataSha256: "sha256",
      victimId: "label",
    },
  },
  baseline: PAGES,
  unchanged: { fields: PAGE },
  original: PAGES,
  mutations: {
    fields: { from: "epoch-ms", through: "epoch-ms", entries: { list: { fields: MUTATION } } },
  },
  next: PAGES,
  current: PAGES,
};
const BEGINNING = createHash("sha256").update("beginning").digest("hex");
const MAX_PAGES = 4;
const FACET = "withheld-record";

function ordered(before: CapturedPage, after: CapturedPage): boolean {
  return before.receivedAt < after.sentAt;
}

function followsRequest(page: CapturedPage, context: ReadContext, checkpoint: string, cursor?: string): boolean {
  return (
    page.sentAt <= page.receivedAt &&
    isDeepStrictEqual(page.context, context) &&
    page.checkpointSha256 === checkpoint &&
    page.cursorSha256 === cursor
  );
}

function completedSession(pages: readonly CapturedPage[], context: ReadContext, checkpoint: string) {
  const [first] = pages;
  const last = pages.at(-1);
  if (!(first && last) || pages.length > MAX_PAGES || !last.nextCheckpointSha256) {
    return;
  }
  const linked = pages.every((page, index) => {
    const previous = pages[index - 1];
    const terminal = index === pages.length - 1;
    return (
      (!previous || ordered(previous, page)) &&
      followsRequest(page, context, checkpoint, previous?.nextCursorSha256) &&
      page.status === 200 &&
      page.rows !== undefined &&
      page.hasMore === !terminal &&
      (terminal
        ? page.nextCursorSha256 === undefined
        : page.nextCursorSha256 !== undefined && page.nextCheckpointSha256 === undefined)
    );
  });
  if (!linked) {
    return;
  }
  return { first, last, checkpoint: last.nextCheckpointSha256, rows: pages.flatMap((page) => page.rows ?? []) };
}

function identifies(row: RecordIdentity, seed: WithheldRecordCapture["seed"], id: string): boolean {
  return row.id === id && row.instanceId === seed.instanceId && row.stream === seed.context.stream;
}

function live(row: CapturedRow | undefined): row is CapturedRow {
  return (
    row?.object === "record" &&
    row.deleted !== true &&
    row.dataSha256 !== undefined &&
    row.emittedAt !== undefined &&
    row.deletedAt === undefined &&
    row.removal === undefined
  );
}

function proveWithholding(setup: WithheldRecordCapture, variant: "deleted" | "reinserted") {
  const { seed, mutations } = setup;
  const [deletion, reinsertion] = mutations.entries;
  const expectedOperations = variant === "deleted" ? ["delete"] : ["delete", "upsert"];
  if (
    !isDeepStrictEqual(
      mutations.entries.map(({ operation }) => operation),
      expectedOperations
    )
  ) {
    return;
  }
  const { context, stableId, victimId } = seed;
  const baseline = completedSession(setup.baseline, context, BEGINNING);
  if (!baseline || mutations.from > baseline.first.sentAt || baseline.rows.length !== 2 || stableId === victimId) {
    return;
  }
  const stable = baseline.rows.find((row) => identifies(row, seed, stableId));
  const victim = baseline.rows.find((row) => identifies(row, seed, victimId));
  if (!(live(stable) && live(victim)) || victim.dataSha256 !== seed.victimDataSha256) {
    return;
  }

  const unchanged = completedSession([setup.unchanged], context, baseline.checkpoint);
  const original = completedSession(setup.original, context, BEGINNING);
  const [, firstContinuation] = setup.original;
  if (
    unchanged?.rows.length !== 0 ||
    !original ||
    !firstContinuation ||
    !ordered(baseline.last, unchanged.first) ||
    !ordered(unchanged.last, original.first) ||
    !isDeepStrictEqual(original.rows, [stable]) ||
    !isDeepStrictEqual(original.first.rows, [stable])
  ) {
    return;
  }

  const commitsInWindow = mutations.entries.every(
    (mutation) =>
      identifies(mutation, seed, victimId) &&
      mutation.source === context.source &&
      original.first.receivedAt < mutation.committedAt &&
      mutation.committedAt < firstContinuation.sentAt
  );
  if (!(deletion && commitsInWindow)) {
    return;
  }
  if (
    reinsertion &&
    (reinsertion.committedAt <= deletion.committedAt || reinsertion.dataSha256 !== seed.victimDataSha256)
  ) {
    return;
  }
  return { original, stable, victim, reinsertion };
}

/** Whether the fresh control shows the state the committed mutations leave the victim in. */
function finalStateShown(
  variant: "deleted" | "reinserted",
  rows: number,
  victim: CapturedRow | undefined,
  before: NonNullable<ReturnType<typeof proveWithholding>>
): boolean {
  if (variant === "deleted") {
    return rows === 1 && victim === undefined;
  }
  return (
    rows === 2 &&
    live(victim) &&
    victim.dataSha256 === before.victim.dataSha256 &&
    victim.emittedAt === before.reinsertion?.emittedAt &&
    victim.emittedAt !== before.victim.emittedAt
  );
}

/**
 * An observed mishandling is a violation, not a gap in the capture: the owner log shows the mutation
 * committed, yet the fresh control, with the unrelated record intact, shows the opposite state.
 */
function contradictedMutation(
  variant: "deleted" | "reinserted",
  rows: number,
  victim: CapturedRow | undefined,
  stableIntact: boolean
): string | undefined {
  if (!stableIntact) {
    return undefined;
  }
  if (variant === "deleted" && rows === 2 && live(victim)) {
    return "The fresh control still served the record after its deletion committed.";
  }
  if (variant === "reinserted" && rows === 1 && victim === undefined) {
    return "The fresh control did not serve the record after its reinsertion committed.";
  }
  return undefined;
}

export function evaluateWithheldRecord(
  setup: WithheldRecordCapture,
  variant: "deleted" | "reinserted",
  targetStreams: URL
): Evaluation {
  const problems = contractProblems(setup, CONTRACT, "withheldRecord");
  if (problems.length) {
    return { problems, findings: [] };
  }

  const inconclusive = (detail: string): Evaluation => ({ problems, findings: [unobserved(FACET, detail)] });
  const { origin, path, stream } = setup.seed.context;
  if (
    origin !== targetStreams.origin ||
    !stream.isWellFormed() ||
    path !== `${targetStreams.pathname}${encodeURIComponent(stream)}/records` ||
    new URL(path, targetStreams).pathname !== path
  ) {
    return inconclusive("The seed does not identify a list endpoint of the evaluated resource server.");
  }
  const before = proveWithholding(setup, variant);
  if (!before) {
    return inconclusive("The baseline, unchanged control, withheld page or committed mutation sequence was not shown.");
  }

  const { checkpoint } = before.original;
  const pageGroups = [setup.baseline, [setup.unchanged], setup.original, setup.next, setup.current];
  if (
    checkpoint === BEGINNING ||
    pageGroups.some((pages) =>
      pages.some((page) => page.cursorSha256 === checkpoint || page.nextCursorSha256 === checkpoint)
    )
  ) {
    return inconclusive(
      "The original terminal checkpoint is indistinguishable from beginning or a captured page cursor."
    );
  }

  const { seed } = setup;
  const resumed = completedSession(setup.next, seed.context, checkpoint);
  const current = completedSession(setup.current, seed.context, BEGINNING);
  if (
    !(resumed && current && ordered(before.original.last, resumed.first) && ordered(resumed.last, current.first)) ||
    setup.mutations.through < current.last.receivedAt
  ) {
    return inconclusive("The resumed and fresh control sessions did not complete in the same owner scope and query.");
  }

  const currentVictim = current.rows.find((row) => identifies(row, seed, seed.victimId));
  const stable = current.rows.find((row) => identifies(row, seed, seed.stableId));
  const currentConfirmed = finalStateShown(variant, current.rows.length, currentVictim, before);
  const contradicted = contradictedMutation(
    variant,
    current.rows.length,
    currentVictim,
    isDeepStrictEqual(stable, before.stable)
  );
  if (contradicted) {
    return { problems, findings: [violated(FACET, contradicted)] };
  }
  if (!(isDeepStrictEqual(stable, before.stable) && currentConfirmed)) {
    return inconclusive("The fresh control did not show stable unrelated data and the expected final state.");
  }

  const [resumedRow] = resumed.rows;
  const rightRecord = resumedRow?.object === "record" && identifies(resumedRow, seed, seed.victimId);
  const expected =
    variant === "deleted"
      ? resumedRow?.deleted === true &&
        resumedRow.removal === "deleted" &&
        resumedRow.dataSha256 === undefined &&
        resumedRow.deletedAt !== undefined &&
        resumedRow.emittedAt !== undefined
      : isDeepStrictEqual(resumedRow, currentVictim);
  const finding =
    resumed.rows.length === 1 && rightRecord && expected
      ? verified(FACET, "The next session returned exactly the withheld record in its expected state.")
      : violated(FACET, "The next session did not return exactly the withheld record in its expected state.");
  return { problems, findings: [finding] };
}
