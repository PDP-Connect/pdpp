// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import {
  classifySyntheticRange, matchSyntheticSeparatedExchange,
  type RangeFixture, type SeparatedFixture,
} from "./fixtures/conf10-range-topology.ts";

const context = { release: "fixture-release-a", surface: "fictional-artifact", transaction: "fixture-trace-a" };
const partial = {
  declared: { origin: "fixture-catalog", context, ranges: "supported" },
  observed: { origin: "fixture-client", context, complete: true, status: 206,
    advertisesBytes: true, returnedLength: 4, range: { first: 0, last: 3, total: 9 } },
} as const satisfies RangeFixture;

test("only independently paired coherent partial metadata can affirm the range fixture", () => {
  assert.equal(classifySyntheticRange(partial), "observed");
  assert.equal(classifySyntheticRange({ ...partial, observed: { ...partial.observed, advertisesBytes: false } }), "contradiction");
  assert.equal(classifySyntheticRange({ ...partial, observed: { ...partial.observed, returnedLength: 5 } }), "contradiction");
  assert.equal(classifySyntheticRange({ ...partial, observed: { ...partial.observed, context: { ...context, release: "different" } } }), "missing");
});

test("full response, absent observations and independently attested unsupported fixture stay distinct", () => {
  assert.equal(classifySyntheticRange({ declared: partial.declared }), "missing");
  const observed = { origin: "fixture-client" as const, context, complete: true, status: 200, advertisesBytes: false, returnedLength: 9 };
  assert.equal(classifySyntheticRange({ ...partial, observed }), "missing");
  const unsupported = { ...partial.declared, ranges: "unsupported" as const };
  assert.equal(classifySyntheticRange({ declared: unsupported, observed }), "missing");
  assert.equal(classifySyntheticRange({ declared: unsupported,
    observed: { ...observed, observedFullFallback: true },
  }), "unsupported-fixture");
  assert.equal(classifySyntheticRange({ declared: unsupported, observed: partial.observed }), "contradiction");
});

const topology = { ...context, topology: "separated" as const, deployment: "fixture-pair" };
const separated = {
  topology,
  send: { origin: "fixture-rs-observer", side: "send", event: "observation-a", sequence: 1,
    topology, link: "opaque-correlation", redirect: "opaque-target" },
  receive: { origin: "fixture-as-observer", side: "receive", event: "observation-b", sequence: 2,
    topology, link: "opaque-correlation", redirect: "opaque-target" },
} as const satisfies SeparatedFixture;

test("same separated topology needs two independent ordered matching observations", () => {
  assert.equal(matchSyntheticSeparatedExchange(separated), "observed");
  assert.equal(matchSyntheticSeparatedExchange({ ...separated, receive: { ...separated.receive, link: "different" } }), "missing");
  assert.equal(matchSyntheticSeparatedExchange({ ...separated, receive: { ...separated.receive, event: "observation-a" } }), "missing");
  assert.equal(matchSyntheticSeparatedExchange({ ...separated, receive: { ...separated.receive, sequence: 1 } }), "missing");
  assert.equal(matchSyntheticSeparatedExchange({ ...separated, receive: { ...separated.receive, topology: { ...topology, deployment: "other" } } }), "missing");
});

test("an explicit co-located inventory is not a separated observation, and silence is not applicability", () => {
  assert.equal(matchSyntheticSeparatedExchange({ topology: { ...topology, topology: "co-located" } }), "co-located-fixture");
  assert.equal(matchSyntheticSeparatedExchange({ ...separated, topology: { ...topology, topology: "co-located" } }), "missing");
  assert.equal(matchSyntheticSeparatedExchange({ topology }), "missing");
});
