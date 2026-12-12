// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { approveDetail, DATA_ACCESS, DEFAULT_SOURCE, DEFAULT_SOURCES } from "../src/harness/client-selection.ts";
import { revisedResourceSource } from "../src/harness/resource-declaration-fixture.ts";
import { sortWithoutTemporalCursor } from "../src/tests/authorization-family-grants.ts";

const withCursor = ["id", "marker"];
const withoutCursor = ["id"];
const grant = (...streams: object[]) => ({ streams });
const selected = { asked: withCursor, grant: grant({ name: "fixture", fields: withCursor }) };
const excluded = { asked: withoutCursor, grant: grant({ name: "fixture", fields: withoutCursor }) };

test("a declared non-temporal cursor is never frozen into sort_field", () => {
  assert.equal(sortWithoutTemporalCursor([selected, excluded], "fixture", "marker").outcome, "pass");
  assert.equal(sortWithoutTemporalCursor([selected], "fixture", "marker").outcome, "not-run");
  const frozen = { ...selected, grant: grant({ name: "fixture", fields: withCursor, sort_field: "marker" }) };
  assert.equal(sortWithoutTemporalCursor([frozen, excluded], "fixture", "marker").outcome, "fail");
});

test("each issued grant is read against its own request", () => {
  // The right pair of rows, each answering the other request.
  const swapped = [
    { asked: withCursor, grant: excluded.grant },
    { asked: withoutCursor, grant: selected.grant },
  ];
  assert.equal(sortWithoutTemporalCursor(swapped, "fixture", "marker").outcome, "fail");
  // An extra retained stream after the first one.
  const extra = {
    ...excluded,
    grant: grant({ name: "fixture", fields: withoutCursor }, { name: "other", fields: ["id"] }),
  };
  assert.equal(sortWithoutTemporalCursor([selected, extra], "fixture", "marker").outcome, "fail");
});

test("the default fixture and a revised declaration freeze their date-time cursor", () => {
  const ask = (name: string, fields: string[]) => ({
    type: DATA_ACCESS,
    source: { id: DEFAULT_SOURCE, kind: "connector" },
    streams: [{ name, fields }],
  });
  const fixture = approveDetail(ask("fixture_stream", ["id", "created_at"]), DEFAULT_SOURCES, {});
  assert.equal(fixture?.streams[0]?.sort_field, "created_at");
  const [source] = DEFAULT_SOURCES;
  assert.ok(source);
  // The revision starts from a stream that declares no cursor format, so only the revision can make the cursor temporal.
  const unformatted = {
    ...source,
    streams: source.streams.map(({ cursorFormat: _format, ...stream }) => stream),
  };
  const before = approveDetail(ask("fixture_stream", ["id", "created_at"]), [unformatted], {});
  assert.equal(before?.streams[0]?.sort_field, undefined);
  const revised = revisedResourceSource(unformatted, "fixture_stream", { field: "title", version: "2" });
  const issued = approveDetail(ask("fixture_stream", ["id", "title"]), [revised], {});
  assert.equal(issued?.streams[0]?.sort_field, "title");
});
