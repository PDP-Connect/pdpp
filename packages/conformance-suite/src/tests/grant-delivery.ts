// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { isDeepStrictEqual } from "node:util";
import { grantSchemaViolations } from "../harness/grant-schema.ts";
import { capturedExchanges, evidenceOf, isNonDecision } from "../harness/http.ts";
import type { LifecycleFixture, LifecyclePackageFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { introspectByAnyRoute, normalizeGrant } from "./authorization-server.ts";
import { packageRequestObservation } from "./lifecycle-absent-path.ts";
import { capabilityAbsent, lifecycleCase, object, recorded } from "./lifecycle-case.ts";

const DATA_ACCESS = "https://pdpp.dev/data-access";
const RECOVERY = "https://pdpp.dev/grant-lifecycle";
function grantsFrom(body: unknown): readonly Record<string, unknown>[] | undefined {
  const details = object(body).authorization_details;
  if (!(Array.isArray(details) && details.length)) {
    return undefined;
  }
  const entries = details.map(object).filter((entry) => entry.type === DATA_ACCESS);
  if (entries.length === 0 || entries.some((entry) => grantSchemaViolations(entry.grant).length)) {
    return undefined;
  }
  return entries.map((entry) => normalizeGrant(object(entry.grant)));
}

/**
 * Core 7.3-1: one `authorization_details` element per covered grant. A grant-lifecycle detail describes the token's
 * lifecycle access, not a covered data grant, so it is not counted; any other element beyond the expected grants is.
 */
export function oauthResultCoversEachExpectedGrant(body: unknown, expectedCount: number): boolean {
  const details = object(body).authorization_details;
  return Array.isArray(details) && details.filter((entry) => object(entry).type !== RECOVERY).length === expectedCount;
}

function sameGrants(
  expected: readonly Record<string, unknown>[],
  actual: readonly Record<string, unknown>[] | undefined
): boolean {
  if (!actual || expected.length !== actual.length) {
    return false;
  }
  const unmatched = [...actual];
  for (const grant of expected) {
    const index = unmatched.findIndex((row) => isDeepStrictEqual(grant, row));
    if (index < 0) {
      return false;
    }
    unmatched.splice(index, 1);
  }
  return unmatched.length === 0;
}

const refresh: ConformanceCase = {
  caseId: "AS-32/refresh-result-preserves-immutable-grant",
  requirementId: "AS-32",
  assertion:
    "A successful refresh result and authenticated introspection return the complete grant originally issued to the client.",
  observation: { kind: "protocol-visible" },
  async run({ adapter, streams }) {
    const [stream] = streams;
    if (!(stream && adapter.issueRefreshableGrant)) {
      return stream
        ? notRun(reason.control("issueRefreshableGrant", "No observable normal refresh family setup."))
        : notRun(reason.fixture("seeded-streams", "No observable normal refresh family setup."));
    }
    const original = await adapter.issueRefreshableGrant({
      streams: [{ name: stream.name, fields: stream.fields }],
    });
    if (original?.tokenResponseBody === undefined) {
      return notRun(reason.control("owner-review", "No initial OAuth token response from the same refresh family."));
    }
    const expected = grantsFrom(original.tokenResponseBody);
    if (expected?.length !== 1) {
      return notRun(
        reason.fixture(
          "initial-immutable-grant",
          "No complete immutable grant in the initial token result for this refresh case."
        )
      );
    }
    if (!oauthResultCoversEachExpectedGrant(original.tokenResponseBody, expected.length)) {
      return fail("The initial OAuth token result carried an extra authorization detail.");
    }
    const refreshed = await original.refresh(original.refreshToken);
    if (!refreshed) {
      return inconclusive("No successful, observed refresh token result.");
    }
    if ("refused" in refreshed) {
      return refreshed.status >= 400 &&
        refreshed.status < 500 &&
        !isNonDecision(refreshed.status) &&
        refreshed.errorCode
        ? fail("The issued refresh token received a decoded OAuth refusal.")
        : inconclusive("The refresh token produced no decoded refusal decision.");
    }
    if (refreshed.tokenResponseBody === undefined) {
      return notRun(reason.fixture("raw-refresh-result", "No successful, observed refresh token result."));
    }
    const delivered = grantsFrom(refreshed.tokenResponseBody);
    if (!oauthResultCoversEachExpectedGrant(refreshed.tokenResponseBody, expected.length) || !sameGrants(expected, delivered)) {
      return fail("The refreshed access token omitted or changed its original immutable grant.");
    }
    // The grant must arrive with the token it describes, or the result delivered nothing a client can use.
    const issuedToken = object(refreshed.tokenResponseBody).access_token;
    if (typeof issuedToken !== "string" || issuedToken.length === 0 || issuedToken !== refreshed.accessToken) {
      return fail(
        "The refresh result carried the grant without an access_token that is the refreshed access token, so the grant is not bound to a token the client received."
      );
    }
    const observed = await introspectByAnyRoute(adapter, refreshed.accessToken);
    if (observed?.status !== 200) {
      return inconclusive("No authenticated introspection of the refreshed access token.");
    }
    if (object(observed.json).active !== true) {
      return object(observed.json).active === false
        ? fail("Authenticated introspection marked the newly issued refreshed access token inactive.")
        : inconclusive(
            "Authenticated introspection returned no decoded active decision for the refreshed access token."
          );
    }
    return sameGrants(expected, grantsFrom(observed.json))
      ? pass(evidenceOf(observed))
      : fail("Authenticated introspection disagreed with the immutable grant returned during refresh.");
  },
};

function separatePackageScopes(grants: readonly Record<string, unknown>[]): boolean {
  const [first, second] = grants;
  if (!(first && second) || first.grant_id === second.grant_id) {
    return false;
  }
  const [left] = first.streams as readonly Record<string, unknown>[];
  const [right] = second.streams as readonly Record<string, unknown>[];
  return Boolean(
    left &&
      right &&
      ["fields", "instance_ids", "resources"].every(
        (key) => left[key] !== undefined && right[key] !== undefined && !isDeepStrictEqual(left[key], right[key])
      )
  );
}

async function checkPackageRefresh(
  fixture: LifecycleFixture,
  bundle: LifecyclePackageFixture,
  expected: readonly Record<string, unknown>[]
): Promise<CaseVerdict> {
  if (!(bundle.refreshToken && fixture.exchangeRefresh && fixture.introspect)) {
    return bundle.refreshToken
      ? notRun(
          reason.control(
            fixture.exchangeRefresh ? "introspect" : "exchangeRefresh",
            "No observable package refresh and corresponding RS introspection."
          )
        )
      : notRun(
          reason.fixture("package-refresh-token", "No observable package refresh and corresponding RS introspection.")
        );
  }
  const refreshed = await fixture.exchangeRefresh(bundle.refreshToken);
  if (
    refreshed.status >= 400 &&
    refreshed.status < 500 &&
    !isNonDecision(refreshed.status) &&
    typeof object(refreshed.tokenResponseBody).error === "string"
  ) {
    return fail("The AS returned a decoded refusal for the issued package refresh token.");
  }
  if (!refreshed.accessToken || refreshed.tokenResponseBody === undefined || refreshed.status !== 200) {
    return inconclusive("No successful observed package refresh result.");
  }
  if (
    object(refreshed.tokenResponseBody).access_token !== refreshed.accessToken ||
    !sameGrants(expected, grantsFrom(refreshed.tokenResponseBody))
  ) {
    return fail("Package refresh omitted, merged, duplicated or changed a covered grant.");
  }
  const { value: reported, exchanges: introspected } = await recorded(fixture, async () =>
    fixture.introspect?.(refreshed.accessToken ?? "")
  );
  if (!reported) {
    return inconclusive("The adapter could not observe authenticated package-token introspection.");
  }
  // The refresh answer and the introspection of the new token decide the package's grants.
  return sameGrants(expected, grantsFrom(reported))
    ? pass([
        ...capturedExchanges({
          status: refreshed.status,
          body: refreshed.tokenResponseBody,
          request: refreshed.request,
        }),
        ...introspected,
      ])
    : fail("The refreshed package and authenticated introspection returned different grant facts.");
}

const packageDelivery = (renew: boolean) =>
  lifecycleCase(
    "AS-32",
    renew
      ? "package-refresh-preserves-distinct-immutable-grants"
      : "package-token-result-contains-distinct-immutable-grants",
    "A supported multi-grant token carries each complete grant with its own approved fields, instance handles and resources.",
    "protocol-visible",
    async (fixture, _query, deployment) => {
      const absent = capabilityAbsent(deployment, "packages");
      const bundle = absent ? undefined : await fixture.issuePackage?.();
      if (!bundle || bundle.tokenResponseBody === undefined) {
        // Core 1421 binds a credential that covers several grants. With none to read, the AS's own answer to a request for
        // one is recorded here; it decides neither record (see packageRequestObservation), and the deployment's word that
        // it has no packages is no observation. The signed declaration of the feature is what settles them.
        const observation = await packageRequestObservation(fixture);
        return notRun(
          reason.input(INPUT.capability("packages"), `A credential that covers several grants to read. ${observation}`)
        );
      }
      const originals = bundle.children.map((child) => child.issuedGrant);
      if (originals.some((grant) => grantSchemaViolations(grant).length)) {
        return notRun(
          reason.fixture(
            "immutable-package-grants",
            "No independently observed immutable artifact for each covered grant."
          )
        );
      }
      const expected = originals.map((grant) => normalizeGrant(object(grant)));
      if (!separatePackageScopes(expected)) {
        return notRun(
          reason.fixture(
            "distinct-package-scopes",
            "The granted fixture scopes do not distinguish fields, instance handles, and resource IDs."
          )
        );
      }
      if (
        object(bundle.tokenResponseBody).access_token !== bundle.accessToken ||
        !sameGrants(expected, grantsFrom(bundle.tokenResponseBody))
      ) {
        return fail("Initial package delivery omitted, merged, duplicated or changed a covered grant.");
      }
      return renew
        ? checkPackageRefresh(fixture, bundle, expected)
        : pass(capturedExchanges({ status: 200, body: bundle.tokenResponseBody, request: bundle.tokenRequest }));
    }
  );

/** A failed exchange is not proof the AS made a recovery scope decision. */
export function isUndecidedApprovedRecovery(status: number): boolean {
  return isNonDecision(status) || status >= 500;
}

const recoveryResult = lifecycleCase(
  "AS-47",
  "recovery-token-result-contains-only-the-approved-recovery-detail",
  "Lifecycle recovery returns exactly the approved recovery detail and no data grant or refresh token.",
  "protocol-visible",
  async (fixture) => {
    if (!fixture.recover) {
      return notRun(reason.control("recover", "No ordinary owner-approved recovery operation and raw token response."));
    }
    const first = await fixture.issue({ client: "recovery-client" });
    const second = await fixture.issue({ client: "recovery-client" });
    const excluded = await fixture.issue({ client: "recovery-client" });
    if (!(first && second && excluded) || new Set([first.grantId, second.grantId, excluded.grantId]).size !== 3) {
      return notRun(
        reason.fixture(
          "distinct-recovery-grants",
          "No distinct approved and excluded grants for the actual requesting client."
        )
      );
    }
    const scope = [first.grantId, second.grantId];
    const { recover } = fixture;
    const result = await decidingRun(() => recover(first.clientId, scope));
    if (isUndecidedApprovedRecovery(result.status)) {
      return inconclusive(
        "The approved recovery exchange did not return a protocol decision.",
        capturedExchanges(result)
      );
    }
    if (result.status !== 200) {
      return fail("The AS refused recovery for the owner-approved grants.");
    }
    const body = object(result.body);
    const details = body.authorization_details;
    if (!Array.isArray(details) || details.length !== 1) {
      return fail("Recovery did not return exactly one authorization detail.");
    }
    const [firstDetail] = details;
    const detail = object(firstDetail);
    if (
      typeof body.access_token !== "string" ||
      body.access_token.length === 0 ||
      detail.type !== RECOVERY ||
      !Array.isArray(detail.grant_ids) ||
      detail.grant_ids.length !== scope.length ||
      !scope.every((id) => (detail.grant_ids as unknown[]).includes(id)) ||
      Object.keys(detail).length !== 2 ||
      ["grant", "grants", "refresh_token", "held_data", "assessed_at"].some(
        (key) => body[key] !== undefined && body[key] !== null
      )
    ) {
      return fail("Recovery returned extra or incorrect authority or presented a lifecycle assessment.");
    }
    return pass(capturedExchanges(result));
  }
);

export const GRANT_DELIVERY_CASES = [refresh, packageDelivery(false), packageDelivery(true), recoveryResult] as const;
