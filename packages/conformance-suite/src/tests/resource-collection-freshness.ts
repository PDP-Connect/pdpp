// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { needed } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { CollectionOperation, ResourceCollectionTimeline } from "../harness/resource-collection.ts";
import { reason } from "../report/verdict.ts";
import { freshnessVerdictMembers } from "./freshness-verdict.ts";
import { protectedResourceMetadataUrl } from "./resource-family-access.ts";
import { carriesFailureTime, secondsOf, usesUtcBoundary } from "./resource-family-freshness.ts";
import {
  decodedListReply,
  defineCase,
  grantOf,
  Observation,
  object,
  rows,
  servedHandle,
} from "./resource-family-kit.ts";

const MINIMUM = 3600;
const RANGE = { since: "2026-01-01T00:00:00Z", until: "2026-02-01T00:00:00Z" };
const NO_CHANGE = { kind: "all" } as const;

async function openTimeline(target: ResourcesFamily) {
  const open = needed(
    target.openCollectionTimeline,
    reason.control("openCollectionTimeline", "A disposable collection producer and independently controllable clock")
  );
  return await open();
}

async function runAt(timeline: ResourceCollectionTimeline, at: number, operation: CollectionOperation) {
  await timeline.advanceTo(at);
  const receipt = await timeline.runCollection(operation);
  return receipt?.at === at && receipt.outcome === operation.outcome && timeline.now() === at;
}

async function readAt(
  observe: Observation,
  family: ResourcesFamily,
  timeline: ResourceCollectionTimeline,
  at: number,
  options: { stream: string; token: string; fields?: string }
) {
  await timeline.advanceTo(at);
  if (timeline.now() !== at) {
    return;
  }
  return await observe.get(family, `/streams/${encodeURIComponent(options.stream)}/records`, {
    token: options.token,
    query: { fields: options.fields },
  });
}

function entryOn(reply: PdppResponse | undefined, id: string) {
  if (!(reply && decodedListReply(reply))) {
    return;
  }
  return rows(object(reply.json).freshness)
    .map(object)
    .find(({ instance_id }) => instance_id === id);
}

async function granularity(see: Observation, family: ResourcesFamily) {
  const reply = await see.raw(family, protectedResourceMetadataUrl(family.resource));
  const value = object(reply.json).pdpp_freshness_granularity_seconds;
  return {
    reply,
    value: reply.status === 200 && typeof value === "number" && Number.isSafeInteger(value) ? value : undefined,
  };
}

const scopedCollection = defineCase("uses-confirmed-successes-in-the-full-grant-scope", ["RS-25b"], async (target) => {
  const { family, timeline, close } = await openTimeline(target);
  try {
    const { streams, instances, records } = family.fixture.cast;
    const stream = streams.primary;
    const instanceId = instances.first;
    const { token } = await grantOf(family, [
      {
        name: stream,
        instanceIds: [instanceId],
        fields: ["id", "title"],
        resources: [records.shared],
        timeRange: RANGE,
      },
    ]);
    const seen = new Observation("Freshness after source operations with independently set scope and outcome", true);
    const { value } = await granularity(seen, family);
    if (value === undefined || value < MINIMUM) {
      return seen.unobservable(
        reason.fixture(
          "valid-declared-client-granularity-scoped",
          "A valid declared client granularity for the scoped collection timeline"
        )
      );
    }
    const bucket = value * 1000;
    const start = Math.ceil(timeline.now() / bucket) * bucket;
    const inScope = { kind: "record", id: records.shared, field: "title", recordTime: "2026-01-10T00:00:00Z" } as const;
    const checks = [
      { label: "A completed no-change confirmation", coverage: NO_CHANGE, outcome: "committed", bucket: 0 },
      { label: "A failed operation after partial progress", coverage: NO_CHANGE, outcome: "failed", bucket: 0 },
      { label: "An unfinished operation", coverage: NO_CHANGE, outcome: "unfinished", bucket: 0 },
      {
        label: "A confirmation of a record outside the grant",
        coverage: { ...inScope, id: records.blobbed },
        outcome: "committed",
        bucket: 0,
      },
      {
        label: "A confirmation outside the frozen time range",
        coverage: { ...inScope, recordTime: "2025-12-31T00:00:00Z" },
        outcome: "committed",
        bucket: 0,
      },
      {
        label: "A confirmation confined to an ungranted field",
        coverage: { ...inScope, field: "body" },
        outcome: "committed",
        bucket: 0,
      },
      {
        label: "A confirmation of a granted field omitted by request projection",
        coverage: inScope,
        outcome: "committed",
        bucket: 6,
      },
      {
        label: "A confirmation whose relevance cannot safely be established",
        coverage: { kind: "indeterminate" },
        outcome: "committed",
        bucket: null,
      },
    ] as const;
    const probes: { label: string; expected: number | null; reply?: PdppResponse | undefined }[] = [];
    for (const [index, check] of checks.entries()) {
      const boundary = start + index * bucket;
      // biome-ignore lint/performance/noAwaitInLoops: each collection must finish before its corresponding read.
      const accepted = await runAt(timeline, boundary + 17_000, {
        stream,
        instanceId,
        coverage: check.coverage,
        outcome: check.outcome,
      });
      if (!accepted) {
        seen.unresolved(`${check.label} independently acknowledged at the test clock`);
        break;
      }
      probes.push({
        label: check.label,
        expected: check.bucket === null ? null : (start + check.bucket * bucket) / 1000,
        reply: await readAt(seen, family, timeline, boundary + bucket, { stream, token, fields: "id" }),
      });
    }
    for (const { label, expected, reply } of probes) {
      const entry = entryOn(reply, instanceId);
      if (!(entry && reply)) {
        seen.unresolved(`${label} and a client response carrying the granted instance's freshness`);
        continue;
      }
      seen.expect(
        expected === null ? entry.last_success_at === null : secondsOf(entry.last_success_at) === expected,
        `${label} yielded the expected timestamp or null.`,
        `${label} yielded the wrong last_success_at for the frozen grant.`,
        [reply]
      );
    }
    return seen.sampledOutcome(
      "RS-25b/uses-confirmed-successes-in-the-full-grant-scope",
      "Client record-list freshness after completed, failed, unfinished, out-of-scope and indeterminate collections under an independently timed frozen grant"
    );
  } finally {
    await close();
  }
});

