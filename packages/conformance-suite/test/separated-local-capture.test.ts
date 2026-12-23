// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The four separated-named duties that need the token's resolved context (AS-9 client, 8.15-10, 7.4-6) run on a co-located
// target from the product's own answer to a token question (the facet's `introspect`), judged against the token response
// the client received. Each case here fails without that route (it stopped `not-run` on `local-equivalent-capture`).

import assert from "node:assert/strict";
import { soleHandle } from "../src/targets/http-target.ts";
import { createServer } from "node:http";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ResourceGrant, ResourcesFamily } from "../src/harness/families/resources.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const MANIFEST = {
  kind: "role-manifest",
  source: "synthetic AS/RS role inventory",
  observedState: "co-located",
  sha256: "7".repeat(64),
} as const;
const OWNER = "internal-subject-0001";
const STORED = "stored-instance-0001";
const HANDLE = "pairwise-handle-0001";
const SOURCE = "https://fixture.invalid/items";
const PRODUCT_SOURCE = "https://product.invalid/connectors/items";
const TYPE = "https://pdpp.dev/data-access";

const issuedGrant = {
  version: "0.1.0",
  grant_id: "g1",
  issued_at: "2026-01-01T00:00:00Z",
  subject: { id: "pairwise-a" },
  client: { client_id: "fixture-client" },
  purpose_code: "https://pdpp.dev/purpose/personalization",
  source: { id: SOURCE, kind: "connector" },
  source_declaration: { version: "opaque-v3" },
  access_mode: "continuous",
  streams: [{ name: "items", fields: ["id", "title"], required_fields: ["id"], instance_ids: [HANDLE] }],
};

interface Options {
  readonly exp?: (nowSeconds: number) => unknown;
  readonly expiresIn?: number | undefined;
  readonly subject?: string;
  /** The stored instance the product's answer names, when it is not the approved one. */
  readonly answeredInstance?: string;
  /** The kit's own name for the first instance, carried as `firstInstanceAlias`. */
  readonly instanceAlias?: string;
  readonly list?: unknown;
  readonly withoutIntrospect?: true;
  /** The product's own name for the suite's source: the grant names it, the fixture carries it as `productSourceId`. */
  readonly productSource?: { readonly fixture: boolean };
  readonly owners?: readonly (readonly [string, unknown])[];
}

async function family(options: Options, queryBase = "http://127.0.0.1:1"): Promise<ResourcesFamily> {
  const own = options.productSource ? { ...issuedGrant, source: { id: PRODUCT_SOURCE, kind: "connector" } } : issuedGrant;
  const details = [{ type: TYPE, grant: own }];
  const expiresIn = "expiresIn" in options ? options.expiresIn : 3600;
  const grant: ResourceGrant = {
    grantId: "g1",
    token: "tok",
    handles: { [STORED]: HANDLE },
    issuedGrant: own,
    issuanceCapture: {
      status: 200,
      json: { access_token: "tok", grant_id: "g1", ...(expiresIn === undefined ? {} : { expires_in: expiresIn }), authorization_details: details },
    } as never,
  };
  const exp = options.exp ?? ((now: number) => Math.floor(now) + 3600);
  return {
    queryBase,
    fixture: {
      cast: { streams: { primary: "items" }, instances: { first: STORED } },
      streams: [{ name: "items", requiredFields: ["id"], fields: ["id", "title"], instanceIds: [STORED] }],
      sourceId: SOURCE,
      internalSubjectId: OWNER,
      ...(options.instanceAlias && { firstInstanceAlias: options.instanceAlias }),
      ...(options.productSource?.fixture && { productSourceId: PRODUCT_SOURCE }),
    },
    grant: async () => grant,
    introspection: {
      localEquivalent: true,
      advance: () => undefined,
      answer: () => undefined,
      calls: () => [],
      ...(options.owners && {
        ownerContexts: async () => options.owners?.map(([source, binding]) => ({ source, status: 200, body: ownerBody(source, binding) })) ?? [],
      }),
      ...(options.withoutIntrospect
        ? {}
        : {
            introspect: async () => ({
              status: 200,
              body: {
                active: true,
                pdpp_token_kind: "client",
                grant_id: "g1",
                client_id: "fixture-client",
                subject_id: options.subject ?? OWNER,
                exp: exp(Date.now() / 1000),
                authorization_details: details,
                pdpp_instance_bindings: [{ source_id: own.source.id, stream: "items", instance_id: HANDLE, rs_instance: options.answeredInstance ?? STORED }],
              },
            }),
          }),
    },
  } as unknown as ResourcesFamily;
}

const ownerBody = (source: string, binding: unknown) => ({
  active: true,
  pdpp_token_kind: "owner",
  subject_id: OWNER,
  pdpp_instance_bindings: [{ source_id: source, instance_id: binding, rs_instance: `${String(binding)}-stored` }],
});

function colocated(resources: ResourcesFamily): TargetAdapter {
  const target = new SelfTestAdapter();
  return Object.create(target, {
    families: { value: { resources } },
    applicability: { value: { topology: { state: "co-located", evidence: [MANIFEST] } } },
  });
}

async function verdict(caseSlug: string, resources: ResourcesFamily) {
  const found = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) => caseId.endsWith(`/${caseSlug}`));
  assert.ok(found, caseSlug);
  const result = await runCase(found, makeContext(colocated(resources), []));
  return { name: legacyOutcomeName(result.outcome), detail: legacyDetail(result) };
}

