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

describe("RS-32a staged-schema case: an observed wrong denial wins over a failed staging readback", () => {
  const staged = FIELD_REFUSAL_CASES.find(({ caseId }) => caseId.startsWith("RS-32/staged-current-schema"));
  async function runStaged(
    readback: (present: boolean) => readonly string[] | null,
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
        return Promise.resolve(readback(value));
      },
    };
    return await runWire(
      staged,
      (url, _token, reply) => {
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
  it("fails a denial that names too few fields although the absent-schema readback is unusable", async () => {
    const result = await runStaged(() => null, wrong);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("fails a wrong denial although the present-schema readback is unusable", async () => {
    const result = await runStaged((present) => (present ? null : [allowed]), right, wrong);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
  it("leaves a correct denial with an unusable readback unverified", async () => {
    const result = await runStaged(() => null, right);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});
