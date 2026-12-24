// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The introspection facet of a co-located product (Core 1957, 2006, 2018: a co-located resource server resolves the token
// context "through a local equivalent"), built from what a kit declares. A separated deployment has an authorization server
// whose answers a cooperating peer can change and whose lookups can be captured. A co-located product has neither: its
// resource server reads the stored state of the grant in its own process. The suite therefore changes that state, and
// reads what the product says about it, only through controls the kit declares:
//
//   - `routes.introspect`, the product's own answer to a token question (the owner's credential asks);
//   - the client's own revocation of its access token at the discovery document's `revocation_endpoint` (RFC 7009), or
//     else `routes.grantEnd`, the owner's ordinary ending of a grant: either makes the bearer inactive;
//   - the launcher's `fault` verb (contract 6.4), which changes the stored record of one grant as a writer of another kind
//     would leave it, and brings the product back. A product that declares no `fault` verb gets no stored change, and a case
//     that needs one stops `not-run` naming it.
//
// The facet never edits a reply and never judges a read. Each change is confirmed by the product's own introspection (an
// ending) or by the launcher's own read-back (a stored change), and a change that cannot be confirmed stops the case with
// the control named. The protected reads the suite makes are watched on the suite's own wire (`observeRequests`); right
// after each answer the product is asked what it says of the bearer, so a case can compare the answer it got with the
// product's own resolution of that bearer at that moment (`localAuthorization`). Time is never moved: `advance` waits.

import { createHash } from "node:crypto";
import { stop } from "../case-stop.ts";
import type {
  IntrospectionAnswerChange,
  ResourceGrant,
  ResourceIntrospectionFacet,
  ResourceProtectedRequest,
  StoredChange,
} from "../families/resources.ts";
import { observeRequests } from "../http.ts";
import { STORED_CHANGES } from "../case-channel-client.ts";

/** The longest advance the facet waits out in real time. */
export const REAL_WAIT_LIMIT_SECONDS = 120;
/** An "exp-absent" bearer must expire later than this many seconds after the read, so the 60-second bound alone decides. */
const EXP_ABSENT_MIN_SECONDS = 65;
/** An "exp-soon" bearer is waited on until its exp is this many seconds away. */
const EXP_SOON_SECONDS = 12;

