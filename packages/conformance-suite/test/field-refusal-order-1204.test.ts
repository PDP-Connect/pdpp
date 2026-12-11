// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FieldReadEvent, FieldRefusalFixture, IssuedGrant } from "../src/harness/adapter.ts";
import { FIELD_REFUSAL_CASES } from "../src/tests/field-refusal.ts";
import { runWire } from "./fixtures/wire-case.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const traced = FIELD_REFUSAL_CASES.find(({ caseId }) =>
  caseId.endsWith("field-denial-precedes-source-schema-and-record-reads")
);
const stream = "proof_items";
const allowed = "pdpp_fixture_allowed";
const denied = ["pdpp_fixture_first", "pdpp_fixture_second"] as const;
const grant: IssuedGrant = { accessToken: "test-client", grantId: "fixture-grant", streams: [] };

async function run(positive: readonly FieldReadEvent[] | null, denial: readonly FieldReadEvent[] | null) {
  assert.ok(traced);
  const fixture: FieldRefusalFixture = {
    stream,
    recordId: "proof-row",
    grant,
    grantedField: allowed,
    deniedFields: denied,
    frozenFields: [allowed],
    stageSchema: () => Promise.resolve([allowed]),
    readTrace: (id) =>
      Promise.resolve(
        new Map([
          ["positive", positive],
          ["denial", denial],
        ]).get(id) ?? null
      ),
  };
  return await runWire(
    traced,
    (url, _token, reply) => {
      const mixed = (url.searchParams.get("fields")?.split(",").length ?? 0) > 1;
      if (!mixed) {
        reply(
          200,
          {
            object: "list",
            data: [
              {
                object: "record",
                id: "proof-row",
                stream,
                instance_id: "i",
                data: { id: "proof-row", [allowed]: "v" },
              },
            ],
          },
          { "request-id": "positive" }
        );
        return;
      }
      reply(
        403,
        { error: { code: "field_not_granted", param: "fields", message: `Outside the grant: ${denied.join(", ")}.` } },
        { "request-id": "denial" }
      );
    },
    { fieldRefusalFixture: () => Promise.resolve(fixture) }
  );
}

describe("RS-32 field denial order: an observed inversion wins over a missing control", () => {
  const inverted: FieldReadEvent[] = ["field-comparison", "syntax", "active-grant", "stream-authorized"];
  it("fails an observed field comparison before its prerequisites when the positive trace has no lookup", async () => {
    const result = await run(["syntax", "active-grant", "stream-authorized", "field-comparison"], inverted);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("fails the same inversion when the positive trace is unavailable", async () => {
    const result = await run(null, inverted);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("still leaves a clean denial trace unverified when the positive trace shows no lookup", async () => {
    const result = await run(["syntax"], ["syntax", "active-grant", "stream-authorized", "field-comparison"]);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
  it("does not call a trace with no field comparison step an inversion", async () => {
    const result = await run(["syntax"], ["syntax", "active-grant"]);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
  it("passes a correctly ordered trace with a working control", async () => {
    const result = await run(
      ["syntax", "active-grant", "stream-authorized", "field-comparison", "record-data"],
      ["syntax", "active-grant", "stream-authorized", "field-comparison"]
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
});

describe("RS-32a staged-schema case: an observed wrong denial wins over an unconfirmed declaration change", () => {
  const staged = FIELD_REFUSAL_CASES.find(({ caseId }) => caseId.startsWith("RS-32/staged-current-schema"));
  async function runStaged(
    metadata: (present: boolean) => readonly string[] | number,
    denialMessage: string,
    wrongAfterPresent?: string
  ) {
    assert.ok(staged);
    let present = false;
    const fixture: FieldRefusalFixture = {
      stream,
      recordId: "proof-row",
      grant,
      grantedField: allowed,
      deniedFields: denied,
      frozenFields: [allowed],
      stageSchema: (value) => {
        present = value;
        return Promise.resolve(null);
      },
    };
    return await runWire(
      staged,
      (url, _token, reply) => {
        if (url.pathname.endsWith(`/streams/${stream}`)) {
          // What the product's owner stream metadata shows: the declared fields, or a status that shows none.
          const shown = metadata(present);
          if (typeof shown === "number") {
            reply(shown, { error: { code: "unavailable", message: "no metadata" } });
            return;
          }
          reply(200, {
            object: "stream_metadata",
            name: stream,
            schema: { properties: Object.fromEntries(shown.map((name) => [name, { type: "string" }])) },
          });
          return;
        }
        if ((url.searchParams.get("fields")?.split(",").length ?? 0) <= 1) {
          reply(200, {
            object: "list",
            data: [
              {
                object: "record",
                id: "proof-row",
                stream,
                instance_id: "i",
                data: { id: "proof-row", [allowed]: "v" },
              },
            ],
          });
          return;
        }
        reply(403, {
          error: {
            code: "field_not_granted",
            param: "fields",
            message: present && wrongAfterPresent ? wrongAfterPresent : denialMessage,
          },
        });
      },
      { fieldRefusalFixture: () => Promise.resolve(fixture) }
    );
  }
  const right = `Outside the grant: ${denied.join(", ")}.`;
  const wrong = `Outside the grant: ${denied[0]}.`;
  it("fails a denial that names too few fields although the product shows no current schema", async () => {
    const result = await runStaged(() => 404, wrong);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("fails a wrong denial although the product shows no staged schema after the change", async () => {
    const result = await runStaged((present) => (present ? 404 : [allowed]), right, wrong);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("leaves a correct denial with no current schema to confirm the change unverified", async () => {
    const result = await runStaged(() => 404, right);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
  it("passes when the product's metadata shows the denied field added and the denial is unchanged", async () => {
    const result = await runStaged((present) => (present ? [allowed, denied[0]] : [allowed]), right);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
  it("passes when the other denied field stays declared in both states and only the changed field moves", async () => {
    const result = await runStaged(
      (present) => (present ? [allowed, denied[1], denied[0]] : [allowed, denied[1]]),
      right
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
  it("leaves the case unverified when the product's schema never changed, whatever the arranging step reports", async () => {
    const result = await runStaged(() => [allowed], right);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
  it("is inconclusive, not a fail, when the metadata read is throttled", async () => {
    const result = await runStaged(() => 429, right);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.match(legacyDetail(result), /metadata read answered 429/u);
  });
});
