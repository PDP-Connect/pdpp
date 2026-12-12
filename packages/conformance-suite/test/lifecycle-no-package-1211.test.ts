// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A deployment with no grant packages (declared, and its metadata advertises none): the fan-out duty is read on an
// ordinary grant's direct read (Core 1817, 1820 apply to any read, not only a package), and a package scenario's Not
// applicable carries a declared absent path so it decides nothing for a record whose trigger it does not match.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import { json, lifecycleTarget, runWithWireEdit } from "./fixtures/lifecycle-target.ts";

const ALL: readonly ConformanceCase[] = [...LIFECYCLE_ISSUANCE_CASES, ...LIFECYCLE_DURABILITY_CASES];
const find = (suffix: string): ConformanceCase => {
  const found = ALL.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found, suffix);
  return found;
};
const declared = (target: TargetAdapter, capabilities: Record<string, { supported: boolean; source: string }>) => ({
  ...target,
  lifecycleDeployment: { ...(target.lifecycleDeployment as NonNullable<TargetAdapter["lifecycleDeployment"]>), capabilities },
});
const NO_PACKAGES = { packages: { supported: false, source: "packages/core/src/pdpp-http/pdpp-auth.ts:1098: one grant per authorization" } };
const noPackageEndpoint = async (request: { url: string }, forward: () => Promise<Response>) => {
  if (!request.url.includes(".well-known")) return null;
  const real = await forward();
  const body = (await real.json()) as Record<string, unknown>;
  Reflect.deleteProperty(body, "pdpp_package_disconnect_endpoint");
  return json(real.status, body);
};

it("no packages: the fan-out case reads the revoked grant directly after the restore and passes", async () => {
  const result = await runWithWireEdit(find("D1a-package-fanout-cannot-revive-revoked-child"), declared(lifecycleTarget(), NO_PACKAGES), noPackageEndpoint);
  assert.equal(result.outcome, "pass", result.detail ?? "");
});

it("no packages: a restore that revives the revoked grant fails the direct read", async () => {
  const result = await runWithWireEdit(
    find("D1a-package-fanout-cannot-revive-revoked-child"),
    declared(lifecycleTarget(undefined, "restore-revives"), NO_PACKAGES),
    noPackageEndpoint
  );
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

it("no packages: the package scenario's Not applicable carries a declared absent path (declared, not observable)", async () => {
  const result = await runWithWireEdit(
    find("P1a-partial-package-delete-preserves-recorded-clocks"),
    declared(lifecycleTarget(), NO_PACKAGES),
    noPackageEndpoint
  );
  assert.equal(result.outcome, "not-applicable", result.detail ?? "");
  const text = JSON.stringify(result);
  assert.match(text, /declaredAbsentPath/u);
  assert.match(text, /Declared, not observable: that no package is issued or refreshed/u);
  assert.match(text, /Measured: the AS metadata advertises no pdpp_package_disconnect_endpoint/u);
});

// P2-1 and P2-2: with no packages declared, the case is Not applicable only from the AS's own captured answer to a package request.
const withReply = (target: TargetAdapter, reply: (() => Promise<{ url: string; status: number; body: unknown } | null>) | undefined) => {
  const deployment = target.lifecycleDeployment as NonNullable<TargetAdapter["lifecycleDeployment"]>;
  return {
    ...target,
    lifecycleDeployment: {
      ...deployment,
      open: async (time: number, lifetimes?: Parameters<typeof deployment.open>[1]) => {
        const fixture = await deployment.open(time, lifetimes);
        if (!fixture) return fixture;
        const { packageRequestReply: _own, ...rest } = fixture;
        return { ...rest, ...(reply && { packageRequestReply: reply }) };
      },
    },
  };
};
const REFUSED = async () => ({ url: "https://as.example/par", status: 400, body: { error: "invalid_authorization_details" } });
const P2 = "P2-package-sibling-remains-readable";

it("no packages: P2-1 and P2-2 are Not applicable only with the AS's captured refusal of a package request", async () => {
  const result = await runWithWireEdit(find(P2), withReply(declared(lifecycleTarget(), NO_PACKAGES), REFUSED), noPackageEndpoint);
  const text = JSON.stringify(result);
  assert.equal(result.outcome, "not-applicable", result.detail ?? "");
  assert.match(text, /answered a request for a package/u);
  assert.match(text, /invalid_authorization_details/u);
  assert.match(text, /"coreLine":2660/u);
  assert.match(text, /P2-1/u);
  assert.match(text, /P2-2/u);
  // The product's metadata reply is recorded on the verdict and on each record, so the Not applicable cites an exchange.
  const cites = (evidence: unknown) =>
    Array.isArray(evidence) && evidence.some((row) => /oauth-authorization-server/u.test(JSON.stringify(row?.request ?? row?.wire?.request ?? "")));
  const records = result as unknown as { evidence?: unknown; byRecord?: Record<string, { evidence?: unknown }> };
  assert.ok(cites(records.evidence), JSON.stringify(records.evidence));
  assert.ok(cites(records.byRecord?.["P2-1"]?.evidence), JSON.stringify(records.byRecord?.["P2-1"]));
  assert.ok(cites(records.byRecord?.["P2-2"]?.evidence), JSON.stringify(records.byRecord?.["P2-2"]));
});

it("no packages: a declaration and metadata alone, with no captured package reply, leave P2-1 and P2-2 Not run", async () => {
  const result = await runWithWireEdit(find(P2), withReply(declared(lifecycleTarget(), NO_PACKAGES), undefined), noPackageEndpoint);
  assert.notEqual(result.outcome, "not-applicable", result.detail ?? "");
});

it("no packages: an AS that answers a package request with a grant is not declared absent by its own reply", async () => {
  const issued = async () => ({ url: "https://as.example/par", status: 201, body: { request_uri: "urn:x" } });
  const result = await runWithWireEdit(find(P2), withReply(declared(lifecycleTarget(), NO_PACKAGES), issued), noPackageEndpoint);
  assert.notEqual(result.outcome, "not-applicable", result.detail ?? "");
});
