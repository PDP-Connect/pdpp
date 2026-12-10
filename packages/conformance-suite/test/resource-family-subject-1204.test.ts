// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The internal subject identifier is searched in every response of a record read, at any depth.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";

const RECORD_READ = /\/records\/[^/]+$/u;

// ---- subject_id

const SUBJECT_CASE = RESOURCE_CASES.find(({ caseId }) =>
  caseId.endsWith("/internal-subject-id-absent-from-record-reads-and-refusals")
);

test("a subject_id nested below the record or the error is a disclosure", async () => {
  assert.ok(SUBJECT_CASE);
  for (const nest of [
    (body: Record<string, unknown>) => ({
      ...body,
      data: { ...(body.data as object), meta: { subject_id: "subject-of-the-owner" } },
    }),
    (body: Record<string, unknown>) => ({ ...body, links: [{ subject_id: "subject-of-the-owner" }] }),
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: one front at a time
    await behind(
      {
        edit: (exchange, answer) =>
          RECORD_READ.test(exchange.url.pathname) && answer.status === 200
            ? json(answer, nest(parsed(answer)))
            : answer,
      },
      async (family) => {
        const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
        assert.equal(result.outcome, "fail", JSON.stringify(result));
      }
    );
  }
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 404
          ? json(answer, {
              error: { ...(parsed(answer).error as object), details: { subject_id: "subject-of-the-owner" } },
            })
          : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("a subject_id in the first 400 refusal of a bare read is judged, not only the retried read", async () => {
  assert.ok(SUBJECT_CASE);
  await behind(
    {
      answer: (exchange) =>
        RECORD_READ.test(exchange.url.pathname) && !exchange.url.searchParams.has("instance_id")
          ? {
              status: 400,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                error: {
                  type: "invalid_request_error",
                  code: "invalid_request",
                  message: "x",
                  subject_id: "subject-of-the-owner",
                },
              }),
            }
          : undefined,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("a nested alias that copies the internal subject fails the privacy record", async () => {
  assert.ok(SUBJECT_CASE);
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 200
          ? json(answer, { ...parsed(answer), meta: { alias: "subject-of-the-owner" } })
          : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("a distinct subject_id value does not establish an internal identifier disclosure", async () => {
  assert.ok(SUBJECT_CASE);
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 200
          ? json(answer, { ...parsed(answer), meta: { subject_id: "a-distinct-public-id" } })
          : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  );
});

test("a privacy refusal does not decide whether a single record uses the correct error status", async () => {
  assert.ok(SUBJECT_CASE);
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 404 ? { ...answer, status: 403 } : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  );
});

test("the internal subject identifier in a different letter case is still a disclosure", async () => {
  assert.ok(SUBJECT_CASE);
  const edits: Array<(body: Record<string, unknown>) => unknown> = [
    (body) => ({ ...body, meta: { alias: "SUBJECT-of-the-OWNER" } }),
    (body) => ({ ...body, meta: { "Subject-Of-The-Owner": 1 } }),
  ];
  for (const edit of edits) {
    // biome-ignore lint/performance/noAwaitInLoops: one front at a time
    await behind(
      {
        edit: (exchange, answer) =>
          RECORD_READ.test(exchange.url.pathname) && answer.status === 200
            ? json(answer, edit(parsed(answer)))
            : answer,
      },
      async (family) => {
        const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
        assert.equal(result.outcome, "fail", JSON.stringify(result));
      }
    );
  }
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 200
          ? { ...answer, headers: { ...answer.headers, "x-trace": "Subject-Of-The-Owner" } }
          : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

// ---- positive control: the product shows the resource server holds the identifier

const NO_WITNESS = /product-shows-rs-holds-subject-identifier/u;

const PRIVACY_CASES = RESOURCE_CASES.filter(
  ({ caseId }) =>
    caseId.endsWith("/internal-subject-id-absent-from-record-reads-and-refusals") ||
    caseId.endsWith("/subject-id-never-reaches-a-client")
);

/** The same family with no owner bearer and its captured answers' context rewritten (or dropped), so only that can witness. */
function witnessing(
  family: ResourcesFamily,
  rewrite: { readonly subject?: string; readonly grantId?: string } | undefined
): ResourcesFamily {
  const { ownerToken: _owner, introspection, ...rest } = family;
  assert.ok(introspection);
  return {
    ...rest,
    introspection: {
      ...introspection,
      calls: () =>
        introspection.calls().map((call) => {
          const { context, ...shape } = call;
          return context === undefined || rewrite === undefined
            ? shape
            : { ...shape, context: { ...context, ...rewrite } };
        }),
    },
  };
}

test("the privacy cases pass only after the RS is shown to hold the identifier", async () => {
  assert.equal(PRIVACY_CASES.length, 2);
  await behind({}, async (family) => {
    for (const found of PRIVACY_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
      const clean = await runFamilyCase(found, { families: { resources: family } });
      assert.equal(clean.outcome, "pass", `${found.caseId}: ${JSON.stringify(clean)}`);
      for (const rewrite of [undefined, { subject: "someone-else" }, { grantId: "another-grant" }]) {
        // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
        const result = await runFamilyCase(found, { families: { resources: witnessing(family, rewrite) } });
        const label = `${found.caseId} ${JSON.stringify(rewrite)}`;
        assert.equal(result.outcome, "not-run", `${label}: ${JSON.stringify(result)}`);
        assert.match(JSON.stringify(result), NO_WITNESS);
      }
    }
  });
});

test("a target that does not capture introspection calls still reaches the named positive-control need", async () => {
  await behind({}, async (family) => {
    const { ownerToken: _owner, introspection, ...rest } = family;
    assert.ok(introspection);
    const uncaptured: ResourcesFamily = {
      ...rest,
      introspection: {
        ...introspection,
        calls: () => {
          throw stop.control("resources.introspection.calls", "The target does not capture introspection calls.");
        },
      },
    };
    for (const found of PRIVACY_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
      const result = await runFamilyCase(found, { families: { resources: uncaptured } });
      assert.equal(result.outcome, "not-run", `${found.caseId}: ${JSON.stringify(result)}`);
      assert.match(JSON.stringify(result), NO_WITNESS);
    }
  });
});

test("a disclosure fails without the positive control", async () => {
  assert.ok(SUBJECT_CASE);
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 200
          ? json(answer, { ...parsed(answer), meta: { subject_id: "subject-of-the-owner" } })
          : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: witnessing(family, undefined) } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("the resource server's own captured introspection of the bearer is enough without an owner bearer", async () => {
  await behind({}, async (family) => {
    for (const found of PRIVACY_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
      const result = await runFamilyCase(found, { families: { resources: witnessing(family, {}) } });
      assert.equal(result.outcome, "pass", `${found.caseId}: ${JSON.stringify(result)}`);
    }
  });
});

/** What the configured issuer answers to an introspection of the client bearer made with the owner bearer. */
type IssuerAnswer = "names-subject" | "names-someone-else" | "unavailable";

/** A loopback authorization server: RFC 8414 metadata and an RFC 7662 endpoint that requires the owner bearer. */
async function configuredIssuer(state: { answer: IssuerAnswer; owner: string; subject: string }) {
  const server = createServer(async (incoming, outgoing) => {
    const send = (status: number, body: unknown) =>
      outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const { port } = server.address() as AddressInfo;
    const issuer = `http://127.0.0.1:${port}`;
    if (incoming.url === "/.well-known/oauth-authorization-server") {
      return send(200, { issuer, introspection_endpoint: `${issuer}/introspect` });
    }
    let raw = "";
    for await (const chunk of incoming) {
      raw += String(chunk);
    }
    if (incoming.headers.authorization !== `Bearer ${state.owner}` || !new URLSearchParams(raw).get("token")) {
      return send(401, { error: "invalid_client" });
    }
    if (state.answer === "unavailable") {
      return send(503, { error: "temporarily_unavailable" });
    }
    const subject = state.answer === "names-subject" ? state.subject : "someone-else";
    return send(200, { active: true, subject_id: subject });
  });
  const { port } = await listenLoopback(server);
  return { issuer: `http://127.0.0.1:${port}`, close: () => closeLoopback(server) };
}

test("the configured issuer's introspection of the bearer is a witness only when it names the identifier", async () => {
  const state = { answer: "names-subject" as IssuerAnswer, owner: "", subject: "" };
  const configured = await configuredIssuer(state);
  try {
    const metadata = {
      answer: ({ url }: { readonly url: URL }) =>
        url.pathname.startsWith("/.well-known/oauth-protected-resource")
          ? {
              status: 200,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ resource: url.origin, authorization_servers: [configured.issuer] }),
            }
          : undefined,
    };
    await behind(metadata, async (family) => {
      assert.ok(family.ownerToken && family.fixture.internalSubjectId && family.introspection);
      state.owner = family.ownerToken;
      state.subject = family.fixture.internalSubjectId;
      const uncaptured = { ...family.introspection, calls: () => [] };
      const routed = (inventory: readonly string[]): ResourcesFamily => ({
        ...family,
        introspection: uncaptured,
        authorizationServerInventory: inventory,
      });
      const expectations: readonly [IssuerAnswer, readonly string[], string][] = [
        ["names-subject", [configured.issuer], "pass"],
        ["names-someone-else", [configured.issuer], "not-run"],
        ["unavailable", [configured.issuer], "inconclusive"],
        ["names-subject", ["http://127.0.0.1:1/another-issuer"], "not-run"],
      ];
      for (const found of PRIVACY_CASES) {
        for (const [answer, inventory, outcome] of expectations) {
          state.answer = answer;
          // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
          const result = await runFamilyCase(found, { families: { resources: routed(inventory) } });
          assert.equal(result.outcome, outcome, `${found.caseId} ${answer} ${inventory}: ${JSON.stringify(result)}`);
        }
      }
    });
  } finally {
    await configured.close();
  }
});
