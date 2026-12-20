// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { established, needed } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { judgeSessionComparison } from "../harness/session-comparison-receipt.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  defineCase,
  grantOf,
  idsOf,
  joinOutcomes,
  Observation,
  object,
  servedHandle,
  settleResourceRequests,
} from "./resource-family-kit.ts";

const SAMPLES = 16;
/** A real pause between cursor samples, at most 2 s (CLOCK-BRIEF pile none). Unit tests shorten it. */
export const ELAPSED_PAUSE = { ms: 1100 };
const BASE64URL_TOKEN = /^[A-Za-z0-9_-]+={0,2}$/u;
const BASE64_PADDING = /[=]+$/u;
interface Opaque {
  readonly reply: PdppResponse;
  readonly value: string;
}
type Read = (query: Record<string, string>) => Promise<PdppResponse>;

/** Compare on-the-wire strings only. Perfect separation across random 16+16 draws is very unlikely. */
function separatesByOrdering(original: readonly Opaque[], changed: readonly Opaque[]) {
  return (
    original.every((left) => changed.every((right) => left.value < right.value)) ||
    original.every((left) => changed.every((right) => left.value > right.value))
  );
}

function cursorTextForms(value: string): readonly string[] {
  const cleartext = [value];
  if (value.length <= 2048 && BASE64URL_TOKEN.test(value)) {
    const decoded = Buffer.from(value, "base64url");
    if (decoded.toString("base64url") === value.replace(BASE64_PADDING, "")) {
      cleartext.push(decoded.toString("utf8"));
    }
  }
  return cleartext;
}

/** Unrecognized structured values are readable-looking, not proof of any particular meaning. */
function hasStructuredCursorShape(value: string): boolean {
  return cursorTextForms(value).some((form) => {
    const trimmed = form.trim();
    if (trimmed.length > 2048 || !(trimmed.startsWith("{") || trimmed.startsWith("["))) {
      return false;
    }
    try {
      const decoded: unknown = JSON.parse(trimmed);
      return decoded !== null && typeof decoded === "object";
    } catch {
      return false;
    }
  });
}

/** Recognize readable witnesses, not the relative order of unrelated opaque strings. */
export function exposesSampledPosition(value: string, count: number, lastRecordId: string): boolean {
  return cursorTextForms(value).some((token) => {
    if (token === String(count) || token === lastRecordId || token.startsWith(`after-${lastRecordId}-`)) {
      return true;
    }
    if (!token.startsWith("{")) {
      return false;
    }
    try {
      const fields = object(JSON.parse(token));
      return fields.offset === count || fields.position === count || fields.record_id === lastRecordId;
    } catch {
      return false;
    }
  });
}

/** Corroborate that the wire form tracks the observations at both positions. */
export function exposesComparedPositions(
  left: readonly { value: string; count: number; lastRecordId: string }[],
  right: readonly { value: string; count: number; lastRecordId: string }[]
): boolean {
  return (
    left.some(({ value, count, lastRecordId }) => exposesSampledPosition(value, count, lastRecordId)) &&
    right.some(({ value, count, lastRecordId }) => exposesSampledPosition(value, count, lastRecordId))
  );
}

function separatesByEquality(original: readonly Opaque[], changed: readonly Opaque[]) {
  const before = new Set(original.map(({ value }) => value));
  const after = new Set(changed.map(({ value }) => value));
  return before.size === 1 && after.size === 1 && original[0]?.value !== changed[0]?.value;
}

async function samples(read: Read, query: Record<string, string>, kind: "next_cursor" | "next_changes_since") {
  const replies: PdppResponse[] = [];
  for (let index = 0; index < SAMPLES; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: bounded sequential samples hold the store and clock fixed.
    replies.push(await read(query));
  }
  return replies.map((reply) => {
    const value = object(reply.json)[kind];
    return {
      reply,
      value: established(
        decodedListReply(reply) &&
          object(reply.json).has_more === (kind === "next_cursor") &&
          typeof value === "string" &&
          value,
        reason.fixture(
          "complete-set-observed",
          `A complete set of observed ${kind === "next_cursor" ? "page cursors" : "sync checkpoints"}.`
        )
      ),
    };
  });
}

function cursorVerdict(outcomes: readonly AssertionOutcome[], captured: readonly Opaque[]): AssertionOutcome {
  const verdict = joinOutcomes(outcomes);
  if (verdict.outcome === "pass" && captured.some(({ value }) => hasStructuredCursorShape(value))) {
    return {
      outcome: "not-run",
      reason: reason.input(
        INPUT.review("cursor-shape"),
        "Correlated evidence showing whether the readable-looking cursor shape represents a position, time, or field value. The sampled comparisons cannot decide its meaning."
      ),
    };
  }
  return verdict;
}

