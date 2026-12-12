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
  /** Present when the page's body was read as an error: its `error.code`, absent when the body carried none. */
  readonly error?: { readonly code?: string };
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
  error: { optional: { fields: { code: { optional: "label" } } } },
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

/**
 * A session whose continuation page was refused with 410: a first page that held the stable record and
 * pointed on, then a 410 answer to the request that followed it with the same checkpoint and that cursor.
 */
function expiredSession(pages: readonly CapturedPage[], context: ReadContext) {
  const [first, gone, ...rest] = pages;
  if (!(first && gone) || rest.length > 0) {
    return;
  }
  const opened =
    followsRequest(first, context, BEGINNING) &&
    first.status === 200 &&
    first.rows !== undefined &&
    first.hasMore === true &&
    first.nextCursorSha256 !== undefined &&
    first.nextCheckpointSha256 === undefined;
  const refused =
    gone.status === 410 &&
    ordered(first, gone) &&
    followsRequest(gone, context, BEGINNING, first.nextCursorSha256) &&
    gone.rows === undefined &&
    gone.nextCheckpointSha256 === undefined;
  return opened && refused ? { first, gone } : undefined;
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
  const expired = original ? undefined : expiredSession(setup.original, context);
  const first = original?.first ?? expired?.first;
  const [, firstContinuation] = setup.original;
  if (
    unchanged?.rows.length !== 0 ||
    !(original || expired) ||
    !first ||
    !firstContinuation ||
    !ordered(baseline.last, unchanged.first) ||
    !ordered(unchanged.last, first) ||
    !(original === undefined || isDeepStrictEqual(original.rows, [stable])) ||
    !isDeepStrictEqual(first.rows, [stable])
  ) {
    return;
  }

  const commitsInWindow = mutations.entries.every(
    (mutation) =>
      identifies(mutation, seed, victimId) &&
      mutation.source === context.source &&
      first.receivedAt < mutation.committedAt &&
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
  return { original, expired, stable, victim, reinsertion };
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

/**
 * The product failed the session with 410 instead of keeping it alive. Core 315 and 2599 allow that when the
 * server cannot determine visibility, and then require the 410 `cursor_expired` and a restart from `beginning`
 * (321). Core fixes no body beyond the code, so only the code is judged. The restart is a fresh `beginning`
 * session, which Core 319 says replaces the client's copy: it must show the committed final state.
 */
function expiredBranchFindings(
  setup: WithheldRecordCapture,
  variant: "deleted" | "reinserted",
  before: NonNullable<ReturnType<typeof proveWithholding>>,
  gone: CapturedPage
): Evaluation["findings"] {
  const findings: Evaluation["findings"][number][] = [];
  if (gone.error === undefined) {
    findings.push(unobserved(FACET, "The 410 answer's body was not read, so its error code is not shown."));
  } else if (gone.error.code === "cursor_expired") {
    findings.push(verified(FACET, "The session failed with 410 and the cursor_expired code."));
  } else {
    findings.push(
      violated(
        FACET,
        `The session failed with 410 but the error code was ${gone.error.code === undefined ? "absent" : `"${gone.error.code}"`}, not cursor_expired.`
      )
    );
  }
  const { seed } = setup;
  const current = completedSession(setup.current, seed.context, BEGINNING);
  if (!(current && ordered(gone, current.first)) || setup.mutations.through < current.last.receivedAt) {
    findings.push(unobserved(FACET, "No fresh session from beginning completed after the 410 in the same owner scope and query."));
    return findings;
  }
  const victim = current.rows.find((row) => identifies(row, seed, seed.victimId));
  const stable = current.rows.find((row) => identifies(row, seed, seed.stableId));
  const stableIntact = isDeepStrictEqual(stable, before.stable);
  const contradicted = contradictedMutation(variant, current.rows.length, victim, stableIntact);
  if (contradicted) {
    findings.push(violated(FACET, `After the 410 the restart from beginning served stale state. ${contradicted}`));
  } else if (stableIntact && finalStateShown(variant, current.rows.length, victim, before)) {
    findings.push(verified(FACET, "The restart from beginning served the current state."));
  } else {
    findings.push(unobserved(FACET, "The restart did not show stable unrelated data and the expected final state."));
  }
  return findings;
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

  if (before.expired) {
    return { problems, findings: expiredBranchFindings(setup, variant, before, before.expired.gone) };
  }
  if (!before.original) {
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
