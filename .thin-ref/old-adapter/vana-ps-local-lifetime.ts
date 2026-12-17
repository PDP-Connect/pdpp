// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The co-located observation of Core 2732: a resource server "MUST NOT use a result after that lifetime ends, cached or not",
// where for a co-located local equivalent the lifetime runs from the start of the validation and never past `exp`.
//
// On a throwaway server started with a 100 s access-token lifetime (the server's own setting, DISPOSABLE_ACCESS_TOKEN_SECONDS),
// or, with PDPP_VANA_DEFAULT_TOKEN_LIFETIME=1, with the product's own default of one hour (the wait is then about an hour),
// the kit does three things and nothing else:
//   1. issues an ordinary client grant and reads the bearer's `exp` from the server's own introspection route;
//   2. reads once while the bearer is valid (the in-window control) and records when the request was sent;
//   3. waits in real time until the bearer's own `exp` has passed, reads again, and records when that request was sent.
// The server's clock is never moved. The times are the kit's own clock on the machine that runs the server; the expiry is
// the server's own answer; the decision is the status the server returned. The suite judges them (lifetimeDecision).

import type { ResourceGrant, ResourcesFamily } from "@pdpp/conformance-suite";
import { pdppRequest, stop } from "@pdpp/conformance-suite";

type Captured = Awaited<ReturnType<NonNullable<ResourcesFamily["capturedLocalTokenValidation"]>>>;

/**
 * The longest the kit waits in real time for the bearer's own expiry. 125 s fits the 100 s token of the short-lifetime
 * boot. The product's default token lifetime is one hour (core `DEFAULT_ACCESS_TOKEN_TTL_SECONDS`), so a run on the
 * default (PDPP_VANA_DEFAULT_TOKEN_LIFETIME=1, see `waitLimitMs`) allows 3,900,000 ms: the hour and a margin.
 */
const SHORT_WAIT_LIMIT_MS = 125_000;
const DEFAULT_LIFETIME_WAIT_LIMIT_MS = 3_900_000;
export const waitLimitMs = (env: NodeJS.ProcessEnv = process.env): number =>
  env.PDPP_VANA_DEFAULT_TOKEN_LIFETIME === "1" ? DEFAULT_LIFETIME_WAIT_LIMIT_MS : SHORT_WAIT_LIMIT_MS;
/** Past `exp` by this much before the deciding read, so a whole-second `exp` is clearly behind it. */
const PAST_EXP_MS = 1_500;
const FORM = { "content-type": "application/x-www-form-urlencoded" } as const;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function vanaLocalLifetime(
  base: string,
  http: typeof fetch,
  family: () => ResourcesFamily,
  ownerBearer: () => Promise<string | undefined>
): () => Promise<Captured> {
  return async () => {
    const owner = await ownerBearer();
    if (owner === undefined) {
      throw stop.control("resources.capturedLocalTokenValidation", "An owner bearer the server's introspection route accepts");
    }
    const resource = family();
    const { instances, streams } = resource.fixture.cast;
    const declared = resource.fixture.streams.find(({ name }) => name === streams.primary);
    const fields = [...new Set([...(declared?.requiredFields ?? []), "id", "title"])];
    const issued: ResourceGrant = await resource.grant([{ name: streams.primary, fields, instanceIds: [instances.first] }]);
    const { token } = issued;
    const introspected = await pdppRequest(base, "/pdpp/v1/introspect", {
      method: "POST",
      token: owner,
      headers: FORM,
      body: new URLSearchParams({ token }).toString(),
      fetch: http,
    });
    const answer = typeof introspected.json === "object" && introspected.json !== null ? (introspected.json as Record<string, unknown>) : {};
    const exp = answer.exp;
    if (introspected.status !== 200 || answer.active !== true || typeof exp !== "number" || !Number.isFinite(exp)) {
      return null;
    }
    const expiresAt = exp * 1000;
    if (expiresAt - Date.now() > waitLimitMs()) {
      return null;
    }
    const read = () =>
      pdppRequest(base, `/v1/streams/${encodeURIComponent(streams.primary)}/records`, {
        token,
        headers: { "PDPP-Version": "0.1" },
        query: { limit: "1" },
        fetch: http,
      });
    const validationStartedAt = Date.now();
    const control = await read();
    if (control.status !== 200) {
      return null;
    }
    const wait = expiresAt + PAST_EXP_MS - Date.now();
    if (wait > 0) {
      await sleep(wait);
    }
    const decisionAt = Date.now();
    const decided = await read();
    return {
      lifetime: {
        independentlyCorrelated: true,
        validationStartedAt,
        decisionAt,
        expiresAt,
        withinWindowControl: control.status === 200,
        use: decided.status === 200 ? "used-original-result" : decided.status === 401 || decided.status === 403 ? "refused-expired-result" : "not-established",
        status: decided.status,
      },
    };
  };
}
