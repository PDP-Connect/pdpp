// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core §9 AS item 35 and clause 7.8-5: for a `continuous` grant the AS SHOULD give every client
// access token a finite expiration and SHOULD issue it from a refresh-token family.
//
// Both halves are SHOULDs, so these cases return only `pass`, `advisory` or Not verified. They never
// fail: a deployment that follows neither recommendation still meets every MUST. The MUSTs
// around the same tokens (finite first token for `single_use`, family linkage, rotation, replay,
// refresh only when a covered grant is `continuous`) have their own cases and are not judged here.
//
// A refresh credential is never required where the AS did not issue one. An absent refresh token
// is an advisory only when the AS's own metadata shows what it offers; otherwise the exchange
// may not have requested the refresh path and the case stays unverified.

import { request } from "../harness/http.ts";
import type { LifecycleFixture } from "../harness/lifecycle-deployment.ts";
import { isProductAnswerNonDecision } from "../harness/product-answer.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { inconclusive, notRun, pass, warning } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { deploymentCase, issuedExchange, object, recorded, refreshExchange } from "./lifecycle-case.ts";

const continuous = { accessMode: "continuous", refresh: true } as const;

function missingExpiry(fixture: LifecycleFixture, text: string, exchanges: Evidence[]): CaseVerdict {
  return fixture.introspect ? inconclusive(text, exchanges) : notRun(reason.control("introspect", text), exchanges);
}

function undecidedStep(member: string, status: number, text: string, exchanges?: readonly Evidence[]): CaseVerdict {
  return !Number.isSafeInteger(status) || isProductAnswerNonDecision(status) || (status >= 200 && status < 300)
    ? inconclusive(text, exchanges)
    : notRun(reason.productAnswered(member, text), exchanges);
}

const finitePositive = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0;

/**
 * An introspection `exp` (seconds) names a finite expiry only if it lies after the issuance time the same
 * introspection answer reports (`iat`). With no `iat` in the answer there is nothing of the product's own to compare
 * against, so the `exp` is not an observation of a finite expiry (no fixture clock stands in for issuance).
 */
const expiresAfterIssuance = (exp: unknown, iat: unknown) =>
  finitePositive(exp) && finitePositive(iat) && (exp as number) > (iat as number);

/**
 * Report what one access token shows about its expiration, or null when nothing was observed. A body
 * without `expires_in`, and an introspection that is absent or reports the token inactive, are no
 * observation: Core permits the expiry to be carried elsewhere, so only an observed value can be a miss.
 */
async function expirationObserved(
  fixture: LifecycleFixture,
  accessToken: string,
  body: unknown,
  exchanges: Evidence[]
): Promise<boolean | null> {
  const fields = object(body);
  const bodyShown = "expires_in" in fields ? finitePositive(fields.expires_in) : undefined;
  const introspected = fixture.introspect
    ? await recorded(fixture, async () => fixture.introspect?.(accessToken))
    : undefined;
  exchanges.push(...(introspected?.exchanges ?? []));
  const status = introspected && object(introspected.value);
  const introspectionShown =
    status && status.active === true && "exp" in status && "iat" in status
      ? expiresAfterIssuance(status.exp, status.iat)
      : undefined;
  if (bodyShown === undefined && introspectionShown === undefined) {
    return null;
  }
  return bodyShown === true || introspectionShown === true;
}

