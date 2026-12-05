// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A resources-family stand-in behind a front whose replies a test changes in one way, and the readers
// the tests share for those replies.

import assert from "node:assert/strict";
import type { ResourcesFamily } from "../../src/harness/families/resources.ts";
import { startResourceStandIn } from "../../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../../src/tests/resource-family.ts";
import type { Answer, Edit, Exchange } from "./edit-proxy.ts";
import { startEditProxy } from "./edit-proxy.ts";

export const byId = (id: string) => {
  const found = RESOURCE_CASES.find(({ requirements }) => requirements[0]?.id === id);
  assert.ok(found, id);
  return found;
};

/** The stand-in behind a front that a test edits, and the family a case reads through it. */
export async function behind(
  edit: Edit | ((peer: ResourcesFamily) => Edit),
  judge: (family: ResourcesFamily, peer: ResourcesFamily) => Promise<void>
) {
  const peer = await startResourceStandIn();
  const front = await startEditProxy(peer.queryBase, typeof edit === "function" ? edit(peer) : edit);
  try {
    await judge({ ...peer, queryBase: `${front.origin}/v1`, resource: front.origin }, peer);
  } finally {
    await front.close();
    await peer.close();
  }
}

export const json = (answer: Answer, body: unknown): Answer => ({ ...answer, body: JSON.stringify(body) });
export const parsed = (answer: Answer): Record<string, unknown> => {
  try {
    return JSON.parse(answer.body) as Record<string, unknown>;
  } catch {
    return {};
  }
};
export const rowsOf = (body: Record<string, unknown>): Record<string, unknown>[] =>
  Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : [];
export const sinceOf = (exchange: Exchange) => exchange.url.searchParams.get("changes_since");
export const beginsSync = (exchange: Exchange) => sinceOf(exchange) === "beginning";
export const bearer = (exchange: Exchange) => exchange.headers.authorization?.replace("Bearer ", "");
