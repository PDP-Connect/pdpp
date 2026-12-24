// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A duty Core makes conditional on an optional feature is Not applicable only on evidence the case or the declaration
// provides. A server that offers the feature, and a worksheet that leaves it unanswered, never excuse a duty; a
// worksheet No holds the record back as Not run and never proves inapplicability.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { worksheetDeselection } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { OPERATOR_HTTP_CASES } from "../src/tests/operator-http.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM: SeededStream = {
  name: "items",
  fields: ["title"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "append_only",
};
const ROWS = [{ id: "row", instance_id: "instance-a", data: { title: "Permitted" } }];
const FRESHNESS = [{ instance_id: "instance-a", last_success_at: "2026-01-01T02:00:00Z" }];

const FRESHNESS_CASES = [
  "freshness-advances-after-committed-collection",
  "freshness-capability-is-discoverable",
  "freshness-collection-captures-omit-failure-time",
  "freshness-collection-membership-matches-frozen-grant",
  "freshness-covers-instances-absent-from-record-pages",
  "freshness-snapshot-survives-collection-between-sync-pages",
  "freshness-stays-in-grant-scope-and-follows-committed-progress",
  "freshness-truncates-known-collection-completion",
];
const REUSABLE_CASE = "reusable-versioned-representations-vary-by-contract";

const caseFor = (slug: string) => {
  const found = OPERATOR_HTTP_CASES.find(({ caseId }) => caseId.endsWith(`/${slug}`));
  assert.ok(found, slug);
  return found;
};

/** What the resource server answers on the three ordinary client reads: stream listing, stream metadata, record page. */
interface Answers {
  readonly cacheControl?: (surface: "list" | "metadata" | "records") => string | undefined;
  readonly freshness?: (surface: "list" | "metadata" | "records") => unknown;
  readonly status?: (surface: "list" | "metadata" | "records") => number;
  /** The protected resource metadata document. Absent: the stand-in answers that address like any other. */
  readonly resourceMetadata?: Readonly<Record<string, unknown>>;
}

async function adapterFor(answers: Answers, t: { after: (run: () => unknown) => void }): Promise<TargetAdapter> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://fixture.invalid");
    if (answers.resourceMetadata && pathname.startsWith("/.well-known/")) {
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answers.resourceMetadata));
      return;
    }
    const surface =
      pathname === "/v1/streams" ? "list" : pathname === "/v1/streams/items" ? "metadata" : "records";
    const freshness = answers.freshness?.(surface);
    const body =
      surface === "list"
        ? { object: "list", has_more: false, data: [{ object: "stream", name: "items", ...(freshness ? { freshness } : {}) }] }
        : surface === "metadata"
          ? { object: "stream_metadata", name: "items", ...(freshness ? { freshness } : {}) }
          : { object: "list", has_more: false, data: ROWS, ...(freshness ? { freshness } : {}) };
    const cacheControl = answers.cacheControl?.(surface);
    response.writeHead(answers.status?.(surface) ?? 200, {
      "Content-Type": "application/json",
      "PDPP-Version": "0.1",
      ...(cacheControl ? { "Cache-Control": cacheControl } : {}),
    });
    response.end(JSON.stringify(body));
  });
  await listenLoopback(server);
  t.after(() => closeLoopback(server));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const target = new SelfTestAdapter();
  return Object.defineProperties(
    target,
    Object.getOwnPropertyDescriptors({
      baseUrl: `http://127.0.0.1:${address.port}`,
      operatorHttpFixture: () => Promise.resolve({}),
      issueGrant: () => Promise.resolve({ accessToken: "fixture-client-token", grantId: "issued", streams: [STREAM] }),
    })
  );
}

const run = async (slug: string, adapter: TargetAdapter) =>
  runCase(caseFor(slug), makeContext(adapter, [STREAM]));