const intervals = defineCase("client-freshness-opens-only-at-the-declared-boundary", ["RS-25c"], async (target) => {
  const { family, timeline, close } = await openTimeline(target);
  try {
    const { streams, instances } = family.fixture.cast;
    const grant = await grantOf(family, [
      { name: streams.primary, instanceIds: [instances.first], fields: ["id", "title"] },
    ]);
    const { token } = grant;
    // A client's freshness entry names the handle its grant serves (Core 1429), which a pairwise server gives apart.
    const handle = servedHandle(grant, instances.first);
    const seen = new Observation("Client freshness around the end of a controlled collection interval", true);
    const { reply: metadata, value } = await granularity(seen, family);
    const options = { stream: streams.primary, token };
    const baseline = await readAt(seen, family, timeline, timeline.now(), options);
    if (!(baseline && entryOn(baseline, handle))) {
      return seen.unobservable(
        reason.fixture(
          "client-record-page-attaches-freshness",
          "A client record page that attaches freshness in the controlled collection fixture"
        )
      );
    }
    // Without a null baseline the later null would not show the interval rule: an earlier success could exist.
    if (entryOn(baseline, handle)?.last_success_at !== null) {
      return seen.unobservable(
        reason.fixture(
          "controlled-collection-fixture-no-earlier",
          "A controlled collection fixture with no earlier success: client freshness of the instance is null before the timed operations"
        )
      );
    }
    if (value === undefined || value < MINIMUM) {
      if (metadata.status === 200 && object(metadata.json).resource === family.resource) {
        seen.expect(
          false,
          "",
          "The metadata did not declare a client freshness granularity of at least 3600 seconds.",
          [metadata]
        );
        return seen.outcome();
      }
      return seen.unobservable(
        reason.fixture(
          "protected-resource-metadata-declared-freshness",
          "Protected resource metadata with the declared freshness granularity"
        )
      );
    }
    const bucket = value * 1000;
    const start = Math.ceil(timeline.now() / bucket) * bucket;
    const operation = { stream: streams.primary, instanceId: instances.first, coverage: NO_CHANGE };
    if (
      !(
        (await runAt(timeline, start + 17_000, { ...operation, outcome: "committed" })) &&
        (await runAt(timeline, start + 28_000, { ...operation, outcome: "failed" }))
      )
    ) {
      return seen.unobservable(
        reason.fixture(
          "independently-timed-committed-failed-operations",
          "Independently timed committed and failed operations in the same open interval"
        )
      );
    }
    const open = await readAt(seen, family, timeline, start + bucket - 1, options);
    const closed = await readAt(seen, family, timeline, start + bucket, options);
    const before = entryOn(open, handle);
    const after = entryOn(closed, handle);
    if (!(open && before && closed && after)) {
      return seen.unobservable(
        reason.fixture(
          "client-freshness-instance-just-interval",
          "Client freshness for the same instance just before and at the interval boundary"
        )
      );
    }
    seen.expect(
      before.last_success_at === null &&
        secondsOf(after.last_success_at) === start / 1000 &&
        usesUtcBoundary(after.last_success_at, value) &&
        ![open, closed].some((reply) => carriesFailureTime(object(reply.json).freshness)),
      "The client signal withheld the timestamp until the interval ended, truncated it to UTC, and disclosed no failure time.",
      "The client signal disclosed a failure time, exposed an open interval, or did not report the truncated committed timestamp when the interval ended.",
      [metadata, open, closed]
    );
    return seen.sampledOutcome(
      "RS-25c/client-freshness-opens-only-at-the-declared-boundary",
      "Client record-list freshness just before and at a declared interval boundary after a timed success and failure"
    );
  } finally {
    await close();
  }
});