/** Already captured comparisons only; this case does not dispatch to the target. */
export const SESSION_COMPARISON_CASE = defineCase("same-scope-session-comparison-receipts", ["4.4-2"], async (family) => {
  const receipts = family.reviewReceipts?.sessionComparison;
  const outcomes = (["client-grant", "owner-session"] as const).map((actor) => judgeSessionComparison(receipts?.[actor], actor));
  if (outcomes.includes("fail")) {
    const detail = "Token equality or ordering distinguished an out-of-scope change.";
    return { outcome: "fail", detail, evidence: [{ source: "Independent same-scope comparisons", observation: detail }] };
  }
  if (outcomes.every((outcome) => outcome === "pass")) {
    return { outcome: "pass", evidence: [{ source: "Independent same-scope comparisons", observation: "Populated and empty client and owner sessions did not distinguish the out-of-scope change in the sample." }] };
  }
  return { outcome: "not-run", reason: reason.control("reviewReceipts.sessionComparison", "Matched populated and zero-output comparisons for both exact effective scopes.") };
});

export const CURSOR_PRIVACY_CASE = defineCase(
  "opaque-cursors-dont-signal-hidden-changes",
  ["RS-21c"],
  async (family) => {
    const write = needed(
      family.controls?.write,
      reason.control(
        "resources.controls.write",
        "The target supplies no operator control for a hidden field and excluded-instance edit."
      )
    );
    const fullOwner = needed(
      family.ownerToken,
      reason.control("resources.ownerToken", "The target supplies no owner credential to verify hidden writes.")
    );
    const narrowOwner = needed(
      (family.fixture.ownerQuery?.pageCursor?.narrowerScope ?? family.fixture.ownerQuery?.sessionScope)?.token,
      reason.fixture(
        "owner-query-page-cursor-narrower-scope-token",
        "The target supplies no restricted owner scope for the outside-instance comparison."
      )
    );
    const { instances, records, streams } = family.fixture.cast;
    const grant = await grantOf(family, [
      {
        name: streams.primary,
        instanceIds: [instances.first],
        fields: ["id", "title"],
      },
    ]);
    const { token } = grant;
    const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
    const observe = (label: string) => new Observation(label, true);
    const read =
      (seen: Observation, owner: boolean): Read =>
      (query) =>
        seen.get(family, path, {
          token: owner ? narrowOwner : token,
          query: { ...query, ...(owner && { fields: "id,title" }) },
        });
    const arms = await settleResourceRequests(
      [false, true].map(async (owner) => {
        const seen = observe(owner ? "Owner cursor comparisons" : "Client cursor comparisons");
        const get = read(seen, owner);
        // The owner's rows carry the owner's handle; the client's carry its grant's handle (Core 2183).
        const handle = owner ? instances.first : servedHandle(grant, instances.first);
        const initial = await get({ changes_since: "beginning", limit: "100" });
        const { next_changes_since: checkpoint } = object(initial.json);
        established(
          decodedListReply(initial) &&
            object(initial.json).has_more === false &&
            dataOf(initial).some(({ id, instance_id }) => id === records.shared && instance_id === handle) &&
            dataOf(initial).every(
              ({ instance_id, data }) => instance_id === handle && !Object.hasOwn(object(data), "body")
            ) &&
            typeof checkpoint === "string" &&
            checkpoint.length > 0,
          reason.fixture(
            "complete-projected-sync-separately-excluded",
            "A complete projected sync with a separately excluded instance and a withheld field."
          )
        );
        return { owner, checkpoint: checkpoint as string };
      })
    );

    const trial = (label: string) =>
      settleResourceRequests(
        arms.map(async ({ owner, checkpoint }) => {
          const seen = observe(`${owner ? "Owner" : "Client"} cursor trial under ${label}`);
          const get = read(seen, owner);
          const [page, syncPage, checkpointSample] = await settleResourceRequests([
            samples(get, { limit: "1" }, "next_cursor"),
            samples(get, { limit: "1", changes_since: "beginning" }, "next_cursor"),
            samples(get, { limit: "100", changes_since: checkpoint }, "next_changes_since"),
          ]);
          established(
            checkpointSample.every(({ reply }) => dataOf(reply).length === 0),
            reason.fixture(
              "empty-resumed-sessions-demonstrating-sampled",
              "Empty resumed sessions demonstrating that the sampled writes did not change the visible projection."
            )
          );
          return { label, seen, page, syncPage, checkpoint: checkpointSample };
        })
      );
    const baseline = await trial("unchanged scope");
    const position = await settleResourceRequests(
      arms.map(async ({ owner }) => {
        const seen = observe(`${owner ? "Owner" : "Client"} first-page position comparison`);
        const get = read(seen, owner);
        const [page, syncPage] = await settleResourceRequests([
          samples(get, { limit: "2" }, "next_cursor"),
          samples(get, { limit: "2", changes_since: "beginning" }, "next_cursor"),
        ]);
        return { seen, page, syncPage };
      })
    );

    const attestWrite = async (instanceId: string, id: string, field: "body" | "title", value: string) => {
      await write({ kind: "patch", stream: streams.primary, instanceId, id, data: { [field]: value } });
      const control = await observe("Independent owner write readback").get(
        family,
        `${path}/${encodeURIComponent(id)}`,
        {
          token: fullOwner,
          query: { instance_id: instanceId },
        }
      );
      established(
        decodedRecordReply(control, id) &&
          object(control.json).instance_id === instanceId &&
          object(object(control.json).data)[field] === value,
        reason.fixture(
          "ordinary-control-read-verifying-independently",
          "An ordinary control read verifying the independently written field."
        )
      );
    };
    await attestWrite(instances.first, records.shared, "body", "Withheld field edited in place");
    const hidden = await trial("withheld field edit");
    await attestWrite(instances.second, records.secondOnly, "title", "Edited outside the permitted instance");
    const outside = await trial("excluded instance edit");
    // Real time passes between the trials. No clock is moved, so the products' own clocks decide any time signal.
    await new Promise((resolve) => setTimeout(resolve, ELAPSED_PAUSE.ms));
    const timed = await trial("elapsed real time");

    const outcomes: AssertionOutcome[] = [];
    const pagePositions = baseline.map((original, index) => ({
      original,
      later: needed(
        position[index],
        reason.fixture("position-sample-credential", "A position sample for each credential.")
      ),
    }));
    established(
      pagePositions.every(({ original, later }) =>
        (["page", "syncPage"] as const).every((key) => {
          const originalIds = original[key].slice(0, 1).flatMap(({ reply }) => idsOf(reply));
          return (
            originalIds.length === 1 &&
            later[key].every(({ reply }) => {
              const ids = idsOf(reply);
              return ids.length === 2 && ids[0] === originalIds[0];
            })
          );
        })
      ),
      reason.fixture(
        "first-record-controlled-different-continuation",
        "The same first record with controlled, different continuation positions."
      )
    );
    for (const { original, later } of pagePositions) {
      for (const key of ["page", "syncPage"] as const) {
        const witness = (group: readonly Opaque[]) =>
          group.flatMap(({ reply, value }) => {
            const page = dataOf(reply);
            const lastRecordId = page.at(-1)?.id;
            return typeof lastRecordId === "string" ? [{ value, count: page.length, lastRecordId }] : [];
          });
        for (const { reply } of original[key]) {
          later.seen.adopt(original.seen, reply);
        }
        later.seen.expect(
          !exposesComparedPositions(witness(original[key]), witness(later[key])),
          "The sampled tokens exposed no recognized readable position or record identifier.",
          "A cursor exposed a sampled page position or record identifier in readable form.",
          [...original[key], ...later[key]].map(({ reply }) => reply)
        );
      }
      outcomes.push(
        later.seen.sampledOutcome("RS-21c", "First-page cursor strings at two positions of ordinary and sync walks")
      );
    }
    for (const comparisons of [hidden, outside, timed]) {
      for (const [index, changed] of comparisons.entries()) {
        const original = baseline[index] as (typeof baseline)[number];
        for (const key of ["page", "syncPage", "checkpoint"] as const) {
          const first = original[key][0]?.reply;
          const sameProjection =
            first !== undefined &&
            [...original[key], ...changed[key]].every(({ reply }) => isDeepStrictEqual(dataOf(first), dataOf(reply)));
          if (!sameProjection) {
            changed.seen.unresolved(`the same visible projection for the ${changed.label} comparison`);
            continue;
          }
          changed.seen.expect(
            !(separatesByEquality(original[key], changed[key]) || separatesByOrdering(original[key], changed[key])),
            `Opaque string equality and ordering did not distinguish the sampled ${changed.label}.`,
            `Opaque string equality or ordering distinguished the sampled ${changed.label} despite identical visible rows.`,
            [...original[key], ...changed[key]].map(({ reply }) => reply)
          );
        }
        outcomes.push(
          changed.seen.sampledOutcome(
            "RS-21c",
            `Sixteen repeated page and checkpoint comparisons with only ${changed.label}`
          )
        );
      }
    }
    const captured = [
      ...position.flatMap(({ page, syncPage }) => [...page, ...syncPage]),
      ...[...baseline, ...hidden, ...outside, ...timed].flatMap(({ page, syncPage, checkpoint }) => [
        ...page,
        ...syncPage,
        ...checkpoint,
      ]),
    ];
    return cursorVerdict(outcomes, captured);
  }
);
