// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's and operator's endings of a grant, sent by the suite through the kit's routes.
// Protected risk: an ending the product refused or ignored read as done, the wrong actor's credential sent, an erasure
// sent as a plain ending, or an ending that no route supports answered by the suite instead of left as a missing input.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { ownerEndingsFromKit } from "../src/harness/seed/owner-ending-routes.ts";
import { OWNER_TOKEN, runFor } from "./fixtures/kit-stand-in.ts";

const OPERATOR_TOKEN = "operator-token";

async function product(status: number) {
  const seen: { method: string | undefined; url: string | undefined; authorization: string | undefined; body: string }[] = [];
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk) => {
      body += chunk;
    });
    incoming.on("end", () => {
      seen.push({ method: incoming.method, url: incoming.url, authorization: incoming.headers.authorization, body });
      const clientOffer = (incoming.url ?? "").startsWith("/client-offer") ||
        incoming.url === "/clients/client%20one/affected";
      const listing = clientOffer
        ? { grants: [{ grant_id: "grt_old", effect: "record" }, { grant_id: "grt_1", effect: "end" }] }
        : incoming.url === "/grants" ? { data: [{ id: "grt_1" }, { id: "grt_2" }] } : {};
      outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(listing));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = runFor(origin);
  const run: KitRun = {
    ...base,
    secrets: { ...base.secrets, OPERATOR_TOKEN },
    parameters: {
      ...base.parameters,
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a credential reference, filled from the run's secrets
      identities: { ...base.parameters.identities, operator: { credential: "${OPERATOR_TOKEN}", presentation: { kind: "bearer" } } },
      routes: {
        ...base.parameters.routes,
        ownerGrants: { method: "GET", url: "{as}/grants", as: "owner", returns: { grantIds: "$.data[*].id" } },
        grantEnd: { method: "POST", url: "{as}/grants/{grantId}/end", as: "owner" },
        grantErase: { method: "POST", url: "{as}/grants/{grantId}/erase", as: "owner" },
        securityEnd: { method: "POST", url: "{as}/security-endings", as: "operator", body: { grants: ["{grantId}"], reason: "{reason}" } },
      },
    },
  };
  return { run, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("owner and operator endings through the kit's routes", () => {
  it("ends a grant as the owner, erases as the owner, and ends for security as the operator, each with its own credential", async () => {
    const p = await product(200);
    try {
      const { programmatic, securityEnd } = ownerEndingsFromKit(p.run);
      assert.ok(programmatic && securityEnd);
      await programmatic.submit({ grantId: "grt_1" }, { grt_1: "keep" });
      await programmatic.submit({ grantId: "grt_2" }, { grt_2: "delete" });
      const security = await securityEnd("grt_1", "the client key leaked");
      assert.equal(security.status, 200);
      assert.deepEqual(
        p.seen.map(({ method, url, authorization }) => [method, url, authorization]),
        [
          ["POST", "/grants/grt_1/end", `Bearer ${OWNER_TOKEN}`],
          ["POST", "/grants/grt_2/erase", `Bearer ${OWNER_TOKEN}`],
          ["POST", "/security-endings", `Bearer ${OPERATOR_TOKEN}`],
        ]
      );
      assert.deepEqual(JSON.parse(p.seen[2]?.body ?? ""), { grants: ["grt_1"], reason: "the client key leaked" });
    } finally {
      await p.close();
    }
  });

  it("returns the product's answer as it came and claims nothing about what the ending did", async () => {
    const p = await product(200);
    try {
      const reply = await ownerEndingsFromKit(p.run).programmatic?.submit({ grantId: "grt_1" }, { grt_1: "keep" });
      // A product that answers 200 and ends nothing is read from Core by the case that uses this; no `complete` is made up here.
      assert.equal(reply?.status, 200);
      assert.deepEqual(reply?.json, {});
    } finally {
      await p.close();
    }
  });

  it("hands a refused ending back as the product's answer, so the case judges it", async () => {
    const p = await product(409);
    try {
      const reply = await ownerEndingsFromKit(p.run).programmatic?.submit({ grantId: "grt_1" }, { grt_1: "keep" });
      assert.equal(reply?.status, 409);
    } finally {
      await p.close();
    }
  });

  it("lists the owner's grants from the product's own list route", async () => {
    const p = await product(200);
    try {
      assert.deepEqual(await ownerEndingsFromKit(p.run).grantIds?.(), ["grt_1", "grt_2"]);
    } finally {
      await p.close();
    }
  });

  it("refuses to read a failed list as an empty one", async () => {
    const p = await product(500);
    try {
      await assert.rejects(Promise.resolve(ownerEndingsFromKit(p.run).grantIds?.()), (error: unknown) => error instanceof ProductAnswer);
    } finally {
      await p.close();
    }
  });

  it("builds no member for a route the kit does not declare, and stops an erasure that has no route", async () => {
    const p = await product(200);
    try {
      const without: KitRun = { ...p.run, parameters: { ...p.run.parameters, routes: { grantEnd: p.run.parameters.routes?.grantEnd as never } } };
      const members = ownerEndingsFromKit(without);
      assert.equal(members.securityEnd, undefined);
      assert.equal(members.grantIds, undefined);
      await assert.rejects(Promise.resolve(members.programmatic?.submit({ grantId: "grt_1" }, { grt_1: "delete" })), (error: unknown) => error instanceof CaseStop);
      assert.equal(p.seen.length, 0);
      assert.equal(ownerEndingsFromKit(runFor("http://127.0.0.1:1")).programmatic, undefined);
    } finally {
      await p.close();
    }
  });
});

describe("what the routes cannot carry is not made up", () => {
  it("stops an ending sent with no choice, instead of sending it as a keep", async () => {
    const p = await product(200);
    try {
      await assert.rejects(
        Promise.resolve(ownerEndingsFromKit(p.run).programmatic?.submit({ grantId: "grt_1" }, {})),
        (error: unknown) => error instanceof CaseStop
      );
      assert.equal(p.seen.length, 0);
    } finally {
      await p.close();
    }
  });

  it("sends an interactive ending with no choice as the case's own per-grant choices, so the product decides whether to refuse it", async () => {
    const p = await product(200);
    try {
      const routes = { ...p.run.parameters.routes, ownerOffer: { method: "GET", url: "{as}/offer/{grantId}", as: "owner" as const }, grantsEnd: { method: "POST", url: "{as}/grants/end", as: "owner" as const, body: { grant_ids: "{grantIds}", disposition: "{disposition?}", dispositions: "{dispositions?}" } } };
      const run: KitRun = { ...p.run, parameters: { ...p.run.parameters, routes } };
      const reply = await ownerEndingsFromKit(run).interactive?.submit({ grantId: "grt_1" }, {});
      assert.equal(reply?.status, 200);
      assert.deepEqual(JSON.parse(p.seen[0]?.body ?? "{}"), { grant_ids: ["grt_1"], dispositions: {} });
    } finally {
      await p.close();
    }
  });

  it("ends every grant of one client through the owner's client route, with the client's id", async () => {
    const p = await product(200);
    try {
      const routes = { ...p.run.parameters.routes, ownerClientEnd: { method: "POST", url: "{as}/clients/{client.id}/end", as: "owner" as const } };
      const run: KitRun = { ...p.run, parameters: { ...p.run.parameters, routes } };
      const reply = await ownerEndingsFromKit(run).programmatic?.submit({ clientId: "client one" }, {});
      assert.equal(reply?.status, 200);
      assert.deepEqual(p.seen.map(({ method, url, authorization }) => [method, url, authorization]), [["POST", "/clients/client%20one/end", `Bearer ${OWNER_TOKEN}`]]);
    } finally {
      await p.close();
    }
  });

  it("reviews and ends every grant of one client on the interactive surface, through the client's own review and end routes", async () => {
    const p = await product(200);
    try {
      const routes = {
        ...p.run.parameters.routes,
        ownerClientOffer: { method: "GET", url: "{as}/clients/{client.id}/affected", as: "owner" as const },
        ownerClientEnd: { method: "POST", url: "{as}/clients/{client.id}/end", as: "owner" as const },
      };
      const run: KitRun = { ...p.run, parameters: { ...p.run.parameters, routes } };
      const surface = ownerEndingsFromKit(run).interactive;
      assert.ok(surface?.review);
      assert.equal((await surface.review({ clientId: "client one" })).status, 200);
      assert.equal((await surface.submit({ clientId: "client one" }, {})).status, 200);
      assert.deepEqual(p.seen.map(({ method, url }) => [method, url]), [["GET", "/clients/client%20one/affected"], ["GET", "/clients/client%20one/affected"], ["POST", "/clients/client%20one/end"]], "the ending reads the client's review once more, to keep its earlier-ended grants");
    } finally {
      await p.close();
    }
  });

  it("stops a client-wide ending the kit has no route for", async () => {
    const p = await product(200);
    try {
      await assert.rejects(
        Promise.resolve(ownerEndingsFromKit(p.run).programmatic?.submit({ clientId: "client-one" }, {})),
        (error: unknown) => error instanceof CaseStop
      );
      assert.equal(p.seen.length, 0);
    } finally {
      await p.close();
    }
  });

  it("serves the grant list as the owner's erasure, security and unrequested views, and no other view", async () => {
    const p = await product(200);
    try {
      const { view } = ownerEndingsFromKit(p.run);
      assert.ok(view);
      for (const name of ["erasure", "security", "unrequested"] as const) {
        const reply = await view(name);
        assert.equal(reply.status, 200);
      }
      await assert.rejects(view("offer", "grt_1"), (error: unknown) => error instanceof CaseStop);
      assert.equal(p.seen.length, 3);
    } finally {
      await p.close();
    }
  });

  it("serves the offer for one grant and the decommission review from the owner's own routes, each as the owner", async () => {
    const p = await product(200);
    try {
      const routes = {
        ...p.run.parameters.routes,
        ownerOffer: { method: "GET" as const, url: "{as}/owner/affected?action=revoke&grant_id={grantId}", as: "owner" as const },
        ownerDecommission: { method: "GET" as const, url: "{as}/owner/decommission", as: "owner" as const },
      };
      const { view } = ownerEndingsFromKit({ ...p.run, parameters: { ...p.run.parameters, routes } });
      assert.ok(view);
      assert.equal((await view("offer", "grt 1")).status, 200);
      assert.equal((await view("decommission")).status, 200);
      assert.deepEqual(p.seen.map(({ method, url, authorization }) => [method, url, authorization]), [
        ["GET", "/owner/affected?action=revoke&grant_id=grt%201", `Bearer ${OWNER_TOKEN}`],
        ["GET", "/owner/decommission", `Bearer ${OWNER_TOKEN}`],
      ]);
      // An offer is the choice for one grant: with no grant named nothing is sent.
      await assert.rejects(view("offer"), (error: unknown) => error instanceof CaseStop);
      assert.equal(p.seen.length, 2);
    } finally {
      await p.close();
    }
  });

  it("stops the decommission review when the kit declares only the offer route (broken twin)", async () => {
    const p = await product(200);
    try {
      const routes = { ...p.run.parameters.routes, ownerOffer: { method: "GET" as const, url: "{as}/owner/affected?grant_id={grantId}", as: "owner" as const } };
      const { view } = ownerEndingsFromKit({ ...p.run, parameters: { ...p.run.parameters, routes: { ...routes, ownerGrants: undefined as never } } });
      assert.ok(view);
      await assert.rejects(view("decommission"), (error: unknown) => error instanceof CaseStop && /ownerDecommission/u.test(JSON.stringify(error.outcome)));
      await assert.rejects(view("erasure"), (error: unknown) => error instanceof CaseStop && /ownerGrants/u.test(JSON.stringify(error.outcome)));
      assert.equal(p.seen.length, 0);
    } finally {
      await p.close();
    }
  });
});

describe("an ending of a whole client", () => {
  it("keeps the client's earlier-ended grants, whose choice the owner's review asks for again, and sends the case's own choices as given", async () => {
    const p = await product(200);
    try {
      const routes = {
        ...p.run.parameters.routes,
        ownerClientEnd: { method: "POST" as const, url: "{as}/client-end", as: "owner" as const, body: { client_id: "{client.id}", dispositions: "{dispositions}" } },
        ownerClientOffer: { method: "GET" as const, url: "{as}/client-offer?client_id={client.id}", as: "owner" as const },
      };
      const { programmatic } = ownerEndingsFromKit({ ...p.run, parameters: { ...p.run.parameters, routes } });
      await programmatic?.submit({ clientId: "client-1" }, { grt_1: "delete" });
      const sent = p.seen.find(({ url }) => url === "/client-end");
      assert.deepEqual(JSON.parse(sent?.body ?? "{}").dispositions, { grt_old: "keep", grt_1: "delete" });
    } finally {
      await p.close();
    }
  });
});

describe("the owner's view decoders a kit declares", () => {
  it("are offered with their addresses on the product's own origin, and none when the kit declares none", async () => {
    const p = await product(200);
    try {
      const decoder = { url: "{as}/grants", grants: { path: "grants", facts: { grantId: "grant_id" } } };
      const run: KitRun = { ...p.run, parameters: { ...p.run.parameters, ownerLifecycleView: [decoder] } };
      assert.deepEqual(ownerEndingsFromKit(run).ownerLifecycleView?.map(({ url }) => url), [`${p.run.bases.as}/grants`]);
      assert.equal(ownerEndingsFromKit(p.run).ownerLifecycleView, undefined);
    } finally {
      await p.close();
    }
  });
});

import { narrowingFromKit } from "../src/harness/families/flip-owner-evidence.ts";

describe("the owner's narrowing review through the kit's routes", () => {
  it("reads keep/delete/preselected/readState from the offer row and finishes on grantsEnd; no offer route, no member", async () => {
    const seen: { url: string | undefined; body: string }[] = [];
    const server = createServer((incoming, outgoing) => {
      let body = "";
      incoming.on("data", (chunk) => { body += chunk; });
      incoming.on("end", () => {
        seen.push({ url: incoming.url, body });
        const offer = { grants: [{ grantId: "grt_1", selected: null, readState: "active",
          keep: { statements: ["Keep what was already received."] },
          delete: { statements: ["Ask the client to delete it."] } }] };
        outgoing.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(incoming.url?.includes("/offer") ? offer : {}));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const base = runFor(origin);
      const run: KitRun = { ...base, parameters: { ...base.parameters, routes: { ...base.parameters.routes,
        ownerOffer: { method: "GET", url: "{as}/grants/{grantId}/offer", as: "owner" },
        grantsEnd: { method: "POST", url: "{as}/grants/end", as: "owner", body: { grantId: "{grantId}", disposition: "{disposition}" } } } } };
      const narrowing = narrowingFromKit(run);
      assert.ok(narrowing);
      const review = await narrowing("grt_1");
      assert.equal(review?.keep, "Keep what was already received.");
      assert.equal(review?.delete, "Ask the client to delete it.");
      assert.equal(review?.preselected, null);
      assert.equal(review?.readState, "active");
      await review?.finish("keep");
      assert.deepEqual(JSON.parse(seen.at(-1)?.body ?? ""), { grantId: "grt_1", disposition: "keep" });
      assert.equal(await narrowing("grt_missing"), null);
      const routes = { ...run.parameters.routes, ownerNarrowOffer: { method: "GET", url: "{as}/grants/{grantId}/offer?for=narrowing", as: "owner" } } as const;
      const own = narrowingFromKit({ ...run, parameters: { ...run.parameters, routes } });
      assert.equal((await own?.("grt_1"))?.readState, "active");
      assert.ok(seen.at(-1)?.url?.endsWith("/grants/grt_1/offer?for=narrowing"));
      const without: KitRun = { ...run, parameters: { ...run.parameters, routes: { grantsEnd: run.parameters.routes?.grantsEnd as never } } };
      assert.equal(narrowingFromKit(without), undefined);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
