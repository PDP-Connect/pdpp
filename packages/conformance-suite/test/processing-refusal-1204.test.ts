// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-14: a malformed permission set is refused with no credential or grant anywhere in the refusal, and a failure
// the case observed is not hidden by a control that did not work.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { PROCESSING_REFUSAL } from "../src/tests/processing-refusal.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Reply = Awaited<ReturnType<NonNullable<LifecycleFixture["authorizeDetails"]>>>;
type Details = Parameters<NonNullable<LifecycleFixture["authorizeDetails"]>>[0];
/** Answers the request itself, or returns undefined to let the fixture's own server answer. */
type Authorize = (processingPermissions: unknown, hasPermissions: boolean) => Reply | undefined;

function judge(authorize: Authorize) {
  const deployment = createLifecycleDeployment();
  const adapter = {
    lifecycleDeployment: {
      ...deployment,
      open: async (...args: Parameters<typeof deployment.open>) => {
        const fixture = await deployment.open(...args);
        assert.ok(fixture?.authorizeDetails);
        const { authorizeDetails } = fixture;
        return {
          ...fixture,
          authorizeDetails: (details: Details) => {
            const [detail] = details;
            const has = detail !== undefined && "processing_permissions" in detail;
            return Promise.resolve(authorize(has ? detail.processing_permissions : undefined, has)).then(
              (reply) => reply ?? authorizeDetails(details)
            );
          },
        };
      },
    },
  } as unknown as TargetAdapter;
  return runCase(PROCESSING_REFUSAL, makeContext(adapter, []));
}

const issued: Reply = { status: 200, body: { access_token: "synthetic-fallback" } };
const unknown = "https://conformance.invalid/processing/unregistered";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

test("AS-14 passes a server that refuses every probed shape", async () => {
  const result = await judge(() => undefined);
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

test("AS-14 recognizes an OAuth error redirect as a refusal", async () => {
  const result = await judge((_permissions, has) =>
    has
      ? { status: 302, body: "https://client.example/callback?state=expected&error=invalid_authorization_details" }
      : undefined
  );
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

test("AS-14 rejects duplicate callback query members and credentials in the fragment", async () => {
  const duplicate = await judge((_permissions, has) =>
    has
      ? {
          status: 302,
          body: "https://client.example/callback?state=expected&state=unexpected&error=invalid_authorization_details",
        }
      : undefined
  );
  assert.equal(legacyOutcomeName(duplicate.outcome), "not-verified", legacyDetail(duplicate));
  const fragment = await judge((_permissions, has) =>
    has ? { status: 302, body: "https://client.example/callback#access_token=issued" } : undefined
  );
  assert.equal(legacyOutcomeName(fragment.outcome), "fail", legacyDetail(fragment));
  const duplicateError = await judge((_permissions, has) =>
    has
      ? {
          status: 302,
          body: "https://client.example/callback?state=expected&error=invalid_authorization_details&error=access_denied",
        }
      : undefined
  );
  assert.equal(legacyOutcomeName(duplicateError.outcome), "not-verified", legacyDetail(duplicateError));
});

test("AS-14 fails when a malformed permission request redirects with a fragment-issued token", async () => {
  const result = await judge((_permissions, has) =>
    has ? { status: 302, body: "https://client.example/callback#access_token=issued" } : undefined
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

test("AS-14 ignores empty credential members and echoed authorization details in a refusal", async () => {
  const result = await judge((permissions) =>
    permissions === unknown
      ? {
          status: 400,
          body: {
            error: "invalid_authorization_details",
            access_token: null,
            grant_id: "",
            authorization_details: [{ type: "test", grant: {} }],
          },
        }
      : undefined
  );
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

test("AS-14 counts a code appended to the registered callback as issuance", async () => {
  const result = await judge((_permissions, has) =>
    has ? { status: 302, body: "https://client.example/callback?state=expected&code=issued" } : undefined
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

for (const shape of [[null], [""], [{}], { permission: unknown }, [unknown, null]]) {
  test(`AS-14 fails a server that issues an ordinary grant for processing_permissions ${JSON.stringify(shape)}`, async () => {
    const result = await judge((permissions) => (same(permissions, shape) ? issued : undefined));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

for (const nested of [
  { grant: { access_token: "synthetic", grant_id: "g1" } },
  { data: { access_token: "synthetic" } },
  { id_token: "synthetic" },
  { device_code: "synthetic" },
  { details: [{ token: "synthetic" }] },
]) {
  test(`AS-14 fails a refusal that carries a credential as ${JSON.stringify(nested)}`, async () => {
    const result = await judge((permissions) =>
      permissions === unknown ? { status: 400, body: { error: "invalid_authorization_details", ...nested } } : undefined
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

test("AS-14 does not fail a refusal whose diagnostic only names a grant or holds an empty token", async () => {
  const result = await judge((permissions) =>
    permissions === unknown
      ? {
          status: 400,
          body: { error: "invalid_authorization_details", details: [{ grant_id: "g1", token: null }], grant: "none" },
        }
      : undefined
  );
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

test("AS-14 does not fail a refusal whose structured error names a code", async () => {
  const result = await judge((permissions) =>
    permissions === unknown
      ? {
          status: 400,
          body: {
            error: "invalid_authorization_details",
            error_description: "x",
            detail: { code: "unknown_permission" },
          },
        }
      : undefined
  );
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

test("AS-14 does not treat a diagnostic metadata code as an issued authorization code", async () => {
  const result = await judge((permissions) =>
    permissions === unknown
      ? { status: 400, body: { error: "invalid_authorization_details", meta: { code: "validation" } } }
      : undefined
  );
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

test("AS-14 ignores a diagnostic code that also appeared in the positive control", async () => {
  const result = await judge((permissions, has) => {
    if (!has) {
      return { status: 200, body: { access_token: "control", detail: { code: "validation" } } };
    }
    return permissions === unknown
      ? { status: 400, body: { error: "invalid_authorization_details", meta: { code: "validation" } } }
      : undefined;
  });
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

test("AS-14 fails when a structured denial also issues a response-level authorization code", async () => {
  const result = await judge((permissions) =>
    permissions === unknown
      ? { status: 400, body: { error: "invalid_authorization_details", code: "newly-issued-code" } }
      : undefined
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

test("AS-14 reports an issued grant even when the ordinary control did not return a token", async () => {
  const result = await judge((permissions, has) => {
    if (!has) {
      return { status: 500, body: { error: "server_error" } };
    }
    return permissions === null ? issued : undefined;
  });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

test("AS-14 stays not verified when the ordinary control failed and nothing was issued", async () => {
  const result = await judge((_permissions, has) =>
    has ? undefined : { status: 500, body: { error: "server_error" } }
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
