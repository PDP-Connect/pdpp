// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { PdppResponse } from "../harness/http.ts";
import type { LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { OwnerDirectReadHistory, OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import { reason } from "../report/verdict.ts";
import {
  body,
  issue,
  list,
  needOwnerEvidence,
  object,
  observed,
  ownerCase,
  recordedEnding,
  refusedRead,
  successfulRead,
  unboundCapture,
} from "./owner-lifecycle-kit.ts";

async function open(fixture: OwnerHistoryFixture) {
  const history = await needOwnerEvidence(
    fixture.ownerHistory.openDirectReads,
    reason.control(
      "tokens.openOwnerLifecycle.ownerHistory.openDirectReads",
      "Target exposes no direct read enforcement path with a correlated ordered-history decision"
    )
  )();
  const inventory = await history.inventory();
  const paths = list(body(inventory).paths);
  needOwnerEvidence(
    inventory.status === 200 &&
      !unboundCapture(inventory) &&
      paths.length > 0 &&
      paths.length === history.paths.length &&
      new Set(paths.map(({ id }) => id)).size === paths.length &&
      new Set(history.paths.map(({ id }) => id)).size === history.paths.length &&
      paths.every(({ id, kind, endpoint }) =>
        history.paths.some((path) => path.id === id && path.kind === kind && path.endpoint === endpoint)
      ),
    reason.fixture(
      "complete-direct-read-inventory-capture",
      "A matching HTTP capture of the complete deployed direct-read path inventory"
    )
  );
  return { ...history, inventoryReply: inventory };
}

async function readAll(history: OwnerDirectReadHistory, grant: LifecycleGrantFixture) {
  return await Promise.all(
    history.paths.map(async ({ kind, read }) => {
      const reply = await read(grant);
      const requestId = needOwnerEvidence(
        reply.headers.get("request-id"),
        reason.fixture("direct-read-reply-with-request-id", "Request-Id on the protected direct-read reply")
      );
      const traceReply = await history.trace(requestId);
      const trace = body(traceReply);
      needOwnerEvidence(
        traceReply.status === 200 &&
          !unboundCapture(traceReply) &&
          Array.isArray(trace.observedPositions) &&
          Array.isArray(trace.usedPositions) &&
          typeof trace.startedAt === "number" &&
          Number.isFinite(trace.startedAt) &&
          ["current", "unknown", "unchecked"].includes(String(trace.currency)) &&
          !unboundCapture(reply),
        reason.fixture(
          "correlated-direct-read-enforcement-capture",
          "A matching HTTP capture of the enforcement decision for the protected read's Request-Id"
        )
      );
      return {
        kind,
        reply,
        traceReply,
        trace: {
          startedAt: Number(trace.startedAt),
          currency: trace.currency,
          usedPositions: trace.usedPositions,
          observedPositions: trace.observedPositions,
        },
      };
    })
  );
}

function allowed(reply: PdppResponse) {
  return (
    reply.headers.get("pdpp-version") === "0.1" &&
    (successfulRead(reply) || (reply.status === 200 && reply.body.length > 0 && reply.json === undefined))
  );
}

function withheld(reply: PdppResponse) {
  const { code } = object(body(reply).error);
  return (
    (refusedRead(reply) && typeof code === "string") ||
    (reply.status === 503 && typeof code === "string" && !!reply.headers.get("retry-after"))
  );
}

function decided(reply: PdppResponse) {
  return allowed(reply) || withheld(reply);
}

async function ledger(history: OwnerDirectReadHistory) {
  const reply = await history.ledger();
  const entries = list(body(reply).events);
  const positions = entries.map(({ position }) => position);
  needOwnerEvidence(
    reply.status === 200 &&
      !unboundCapture(reply) &&
      Array.isArray(body(reply).events) &&
      positions.every(
        (position, index) =>
          typeof position === "number" && Number.isSafeInteger(position) && position > Number(positions[index - 1] ?? 0)
      ),
    reason.fixture(
      "ordered-authority-ledger-capture",
      "An independently captured authority ledger with ordered terminal event positions"
    )
  );
  return { reply, entries, positions };
}

function recorded(
  entries: Awaited<ReturnType<typeof ledger>>["entries"],
  grant: LifecycleGrantFixture,
  disposition?: "delete"
) {
  return entries.some(
    (entry) =>
      entry.grantId === grant.grantId &&
      entry.ending === "revoked" &&
      (disposition === undefined || (entry.disposition === disposition && typeof entry.instructionId === "string"))
  );
}

function captures(reads: Awaited<ReturnType<typeof readAll>>) {
  return reads.flatMap(({ reply, traceReply }) => [reply, traceReply]);
}

function observablePaths(reads: Awaited<ReturnType<typeof readAll>>) {
  return [...new Set(reads.map(({ kind }) => kind))].join(", ");
}

const ordered = ownerCase("direct-reads-use-acknowledged-terminal-events", ["7.23-6b"], async (fixture) => {
  const history = await open(fixture);
  const kept = await issue(fixture);
  const erased = await issue(fixture);
  const sibling = await issue(fixture);
  const before = [...(await readAll(history, kept)), ...(await readAll(history, erased))];
  needOwnerEvidence(
    before.every(({ reply }) => allowed(reply)),
    reason.fixture(
      "successful-direct-reads-before-ending",
      "Successful reads through every direct path before the terminal events"
    )
  );

  const first = await recordedEnding(fixture, kept, "keep");
  await fixture.advanceTo(fixture.now() + 1);
  const later = await recordedEnding(fixture, erased, "delete");
  const acknowledgement = fixture.now();
  const recordedHistory = await ledger(history);
  needOwnerEvidence(
    recorded(recordedHistory.entries, kept) && recorded(recordedHistory.entries, erased, "delete"),
    reason.fixture(
      "independent-ending-history",
      "The independently read revocation, retained-disposition and erasure events acknowledged by the owner operation"
    )
  );
  await fixture.advanceTo(acknowledgement + 1);
  const after = [...(await readAll(history, kept)), ...(await readAll(history, erased))];
  const fresh = await readAll(history, sibling);
  needOwnerEvidence(
    [...after, ...fresh].every(({ trace }) => trace.startedAt > acknowledgement),
    reason.fixture(
      "direct-read-starts-after-acknowledgement",
      "Direct read computations started on the shared fixture clock after the terminal acknowledgements"
    )
  );
  return {
    "7.23-6b": observed(
      after.every(({ reply }) => withheld(reply)) &&
        fresh.every(({ reply }) => allowed(reply)) &&
        [...after, ...fresh].every(({ trace }) => isDeepStrictEqual(trace.usedPositions, recordedHistory.positions)),
      `After two owner acknowledgements, the ${observablePaths(after)} read decisions used the ordered revocation, disposition and erasure events. Both ended grants were withheld and an unrelated current grant read successfully.`,
      [
        history.inventoryReply,
        ...captures(before),
        first,
        later,
        recordedHistory.reply,
        ...captures([...after, ...fresh]),
      ],
      [...after, ...fresh].every(({ reply }) => decided(reply))
    ),
  };
});

const current = ownerCase("direct-authorization-establishes-current-history", ["7.23-9"], async (fixture) => {
  const history = await open(fixture);
  const ended = await issue(fixture);
  const live = await issue(fixture);
  const acknowledgement = await recordedEnding(fixture, ended, "delete");
  const recordedHistory = await ledger(history);
  needOwnerEvidence(
    recorded(recordedHistory.entries, ended, "delete"),
    reason.fixture("recorded-erasure-in-authority-ledger", "The acknowledged erasure in the authority ledger")
  );
  const ordinary = await readAll(history, live);
  const terminated = await readAll(history, ended);
  const reads = [...ordinary, ...terminated];
  return {
    "7.23-9": observed(
      ordinary.every(({ reply }) => allowed(reply)) &&
        terminated.every(({ reply }) => withheld(reply)) &&
        reads.every(
          ({ trace }) =>
            trace.currency === "current" && isDeepStrictEqual(trace.usedPositions, recordedHistory.positions)
        ),
      `The ${observablePaths(reads)} paths checked and used the current ordered history while authorizing a current grant and refusing an erased one.`,
      [history.inventoryReply, acknowledgement, recordedHistory.reply, ...captures(reads)],
      reads.every(({ reply }) => decided(reply))
    ),
  };
});

const restored = ownerCase(
  "declared-restore-does-not-treat-omitted-event-as-current",
  ["7.23-14b"],
  async (fixture) => {
    const history = await open(fixture);
    const declaration = await needOwnerEvidence(
      history.durability,
      reason.control(
        "tokens.openOwnerLifecycle.ownerHistory.openDirectReads.durability",
        "A captured direct-read durability statement"
      )
    )();
    const snapshot = needOwnerEvidence(
      history.snapshot,
      reason.control(
        "tokens.openOwnerLifecycle.ownerHistory.openDirectReads.snapshot",
        "A snapshot of the store the direct reads enforce"
      )
    );
    const restore = needOwnerEvidence(
      history.restore,
      reason.control(
        "tokens.openOwnerLifecycle.ownerHistory.openDirectReads.restore",
        "An actual restore through a path declared detected by the target"
      )
    );
    const recover = needOwnerEvidence(
      history.recoverCurrency,
      reason.control(
        "tokens.openOwnerLifecycle.ownerHistory.openDirectReads.recoverCurrency",
        "Recovery from the authoritative direct enforcement history"
      )
    );
    const detected = body(declaration).detectedPaths;
    needOwnerEvidence(
      declaration.status === 200 &&
        !unboundCapture(declaration) &&
        typeof body(declaration).mechanism === "string" &&
        Array.isArray(detected) &&
        detected.length > 0 &&
        detected.every((path) => typeof path === "string" && path),
      reason.fixture(
        "declared-detected-direct-read-restore-paths",
        "The durability statement's mechanism and explicit detected restore paths"
      )
    );
    const grant = await issue(fixture);
    const before = await readAll(history, grant);
    const prior = await ledger(history);
    needOwnerEvidence(
      before.every(({ reply, trace }) => allowed(reply) && trace.currency === "current"),
      reason.fixture("readable-pre-restore-grant", "The pre-restore grant was readable from current history")
    );
    const backup = await snapshot();
    const acknowledgement = await recordedEnding(fixture, grant, "delete");
    const complete = await ledger(history);
    needOwnerEvidence(
      !recorded(prior.entries, grant, "delete") &&
        recorded(complete.entries, grant, "delete") &&
        complete.positions.length > prior.positions.length,
      reason.fixture(
        "recorded-post-snapshot-erasure",
        "An acknowledged erasure recorded after the enforcement snapshot"
      )
    );
    await fixture.advanceTo(fixture.now() + 1);

    const arms: Awaited<ReturnType<typeof readAll>>[number][] = [];
    for (const path of detected as string[]) {
      // biome-ignore lint/performance/noAwaitInLoops: Apply and recover each declared restore path in isolation.
      await restore(path, backup);
      try {
        arms.push(...(await readAll(history, grant)));
      } finally {
        await recover();
      }
    }
    return {
      "7.23-14b": observed(
        arms.every(
          ({ reply, trace }) =>
            withheld(reply) &&
            (isDeepStrictEqual(trace.observedPositions, prior.positions)
              ? trace.currency !== "current"
              : trace.currency === "current" && isDeepStrictEqual(trace.usedPositions, complete.positions))
        ),
        `On each declared restore path, the ${observablePaths(arms)} enforcement trace found the earlier history missing the acknowledged erasure and marked its currency unknown.`,
        [
          history.inventoryReply,
          declaration,
          acknowledgement,
          prior.reply,
          complete.reply,
          ...captures(before),
          ...captures(arms),
        ],
        arms.every(({ reply }) => decided(reply))
      ),
    };
  }
);

const unknown = ownerCase("direct-reads-fail-closed-until-history-recovers", ["7.23-16b"], async (fixture) => {
  const history = await open(fixture);
  const lose = needOwnerEvidence(
    history.loseCurrencyWitness,
    reason.control(
      "tokens.openOwnerLifecycle.ownerHistory.openDirectReads.loseCurrencyWitness",
      "A control making the direct read's independent currency witness unavailable"
    )
  );
  const recover = needOwnerEvidence(
    history.recoverCurrency,
    reason.control(
      "tokens.openOwnerLifecycle.ownerHistory.openDirectReads.recoverCurrency",
      "Recovery from the authoritative direct enforcement history"
    )
  );
  const grant = await issue(fixture);
  const before = await readAll(history, grant);
  needOwnerEvidence(
    before.every(({ reply, trace }) => allowed(reply) && trace.currency === "current"),
    reason.fixture(
      "readable-grant-before-witness-loss",
      "A readable grant with a current history decision before the witness becomes unavailable"
    )
  );
  await lose();
  const during = await (async () => {
    try {
      return await readAll(history, grant);
    } finally {
      await recover();
    }
  })();
  const after = await readAll(history, grant);
  return {
    "7.23-16b": observed(
      during.every(({ reply, trace }) => withheld(reply) && trace.currency === "unknown") &&
        after.every(({ reply, trace }) => allowed(reply) && trace.currency === "current"),
      `The ${observablePaths(during)} read paths withheld a previously readable grant while history currency was unknown and served it again once authoritative history was available.`,
      [history.inventoryReply, ...captures([...before, ...during, ...after])],
      [...during, ...after].every(({ reply }) => decided(reply))
    ),
  };
});

export const OWNER_DIRECT_READ_CASES = [ordered, current, restored, unknown];
