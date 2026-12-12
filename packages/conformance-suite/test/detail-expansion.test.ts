// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Detail-expansion transcripts: an observed forbidden or wrong expansion must win over a
// missing control, and a missing fixture must be described as a missing fixture.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { DetailExpansionTranscript } from "../src/harness/detail-expansion-transcript.ts";
import {
  evaluateClientDetailExpansion,
  evaluateOwnerDetailExpansion,
} from "../src/harness/detail-expansion-transcript.ts";

const FIXTURE = /fixture/u;
const SUPPORT = /support/u;
const STREAMS = new URL("https://rs.example/query/streams/");
const LIST = "https://rs.example/query/streams/parents/records";
const DETAIL = `${LIST}/parent%2F1?instance_id=instance-alias`;
const EXPAND = "expand%5B%5D=children";
const PARENT = { object: "record", id: "parent/1", stream: "parents", instance_id: "instance-alias", data: {} };
const OTHER = { ...PARENT, id: "other", data: {} };
const CHILD = { object: "record", id: "child-alias", stream: "children", instance_id: "instance-alias", data: {} };
const REFUSAL = { error: { code: "invalid_request", type: "invalid_request_error" } };

const exchange = (kind: "client" | "owner", url: string, status: number, body: unknown, alias = `${kind}-alias`) => ({
  request: { url, credentialKind: kind, credentialAlias: alias, method: "GET", version: "0.1" },
  response: { status, body: typeof body === "string" ? body : JSON.stringify(body), version: "0.1" },
});

const state = (e: ReturnType<typeof evaluateClientDetailExpansion>) => e.findings[0]?.state;

it("fails a client whose expanded detail returned a record even when the plain control is unreadable", () => {
  const transcript: DetailExpansionTranscript = {
    client: {
      plain: exchange("client", DETAIL, 200, "not json"),
      expanded: exchange("client", `${DETAIL}&${EXPAND}`, 200, { ...PARENT, expanded: { children: [CHILD] } }),
    },
  };
  assert.equal(state(evaluateClientDetailExpansion(transcript, STREAMS)), "violated");
});

it("fails a client whose expanded detail returned a record when the plain control is missing", () => {
  const transcript = {
    client: {
      expanded: exchange("client", `${DETAIL}&${EXPAND}`, 200, { ...PARENT, expanded: { children: [CHILD] } }),
    },
  } as unknown as DetailExpansionTranscript;
  assert.equal(state(evaluateClientDetailExpansion(transcript, STREAMS)), "violated");
});

it("does not call a client refusal verified when the plain control is unreadable", () => {
  const transcript: DetailExpansionTranscript = {
    client: {
      plain: exchange("client", DETAIL, 200, "not json"),
      expanded: exchange("client", `${DETAIL}&${EXPAND}`, 400, REFUSAL),
    },
  };
  assert.equal(state(evaluateClientDetailExpansion(transcript, STREAMS)), "unobserved");
});

const owner = (expandedBody: unknown, list?: unknown) =>
  ({
    owner: {
      plain: exchange("owner", DETAIL, 200, PARENT),
      expanded: exchange("owner", `${DETAIL}&${EXPAND}`, 200, expandedBody),
      ...(list === undefined ? {} : { expandedList: exchange("owner", `${LIST}?${EXPAND}`, 200, list) }),
    },
  }) as unknown as DetailExpansionTranscript;

it("fails an owner detail that returns another parent even without a usable list control", () => {
  assert.equal(
    state(evaluateOwnerDetailExpansion(owner({ ...OTHER, expanded: { children: [CHILD] } }), STREAMS)),
    "violated"
  );
});

it("fails an owner detail that returns another parent when the list holds no single child", () => {
  const list = { object: "list", has_more: false, data: [{ ...PARENT, expanded: { children: [CHILD, CHILD] } }] };
  assert.equal(
    state(evaluateOwnerDetailExpansion(owner({ ...OTHER, expanded: { children: [CHILD] } }, list), STREAMS)),
    "violated"
  );
});

it("still passes an owner detail that matches the list", () => {
  const withChild = { ...PARENT, expanded: { children: [CHILD] } };
  const list = { object: "list", has_more: false, data: [withChild] };
  assert.equal(state(evaluateOwnerDetailExpansion(owner(withChild, list), STREAMS)), "verified");
});

it("fails an owner detail that includes an out-of-instance child even when an expected child is present", () => {
  const wrongInstance = { ...CHILD, instance_id: "another-instance" };
  const withChildren = { ...PARENT, expanded: { children: [CHILD, wrongInstance] } };
  const list = { object: "list", has_more: false, data: [{ ...PARENT, expanded: { children: [CHILD] } }] };
  assert.equal(state(evaluateOwnerDetailExpansion(owner(withChildren, list), STREAMS)), "violated");
});

it("names a missing single-child fixture when the list control has two related records", () => {
  const withChild = { ...PARENT, expanded: { children: [CHILD] } };
  const list = { object: "list", has_more: false, data: [{ ...PARENT, expanded: { children: [CHILD, CHILD] } }] };
  const evaluation = evaluateOwnerDetailExpansion(owner(withChild, list), STREAMS);
  assert.equal(state(evaluation), "unobserved");
  assert.match(evaluation.findings[0]?.detail ?? "", FIXTURE);
  assert.doesNotMatch(evaluation.findings[0]?.detail ?? "", SUPPORT);
});

const relationForms: ReadonlyArray<readonly [string, unknown]> = [
  ["a list envelope", { object: "list", data: [CHILD], has_more: false }],
  ["a single record", CHILD],
  ["an array", [CHILD]],
];

for (const [name, children] of relationForms) {
  it(`reads an expanded relation served as ${name}`, () => {
    const withChild = { ...PARENT, expanded: { children } };
    const list = { object: "list", has_more: false, data: [withChild] };
    assert.equal(state(evaluateOwnerDetailExpansion(owner(withChild, list), STREAMS)), "verified");
  });

  it(`still fails an out-of-instance child served as ${name}`, () => {
    const wrong = { ...CHILD, instance_id: "another-instance" };
    const value = Array.isArray(children)
      ? [wrong]
      : (children as { object?: string }).object === "list"
        ? { object: "list", data: [wrong], has_more: false }
        : wrong;
    const withChild = { ...PARENT, expanded: { children: value } };
    const list = { object: "list", has_more: false, data: [{ ...PARENT, expanded: { children } }] };
    assert.equal(state(evaluateOwnerDetailExpansion(owner(withChild, list), STREAMS)), "violated");
  });
}
