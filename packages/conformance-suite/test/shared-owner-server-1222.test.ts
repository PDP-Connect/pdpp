// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: owner isolation inside one server that holds several people's stores (8.4-4a, 8.4-4b, RS-12a). A product
// that serves an owner another person's record must fail, and a server that shows nothing of the second owner must not pass.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { SecondInstance } from "../src/harness/case-channel-client.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { SECOND_OWNER_RECORD, sharedOwnerServerOpener, sharesServerBetweenOwners } from "../src/harness/seed/other-owner-server.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const IDS = ["8.4-4a", "8.4-4b", "RS-12a"] as const;
const PRODUCT_PATH = "/product/pdpp/v1";
interface Fault {
  /** The second page of a list also holds the other owner's record. */
  readonly list?: boolean;
  /** A record is served to whoever names it. */
  readonly detail?: boolean;
  /** The second owner's list is empty. */
  readonly empty?: boolean;
  /** The refusal of the other owner's record carries it. */
  readonly refusalWithData?: boolean;
}

/** A server with two owners, one record each, whose lists come in pages of one record. */
async function twoOwners(fault: Fault = {}) {
  const row = (id: string, owner: string) => ({ object: "record", id, instance_id: `account-of-${owner}`, stream: "notes", data: { id }, emitted_at: "2026-03-01T00:00:00Z" });
  const rows = { first: [row("shared", "first"), row("other", "first")], second: [row(SECOND_OWNER_RECORD, "second")] };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://stand-in");
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json", "PDPP-Version": "0.1" });
      response.end(JSON.stringify(body));
    };
    const who = request.headers.authorization === "Bearer first" ? "first" : request.headers.authorization === "Bearer second" ? "second" : undefined;
    if (who === undefined) return send(401, { error: { type: "authentication_error", code: "invalid_token", message: "no", request_id: "r" } });
    const foreign = who === "first" ? rows.second : rows.first;
    const own = fault.empty && who === "second" ? [] : rows[who];
    const id = decodeURIComponent(url.pathname.split("/records/")[1] ?? "");
    if (id) {
      const found = own.find((candidate) => candidate.id === id) ?? (fault.detail ? foreign.find((candidate) => candidate.id === id) : undefined);
      if (found) return send(200, found);
      const error = { type: "not_found_error", code: "not_found", message: "no such record", request_id: "r" };
      return send(404, { error, ...(fault.refusalWithData && { data: foreign.find((candidate) => candidate.id === id)?.data }) });
    }
    const all = fault.list ? [...own, ...foreign] : own;
    const at = Number(url.searchParams.get("cursor") ?? "0");
    const more = at + 1 < all.length;
    return send(200, { object: "list", data: all.slice(at, at + 1), has_more: more, ...(more && { next_cursor: String(at + 1) }) });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function observe(id: (typeof IDS)[number], fault?: Fault, change: Partial<ResourcesFamily> = {}) {
  const standIn = await startResourceStandIn();
  const shared = await twoOwners(fault);
  let closed = 0;
  try {
    const { openSeparatedResources: _open, ...family } = standIn;
    const resources = {
      ...family,
      openSharedOwnerServer: async () => ({
        queryBase: `${shared.origin}${PRODUCT_PATH}`,
        stream: "notes",
        owners: [{ ownerToken: "first", recordId: "shared" }, { ownerToken: "second", recordId: SECOND_OWNER_RECORD }],
        close: async () => void (closed += 1),
      }),
      ...change,
    } as ResourcesFamily;
    const probe = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some((record) => record.id === id));
    assert.ok(probe);
    const outcomes = await runLegacyFamilyAssertions(probe, { families: { resources } });
    const result = outcomes.find(({ caseId }) => caseId === `${probe.caseId}@${id}` || caseId === probe.caseId);
    assert.ok(result);
    return { result, closed };
  } finally {
    await shared.close();
    await standIn.close();
  }
}

for (const id of IDS) {
  test(`${id} passes when each owner on one server reads only the own store`, async () => {
    const { result, closed } = await observe(id);
    assert.equal(result.outcome, "pass", JSON.stringify(result));
    assert.match(JSON.stringify(result), /It does not show one bearer whose introspected subject changes/u);
    assert.equal(closed, 1);
  });

  test(`${id} fails when a later page of an owner's list holds the other owner's record`, async () => {
    const { result, closed } = await observe(id, { list: true });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
    assert.equal(closed, 1);
  });

  test(`${id} is not decided when the second owner's own record cannot be located`, async () => {
    const { result, closed } = await observe(id, { empty: true });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
    assert.equal(closed, 1);
  });

  test(`${id} is not decided without a server that holds two owners`, async () => {
    const { result } = await observe(id, {}, { openSharedOwnerServer: async () => null });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  });

  test(`${id} keeps the stop for a product that states a separated server and offers none`, async () => {
    const { result } = await observe(id, {}, { resourceTopology: "separated" });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  });
}

