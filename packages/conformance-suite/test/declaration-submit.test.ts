// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A candidate source declaration offered to a product on the kit's own declaration route, and the product's answer,
// handed to the declaration validity cases as it was given.
//
// Protected risk: a wrong product credited by a declaration it never received. A cursor field or version the template
// drops, so the product accepts a document the case did not build; an acceptance called decoded when the product's reply
// names another version; a refusal whose error code is not the product's.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { SourceDeclarationSubmission } from "../src/harness/adapter.ts";
import { CaseStop } from "../src/harness/case-stop.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";
import { declarationDocumentMember, declarationSubmitMember } from "../src/harness/seed/declaration-submit.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";

const OPERATOR_TOKEN = "operator-token";
const VALID: SourceDeclarationSubmission = {
  declarationVersion: "7",
  source: { kind: "connector", id: "https://fixture.invalid/candidate" },
  streams: [{ name: "notes", fields: ["id", "updated_at"], cursorField: "updated_at" }],
};
const UNDECLARED_CURSOR: SourceDeclarationSubmission = { ...VALID, streams: [{ name: "notes", fields: ["id"], cursorField: "updated_at" }] };

interface Faults {
  /** The product admits a declaration whose cursor field its schema does not declare. */
  admitsAnything?: boolean;
  /** The product's acceptance names a version other than the one submitted. */
  namesOtherVersion?: boolean;
}

async function product(faults: Faults = {}) {
  const seen = { documents: [] as Record<string, unknown>[] };
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (request.headers.authorization !== `Bearer ${OPERATOR_TOKEN}`) return send(401, {});
      const document = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { source: { version?: string }; streams: { properties: Record<string, unknown>; cursorField?: string }[] };
      seen.documents.push(document);
      const bad = document.streams.some((stream) => stream.cursorField !== undefined && !(stream.cursorField in stream.properties));
      if (bad && !faults.admitsAnything) return send(400, { error: "invalid_declaration" });
      return send(200, { admitted: { version: faults.namesOtherVersion ? "other" : document.source.version } });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    seen,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const WHOLE: RouteTemplate = { method: "POST", url: "{as}/admin/manifests", as: "operator", body: "{declaration}", returns: { declarationVersion: "$.admitted.version" } };
const BY_DESCRIPTOR: RouteTemplate = {
  method: "POST",
  url: "{as}/admin/manifests",
  as: "operator",
  body: { source: { id: "{source}" }, streams: { $each: "streams", as: "stream", body: { name: "{stream.name}", properties: "{stream.properties}" } } },
};

/** Writes the streams by descriptor and the version in its own member, as a kit whose product wants its own document form does. */
const WITH_VERSION: RouteTemplate = {
  method: "POST",
  url: "{as}/admin/manifests",
  as: "operator",
  body: {
    source: { id: "{source}", version: "{declaration.source.version}" },
    streams: { $each: "streams", as: "stream", body: { name: "{stream.name}", semantics: "{stream.semantics}", properties: "{stream.properties}", cursorField: "{stream.cursorField?}", primaryKey: "{stream.primaryKey}" } },
  },
  returns: { declarationVersion: "$.admitted.version" },
};

/** Writes the presets in their own member, as a kit whose product reads `selection_presets` does. */
const WITH_PRESETS: RouteTemplate = {
  ...WITH_VERSION,
  body: { ...(WITH_VERSION.body as Record<string, unknown>), selection_presets: "{declaration.presets?}" },
};

function runFor(origin: string, route: RouteTemplate | null = WHOLE): KitRun {
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { operator: { credential: "${OPERATOR_TOKEN}" } },
      routes: route ? { declarationSubmit: route } : {},
    },
    secrets: { OPERATOR_TOKEN },
  };
}

async function withProduct<T>(faults: Faults, body: (origin: string, live: Awaited<ReturnType<typeof product>>) => Promise<T>): Promise<T> {
  const live = await product(faults);
  try {
    return await body(live.origin, live);
  } finally {
    await live.close();
  }
}