const finiteExpiration = deploymentCase(
  "AS-35",
  "continuous-access-token-has-a-finite-expiration",
  "Each access token the AS issues for a continuous grant, including a refreshed successor, shows a finite expiration in its token response or active introspection. Absence is a SHOULD-level advisory.",
  "protocol-visible",
  async (fixture): Promise<CaseVerdict> => {
    const first = await fixture.issue(continuous);
    if (!first) {
      return notRun(reason.fixture("continuous-grant", "The adapter could not arrange a continuous grant exchange."));
    }
    const exchanges: Evidence[] = [...issuedExchange(first)];
    const shown = await expirationObserved(fixture, first.accessToken, first.tokenResponseBody, exchanges);
    if (shown === null) {
      return missingExpiry(
        fixture,
        "The token response carried no expires_in and no active introspection result was available, so no expiration was observed.",
        exchanges
      );
    }
    if (!shown) {
      return warning(
        "The first access token of a continuous grant showed no finite expiration. Core recommends one (a SHOULD); it is not a conformance failure."
      );
    }
    const response = object(first.tokenResponseBody);
    const refresh = first.refreshToken ?? response.refresh_token;
    if (typeof refresh === "string" && refresh.length > 0) {
      if (!fixture.exchangeRefresh) {
        return notRun(
          reason.control(
            "exchangeRefresh",
            "The AS issued a refresh credential, but the adapter cannot observe its successor token."
          ),
          exchanges
        );
      }
      const next = await fixture.exchangeRefresh(refresh);
      if (next.status !== 200 || typeof next.accessToken !== "string" || next.accessToken.length === 0) {
        return undecidedStep(
          "exchangeRefresh",
          next.status,
          "The issued refresh credential did not produce a decoded successor token.",
          [...exchanges, ...refreshExchange(next)]
        );
      }
      exchanges.push(...refreshExchange(next));
      const successor = await expirationObserved(fixture, next.accessToken, next.tokenResponseBody, exchanges);
      if (successor === null) {
        return missingExpiry(fixture, "The successor token has no observed expiration evidence.", exchanges);
      }
      if (!successor) {
        return warning(
          "A refreshed access token of a continuous grant showed no finite expiration. Core recommends one (a SHOULD); it is not a conformance failure."
        );
      }
    }
    return pass(exchanges);
  }
);

const refreshFamily = deploymentCase(
  "AS-35",
  "continuous-grant-token-is-issued-from-a-refresh-family",
  "A continuous grant's token response carries a refresh token that lets the client renew without re-consent. Where the AS's metadata shows it issues none, the case is a SHOULD-level advisory.",
  "protocol-visible",
  async (fixture): Promise<CaseVerdict> => {
    const first = await fixture.issue(continuous);
    if (!first) {
      return notRun(reason.fixture("continuous-grant", "The adapter could not arrange a continuous grant exchange."));
    }
    const initial = object(first.tokenResponseBody);
    if (
      typeof initial.access_token !== "string" ||
      initial.access_token.length === 0 ||
      initial.access_token !== first.accessToken
    ) {
      return inconclusive("The initial token exchange has no decoded access-token response.", issuedExchange(first));
    }
    const issued = first.refreshToken ?? initial.refresh_token;
    if (typeof issued === "string" && issued.length > 0 && issued !== first.accessToken) {
      if (!fixture.exchangeRefresh) {
        return notRun(
          reason.control(
            "exchangeRefresh",
            "The adapter cannot observe whether the issued refresh token renews access."
          )
        );
      }
      const renewed = await fixture.exchangeRefresh(issued);
      if (renewed.status === 200 && typeof renewed.accessToken === "string" && renewed.accessToken.length > 0) {
        return pass([...issuedExchange(first), ...refreshExchange(renewed)]);
      }
      const { error } = object(renewed.tokenResponseBody);
      if (renewed.status === 400 && error === "invalid_grant") {
        return warning(
          "The AS issued a refresh token for a continuous grant, but the ordinary refresh exchange refused it as invalid_grant, so the client cannot renew without fresh consent. Core recommends a refresh-token family (a SHOULD); it is not a conformance failure."
        );
      }
      return undecidedStep(
        "exchangeRefresh",
        renewed.status,
        `The refresh token's renewal result was not a decoded success or invalid_grant refusal (HTTP ${renewed.status}).`,
        refreshExchange(renewed)
      );
    }
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    const types = object(metadata.json).grant_types_supported;
    if (metadata.status !== 200 || !Array.isArray(types) || !types.every((type) => typeof type === "string")) {
      return undecidedStep(
        "authorizationMetadata",
        metadata.status,
        "No refresh token was issued and the AS's metadata does not state which grant types it offers."
      );
    }
    return warning(
      types.includes("refresh_token")
        ? "The AS advertises the refresh_token grant but issued no refresh token for a continuous grant, so renewal needs fresh consent. Core recommends a refresh-token family (a SHOULD); it is not a conformance failure."
        : "The AS offers no refresh_token grant, so renewal of a continuous grant needs fresh consent. Core recommends a refresh-token family (a SHOULD); it is not a conformance failure."
    );
  }
);

export const CONTINUOUS_TOKEN_RECOMMENDATION_CASES: readonly ConformanceCase[] = [finiteExpiration, refreshFamily];