export interface LocalIntrospectionParts {
  /** The product's answer to a token question (`routes.introspect`). */
  readonly introspect: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
  /** The product's answers for the owner's token of each source the owner holds. */
  readonly ownerContexts?: ResourceIntrospectionFacet["ownerContexts"];
  /** The four AS-29 grants through this facet's introspect route; built by the target, which holds the journey and seed. */
  readonly pairwiseCaptures?: ResourceIntrospectionFacet["pairwiseCaptures"];
  /** The owner's ending of a grant (`routes.grantEnd`, disposition keep). */
  readonly endGrant?: (grantId: string, disposition: "keep" | "delete") => Promise<void>;
  /**
   * The client's own RFC 7009 revocation of its access token (the authorization server's `revocation_endpoint`). The way a
   * bearer is made inactive when the product offers it: the product then answers the read as it answers any token it no
   * longer accepts, not as it answers a grant the owner ended (which Core 8.1-4 reads differently).
   */
  readonly revokeAccessToken?: (token: string, clientId: string | undefined) => Promise<"revoked" | "not-offered">;
  /** The launcher's `fault` verb through the run's case channel; absent when the run offers none. */
  readonly storedFault?: (change: string, grantId: string, selector?: string) => Promise<{ readonly before?: unknown; readonly after?: unknown }>;
  /** The server's outbound internet connections, from a host trace the launcher keeps (configuration `traceConnects`). */
  readonly outbound?: NonNullable<ResourceIntrospectionFacet["outbound"]>;
  /** The product started again with a short access-token lifetime on its own state folder, for the bearer an "exp-soon" case waits on. */
  readonly shortenTokens?: () => Promise<void>;
  /** The resource server's query base: the protected reads under it are the ones watched. */
  readonly queryBase: string;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

interface Resolved {
  readonly active: boolean | undefined;
  readonly kind?: unknown;
  readonly clientId?: string;
  readonly grantId?: string;
  readonly expiresIn?: number;
}

const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The stored changes of a token's own kind, which an owner's bearer (no grant) can take too. */
const TOKEN_KIND_CHANGES: ReadonlySet<string> = new Set(["kind-unknown", "kind-case"]);

/** Only for callers with independent local-resolution evidence; never infer that from routes.introspect. */
export function kitLocalIntrospection(parts: LocalIntrospectionParts): ResourceIntrospectionFacet {
  const sleep = parts.sleep ?? wait;
  const now = parts.now ?? Date.now;
  const queryBase = URL.parse(parts.queryBase);

  const resolve = async (token: string): Promise<Resolved> => {
    const answer = await parts.introspect(token);
    const body = answer.status === 200 ? object(answer.body) : {};
    const exp = body.exp;
    return {
      active: typeof body.active === "boolean" ? body.active : undefined,
      kind: body.pdpp_token_kind,
      ...(typeof body.grant_id === "string" ? { grantId: body.grant_id } : {}),
      ...(typeof body.client_id === "string" ? { clientId: body.client_id } : {}),
      ...(typeof exp === "number" && Number.isFinite(exp) ? { expiresIn: exp - now() / 1000 } : {}),
    };
  };

  const needGrant = async (token: string, change: string): Promise<string> => {
    const answer = await resolve(token).catch(() => undefined);
    if (answer?.active !== true || answer.kind !== "client" || answer.grantId === undefined) {
      throw stop.control(
        `resources.introspection.answer.${change}`,
        "A client bearer the product's own introspection reports active, with the grant it was issued under"
      );
    }
    return answer.grantId;
  };

  const endGrant = async (grantId: string, token: string): Promise<void> => {
    if (!parts.endGrant) {
      throw stop.control(
        "resources.introspection.answer.inactive",
        "The owner's ending of a grant (parameters.routes.grantEnd), to make the bearer inactive"
      );
    }
    await parts.endGrant(grantId, "keep");
    // A 2xx from the ending route is not proof: observe the product.
    if ((await resolve(token)).active !== false) {
      throw stop.control(
        "resources.introspection.answer.inactive",
        "An ending of the grant after which the product's own introspection answers active:false for the bearer"
      );
    }
  };

  /** True when the client's revocation was offered and made; false when the product advertises no revocation endpoint. */
  const revokeBearer = async (token: string, clientId: string | undefined): Promise<boolean> => {
    if ((await (parts.revokeAccessToken as NonNullable<typeof parts.revokeAccessToken>)(token, clientId)) === "not-offered") {
      return false;
    }
    // A 2xx from the revocation is not proof either: observe the product.
    if ((await resolve(token)).active !== false) {
      throw stop.control(
        "resources.introspection.answer.inactive",
        "A revocation of the access token after which the product's own introspection answers active:false for the bearer"
      );
    }
    return true;
  };

  const inactive = async (token: string): Promise<void> => {
    // The bearer must be active before the ending, or a no-op ending would look like one.
    await needGrant(token, "inactive");
    const held = await resolve(token);
    if (parts.revokeAccessToken && (await revokeBearer(token, held.clientId))) {
      return;
    }
    await endGrant(held.grantId as string, token);
  };

  // Protected reads the suite made, with what the product said of the bearer right after it answered. The observer is
  // awaited by the suite's request, so an entry is complete before the case sees the reply.
  const seen: ResourceProtectedRequest[] = [];
  let armed = false;
  let next = 0;
  const arm = (): void => {
    if (armed || !queryBase) return;
    armed = true;
    observeRequests(async (event) => {
      const url = URL.parse(event.url);
      if (
        !(
          event.method === "GET" &&
          event.bearer !== undefined &&
          url !== null &&
          url.origin === queryBase.origin &&
          url.pathname.startsWith(`${queryBase.pathname.replace(/\/$/u, "")}/streams`)
        )
      ) {
        return;
      }
      const local = await resolve(event.bearer).catch(() => undefined);
      seen.push({
        at: event.startedAt,
        inbound: (next += 1),
        path: url.pathname,
        status: event.status,
        ...(local?.active === undefined
          ? {}
          : { localAuthorization: { active: local.active, ...(local.expiresIn === undefined ? {} : { expiresIn: local.expiresIn }) } }),
      });
    });
  };

  const stored =
    (change: string) =>
    async (token: string, selector?: string): Promise<StoredChange> => {
      if (!parts.storedFault) {
        throw stop.control(
          `resources.introspection.answer.${change}`,
          "A launcher `fault` verb that changes the stored record of a grant and brings the product back (contract 6.4)"
        );
      }
      // An owner's bearer has no grant: the stored token is named by the digest of the bearer instead (contract 6.4).
      const grantId = TOKEN_KIND_CHANGES.has(change) && (await resolve(token).catch(() => undefined))?.kind === "owner" ? `token:${createHash("sha256").update(token).digest("hex")}` : await needGrant(token, change);
      try {
        const done = await parts.storedFault(change, grantId, selector);
        return { before: done.before, after: done.after };
      } catch (error) {
        throw stop.control(`resources.introspection.answer.${change}`, error instanceof Error ? error.message : String(error));
      }
    };

  const expAnswer = async (token: string, change: "exp-absent" | "exp-soon"): Promise<undefined> => {
    let current = await resolve(token).catch(() => undefined);
    if (current?.active !== true) {
      throw stop.control(`resources.introspection.answer.${change}`, "A bearer the product's own introspection reports active");
    }
    if (change === "exp-absent") {
      if (current.expiresIn !== undefined && current.expiresIn <= EXP_ABSENT_MIN_SECONDS) {
        throw stop.control(
          "resources.introspection.answer.exp-absent",
          `A bearer with no exp, or one more than ${EXP_ABSENT_MIN_SECONDS} s away, so that only the 60-second bound decides`
        );
      }
      return undefined;
    }
    if (current.expiresIn === undefined) {
      throw stop.control("resources.introspection.answer.exp-soon", "A bearer whose introspection names an exp to wait for");
    }
    const seconds = current.expiresIn - EXP_SOON_SECONDS;
    if (seconds > REAL_WAIT_LIMIT_SECONDS) {
      throw stop.control(
        "resources.introspection.answer.exp-soon",
        `A bearer whose exp is at most ${REAL_WAIT_LIMIT_SECONDS + EXP_SOON_SECONDS} s away (an access token lifetime of about two minutes); the suite waits at most ${REAL_WAIT_LIMIT_SECONDS} s and never moves the product's clock`
      );
    }
    if (seconds > 0) await sleep(Math.ceil(seconds * 1000));
    current = await resolve(token).catch(() => undefined);
    if (current?.active !== true || current.expiresIn === undefined || current.expiresIn <= 2 || current.expiresIn > EXP_SOON_SECONDS + 8) {
      throw stop.control(
        "resources.introspection.answer.exp-soon",
        "A bearer the product's own introspection still reports active with an exp a few seconds away"
      );
    }
    return undefined;
  };

  const answer = async (token: string, change: IntrospectionAnswerChange, selector?: string): Promise<void | StoredChange> => {
    if (change === "exp-absent" || change === "exp-soon") return expAnswer(token, change);
    if (change === "inactive") return inactive(token);
    if (STORED_CHANGES.has(change)) return stored(change)(token, selector);
    throw stop.control(
      `resources.introspection.answer.${change}`,
      "A cooperating authorization server control for an introspection answer this product gives only for a token it holds"
    );
  };

  return {
    // A co-located server resolves each bearer in its own process: no RS-to-AS call exists to capture.
    localEquivalent: true,
    // The facet never moves the product's clock: a short advance waits that many seconds of real time.
    advance: async (seconds) => {
      if (!(Number.isFinite(seconds) && seconds >= 0 && seconds <= REAL_WAIT_LIMIT_SECONDS)) {
        throw stop.control(
          "resources.introspection.advance",
          `A real-time wait of ${seconds} seconds; the suite waits at most ${REAL_WAIT_LIMIT_SECONDS} seconds and never moves the product's clock`
        );
      }
      await sleep(Math.ceil(seconds * 1000));
    },
    answer,
    introspect: (token) => parts.introspect(token),
    ...(parts.outbound && { outbound: parts.outbound }),
    ...(parts.shortenTokens && { shortenTokens: parts.shortenTokens }),
    ...(parts.ownerContexts && { ownerContexts: parts.ownerContexts }),
    ...(parts.pairwiseCaptures && { pairwiseCaptures: parts.pairwiseCaptures }),
    calls: () => [],
    requests: () => {
      arm();
      return [...seen];
    },
    revoke: async (grant: ResourceGrant) => {
      await endGrant(grant.grantId, grant.token);
    },
  };
}