for (const slug of FRESHNESS_CASES) {
  it(`${slug}: Not applicable when no ordinary client read attaches freshness, citing the attach condition`, async (t) => {
    const verdict = await run(slug, await adapterFor({}, t));
    assert.equal(legacyOutcomeName(verdict.outcome), "not-applicable", legacyDetail(verdict));
    assert.ok(verdict.outcome === "not-applicable");
    const { condition, evidence } = verdict.applicability ?? { condition: undefined, evidence: undefined };
    assert.equal(condition?.coreLine, slug === "freshness-capability-is-discoverable" ? 2040 : 2604, slug);
    assert.equal(evidence?.length, 3, "one observation for each of the listing, the metadata and the record page");
  });

  it(`${slug}: stays on its own route when the server attaches freshness on any surface`, async (t) => {
    for (const surface of ["list", "metadata", "records"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each surface gets its own server.
      const verdict = await run(slug, await adapterFor({ freshness: (at) => (at === surface ? FRESHNESS : undefined) }, t));
      assert.notEqual(legacyOutcomeName(verdict.outcome), "not-applicable", `${slug} ${surface}: ${legacyDetail(verdict)}`);
    }
  });

  it(`${slug}: an unreadable surface is no evidence of absence`, async (t) => {
    const verdict = await run(slug, await adapterFor({ status: (at) => (at === "metadata" ? 500 : 200) }, t));
    assert.notEqual(legacyOutcomeName(verdict.outcome), "not-applicable", legacyDetail(verdict));
  });
}

it("without collection captures, ordinary client reads decide whether the granularity is declared", async (t) => {
  const slug = "freshness-capability-is-discoverable";
  const freshness = () => FRESHNESS;
  const declared = await run(slug, await adapterFor({ freshness, resourceMetadata: { pdpp_freshness_granularity_seconds: 3600 } }, t));
  assert.equal(legacyOutcomeName(declared.outcome), "pass", legacyDetail(declared));
  const silent = await run(slug, await adapterFor({ freshness, resourceMetadata: { resource: "http://fixture.invalid" } }, t));
  assert.equal(legacyOutcomeName(silent.outcome), "fail", legacyDetail(silent));
});

it("a response that no cache may reuse leaves the Vary duty Not applicable, and a reusable one does not", async (t) => {
  const none = await run(REUSABLE_CASE, await adapterFor({ cacheControl: () => "private, no-store" }, t));
  assert.equal(legacyOutcomeName(none.outcome), "not-applicable", legacyDetail(none));
  assert.ok(none.outcome === "not-applicable");
  assert.equal(none.applicability?.condition?.coreLine, 2494);
  assert.equal(none.applicability?.evidence?.length, 3);
  for (const reusable of ["max-age=60", undefined]) {
    // biome-ignore lint/performance/noAwaitInLoops: each answer gets its own server.
    const verdict = await run(
      REUSABLE_CASE,
      await adapterFor({ cacheControl: (at) => (at === "records" ? reusable : "no-store") }, t)
    );
    assert.notEqual(legacyOutcomeName(verdict.outcome), "not-applicable", `${reusable}: ${legacyDetail(verdict)}`);
  }
});

const EXPANSION_RECORDS = ["8.L2243a", "8.L2243b", "8.L2243c", "8.L2259b", "8.L2259c"];

it("an expansions No never holds a record: the cases observe the absence themselves", () => {
  for (const id of EXPANSION_RECORDS) {
    assert.equal(worksheetDeselection(requirementRecord(id), { expansions: false }), undefined, id);
  }
});

it("an unanswered or Yes expansions item holds nothing, and an unconditional duty is never held", () => {
  for (const id of EXPANSION_RECORDS) {
    for (const answers of [{}, { expansions: null }, { expansions: true }]) {
      assert.equal(worksheetDeselection(requirementRecord(id), answers), undefined, `${id} ${JSON.stringify(answers)}`);
    }
  }
  // Client-token refusals of expansion (Core 2239, 2259) bind every resource server.
  for (const id of ["8.12-11", "8.L2259a", "8.L2236a"]) {
    assert.equal(requirementRecord(id).trigger.kind, "unconditional", id);
    assert.equal(worksheetDeselection(requirementRecord(id), { expansions: false }), undefined, id);
  }
});

it("a freshness No never holds a record: the cases observe the absence themselves", () => {
  for (const id of ["RS-25a", "RS-25e", "8.5-4"]) {
    assert.equal(worksheetDeselection(requirementRecord(id), { freshness: false }), undefined, id);
  }
});
