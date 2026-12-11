// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Owner isolation on a co-located single-subject server: two servers with two owners (8.4-4a, 8.4-4b, RS-12a).

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { OtherOwnerServer, ResourcesFamily } from "../src/harness/families/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const IDS = ["8.4-4a", "8.4-4b", "RS-12a"] as const;
type Peer = Awaited<ReturnType<typeof startResourceStandIn>>;

/** A server in front of a stand-in that lets a test change what a presented bearer gets: the target's fault. */
async function front(
  behind: Peer,
  rewrite: (bearer: string | undefined) => { token?: string; status?: number } | undefined
) {
  const origin = new URL(behind.queryBase).origin;
  const server: Server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const bearer = request.headers.authorization?.replace(/^Bearer /u, "");
    const change = rewrite(bearer);
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === "string" && name !== "host") {
        headers.set(name, value);
      }
    }
    if (change?.token) {
      headers.set("authorization", `Bearer ${change.token}`);
    }
    const reply = await fetch(`${origin}${request.url}`, { headers, redirect: "manual" });
    response.writeHead(change?.status ?? reply.status, { "content-type": reply.headers.get("content-type") ?? "application/json", "PDPP-Version": reply.headers.get("PDPP-Version") ?? "0.1" });
    response.end(Buffer.from(await reply.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    queryBase: `http://127.0.0.1:${port}${new URL(behind.queryBase).pathname}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function idsAt(peer: { queryBase: string; ownerToken: string }, stream: string): Promise<readonly string[] | null> {
  const reply = await fetch(`${peer.queryBase}/streams/${stream}/records?limit=100`, {
    headers: { authorization: `Bearer ${peer.ownerToken}`, "PDPP-Version": "0.1" },
  });
  const body = (await reply.json().catch(() => undefined)) as { data?: { id?: unknown }[] } | undefined;
  const ids = (body?.data ?? []).flatMap(({ id }) => (typeof id === "string" ? [id] : []));
  return reply.status === 200 && ids.length > 0 ? ids : null;
}

interface Setup {
  /** The first server's family: faults apply to what its address answers. */
  readonly first?: (a: Peer, b: Peer) => ReturnType<typeof front> extends Promise<infer T> ? Promise<T> : never;
  readonly second?: (a: Peer, b: Peer) => ReturnType<typeof front> extends Promise<infer T> ? Promise<T> : never;
  readonly declared?: boolean;
  readonly offer?: boolean;
}

async function observe(id: (typeof IDS)[number], setup: Setup = {}) {
  const a = await startResourceStandIn();
  const b = await startResourceStandIn();
  const fronts: { close: () => Promise<void> }[] = [];
  try {
    const { openSeparatedResources: _open, ...family } = a;
    const atA = setup.first ? await setup.first(a, b) : undefined;
    const atB = setup.second ? await setup.second(a, b) : undefined;
    for (const made of [atA, atB]) {
      if (made) fronts.push(made);
    }
    const stream = b.fixture.cast.streams.primary;
    const other: OtherOwnerServer = {
      queryBase: atB?.queryBase ?? b.queryBase,
      ownerToken: b.ownerToken as string,
      stream,
      recordIds: () => idsAt({ queryBase: b.queryBase, ownerToken: b.ownerToken as string }, stream),
    };
    const resources = {
      ...family,
      queryBase: atA?.queryBase ?? a.queryBase,
      resourceTopology: "co-located",
      ...(setup.declared === false ? {} : { ownerSubjects: "single" as const }),
      ...(setup.offer === false ? {} : { openOtherOwnerServer: async () => other }),
    } as ResourcesFamily;
    const probe = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some((record) => record.id === id));
    assert.ok(probe);
    const outcomes = await runLegacyFamilyAssertions(probe, { families: { resources } });
    const result = outcomes.find(({ caseId }) => caseId === `${probe.caseId}@${id}` || caseId === probe.caseId);
    assert.ok(result);
    return { result, a, b };
  } finally {
    await Promise.all(fronts.map((made) => made.close()));
    await a.close();
    await b.close();
  }
}

for (const id of IDS) {
  test(`${id} on a co-located single-subject server passes when each owner's token is refused at the other server`, async () => {
    const { result } = await observe(id);
    assert.equal(result.outcome, "pass", JSON.stringify(result));
    const text = JSON.stringify(result);
    assert.match(text, /foreign owner's token is refused/u);
    assert.match(text, /cannot show a switched introspection subject/u);
  });

  test(`${id} fails when the first server serves its own records to the other owner's token`, async () => {
    const { result } = await observe(id, {
      first: (a, b) => front(a, (bearer) => (bearer === b.ownerToken ? { token: a.ownerToken as string } : undefined)),
    });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });

  test(`${id} fails when the other server serves its records to the first owner's token`, async () => {
    const { result } = await observe(id, {
      second: (a, b) => front(b, (bearer) => (bearer === a.ownerToken ? { token: b.ownerToken as string } : undefined)),
    });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });

  test(`${id} fails when a refusal of the other owner's token still carries data`, async () => {
    const { result } = await observe(id, {
      first: (a, b) =>
        front(a, (bearer) => (bearer === b.ownerToken ? { token: a.ownerToken as string, status: 403 } : undefined)),
    });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });

  test(`${id} stops without the second owner's server and is never passed by the variant`, async () => {
    const { result } = await observe(id, { offer: false });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  });

  test(`${id} keeps the separated stop for a target that does not declare one subject per server`, async () => {
    const { result } = await observe(id, { declared: false });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  });
}
