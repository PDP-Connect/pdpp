// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The cases that hold RFC 9728 metadata against the deployment's issuers and profile token kinds read them from the family.
// A kit run states both through its own address and its declaration, so those cases decide on a kit run.
//
// Protected risk: 8.L2054a and 8.L2045a ending "Run the case again" on every kit run because the family never carried them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PdppResponse } from "../src/harness/http.ts";
import { companionTokenProbe, resourceFamilyFromReads, resourceStatementsOfKit } from "../src/harness/resource-family-reads.ts";

describe("what a kit states about the resource's issuers and token kinds", () => {
  it("names the kit's authorization server as the issuer inventory, without a trailing slash", () => {
    assert.deepEqual(resourceStatementsOfKit({ as: "https://p.example/pdpp/v1/" }, undefined).authorizationServerInventory, [
      "https://p.example/pdpp/v1",
    ]);
  });

  it("states no profile token kind only when the declaration answers extension-profiles false", () => {
    const answered = (answer: boolean) => ({ items: { "extension-profiles": { answer } } });
    assert.deepEqual(resourceStatementsOfKit({}, answered(false)).profileTokenKindProbes, []);
    assert.equal(resourceStatementsOfKit({}, answered(true)).profileTokenKindProbes, undefined);
    assert.equal(resourceStatementsOfKit({}, undefined).profileTokenKindProbes, undefined);
  });

  it("reads a stated companion token kind with the credential the run's own two-detail request gives", async () => {
    const run = { parameters: { companionToken: { kind: "package", path: "/streams" } } } as Parameters<typeof companionTokenProbe>[0];
    const reply = { json: { access_token: "shared" } } as unknown as PdppResponse;
    const probeWith = (issue: (() => Promise<PdppResponse | null>) | undefined) => {
      const [probe] = companionTokenProbe(run, () => issue).profileTokenKindProbes ?? [];
      assert.ok(probe && typeof probe.token === "function");
      assert.deepEqual([probe.kind, probe.path], ["package", "/streams"]);
      return probe.token();
    };
    assert.equal(await probeWith(async () => reply), "shared");
    assert.equal(await probeWith(async () => null), undefined);
    assert.equal(await probeWith(undefined), undefined);
    assert.deepEqual(companionTokenProbe({ parameters: {} } as typeof run, () => undefined), {});
  });

  it("reaches the family the cases read", async () => {
    const family = await resourceFamilyFromReads(
      { resource: "https://p.example", queryBase: "https://p.example/v1" },
      undefined,
      {
        ...resourceStatementsOfKit({ as: "https://p.example/pdpp/v1" }, { items: { "extension-profiles": { answer: false } } }),
        fixture: () => {
          throw new Error("not read");
        },
        grant: () => {
          throw new Error("not read");
        },
      }
    );
    assert.deepEqual(family.authorizationServerInventory, ["https://p.example/pdpp/v1"]);
    assert.deepEqual(family.profileTokenKindProbes, []);
  });

  it("carries the kit's declaration route, so an unknown source kind or stream semantics is judged by its refusal", async () => {
    const submitDeclarationDocument = async () => ({ accepted: false, status: 400 });
    const family = await resourceFamilyFromReads({ resource: "https://p.example", queryBase: "https://p.example/v1" }, undefined, {
      submitDeclarationDocument,
      fixture: () => {
        throw new Error("not read");
      },
      grant: () => {
        throw new Error("not read");
      },
    });
    assert.equal(family.submitDeclarationDocument, submitDeclarationDocument);
  });

  it("is Core-only when the declaration answers extension-profiles false and lists no profile", async () => {
    const parts = (declaration: Record<string, unknown> | undefined) => ({
      ...resourceStatementsOfKit({}, declaration),
      fixture: () => {
        throw new Error("not read");
      },
      grant: () => {
        throw new Error("not read");
      },
    });
    const core = await resourceFamilyFromReads({ resource: "https://p.example", queryBase: "https://p.example/v1" }, undefined, parts({ items: { "extension-profiles": { answer: false } } }));
    const opened = await core.openExtensionDeployment?.("core-only");
    assert.deepEqual(opened?.installedProfiles, []);
    assert.equal(opened?.family, core);
    await assert.rejects(() => core.openExtensionDeployment?.("registered-evidence") ?? Promise.resolve(), { message: /registered evidence profile/u });
    // Broken twins: a profile listed, an answer true, or no declaration leaves the deployment unopened.
    for (const declaration of [{ items: { "extension-profiles": { answer: false } }, profiles: ["x"] }, { items: { "extension-profiles": { answer: true } } }, undefined]) {
      const other = await resourceFamilyFromReads({ resource: "https://p.example", queryBase: "https://p.example/v1" }, undefined, parts(declaration));
      assert.equal(other.openExtensionDeployment, undefined);
    }
  });
});
