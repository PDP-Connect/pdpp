// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The resource family's fault matrix: every stand-in fault, against the default store and against the same store
// under other names, must fail exactly the cases that decide it. Each cell starts its own stand-in and runs every
// resource case, about a second of work, and there are over 300 cells. The test runner runs one file per process,
// so the matrix is split over RESOURCE_FAULT_SHARDS files (test/resource-family-faults-<n>.test.ts) that the
// runner spreads over its workers. resource-family.test.ts checks that every shard file exists.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { ResourceFault } from "../../src/harness/families/resources.ts";
import { OWNER_QUERY_FAULTS, RESOURCE_FAULTS } from "../../src/harness/families/resources.ts";
import { closeLoopback, listenLoopback } from "../../src/harness/loopback.ts";
import type { FamilyCase } from "../../src/harness/runner.ts";
import { startResourceStandIn } from "../../src/harness/standins/resources.ts";
import type { ResourceNames } from "../../src/harness/standins/resources-data.ts";
import { RESOURCE_CASES } from "../../src/tests/resource-family.ts";
import { cacheLapse } from "../../src/tests/resource-family-separated.ts";
import { collapsedFamilyCase } from "../family-collapse.ts";
import { legacyOutcomeName, missingInputOf } from "../legacy-outcome-kit.ts";
import { FAMILY_AUDIT_PROOFS } from "./proof-registry.ts";

// Owner-query faults are tested per record across the full registered family in pdpp-suite-owner-query.test.ts.
// Two conformant variants serve an unrecognized source kind instead of refusing it, so they turn no case red;
// review-p1-1208q.test.ts proves the labelled one passes RS-17 and the unlabelled one leaves it Not verified.
const UNDECIDED_FAULTS: readonly ResourceFault[] = [
  "serves-unknown-kind-labelled-unknown",
  "serves-unknown-kind-without-decision-record",
  // A conformant target that offers no owner filters: pdpp-suite-owner-query.test.ts proves the owner-filter cases report it.
  "owner-filters-not-offered",
  // A target that publishes a range filter and refuses it: pdpp-suite-owner-filter-offer.test.ts proves the range cases fail.
  "owner-range-filters-advertised-not-served",
  // Likewise for owner expansion: pdpp-suite-owner-expansion-offer.test.ts proves the expansion cases report it.
  "owner-expansions-not-offered",
];
export const LEGACY_RESOURCE_FAULTS = RESOURCE_FAULTS.filter(
  (fault) => !((OWNER_QUERY_FAULTS as readonly ResourceFault[]).includes(fault) || UNDECIDED_FAULTS.includes(fault))
);

/** The same store under other names: nothing a case may look up by its default spelling. */
export const RENAMED: ResourceNames = {
  instances: { first: "x1", second: "x2", absent: "x9" },
  records: {
    shared: "r1",
    blobbed: "r2",
    deletable: "r3",
    nullTime: "r4",
    invalidTime: "r5",
    secondOnly: "r6",
    added: "r7",
    absent: "gone",
  },
  streams: { primary: "journal", related: "binders", unrelated: "labels", moments: "instants", days: "dates" },
  titles: { sharedFirst: "First", sharedSecond: "First in x2" },
};

/** Runs one resource case against a fresh stand-in, with an optional fault and store names. */
// The stand-in caches an introspection answer for 60 s by default, and the cases that wait for the cache to lapse wait the real
// time, one minute for each of the 100 faults. A one-second cache lets the same cases show the same verdicts.
const SHORT_CACHE_SECONDS = 1;
cacheLapse.seconds = SHORT_CACHE_SECONDS + 0.5;

export async function runOnStandIn(testCase: FamilyCase<"resources">, fault?: ResourceFault, names?: ResourceNames) {
  const peer = await startResourceStandIn(names, undefined, { positiveCacheSeconds: SHORT_CACHE_SECONDS });
  try {
    peer.fault(fault);
    return await collapsedFamilyCase(testCase, { families: { resources: peer } });
  } finally {
    await peer.close();
  }
}