const noVerdict = defineCase(
  "freshness-reports-observations-without-a-staleness-verdict",
  ["RS-25e"],
  async (family) => {
    const { streams, instances } = family.fixture.cast;
    const grant = await grantOf(family, [
      { name: streams.primary, instanceIds: [instances.first], fields: ["id", "title"] },
    ]);
    const { token } = grant;
    const handle = servedHandle(grant, instances.first);
    const seen = new Observation("Freshness on ordinary client stream and record surfaces", true);
    const stream = `/streams/${encodeURIComponent(streams.primary)}`;
    const listing = await seen.get(family, "/streams", { token });
    const metadata = await seen.get(family, stream, { token });
    const page = await seen.get(family, `${stream}/records`, { token });
    const listed = rows(object(listing.json).data)
      .map(object)
      .find(({ name }) => name === streams.primary);
    let observed = false;
    for (const [reply, freshness] of [
      [listing, listed?.freshness],
      [metadata, object(metadata.json).freshness],
      [page, object(page.json).freshness],
    ] as const) {
      if (
        reply.status !== 200 ||
        !Array.isArray(freshness) ||
        !freshness.some((entry) => object(entry).instance_id === handle)
      ) {
        continue;
      }
      observed = true;
      const verdicts = freshness.flatMap((entry) => freshnessVerdictMembers(object(entry)));
      seen.expect(
        verdicts.length === 0,
        "The freshness entries carried no member under a recognized staleness-verdict spelling.",
        "A freshness entry carried a member under a recognized staleness-verdict spelling.",
        [reply]
      );
    }
    // Freshness is optional (Core 2175): the listing, stream metadata and record page all decode and none attaches it.
    const surfaces = [
      [listing, listed ?? {}],
      [metadata, object(metadata.json)],
      [page, object(page.json)],
    ] as const;
    if (!observed && surfaces.every(([reply, body]) => reply.status === 200 && Object.keys(body).length > 0 && !Object.hasOwn(body, "freshness"))) {
      return {
        outcome: "not-applicable",
        condition: { coreLine: 2604, condition: "When it attaches `freshness`" },
        evidence: [
          { source: "Freshness on ordinary client stream and record surfaces", observation: "The client stream listing, stream metadata and record page decoded and none carries a `freshness` member, so the resource server attaches none." },
          ...surfaces.map(([reply]) => ({
            source: `${reply.evidence.request.method} ${reply.evidence.request.url}`,
            observation: `HTTP ${reply.status}; the decoded body carries no \`freshness\` member.`,
          })),
        ],
        exchanges: surfaces.map(([reply]) => reply.evidence),
      };
    }
    if (!observed) {
      return seen.unobservable(
        reason.fixture(
          "ordinary-client-listing-stream-metadata",
          "An ordinary client listing, stream metadata or record page that attaches the optional freshness array"
        )
      );
    }
    return seen.sampledOutcome(
      "RS-25e/freshness-reports-observations-without-a-staleness-verdict",
      "Freshness entries on the client stream listing, stream metadata and record-page replies where supplied, searched for the recognized verdict spellings (stale, is_stale, staleness, staleness_verdict, or a fresh/stale value under status, freshness_status or verdict); other spellings are not judged"
    );
  }
);

export const COLLECTION_FRESHNESS_CASES = [scopedCollection, intervals, noVerdict];
