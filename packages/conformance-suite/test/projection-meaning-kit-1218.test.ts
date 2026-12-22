// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The record whose amount means something only with its unit (`projectionMeaningFixture`), made from a kit's routes.
//
// Protected risk: rule 4.3-8 ends "not run, declare" on every kit run because the suite built no projectionMeaningFixture; or the
// restricted grant is built with the unit it is meant to withhold, so a read of it can never show a withheld member.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ResourceGrant, ResourceStreamSelection } from "../src/harness/families/resources.ts";
import type { FixtureRecordWrite, RecordOperatorFixture } from "../src/harness/record-operator-fixture.ts";
import { kitProjectionMeaning, MEANING_RECORD } from "../src/harness/seed/projection-meaning.ts";

const setup = (decision: "accepted" | "rejected" = "accepted") => {
  const written: FixtureRecordWrite[] = [];
  const asked: ResourceStreamSelection[][] = [];
  const open = async (): Promise<RecordOperatorFixture> => ({
    instanceId: "conn_1",
    ownerToken: "owner",
    stream: "operator_append",
    write: async (record) => { written.push(record); return decision; },
  });
  const grant = async (selection: readonly ResourceStreamSelection[]): Promise<ResourceGrant> => {
    asked.push([...selection]);
    return { grantId: `g${asked.length}`, token: `tok${asked.length}`, handles: { conn_1: `handle_${asked.length}` } };
  };
  return { written, asked, make: kitProjectionMeaning({ open, grant }), parts: { open, grant } };
};

describe("projectionMeaningFixture from a kit's routes", () => {
  it("writes the amount with its unit, and grants one that names the unit and one that leaves it out", async () => {
    const { written, asked, make } = setup();
    const fixture = await make();
    assert.equal(written.length, 1);
    assert.equal(written[0]?.data.amount, MEANING_RECORD.amount);
    assert.equal(written[0]?.data.unit, MEANING_RECORD.unit);
    assert.deepEqual(asked.map(([selection]) => selection?.fields), [["id", "amount", "unit"], ["id", "amount"]]);
    assert.deepEqual(fixture, {
      recordId: "meaning-1",
      stream: "operator_append",
      whole: { accessToken: "tok1", instanceId: "handle_1" },
      restricted: { accessToken: "tok2", instanceId: "handle_2" },
    });
  });

  it("builds nothing when the producer does not accept the record", async () => {
    const { asked, make } = setup("rejected");
    assert.equal(await make(), null);
    assert.equal(asked.length, 0, "no grant is approved over a record that is not there");
  });

  it("publishes the source without the unit and then with it again, each under a version of its own", async () => {
    const schema = { type: "object", properties: { id: { type: "string" }, amount: { type: "number" }, unit: { type: "string" } }, required: ["id"] };
    const document = { declaration_version: "v1", streams: [{ name: "operator_append", schema }, { name: "other", schema }] };
    const published: Record<string, unknown>[] = [];
    const publish = async (sent: Readonly<Record<string, unknown>>) => { published.push(sent); return { accepted: published.length < 3, status: published.length < 3 ? 200 : 409 }; };
    const base = setup();
    const fixture = await kitProjectionMeaning({ ...base.parts, declaration: { document, publish } })();
    await fixture?.stageUnit?.(false);
    await fixture?.stageUnit?.(true);
    const fieldsOf = (sent: Record<string, unknown> | undefined) => (sent?.streams as (typeof document)["streams"]).map((stream) => Object.keys(stream.schema.properties));
    assert.deepEqual(fieldsOf(published[0]), [["id", "amount"], ["id", "amount", "unit"]]);
    assert.deepEqual(published[1]?.streams, document.streams);
    assert.equal(new Set(["v1", ...published.map((sent) => sent.declaration_version)]).size, 3);
    await assert.rejects(async () => await fixture?.stageUnit?.(true), "a refused revision is not reported as staged");
  });
});