describe("a candidate declaration offered on the kit's declaration route", () => {
  it("hands the product the case's version and cursor field, and reads its decoded acceptance", () =>
    withProduct({}, async (origin, live) => {
      const outcome = await declarationSubmitMember({ run: runFor(origin) })?.(VALID);
      assert.equal(outcome?.accepted, true);
      assert.equal(outcome?.status, 200);
      assert.equal(outcome?.decisionSource, "decoded-admission");
      assert.match(outcome?.request?.url ?? "", /\/admin\/manifests$/u);
      const [sent] = live.seen.documents as { source: { version: string }; streams: { cursorField: string; primaryKey: string[]; semantics: string }[] }[];
      assert.equal(sent?.source.version, "7");
      assert.equal(sent?.streams[0]?.cursorField, "updated_at");
      assert.equal(sent?.streams[0]?.semantics, "mutable_state");
      assert.deepEqual(sent?.streams[0]?.primaryKey, ["id"]);
    }));

  it("reports the product's refusal with its own error code", () =>
    withProduct({}, async (origin) => {
      const outcome = await declarationSubmitMember({ run: runFor(origin) })?.(UNDECLARED_CURSOR);
      assert.deepEqual({ accepted: outcome?.accepted, status: outcome?.status, errorCode: outcome?.errorCode }, { accepted: false, status: 400, errorCode: "invalid_declaration" });
    }));

  it("reports an invalid declaration the product admitted as admitted", () =>
    withProduct({ admitsAnything: true }, async (origin) => {
      assert.equal((await declarationSubmitMember({ run: runFor(origin) })?.(UNDECLARED_CURSOR))?.accepted, true);
    }));

  it("does not call an acceptance decoded when the reply names another version", () =>
    withProduct({ namesOtherVersion: true }, async (origin) => {
      const outcome = await declarationSubmitMember({ run: runFor(origin) })?.(VALID);
      assert.equal(outcome?.accepted, true);
      assert.equal(outcome?.decisionSource, undefined);
    }));

  it("sends nothing when the route cannot carry what the case set, and stops naming it", () =>
    withProduct({}, async (origin, live) => {
      await assert.rejects(declarationSubmitMember({ run: runFor(origin, BY_DESCRIPTOR) })?.(VALID) ?? Promise.resolve(), (error: unknown) => {
        assert.ok(error instanceof CaseStop);
        assert.equal(error.outcome.reason.code, "control:declarationSubmit");
        assert.match(error.message, /stream\.cursorField/u);
        return true;
      });
      assert.equal(live.seen.documents.length, 0);
    }));

  it("takes the version from its own member of the declaration, so a route that writes streams by descriptor still carries it", () =>
    withProduct({}, async (origin, live) => {
      const outcome = await declarationSubmitMember({ run: runFor(origin, WITH_VERSION) })?.(VALID);
      assert.equal(outcome?.decisionSource, "decoded-admission");
      assert.equal((live.seen.documents[0] as { source: { version: string } }).source.version, "7");
    }));

  it("broken twin: presets that no member of the route carries still stop the case, naming them", () =>
    withProduct({}, async (origin, live) => {
      const withPresets = { ...VALID, selectionPresets: [{ name: "all", streams: ["notes"] }] } as SourceDeclarationSubmission;
      await assert.rejects(declarationSubmitMember({ run: runFor(origin, WITH_VERSION) })?.(withPresets) ?? Promise.resolve(), (error: unknown) => error instanceof CaseStop && /presets/u.test(error.message));
      assert.equal(live.seen.documents.length, 0);
    }));

  it("hands a route that carries them its presets with each stream a member naming the stream (Core Section 6), so a repeated stream is the product's to refuse", () =>
    withProduct({}, async (origin, live) => {
      const withPresets = { ...VALID, selectionPresets: [{ name: "twice", streams: ["notes", "notes"] }] } as SourceDeclarationSubmission;
      await declarationSubmitMember({ run: runFor(origin, WITH_PRESETS) })?.(withPresets);
      const sent = live.seen.documents[0] as unknown as { selection_presets: { id: string; streams: { name: string }[] }[] };
      assert.equal(sent.selection_presets[0]?.id, "twice");
      assert.deepEqual(
        sent.selection_presets[0]?.streams.map((stream) => stream.name),
        ["notes", "notes"],
      );
    }));

  it("is not offered when the kit declares no declaration route, on its own or on the generic target", () => {
    assert.equal(declarationSubmitMember({ run: runFor("http://127.0.0.1:9", null) }), undefined);
    const base = { targetId: "t", targetVersion: "1", baseUrl: "http://127.0.0.1:9", roles: ["authorization-server" as const], streams: [], capabilities: { incrementalSync: false, ownerTokens: false, selfExport: false, separatedDeployment: false, singleUseGrants: false, views: false } };
    assert.equal(new HttpTargetAdapter(base).submitDeclaration, undefined);
    assert.equal(typeof new HttpTargetAdapter({ ...base, kit: runFor("http://127.0.0.1:9") }).submitDeclaration, "function");
  });
});

it("sends the same declaration in a typed wrapper and omits missing companions", async () => {
  const seen: unknown[] = [];
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      seen.push(body);
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const original = { source: { id: "https://fixture.invalid/candidate" }, declaration_version: 9, streams: [{ name: "notes" }], extra: { untouched: true } };
    const run = runFor(origin);
    const member = declarationDocumentMember({ run: {
      ...run,
      parameters: {
        ...run.parameters,
        sourceAliases: { "https://fixture.invalid/candidate": "notes" },
        routes: { declarationDocumentSubmit: { method: "POST", url: "{as}/admin/declarations", as: "operator",
          body: { source: "{sourceAlias}", doc: "{document}", version: "{document.declaration_version}", streams: "{document.streams?}" },
        } },
      },
    } });
    assert.ok(member);
    await member(original);
    assert.deepEqual(seen[0], { source: "notes", doc: original, version: 9, streams: original.streams });
    const malformed = { source: original.source, declaration_version: { invalid: true }, extra: original.extra };
    await member(malformed);
    assert.deepEqual(seen[1], { source: "notes", doc: malformed, version: { invalid: true } });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
