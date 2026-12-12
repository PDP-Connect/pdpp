// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { readEnvelopeDisclosure } from "../src/tests/record-disclosure.ts";

test("4.3-5 requires the rendered disclosure instead of adapter conclusions", () => {
  const adapterOnly = { identifiesRecord: true, explainsIdentifierRemainsWhenFieldWithheld: true };
  assert.equal(readEnvelopeDisclosure({ ...adapterOnly, listedForRestrictedStream: "" }), "missing");
  const rendered = {
    listedForRestrictedStream: "Record key, stream name and connection handle",
    statement: "The record key is outside the shared fields. Leaving the key field out does not hide its value.",
  };
  assert.equal(readEnvelopeDisclosure(rendered), "observed");
  assert.equal(readEnvelopeDisclosure({ ...rendered, statement: "Some identifiers stay available." }), "unrecognized");
});
