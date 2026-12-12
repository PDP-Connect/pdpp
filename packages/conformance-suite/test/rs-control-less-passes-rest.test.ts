// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { createSourceArtifactStandIn } from "../src/harness/standins/source-artifacts.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { SOURCE_ARTIFACT_CASES } from "../src/source/family.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { ELAPSED_PAUSE } from "../src/tests/resource-family-cursor-privacy.ts";
import { object } from "../src/tests/resource-family-kit.ts";
import { RECORD_READ_CASES } from "../src/tests/resource-family-record-reads.ts";
import { lacking } from "./fixtures/lacking.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";
import {
  legacyDetail,
  legacyOutcomeName,
  runLegacyFamilyAssertions,
  runLegacyFamilyCase,
} from "./legacy-outcome-kit.ts";

// The cursor case pauses in real time between samples. The unit run shortens it.
ELAPSED_PAUSE.ms = 20;

const OPTIONAL_SHAPES = ["5.4-1", "5.R875-2", "5.8-1"] as const;
const CURSOR_CASE = "RS-21c/opaque-cursors-dont-signal-hidden-changes";
const OWNER_METADATA = "RS-14/owner-stream-metadata-is-whole";
const CLIENT_METADATA = "RS-15a/client-stream-metadata-is-a-grant-projection";
const OWNER_QUERY_GAP = /independent.*query capabilities/iu;
const SORT_GAP = /issued grant with a frozen sort_field/iu;
const SOURCE_SHAPE = /observed malformed optional/u;
const CURSOR_SHAPE = /readable-looking cursor shape/u;

function sourceCase(id: string) {
  const probe = SOURCE_ARTIFACT_CASES.find(({ requirements }) => requirements[0]?.id === id);
  assert.ok(probe, id);
  return probe;
}

for (const id of OPTIONAL_SHAPES) {
  test(`a malformed optional declaration member is not a Fail on the MAY row ${id}`, async () => {
    const stand = createSourceArtifactStandIn();
    const adapter = { families: { sourceArtifacts: stand } };
    assert.equal(legacyOutcomeName((await runLegacyFamilyCase(sourceCase(id), adapter)).outcome), "pass");
    stand.fault(id);
    const result = await runLegacyFamilyCase(sourceCase(id), adapter);
    assert.equal(result.outcome, "not-verified", id);
    assert.match(result.missingInput, SOURCE_SHAPE);
    if (id === "5.R875-2") {
      assert.equal(legacyOutcomeName((await runLegacyFamilyCase(sourceCase("5.R875-1"), adapter)).outcome), "fail");
    }
  });
}

test("the real MUST violation on an undeclared display key still fails", async () => {
  const stand = createSourceArtifactStandIn();
  stand.fault("5.4-4-sd");
  const result = await runLegacyFamilyCase(sourceCase("5.4-4-sd"), { families: { sourceArtifacts: stand } });
  assert.equal(legacyOutcomeName(result.outcome), "fail");
});

function cursorMarker(
  surface: "first page" | "resumed checkpoint",
  changes: string | null
): "next_cursor" | "next_changes_since" | undefined {
  if (surface === "first page" && changes === null) {
    return "next_cursor";
  }
  if (surface === "resumed checkpoint" && changes !== null && changes !== "beginning") {
    return "next_changes_since";
  }
  return undefined;
}

for (const surface of ["first page", "resumed checkpoint"] as const) {
  test(`a structured-looking synthetic ${surface} cannot prove opacity by an unrecognized member name`, async (t) => {
    const peer = await startResourceStandIn();
    t.after(peer.close);
    const native = globalThis.fetch;
    const { origin } = new URL(peer.queryBase);
    let samples = 0;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const { origin: host, pathname, searchParams } = new URL(request.url);
      const response = await native(request);
      const changes = searchParams.get("changes_since");
      const marker = cursorMarker(surface, changes);
      if (marker === undefined || host !== origin || !pathname.endsWith("/records") || !response.ok) {
        return response;
      }
      const value = object(await response.clone().json());
      if (typeof value[marker] !== "string") {
        return response;
      }
      samples += 1;
      const headers = new Headers(response.headers);
      headers.delete("content-length");
      // This is a fixed synthetic marker, not a real issued token or a mapping to cursor state.
      return Response.json({ ...value, [marker]: JSON.stringify({ rev: 42 }) }, { status: response.status, headers });
    };
    try {
      const probe = RECORD_READ_CASES.find(({ caseId }) => caseId === CURSOR_CASE);
      assert.ok(probe);
      const family = {
        ...peer,
        openRecordReads: () => Promise.resolve({ family: peer, close: () => Promise.resolve() }),
      };
      const [result] = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.ok(samples > 0, "the controlled observation actually saw the synthetic marker");
      assert.equal(result?.outcome, "not-verified");
      assert.match(lacking(result), CURSOR_SHAPE);
      assert.ok(!JSON.stringify(result).includes('rev"'));
    } finally {
      globalThis.fetch = native;
    }
  });
}

test("the normal plan schedules the optional observations and cursor case", () => {
  const plan = buildAssessmentPlan({
    roles: ["resource-server", "source-declaration"],
    artifacts: ["source-declaration"],
  });
  for (const id of [...OPTIONAL_SHAPES, "RS-21c"]) {
    assert.ok(
      plan.entries.some((entry) => entry.record.id === id && entry.kind === "cases"),
      id
    );
  }
});

