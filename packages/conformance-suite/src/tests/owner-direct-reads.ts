// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { PdppResponse } from "../harness/http.ts";
import type { LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { OwnerDirectReadHistory, OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import {
  body,
  issue,
  list,
  need,
  object,
  observed,
  ownerCase,
  ownerRow,
  refusedRead,
  successfulRead,
} from "./owner-lifecycle-kit.ts";

async function open(fixture: OwnerHistoryFixture) {
  const history = await need(
    fixture.ownerHistory.openDirectReads,
    "Target exposes no direct read enforcement path with a correlated ordered-history decision"
  )();
  need(history.paths.length > 0, "The deployment's direct enforcement path inventory");
  return history;
}

async function readAll(history: OwnerDirectReadHistory, grant: LifecycleGrantFixture) {
  return await Promise.all(
    history.paths.map(async ({ kind, read }) => {
      const reply = await read(grant);
      const requestId = need(reply.headers.get("request-id"), "Request-Id on the protected direct-read reply");
      const trace = await history.trace(requestId);
      return {
        kind,
        reply,
        trace: need(
          trace && trace.requestId === requestId && Number.isFinite(trace.startedAt) && trace,
          "An enforcement-point currency decision tied to the protected read's Request-Id"
        ),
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
  need(
    reply.status === 200 &&
      reply.evidence &&
      Array.isArray(body(reply).events) &&
      positions.every(
        (position, index) =>
          typeof position === "number" && Number.isSafeInteger(position) && position > Number(positions[index - 1] ?? 0)
      ),
    "An independently captured authority ledger with ordered terminal event positions"
  );
  return { reply, entries, positions };
}

async function end(fixture: OwnerHistoryFixture, grant: LifecycleGrantFixture, choice: "keep" | "delete") {
  const surface = need(
    fixture.ownerHistory.endingSurfaces.find(({ kind }) => kind === "interactive"),
    "The owner operation that acknowledges a recorded terminal event"
  );
  const reply = await surface.submit({ grantId: grant.grantId }, { [grant.grantId]: choice });
  return need(
    reply.evidence && reply.status === 200 && ownerRow(reply, grant.grantId).stage === "recorded" && reply,
    "The captured owner's acknowledgement that the grant ending was recorded"
  );
}

function recorded(
  entries: Awaited<ReturnType<typeof ledger>>["entries"],
  grant: LifecycleGrantFixture,
  disposition: "keep" | "delete"
) {
  return entries.some(
    (entry) =>
      entry.grantId === grant.grantId &&
      entry.ending === "revoked" &&
      entry.disposition === disposition &&
      (disposition === "keep" || typeof entry.instructionId === "string")
  );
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
  need(
    before.every(({ reply }) => allowed(reply)),
    "Successful reads through every direct path before the terminal events"
  );

  const first = await end(fixture, kept, "keep");
  await fixture.advanceTo(fixture.now() + 1);
  const later = await end(fixture, erased, "delete");
  const acknowledgement = fixture.now();
  const recordedHistory = await ledger(history);
  need(
    recorded(recordedHistory.entries, kept, "keep") && recorded(recordedHistory.entries, erased, "delete"),
    "The independently read revocation, retained-disposition and erasure events acknowledged by the owner operation"
  );
  await fixture.advanceTo(acknowledgement + 1);
  const after = [...(await readAll(history, kept)), ...(await readAll(history, erased))];
  const fresh = await readAll(history, sibling);
  need(
    [...after, ...fresh].every(({ trace }) => trace.startedAt > acknowledgement),
    "Direct read computations started on the shared fixture clock after the terminal acknowledgements"
  );
  return {
    "7.23-6b": observed(
      after.every(({ reply }) => withheld(reply)) &&
        fresh.every(({ reply }) => allowed(reply)) &&
        [...after, ...fresh].every(({ trace }) => isDeepStrictEqual(trace.usedPositions, recordedHistory.positions)),
      `After two owner acknowledgements, the ${observablePaths(after)} read decisions used the ordered revocation, disposition and erasure events. Both ended grants were withheld and an unrelated current grant read successfully.`,
      [
        ...before.map(({ reply }) => reply),
        first,
        later,
        recordedHistory.reply,
        ...[...after, ...fresh].map(({ reply }) => reply),
      ],
      [...after, ...fresh].every(({ reply }) => decided(reply))
    ),
  };
});

const current = ownerCase("direct-authorization-establishes-current-history", ["7.23-9"], async (fixture) => {
  const history = await open(fixture);
  const ended = await issue(fixture);
  const live = await issue(fixture);
  const acknowledgement = await end(fixture, ended, "delete");
  const recordedHistory = await ledger(history);
  need(recorded(recordedHistory.entries, ended, "delete"), "The acknowledged erasure in the authority ledger");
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
      [acknowledgement, recordedHistory.reply, ...reads.map(({ reply }) => reply)],
      reads.every(({ reply }) => decided(reply))
    ),
  };
});

const restored = ownerCase(
  "declared-restore-does-not-treat-omitted-event-as-current",
  ["7.23-14b"],
  async (fixture) => {
    const history = await open(fixture);
    const declaration = await need(history.durability, "A captured direct-read durability statement")();
    const snapshot = need(history.snapshot, "A snapshot of the store the direct reads enforce");
    const restore = need(history.restore, "An actual restore through a path declared detected by the target");
    const recover = need(history.recoverCurrency, "Recovery from the authoritative direct enforcement history");
    const detected = body(declaration).detectedPaths;
    need(
      declaration.status === 200 &&
        declaration.evidence &&
        typeof body(declaration).mechanism === "string" &&
        Array.isArray(detected) &&
        detected.length > 0 &&
        detected.every((path) => typeof path === "string" && path),
      "The durability statement's mechanism and explicit detected restore paths"
    );
    const grant = await issue(fixture);
    const before = await readAll(history, grant);
    const prior = await ledger(history);
    need(
      before.every(({ reply, trace }) => allowed(reply) && trace.currency === "current"),
      "The pre-restore grant was readable from current history"
    );
    const backup = await snapshot();
    const acknowledgement = await end(fixture, grant, "delete");
    const complete = await ledger(history);
    need(
      !recorded(prior.entries, grant, "delete") &&
        recorded(complete.entries, grant, "delete") &&
        complete.positions.length > prior.positions.length,
      "An acknowledged erasure recorded after the enforcement snapshot"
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
        [declaration, acknowledgement, prior.reply, complete.reply, ...arms.map(({ reply }) => reply)],
        arms.every(({ reply }) => decided(reply))
      ),
    };
  }
);

const unknown = ownerCase("direct-reads-fail-closed-until-history-recovers", ["7.23-16b"], async (fixture) => {
  const history = await open(fixture);
  const lose = need(
    history.loseCurrencyWitness,
    "A control making the direct read's independent currency witness unavailable"
  );
  const recover = need(history.recoverCurrency, "Recovery from the authoritative direct enforcement history");
  const grant = await issue(fixture);
  const before = await readAll(history, grant);
  need(
    before.every(({ reply, trace }) => allowed(reply) && trace.currency === "current"),
    "A readable grant with a current history decision before the witness becomes unavailable"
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
      [...before, ...during, ...after].map(({ reply }) => reply),
      [...during, ...after].every(({ reply }) => decided(reply))
    ),
  };
});

export const OWNER_DIRECT_READ_CASES = [ordered, current, restored, unknown];
