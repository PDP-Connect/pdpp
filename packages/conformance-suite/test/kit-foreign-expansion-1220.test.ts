// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmedForeignExpansionId } from "../src/harness/seed/flip-res-foreign-source.ts";
import { resourceData } from "../src/harness/standins/resources-data.ts";


test("alternate-source witness is named only from a successful readback of the exact held row", () => {
  const record = {"stream":"folders","id":"xsrc-folder-1","data":{"id":"xsrc-folder-1","name":"Other source fixture folder","note_id":"n2"}};
  const { declared, expansion } = resourceData();
  const relation = declared[expansion.stream]?.relationships.find(({ name }) => name === expansion.many);
  assert.ok(relation);
  assert.equal(relation.stream, record.stream);
  assert.equal(relation.foreign_key, "note_id");
  assert.equal(record.data.note_id, expansion.parent);
  const stream = record.stream;
  const instance = "observed-fixture-instance";
  const row = { id: record.id, instance_id: instance, data: record.data };
  const receipt = (rows: unknown[], status = 200) => ({ status, json: { data: rows } });
  assert.equal(confirmedForeignExpansionId(record, stream, instance, receipt([row])), record.id);
  assert.equal(confirmedForeignExpansionId(record, "another-stream", instance, receipt([row])), undefined);
  assert.equal(confirmedForeignExpansionId(record, stream, instance, receipt([row], 403)), undefined);
  assert.equal(confirmedForeignExpansionId(record, stream, instance, receipt([{ ...row, instance_id: "different" }])), undefined);
  assert.equal(confirmedForeignExpansionId(record, stream, instance, receipt([{ ...row, data: { id: row.id } }])), undefined);
});
