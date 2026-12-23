// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner ending built from the kit's routes. Its acknowledgement means "the product accepted the ending the suite
// sent": an ending of no grant sends nothing, so it is the suite's error, never an acknowledgement.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { lifecycleMembersFromRoutes } from "../src/harness/families/flip-life-members.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const run = runFor("http://127.0.0.1:1");
const members = lifecycleMembersFromRoutes({
  issueGrant: async () => null,
  run: { ...run, parameters: { ...run.parameters, routes: { ...run.parameters.routes, grantEnd: { method: "POST", url: "{as}/grants/{grantId}/end", as: "owner" } } } },
});

describe("the owner ending from the kit's routes", () => {
  it("is the suite's error, not an acknowledgement, when asked to end no grant (no input)", async () => {
    await assert.rejects(Promise.resolve(members.ownerEnd?.([], {})), (error: unknown) => error instanceof CaseStop && error.outcome.outcome === "error");
  });

  it("stops before sending when a grant has no keep or delete choice (broken twin)", async () => {
    await assert.rejects(Promise.resolve(members.ownerEnd?.(["grt_1"], {})), (error: unknown) => error instanceof CaseStop && error.outcome.outcome === "not-run");
  });

  it("sends an ending with no choice as it is when the kit's route carries choices, and reports the product's refusal", async () => {
    const bodies: string[] = [];
    const server = createServer((incoming, outgoing) => {
      let body = "";
      incoming.on("data", (chunk) => {
        body += chunk;
      });
      incoming.on("end", () => {
        bodies.push(body);
        outgoing.writeHead(400, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const base = runFor(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      const routes = { ...base.parameters.routes, grantEnd: { method: "POST" as const, url: "{as}/grants/{grantId}/end", as: "owner" as const }, grantsEnd: { method: "POST" as const, url: "{as}/grants/end", as: "owner" as const, body: { grant_ids: "{grantIds}", dispositions: "{dispositions?}" } } };
      const each = lifecycleMembersFromRoutes({ issueGrant: async () => null, run: { ...base, parameters: { ...base.parameters, routes } } });
      const ended = await each.ownerEnd?.(["grt_1", "grt_2"], { grt_1: "keep" });
      assert.equal(ended?.acknowledged, false);
      assert.equal(ended?.status, 400);
      assert.deepEqual(JSON.parse(bodies[0] ?? "{}").dispositions, { grt_1: "keep" });
    } finally {
      server.close();
    }
  });
});