test("8.4-4b fails when a record is served to an owner who names another owner's", async () => {
  const { result } = await observe("8.4-4b", { detail: true });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("8.4-4b fails when the refusal carries the other owner's record", async () => {
  const { result } = await observe("8.4-4b", { refusalWithData: true });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

const SOURCE = "https://fixture.invalid/source";
const parameters = {
  launcher: { envNames: ["OWNER_TOKEN", "SECOND_OWNER_TOKEN", "SECOND_ACCOUNT"] },
  configurations: { builds: ["secondOwner"] },
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a launcher value as ${NAME}.
  connectionAliases: { [SOURCE]: { first: "a", second: "b", secondOwner: "${SECOND_ACCOUNT}" } },
  identities: {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a launcher value as ${NAME}.
    owner: { credential: "${OWNER_TOKEN}", presentation: { kind: "bearer" } },
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a launcher value as ${NAME}.
    secondOwner: { credential: "${SECOND_OWNER_TOKEN}", presentation: { kind: "bearer" } },
  },
  routes: { ingest: { method: "POST", url: "{rs}/write/{stream}/{instance}", as: "owner", body: { $lines: "records", as: "record", body: { key: "{record.key}", data: "{record.data}" } } } },
};

test("the opener starts a server with two owners and writes one record as the second", async () => {
  const written: { url: string | undefined; bearer: string | undefined; body: string }[] = [];
  let status = 200;
  const product = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    written.push({ url: request.url, bearer: request.headers.authorization, body });
    response.writeHead(status, { "content-type": "application/json" });
    response.end("{}");
  });
  await new Promise<void>((resolve) => product.listen(0, "127.0.0.1", resolve));
  const rs = `http://127.0.0.1:${(product.address() as AddressInfo).port}`;
  const asked: unknown[] = [];
  let stops = 0;
  const run = { bases: { rs: "http://127.0.0.1:1" }, secrets: {}, parameters } as unknown as KitRun;
  const open = sharedOwnerServerOpener({
    channel: {
      abilities: async () => ({ secondInstance: true }),
      secondInstance: async (options) => {
        asked.push(options);
        return {
          values: { rs, as: rs, OWNER_TOKEN: "first", SECOND_OWNER_TOKEN: "second", SECOND_ACCOUNT: "account-2" },
          stop: async () => {
            stops += 1;
            return { clean: true };
          },
        } as unknown as SecondInstance;
      },
    },
    queryBase: `http://127.0.0.1:1${PRODUCT_PATH}`,
    run,
    seed: async (server) => ({ ownerToken: server.secrets.OWNER_TOKEN as string, record: { id: "shared", data: { id: "shared", title: "t" } }, source: SOURCE, stream: "notes" }),
  });
  try {
    const server = await open();
    assert.deepEqual(asked, [{ configuration: { secondOwner: true } }]);
    assert.equal(server?.queryBase, `${rs}${PRODUCT_PATH}`);
    assert.deepEqual(server?.owners, [{ ownerToken: "first", recordId: "shared" }, { ownerToken: "second", recordId: SECOND_OWNER_RECORD }]);
    assert.equal(written[0]?.url, "/write/notes/account-2");
    assert.equal(written[0]?.bearer, "Bearer second");
    assert.deepEqual(JSON.parse(written[0]?.body ?? ""), { key: SECOND_OWNER_RECORD, data: { id: SECOND_OWNER_RECORD, title: "t" } });
    assert.equal(stops, 0);
    await server?.close?.();
    assert.equal(stops, 1);
    // A refused write is not a server with two stores: it is stopped, and the case ends without a verdict.
    status = 403;
    await assert.rejects(open());
    assert.equal(stops, 2);
  } finally {
    await new Promise<void>((resolve) => product.close(() => resolve()));
  }
});

test("only a kit whose launcher can add a second owner to one server gets the measurement", () => {
  const kit = parameters as unknown as KitRun["parameters"];
  assert.equal(sharesServerBetweenOwners(kit), true);
  assert.equal(sharesServerBetweenOwners({ ...kit, ownerSubjects: "single" }), false);
  assert.equal(sharesServerBetweenOwners({ ...kit, configurations: { builds: ["durable"] } }), false);
  const { secondOwner: _none, ...identities } = kit.identities ?? {};
  assert.equal(sharesServerBetweenOwners({ ...kit, identities }), false);
});
