// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The co-located observation of Core 2732: a resource server "MUST NOT use a result after that lifetime ends, cached or not".
// For a server that resolves a bearer in its own process, the lifetime runs from the start of the validation and never past
// the token's `exp`. On a product started with a short access-token lifetime, the suite does three things and nothing else:
//   1. issues an ordinary client grant and reads the bearer's `exp` from the product's own introspection route;
//   2. reads once while the bearer is valid (the in-window control), noting when it sent the request;
//   3. waits in real time until `exp` has passed, reads again, and notes when it sent that request.
// The product's clock is never moved. The times are the suite's own clock; the expiry is the product's own answer; the
// decision is the status the product returned. `lifetimeDecision` (tests/resource-family-separated.ts) judges them.

import { stop } from "../case-stop.ts";
import type { CapturedLocalTokenValidation, ResourceGrant, ResourcesFamily } from "../families/resources.ts";
import { requestCore } from "../http.ts";

/** The access-token lifetime the suite starts the product with: long enough to read in the window, short enough to wait out. */
export const SHORT_ACCESS_TOKEN_SECONDS = 100;
/** The longest the suite waits in real time for the bearer's own expiry. */
const WAIT_LIMIT_MS = 125_000;
/** Past `exp` by this much before the deciding read, so a whole-second `exp` is clearly behind it. */
const PAST_EXP_MS = 1_500;

export interface LocalLifetimeParts {
  /** The product's answer to a token question under the owner's credential (`routes.introspect`). */
  readonly introspect: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
  readonly queryBase: string;
  /** Start the product again with the short access-token lifetime, on its own state folder. */
  readonly startShortLived: () => Promise<void>;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function capturedLocalLifetime(family: () => ResourcesFamily, parts: LocalLifetimeParts): () => Promise<CapturedLocalTokenValidation | null> {
  const sleep = parts.sleep ?? wait;
  const now = parts.now ?? Date.now;
  return async () => {
    await parts.startShortLived();
    const resource = family();
    const { instances, streams } = resource.fixture.cast;
    const declared = resource.fixture.streams.find(({ name }) => name === streams.primary);
    const fields = [...new Set([...(declared?.requiredFields ?? []), "id", "title"])];
    const issued: ResourceGrant = await resource.grant([{ name: streams.primary, fields, instanceIds: [instances.first] }]);
    const { token } = issued;
    const answer = await parts.introspect(token);
    const body = answer.status === 200 && answer.body !== null && typeof answer.body === "object" ? (answer.body as Record<string, unknown>) : {};
    if (body.active !== true || typeof body.exp !== "number" || !Number.isFinite(body.exp)) {
      throw stop.control(
        "resources.capturedLocalTokenValidation",
        "An introspection answer for the issued bearer with active and a numeric exp, so the suite can read when it ends"
      );
    }
    const expiresAt = body.exp * 1000;
    if (expiresAt - now() > WAIT_LIMIT_MS) {
      throw stop.control(
        "resources.capturedLocalTokenValidation",
        `A bearer that ends within ${WAIT_LIMIT_MS / 1000} seconds: the product started with the short access-token lifetime issued one ending ${Math.round((expiresAt - now()) / 1000)} seconds from now`
      );
    }
    const read = () =>
      requestCore(parts.queryBase, `/streams/${encodeURIComponent(streams.primary)}/records`, { token, headers: { "PDPP-Version": "0.1" }, query: { limit: "1" } });
    const validationStartedAt = now();
    const control = await read();
    if (control.status !== 200) return null;
    const remaining = expiresAt + PAST_EXP_MS - now();
    if (remaining > 0) await sleep(remaining);
    const decisionAt = now();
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
