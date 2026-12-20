// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A kit declares its topology; the suite offers that declaration to the applicability rules only with the product's own
// discovery documents as evidence (`verified-metadata`). Protected risk: a flag alone removing a duty, and evidence offered
// for a state the documents do not show.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { observedState, readTopologyEvidence, topologyEvidenceFor } from "../src/harness/kit/topology-evidence.ts";
import { topologyDecision } from "../src/requirements/applicability.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const ORIGIN = "https://ps.example";
const asDoc = { issuer: `${ORIGIN}/pdpp/v1` };
const rsDoc = { resource: ORIGIN, authorization_servers: [`${ORIGIN}/pdpp/v1`] };

describe("what the discovery documents show of the topology", () => {
  it("shows one service when the resource server names only the issuer on its own origin", () => {
    assert.equal(observedState(asDoc, rsDoc, `${ORIGIN}/.well-known/oauth-protected-resource`), "co-located");
  });

  it("shows two services when the resource server names another issuer or the issuer is on another origin", () => {
    assert.equal(observedState(asDoc, { ...rsDoc, authorization_servers: ["https://other.example/as"] }, ORIGIN), "separated");
    assert.equal(observedState({ issuer: "https://as.example" }, { ...rsDoc, authorization_servers: ["https://as.example"] }, ORIGIN), "separated");
  });

  it("shows neither from a mix or from documents that say too little", () => {
    assert.equal(observedState(asDoc, { ...rsDoc, authorization_servers: [asDoc.issuer, "https://other.example/as"] }, ORIGIN), undefined);
    assert.equal(observedState({}, rsDoc, ORIGIN), undefined);
    assert.equal(observedState(asDoc, { resource: ORIGIN }, ORIGIN), undefined);
  });
});

describe("the evidence a declared topology is offered with", () => {
  const read = { authorizationServer: asDoc, authorizationServerUrl: `${ORIGIN}/pdpp/v1/.well-known/oauth-authorization-server`, resourceServer: rsDoc, resourceServerUrl: `${ORIGIN}/.well-known/oauth-protected-resource` };

  it("removes a separated-only duty on a declared co-located product whose documents show it", () => {
    const topology = topologyEvidenceFor("co-located", read);
    assert.equal(topology?.state, "co-located");
    assert.match(topology?.evidence[0]?.sha256 ?? "", /^[0-9a-f]{64}$/u);
    const decision = topologyDecision("separated-deployment", { capabilities: { separatedDeployment: false }, applicability: { topology } });
    assert.equal(decision.outcome, "not-applicable");
  });

  it("broken twin: the flag alone, or a declaration the documents contradict, offers no evidence and the duty keeps its reason", () => {
    assert.equal(topologyEvidenceFor("separated", read), undefined);
    assert.equal(topologyEvidenceFor(undefined, read), undefined);
    const decision = topologyDecision("separated-deployment", { capabilities: { separatedDeployment: false } });
    assert.equal(decision.outcome, "not-run");
  });

  it("gives the same digest for the same documents and another for a changed one", () => {
    const first = topologyEvidenceFor("co-located", read)?.evidence[0]?.sha256;
    assert.equal(topologyEvidenceFor("co-located", { ...read, resourceServer: { ...rsDoc } })?.evidence[0]?.sha256, first);
    assert.notEqual(topologyEvidenceFor("co-located", { ...read, resourceServer: { ...rsDoc, extra: 1 } })?.evidence[0]?.sha256, first);
  });
});

describe("reading the running product", () => {
  async function product(answer: (path: string, origin: string) => { status: number; body?: unknown }) {
    const server = createServer((request, response) => {
      const { status, body } = answer(request.url ?? "", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      response.writeHead(status, { "content-type": "application/json" }).end(body === undefined ? "" : JSON.stringify(body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { origin, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
  }

  it("reads both documents from the product and offers the evidence when they show the declared state", async () => {
    const live = await product((path, origin) =>
      path === "/pdpp/v1/.well-known/oauth-authorization-server"
        ? { status: 200, body: { issuer: `${origin}/pdpp/v1` } }
        : { status: 200, body: { resource: origin, authorization_servers: [`${origin}/pdpp/v1`] } }
    );
    try {
      const topology = await readTopologyEvidence({ declared: "co-located", authorizationServerUrl: `${live.origin}/pdpp/v1/.well-known/oauth-authorization-server`, resourceServerUrl: `${live.origin}/.well-known/oauth-protected-resource` });
      assert.equal(topology?.state, "co-located");
      assert.equal(topology?.evidence[0]?.kind, "verified-metadata");
    } finally {
      await live.close();
    }
  });

  it("broken twin: a document the product does not serve offers no evidence", async () => {
    const live = await product((path) => (path.includes("oauth-authorization-server") ? { status: 404 } : { status: 200, body: { resource: "x" } }));
    try {
      const topology = await readTopologyEvidence({ declared: "co-located", authorizationServerUrl: `${live.origin}/pdpp/v1/.well-known/oauth-authorization-server`, resourceServerUrl: `${live.origin}/.well-known/oauth-protected-resource` });
      assert.equal(topology, undefined);
    } finally {
      await live.close();
    }
  });
});

describe("the generic target", () => {
  async function serve(coLocated: boolean) {
    const server = createServer((request, response) => {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const body = request.url?.includes("oauth-authorization-server")
        ? { issuer: `${origin}/pdpp/v1` }
        : { resource: origin, authorization_servers: [coLocated ? `${origin}/pdpp/v1` : "https://elsewhere.example/as"] };
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { origin, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
  }
  const adapterAt = (origin: string, topology: string) => {
    const base = runFor(origin);
    return new HttpTargetAdapter({
      targetId: "t",
      targetVersion: "0",
      baseUrl: origin,
      roles: ["authorization-server", "resource-server"],
      capabilities: { separatedDeployment: topology === "separated", ownerTokens: true, selfExport: false, incrementalSync: true, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
      streams: [],
      kit: { ...base, bases: { as: `${origin}/pdpp/v1`, rs: origin } },
      declaration: { topology },
    });
  };

  it("sets the co-located evidence in setup when the product's documents show what the kit declared", async () => {
    const live = await serve(true);
    try {
      const adapter = adapterAt(live.origin, "co-located");
      await adapter.setup();
      assert.equal(adapter.applicability?.topology?.state, "co-located");
      await adapter.teardown();
    } finally {
      await live.close();
    }
  });

  it("broken twin: a kit that declares co-location of a product whose documents show two services gets no evidence", async () => {
    const live = await serve(false);
    try {
      const adapter = adapterAt(live.origin, "co-located");
      await adapter.setup();
      assert.equal(adapter.applicability, undefined);
      await adapter.teardown();
    } finally {
      await live.close();
    }
  });
});