function resourceCase(id: string) {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId === id);
  assert.ok(probe, id);
  return probe;
}

test("owner query capabilities must be compared with separately seeded current metadata", async () => {
  const probe = resourceCase(OWNER_METADATA);
  await behind(
    (peer) => ({
      edit: ({ url }, answer) =>
        url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`) && answer.status === 200
          ? json(answer, { ...parsed(answer), query: {} })
          : answer,
    }),
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@RS-14"))?.outcome), "fail");
      assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@8.L2109a"))?.outcome), "fail");
      assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@8.L2107b"))?.outcome), "pass");
    }
  );
});

test("owner metadata with no independent query witness cannot pass the whole document duty", async () => {
  const probe = resourceCase(OWNER_METADATA);
  await behind({}, async (family) => {
    const resources = {
      ...family,
      fixture: {
        ...family.fixture,
        streams: family.fixture.streams.map((stream) => {
          const withoutWitness = { ...stream };
          Reflect.deleteProperty(withoutWitness, "expectedOwnerMetadata");
          return withoutWitness;
        }),
      },
    };
    const results = await runLegacyFamilyAssertions(probe, { families: { resources } });
    for (const id of ["RS-14", "8.L2109a"]) {
      const result = results.find(({ caseId }) => caseId.endsWith(`@${id}`));
      assert.equal(result?.outcome, "not-verified");
      assert.match(result.missingInput, OWNER_QUERY_GAP);
    }
    assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@8.L2107b"))?.outcome), "pass");
  });
});

test("matching absent sort fields cannot establish the client grant's frozen-sort projection", async () => {
  const probe = resourceCase(CLIENT_METADATA);
  await behind(
    (peer) => ({
      edit: ({ url }, answer) => {
        if (!(url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`) && answer.status === 200)) {
          return answer;
        }
        const { sort_field: _removed, ...body } = parsed(answer);
        return json(answer, body);
      },
    }),
    async (family) => {
      const resources = {
        ...family,
        async grant(selection: Parameters<typeof family.grant>[0]) {
          const grant = await family.grant(selection);
          const issued = object(grant.issuedGrant);
          assert.ok(Array.isArray(issued.streams));
          return {
            ...grant,
            issuedGrant: {
              ...issued,
              streams: issued.streams.map((entry: unknown) => {
                const { sort_field: _removed, ...row } = object(entry);
                return row;
              }),
            },
          };
        },
      };
      const results = await runLegacyFamilyAssertions(probe, { families: { resources } });
      const result = results.find(({ caseId }) => caseId.endsWith("@RS-15a"));
      assert.equal(result?.outcome, "not-verified");
      assert.match(result.missingInput, SORT_GAP);
      assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@8.L2110a"))?.outcome), "pass");
    }
  );
});

const PREDICATE = "RS-5b/client-request-predicates-rejected";
const PREDICATE_CONTROL = /readable matched unfiltered control/iu;

test("a refused filter is not established without a readable unfiltered control under the same grant", async () => {
  const probe = resourceCase(PREDICATE);
  await behind(
    {
      edit: ({ url }, answer) =>
        url.pathname.endsWith("/records") &&
        !url.searchParams.has("filter[title]") &&
        !url.searchParams.has("filter[created_at][gte]") &&
        answer.status === 200
          ? json(answer, { ...parsed(answer), data: [], has_more: false })
          : answer,
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      for (const id of ["RS-5b", "8.L2221a"]) {
        const result = results.find(({ caseId }) => caseId.endsWith(`@${id}`));
        assert.equal(result?.outcome, "not-verified");
        assert.match(result.missingInput, PREDICATE_CONTROL);
      }
    }
  );
});

test("the frozen grant projection fails independently without transferring that failure to predicate refusal", async () => {
  const probe = resourceCase(PREDICATE);
  await behind(
    {
      edit: ({ url }, answer) => {
        if (
          !(url.pathname.endsWith("/records") && answer.status === 200) ||
          url.searchParams.has("filter[title]") ||
          url.searchParams.has("filter[created_at][gte]")
        ) {
          return answer;
        }
        const body = parsed(answer);
        assert.ok(Array.isArray(body.data));
        return json(answer, {
          ...body,
          data: body.data.map((entry: unknown) => {
            const row = object(entry);
            return { ...row, data: { ...object(row.data), outside_test_projection: "synthetic" } };
          }),
        });
      },
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
      for (const id of ["RS-5b", "8.L1967a"]) {
        assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome), "fail");
      }
      assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@8.L2221a"))?.outcome), "pass");
    }
  );
});

const RECOGNIZED_CONTROL = /recognized source kind.*control/iu;

test("CL-8 does not infer an unknown-kind policy from a synthetic reader that refuses every authorization", async (t) => {
  const probe = CLIENT_CASES.find(({ caseId }) => caseId === "CL-8/unrecognized-source-kind-is-not-normalised");
  assert.ok(probe);
  const stand = await createPdppClientUnderTest();
  t.after(stand.fixture.close);
  const result = await runCase(probe, {
    ...makeContext(new SelfTestAdapter(), []),
    client: {
      ...stand,
      async authorize(selection) {
        const authorization = await stand.authorize(selection);
        return { ...authorization, ok: false, status: 403 };
      },
    },
  });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  assert.match(legacyDetail(result), RECOGNIZED_CONTROL);
});
