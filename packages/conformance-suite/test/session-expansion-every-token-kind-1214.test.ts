// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 8.12-27 refuses expand[] "for every token kind". The case used to ask only the client's first session;
// a store that refused there but honored expand[] under an issued resume token, or for the owner, passed.
// A relay between the case and the clean stand-in drops expand parameters for one kind of request, as such a store would.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const sessionCase = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-21b/"));

type Honored = "nothing" | "owner" | "resume";

async function outcomeWhenHonored(honored: Honored, withOwner = true): Promise<string | undefined> {
  assert.ok(sessionCase);
  const peer = await startResourceStandIn();
  const relay = createServer((incoming, outgoing) => {
    void (async () => {
      const url = new URL(incoming.url ?? "/", peer.queryBase);
      const bearer = String(incoming.headers.authorization ?? "");
      const since = url.searchParams.get("changes_since");
      const asksExpansion = [...url.searchParams.keys()].some((name) => name.startsWith("expand"));
      const ownerRead = bearer === `Bearer ${peer.ownerToken}`;
      const resumeRead = since !== null && since !== "beginning";
      if (asksExpansion && ((honored === "owner" && ownerRead) || (honored === "resume" && resumeRead))) {
        for (const name of [...url.searchParams.keys()].filter((key) => key.startsWith("expand"))) {
          url.searchParams.delete(name);
        }
      }
      const forwarded = await fetch(new URL(`${url.pathname}${url.search}`, peer.queryBase), {
        headers: { authorization: bearer, accept: String(incoming.headers.accept ?? "*/*") },
      });
      outgoing.writeHead(forwarded.status, Object.fromEntries(forwarded.headers));
      outgoing.end(Buffer.from(await forwarded.arrayBuffer()));
    })();
  });
  await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve));
  try {
    const base = new URL(peer.queryBase);
    const queryBase = `http://127.0.0.1:${(relay.address() as AddressInfo).port}${base.pathname === "/" ? "" : base.pathname}`;
    const through = Object.create(peer, {
      queryBase: { value: queryBase },
      ownerToken: { value: withOwner ? peer.ownerToken : undefined },
    }) as ResourcesFamily;
    const results = await runFamilyAssertions(sessionCase, { families: { resources: through } });
    return results.find(({ caseId }) => caseId.endsWith("@8.12-27"))?.outcome;
  } finally {
    relay.close();
    await peer.close();
  }
}

test("a store that refuses expand[] everywhere passes 8.12-27", async () => {
  assert.equal(await outcomeWhenHonored("nothing"), "pass");
});

test("a store that honors expand[] for the owner fails 8.12-27", async () => {
  assert.equal(await outcomeWhenHonored("owner"), "fail");
});

test("a store that honors expand[] under an issued resume token fails 8.12-27", async () => {
  assert.equal(await outcomeWhenHonored("resume"), "fail");
});

test("a run with no owner token does not pass 8.12-27 on the client arm alone", async () => {
  assert.notEqual(await outcomeWhenHonored("nothing", false), "pass");
});
