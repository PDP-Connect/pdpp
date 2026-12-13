// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AuthorizationEntryCapture,
  type AuthorizationEntryEvent,
  type AuthorizationEntryInventory,
  summarizeSyntheticAuthorizationEntries,
} from "../src/harness/authorization-entry-evidence.ts";

const release = "fictional-suite-release";
const entries = [
  { name: "ordinary", binding: "interactive", route: "/ordinary-entry" },
  { name: "pushed", binding: "pushed", route: "/pushed-entry" },
  { name: "without-interaction", binding: "noninteractive", route: "/noninteractive-entry" },
] as const;

const inventory: AuthorizationEntryInventory = { kind: "synthetic", release, observer: "route-catalog", entries };

function fixture(entry: (typeof entries)[number]): AuthorizationEntryCapture {
  const transaction = `fixture-${entry.name}`;
  const at = <K extends AuthorizationEntryEvent["kind"], O extends string>(kind: K, observer: O, sequence: number) =>
    ({ kind, observer, sequence, release, transaction, entry: entry.name }) as const;
  const outside = (sequence: number) => at("client-observed", "client-reader", sequence);
  const inside = <K extends "owner-authenticated" | "owner-resolved" | "owner-reviewed">(kind: K, sequence: number) =>
    at(kind, "owner-reader", sequence);
  const validated = at("public-validated", "validation-reader", 10);
  return {
    release,
    transaction,
    entry: entry.name,
    binding: entry.binding,
    route: entry.route,
    events:
      entry.binding === "noninteractive"
        ? [validated, outside(20)]
        : [
            validated,
            outside(20),
            inside("owner-authenticated", 30),
            inside("owner-resolved", 40),
            inside("owner-reviewed", 50),
            outside(60),
          ],
  };
}

const captures = entries.map(fixture);

test("synthetic entry inventory reports only its three observed forms, with separate owner and client views", () => {
  const result = summarizeSyntheticAuthorizationEntries(inventory, captures);
  assert.equal(result.kind, "synthetic");
  assert.equal(result.status, "complete");
  assert.deepEqual(result.entries.map((row) => row.status), ["recorded", "recorded", "recorded"]);
  assert.deepEqual(result.entries[0]?.clientSequence, [20, 60]);
  assert.deepEqual(result.entries[0]?.ownerSequence, [30, 40, 50]);
  assert.equal(result.entries[1]?.resolutionSequence, 40);
  assert.deepEqual(result.entries[2]?.clientSequence, [20]);
  assert.equal(result.entries[2]?.resolutionSequence, undefined);
  assert.deepEqual(result.entries[2]?.diagnosticVisibility, { client: "unknown", owner: "unknown" });
});

test("an extra independently inventoried entry stays open rather than borrowing coverage from known forms", () => {
  const additional = { name: "extra", route: "/extra-entry", binding: "interactive" } as const;
  const result = summarizeSyntheticAuthorizationEntries({ ...inventory, entries: [...entries, additional] }, captures);
  assert.equal(result.status, "open");
  assert.deepEqual(result.entries.at(-1), { ...additional, status: "open", reason: "missing-capture" });
});

test("a broken transaction or release join never supplies owner resolution", () => {
  const known = fixture(entries[0]);
  for (const mismatch of [{ transaction: "another-fixture" }, { release: "another-fixture-release" }]) {
    const mixed = { ...known, events: known.events.map((event, index) => (index === 3 ? { ...event, ...mismatch } : event)) };
    const result = summarizeSyntheticAuthorizationEntries(inventory, [mixed, ...captures.slice(1)]);
    assert.equal(result.entries[0]?.status, "open");
    assert.equal(result.entries[0]?.reason, "unjoined-event");
    assert.equal(result.entries[0]?.resolutionSequence, undefined);
  }
});

test("missing authentication, order, or independently sourced coverage leaves only that row open", () => {
  const known = fixture(entries[0]);
  const cases = [
    { events: known.events.filter(({ kind }) => kind !== "owner-authenticated"), why: "incomplete-observations" },
    {
      events: known.events.map((event) =>
        event.kind === "owner-resolved" ? { ...event, sequence: 25 } : event
      ),
      why: "unordered-observations",
    },
    {
      events: known.events.map((event) =>
        event.kind === "owner-authenticated" ? { ...event, observer: "client-reader" } : event
      ),
      why: "shared-observer",
    },
  ] as const;
  for (const { events, why } of cases) {
    const result = summarizeSyntheticAuthorizationEntries(inventory, [{ ...known, events }, ...captures.slice(1)]);
    assert.equal(result.status, "open");
    assert.equal(result.entries[0]?.reason, why);
    assert.equal(result.entries[1]?.status, "recorded");
  }
});

test("duplicate captures and unlisted paths cannot look like exhaustive coverage", () => {
  const known = fixture(entries[0]);
  const extra = { ...known, entry: "unlisted-entry" };
  const result = summarizeSyntheticAuthorizationEntries(inventory, [...captures, known, extra]);
  assert.equal(result.status, "open");
  assert.equal(result.reason, "unlisted-capture");
  assert.equal(result.entries[0]?.reason, "ambiguous-capture");
});

test("the route and binding must match the independent entry inventory", () => {
  const known = fixture(entries[0]);
  const mismatch = { ...known, route: entries[1].route, binding: entries[1].binding };
  const result = summarizeSyntheticAuthorizationEntries(inventory, [mismatch, ...captures.slice(1)]);
  assert.equal(result.entries[0]?.reason, "unjoined-event");
  assert.equal(result.entries[1]?.status, "recorded");
});

test("categorical diagnostic visibility is reported separately without exposing content", () => {
  const known = fixture(entries[0]);
  const capture = { ...known, events: known.events.map((event) =>
    event.kind === "owner-reviewed"
      ? { ...event, diagnostic: "observed" as const }
      : event.kind === "client-observed"
        ? { ...event, diagnostic: "not-observed" as const }
        : event
  ) };
  const result = summarizeSyntheticAuthorizationEntries(inventory, [capture, ...captures.slice(1)]);
  assert.deepEqual(result.entries[0]?.diagnosticVisibility, { client: "not-observed", owner: "observed" });
});

test("an independently named route with repeated identity is not an exhaustive inventory", () => {
  const result = summarizeSyntheticAuthorizationEntries({ ...inventory, entries: [...entries, entries[0]] }, captures);
  assert.equal(result.status, "open");
  assert.equal(result.reason, "invalid-inventory");
  assert.deepEqual(result.entries, []);
});