const AS9 = "separated-core-client-context-carries-approved-bindings";
const EXPIRY = "positive-client-context-includes-known-expiry";
const OWNER_CASE = "separated-owner-context-is-grantless-and-unique";
const SUBJECT = "separated-client-records-omit-internal-subject";

test("8.15-10: a co-located product's answer reporting the token's expiry as an integer passes; a missing or wrong exp fails", async () => {
  assert.equal((await verdict(EXPIRY, await family({}))).name, "pass");
  assert.equal((await verdict(EXPIRY, await family({ exp: () => undefined }))).name, "fail");
  assert.equal((await verdict(EXPIRY, await family({ exp: (now) => now + 60 }))).name, "fail");
  assert.equal((await verdict(EXPIRY, await family({ exp: (now) => Math.floor(now) + 3600.5 }))).name, "fail");
});

test("8.15-10: a token response with no expires_in names no expiry to compare, so it decides nothing; no introspect question stops with the control", async () => {
  assert.equal((await verdict(EXPIRY, await family({ expiresIn: undefined }))).name, "not-verified");
  const stopped = await verdict(EXPIRY, await family({ withoutIntrospect: true }));
  assert.equal(stopped.name, "not-verified");
  assert.match(stopped.detail, /introspect/u);
});

test("AS-9: the product's own context for a client token agrees with its issued grant", async () => {
  assert.equal((await verdict(AS9, await family({}))).name, "pass");
  const wrong = await verdict(AS9, await family({ subject: "pairwise-a" }));
  assert.equal(wrong.name, "fail", wrong.detail);
  // The failure names the member that differs, never the stored handle itself.
  const other = await verdict(AS9, await family({ answeredInstance: "stored-instance-0002" }));
  assert.equal(other.name, "fail", other.detail);
  assert.match(other.detail, /\(different rs_instance\)/u);
  assert.doesNotMatch(other.detail, /stored-instance/u);
});

test("AS-9: a product that binds the account by the name it is written under passes when the kit gives that name", async () => {
  assert.equal((await verdict(AS9, await family({ answeredInstance: "written-instance-1", instanceAlias: "written-instance-1" }))).name, "pass");
  assert.equal((await verdict(AS9, await family({ instanceAlias: "written-instance-1" }))).name, "pass");
  const other = await verdict(AS9, await family({ answeredInstance: "written-instance-2", instanceAlias: "written-instance-1" }));
  assert.match(other.detail, /\(different rs_instance\)/u);
});

test("AS-9: a product that names the source by its own id passes when the kit's alias is carried, and fails without it", async () => {
  assert.equal((await verdict(AS9, await family({ productSource: { fixture: true } }))).name, "pass");
  const without = await verdict(AS9, await family({ productSource: { fixture: false } }));
  assert.equal(without.name, "fail");
  assert.match(without.detail, /another source/u);
});

test("7.4-6: a client's list that omits the internal subject passes; one that carries it fails", async (t) => {
  for (const [list, expected] of [
    [{ object: "list", data: [{ id: "r1" }], has_more: false }, "pass"],
    [{ object: "list", data: [{ id: "r1", owner: OWNER }], has_more: false }, "fail"],
  ] as const) {
    const server = createServer((_request, response) => {
      response.setHeader("content-type", "application/json");
      response.setHeader("PDPP-Version", "0.1");
      response.end(JSON.stringify(list));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const { port } = server.address() as { port: number };
    const result = await verdict(SUBJECT, await family({}, `http://127.0.0.1:${port}`));
    assert.equal(result.name, expected, result.detail);
  }
});

test("7.4-6: the list is read under the query base's own path, not the origin", async (t) => {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(request.url ?? "");
    response.setHeader("content-type", "application/json");
    response.setHeader("PDPP-Version", "0.1");
    response.statusCode = request.url?.startsWith("/v1/streams/items/records") ? 200 : 404;
    response.end(JSON.stringify({ object: "list", data: [{ id: "r1" }], has_more: false }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address() as { port: number };
  const result = await verdict(SUBJECT, await family({}, `http://127.0.0.1:${port}/v1`));
  assert.equal(result.name, "pass", `${result.detail} ${seen.join(",")}`);
});

test("AS-9 owner: owner tokens of two sources with distinct handles pass; one source, or a handle shared across sources, does not", async () => {
  const distinct = await verdict(OWNER_CASE, await family({ owners: [["src-a", "h1"], ["src-b", "h2"]] }));
  assert.equal(distinct.name, "pass", distinct.detail);
  const shared = await verdict(OWNER_CASE, await family({ owners: [["src-a", "h1"], ["src-b", "h1"]] }));
  assert.equal(shared.name, "fail", shared.detail);
  const single = await verdict(OWNER_CASE, await family({ owners: [["src-a", "h1"]] }));
  assert.equal(single.name, "not-verified", single.detail);
  const none = await verdict(OWNER_CASE, await family({}));
  assert.equal(none.name, "not-verified", none.detail);
  assert.match(none.detail, /ownerTokenMint/u);
});

test("a grant's one handle for a stream is read from the grant; several or none give nothing", () => {
  const grant = (ids: readonly string[]) => ({ streams: [{ name: "items", instance_ids: ids }] });
  assert.equal(soleHandle(grant(["h1"]), "items"), "h1");
  assert.equal(soleHandle(grant(["h1", "h2"]), "items"), undefined);
  assert.equal(soleHandle(grant(["h1"]), "other"), undefined);
  assert.equal(soleHandle({}, "items"), undefined);
});