/** Forwards to the stand-in, letting a test change a request or a reply on the way. */
export async function through(
  peer: Awaited<ReturnType<typeof startResourceStandIn>>,
  edit: {
    readonly request?: (url: URL, method: string) => Response | undefined;
    /** Changes the URL the stand-in is asked for, as a defective target would read it. */
    readonly url?: (url: URL) => URL;
    readonly reply?: (body: string) => string;
  }
) {
  const { origin } = new URL(peer.queryBase);
  const server = createServer(async (incoming, outgoing) => {
    const url = new URL(incoming.url ?? "/", origin);
    const refused = edit.request?.(url, incoming.method ?? "GET");
    if (refused) {
      outgoing.writeHead(refused.status, { "content-type": "application/json" });
      outgoing.end(await refused.text());
      return;
    }
    const forwarded = await fetch(edit.url ? edit.url(url) : url, {
      method: incoming.method ?? "GET",
      headers: { authorization: incoming.headers.authorization ?? "" },
    });
    const upstream = await forwarded.text();
    // Links the stand-in wrote (a blob's fetch_url) point back through this front.
    const edited = edit.reply ? edit.reply(upstream) : upstream;
    const body = edited.replaceAll(origin, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    // The reply keeps the stand-in's headers (Request-Id, PDPP-Version) but not the length of the body edited here.
    // A HEAD reply's Content-Length describes the GET representation, so it is kept.
    const kept = [...forwarded.headers].filter(
      ([name]) =>
        !["content-length", "transfer-encoding", "connection"].includes(name) ||
        (incoming.method === "HEAD" && name === "content-length")
    );
    outgoing.writeHead(forwarded.status, Object.fromEntries(kept));
    outgoing.end(body);
  });
  const { port } = await listenLoopback(server).catch(async (error: unknown) => {
    await peer.close();
    throw error;
  });
  return {
    family: { ...peer, queryBase: `http://127.0.0.1:${port}/v1`, resource: `http://127.0.0.1:${port}` },
    close: () => closeLoopback(server),
  };
}

const SYNC_INSERT_MISSING = [
  [
    "8.L2255b/mid-session-insert-waits-for-terminal-checkpoint",
    "A terminal checkpoint reached within the disposable fixture page bound",
  ],
] as const;

/**
 * A fault that discloses the internal subject in a single-record read and its refusal is also a disclosure of
 * the subject to a client, which RS-12b judges on those surfaces too. A store that serves a mixed `fields`
 * request instead of refusing it refuses neither name, so RS-32a (two refusals alike) has no refusal to compare.
 */
export const ALSO_FAILS: Readonly<Partial<Record<ResourceFault, readonly string[]>>> = {
  [FAMILY_AUDIT_PROOFS.tokenKindMetadata.defect]: [FAMILY_AUDIT_PROOFS.tokenKindMetadata.record],
  // An empty optional freshness list leaks nothing, so the grant-projection case RS-15a accepts it. Only the record
  // that requires one entry per authorized instance (Core 2179) fails.
  [FAMILY_AUDIT_PROOFS.freshness.defect]: [FAMILY_AUDIT_PROOFS.freshness.record],
  [FAMILY_AUDIT_PROOFS.ownerDelete.defect]: [FAMILY_AUDIT_PROOFS.ownerDelete.record],
  [FAMILY_AUDIT_PROOFS.ownerDelete.singleInstanceDefect]: [FAMILY_AUDIT_PROOFS.ownerDelete.record],
  [FAMILY_AUDIT_PROOFS.syncOrder.defect]: [FAMILY_AUDIT_PROOFS.syncOrder.record],
  [FAMILY_AUDIT_PROOFS.pinnedHorizon.defect]: [FAMILY_AUDIT_PROOFS.pinnedHorizon.record],
  [FAMILY_AUDIT_PROOFS.pinnedHorizon.nextSessionDefect]: [FAMILY_AUDIT_PROOFS.pinnedHorizon.record],
  "8.3-2b": ["RS-12b"],
  // Stripping an error's type fails the duties that are the error-table row itself (Core 2413 to 2434): the table sweep and
  // the explicit-type refusals of Core 2416 and 2417. Core 2234, 2247, 2257 and 2580 name a status and a code only, and
  // Core 2402 to 2403 make an absent type opaque, so the cases that judge those sentences stay green.
  // The new cursor case judges the whole invalid_cursor table row (Core 2413), type included.
  "RS-6": ["8.L2416a", "8.L2416b", "RS-11a", "8.16-8"],
  // Ignoring `view` skips the syntax check that Core 2223 and 2414 put before the stream decision.
  "RS-10": ["4.7-14a"],
  "RS-31a": ["RS-32a", "8.L2416b"],
  "RS-32a": ["8.L2416b"],
  // The composite stand-in fault also permits expansion under Core 2600.
  // It also honors another grant's cursor, which the 8.16-8 refusals send as well.
  "RS-21a": ["RS-21b", "8.L2255a", "8.16-8"],
  // Ignoring request filters also lets a cursor issued for one owner filter be read under another. Serving a
  // declared-field filter also breaks RS-9a, whose case probes filter[title] for the same invalid_request refusal.
  "RS-5b": ["8.16-8", "RS-9a"],
  // Answering an undeclared-field filter with unknown_field breaks RS-5b's before-declaration leg, which requires
  // the same invalid_request refusal as for a declared field.
  "RS-9a": ["RS-5b"],
  // Serving the companion token kind on the records list breaks the companion-kind leg joined into 8.1-4.
  "8.L1958a-list": ["8.1-4"],
  // Replaying a full snapshot can expose the write on a continuation page.
  "RS-7b": ["8.L2255b", "8.L2255a"],
  // Suppressing the newly visible row hides the late insertion from the next session.
  "8.L2251a": ["8.L2255b", "8.L2255a"],
  // The metadata route serves a stream outside the grant, so the refusals RS-6 and RS-11a read from that route fail too.
  "8.L2107a": ["RS-6", "RS-11a"],
  // A combined metadata document keeps its own resource member, so only the one-document-per-source record fails.
  "metadata-lists-every-source": ["8.L2038b"],
  // The composite discovery record also checks identifier and default contract values.
  "8.L2038a": ["RS-16a"],
  "8.L2047a": ["RS-16a"],
  // The field-order probe also requires the RS to stop honoring a previously cached grant.
  "8.L1957b": ["4.7-14b"],
  "8.1-4": ["4.7-14b"],
  "8.L2006c": ["8.L2006b"],
  "RS-13": ["8.L2071a"],
  "RS-1": ["8.L2345c"],
  "8.L2336a": ["8.L2345c"],
  // Widening the grant changes both stream and instance scope, and can invalidate a count.
  // The matched unfiltered read the predicate case now takes (8.L1967a) is widened with them.
  // Widening the grant scope also puts rows outside the authorized instance in the unrestricted listing 7-1403-6 judges.
  "RS-2a": ["RS-30c", "4.7-14c", "8.L2071a", "8.L2212a", "7-1398-6", "7-1398-7", "8.L1967a", "7-1403-6"],
  "RS-26a": ["RS-30c", "8.L2212a", "8.L2255a", "RS-2b", "8.L1967a"],
  "RS-30c": ["8.L2212a"],
  "RS-20c": ["8.L2255a"],
  // A tombstone for an unchanged record also falsifies the exact resumed delta.
  "RS-20a": ["8.L2255a", "RS-7b"],
  // The blob authorization fault widens time as well as resource scope.
  "RS-18a": ["8.L2359a", "RS-22c"],
  "7-1402-8": ["RS-22c"],
  // Stream metadata is also a client freshness surface.
  "8.10-1": ["RS-15a"],
  "8.L2179a": ["RS-15a"],
  "8.L2179c": ["RS-15a"],
  "8.L2185a": ["RS-15a"],
  // A data-only caller that can run the provider action also breaks the data grant's separation (RS-27b).
  "8.2-1": ["RS-27b"],
  // The protected resource metadata probes check declared granularity.
  "8.10-5": ["RS-16a"],
  "8.L2048a": ["RS-16a"],
  "RS-16b": ["RS-16a/metadata-names-issuer-and-query-base"],
};

function casesDecidingFault(fault: ResourceFault): readonly string[] {
  const also = ALSO_FAILS[fault] ?? [];
  return RESOURCE_CASES.filter(
    ({ caseId, requirements }) =>
      also.includes(caseId) ||
      requirements.some(({ id }) => (id === fault && fault !== "8.L2197a") || also.includes(id))
  ).map(({ caseId }) => caseId);
}

// A fault can also remove a prerequisite for a different oracle. Each disappearance has to name that input.
const MISSING_BY_FAULT: Readonly<Partial<Record<ResourceFault, readonly (readonly [string, string])[]>>> = {
  // Without the action denial RS-27a has no refusal to compare its read with.
  "8.2-1": [["RS-27a/action-denial-leaves-an-independent-read-grant-in-force", "a decoded provider action denial"]],
  "8.L2197a": [["8.L2197a/sync-session-repeats-its-freshness-snapshot", "carrying the optional freshness array"]],
  "RS-21a": SYNC_INSERT_MISSING,
  "4.4-14": [
    ...SYNC_INSERT_MISSING,
    ["8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions", "a token at the terminal resumed page"],
  ],
  "8.L2038a": [
    ["8.L2052a/metadata-publishes-consent-resource-name", "Decoded RFC 9728 metadata identifying the tested resource"],
  ],
  "8.L2380a": [
    ["8.L2368a/direct-blob-replies-name-known-byte-length", "A direct HTTP 200 HEAD response for the same blob"],
  ],
  "RS-14": [
    // The stripped owner metadata declares no range filter, so no owner query can drop a record (resource-family-sync.ts).
    ["RS-20d/owner-tombstones-say-why", "The owner stream metadata declares no range filter"],
    // The stripped owner metadata publishes no views, so RS-10 has no valid view to name beside the unknown one.
    ["RS-10/unknown-parameters-and-shapes-rejected", "The views the stream publishes in its owner metadata"],
  ],
  // The refused owner metadata of the related stream declares no expandable relation for RS-10's expand[] probe.
  "8.L2107b": [["RS-10/unknown-parameters-and-shapes-rejected", "A stream whose current owner metadata declares an expandable relation"]],
  "RS-13": [
    ["8.16-8/invalid-cursor-refusals", "A first page of the owner's read with a continuation"],
    ["8.L2045a/metadata-token-kinds-and-self-export-match-reads", "An owner bearer independently authorized"],
    ["8.L2416a/owner-current-field-error", "A successful owner-current read"],
    ["8.L2345c/owner-delete-obeys-instance-selector", "A record in the single-instance owner stream"],
    ["RS-23a/instance-handles-on-records-and-reads", "An independent owner read with the shared key"],
    ["RS-20d/owner-tombstones-say-why", "The owner instance handle of a stored record for the range probe"],
    // The refused owner list gives RS-10 no row to read singly with expand[].
    ["RS-10/unknown-parameters-and-shapes-rejected", "An owner list row to read singly with expand[]"],
  ],
  // Null-filled withheld members make the owner `fields=title` control look unprojected.
  "RS-26a": [["8.L2416a/owner-current-field-error", "omits a field the unprojected read carries"]],
  "RS-31a": [
    ["4.7-14a/explicit-fields-syntax-before-stream", "a live granted-stream control"],
    ["4.7-14b/active-grant-before-field-comparison", "a live granted-stream control"],
    ["4.7-14c/stream-before-field-comparison", "a live granted-stream control"],
  ],
};

// The observed RS-2a records can pass, but the part not shown by any exchange needs a signed statement.
export const LEFT_TO_STATEMENT: readonly (readonly [string, string])[] = [
  ["RS-2a/grant-constraints-bound-every-read", "also bind every client request on every route"],
];

// The ordinary stand-in serves one contract and supplies no independent release-owner inventory.
export const VERSION_INVENTORY_STAND_IN_GAP = [
  "RS-11a/version-selection-and-rejection",
  "A separately attributed, complete owner-approved two-contract mapping for the exact release.",
  "control:reviewReceipts.contractInventory.approved",
] as const;

// The ordinary resource stand-ins do not provide a sealed owner/removal receipt, even when they have live query rows.
export const OWNER_REMOVAL_STAND_IN_GAP = [
  "RS-20d/captured-owner-removal-reasons",
  "Matched owner query, live-store and tombstone readbacks of both removal reasons",
] as const;

/** How many files the fault matrix is split over. Each holds about 1/RESOURCE_FAULT_SHARDS of the cells. */
export const RESOURCE_FAULT_SHARDS = 8;

/** Registers the matrix cells of one shard, 1 to RESOURCE_FAULT_SHARDS. Every fault lands in exactly one shard. */
export function testResourceFaultShard(shard: number): void {
  assert.ok(Number.isInteger(shard) && shard >= 1 && shard <= RESOURCE_FAULT_SHARDS, `no fault shard ${shard}`);
  const faults = LEGACY_RESOURCE_FAULTS.filter((_, index) => index % RESOURCE_FAULT_SHARDS === shard - 1);

  for (const fault of faults) {
    test(`the ${fault} fault fails only its own cases when the store uses other names`, async () => {
      const results = await Promise.all(RESOURCE_CASES.map((testCase) => runOnStandIn(testCase, fault, RENAMED)));
      assert.deepEqual(
        results.filter(({ outcome }) => outcome === "fail").map(({ caseId }) => caseId),
        casesDecidingFault(fault),
        JSON.stringify(results.filter(({ outcome }) => outcome !== "pass"))
      );
    });
  }

  for (const fault of faults) {
    test(`the ${fault} fault fails only its own resource cases`, async () => {
      const results = await Promise.all(RESOURCE_CASES.map((testCase) => runOnStandIn(testCase, fault)));
      const failing = results.filter(({ outcome }) => outcome === "fail").map(({ caseId }) => caseId);
      assert.deepEqual(
        failing,
        casesDecidingFault(fault),
        JSON.stringify(results.filter(({ outcome }) => outcome !== "pass"))
      );
      const unverified = results.flatMap((result) =>
        legacyOutcomeName(result.outcome) === "not-verified" ? [[result.caseId, missingInputOf(result)] as const] : []
      );
      // These faults prevent the new case from obtaining a usable terminal checkpoint.
      const own = MISSING_BY_FAULT[fault] ?? [];
      const expected = [
        ...own,
        ...[...LEFT_TO_STATEMENT, VERSION_INVENTORY_STAND_IN_GAP].filter(
          ([caseId]) => !failing.includes(caseId) && !own.some(([id]) => id === caseId)
        ),
        OWNER_REMOVAL_STAND_IN_GAP,
      ];
      const ids = unverified.map(([caseId]) => caseId).sort();
      assert.deepEqual(ids, expected.map(([caseId]) => caseId).sort(), JSON.stringify(unverified));
      for (const [caseId, missing] of unverified) {
        const reason = expected.find(([id]) => id === caseId)?.[1];
        assert.ok(reason && missing.includes(reason), `${caseId}: ${missing}`);
      }
    });
  }
}
