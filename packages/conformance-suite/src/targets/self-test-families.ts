// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The case families for the suite's in-process self-test target.
//
// The bundled target is a self-test of the suite (README "Fixture" row). Its loopback server,
// self-test-server.ts, serves the legacy cases only: it has no pushed requests, owner review,
// producer interface, second instance or blob store, so it cannot be the subject of the family
// cases. The suite already holds a conforming in-process implementation of each family surface,
// the stand-in its own calibration tests run every family case against with no fault set. This
// module supplies those stand-ins, fault-free, so the bundled report shows each family case
// running end to end and states the result it reached. Each case gets a fresh stand-in, as the
// calibration tests do, so no case sees another's grants or writes.

import type { FamilyCaseNeeds } from "../harness/adapter.ts";
import { startClientFixture } from "../harness/client-adapter.ts";
import type { AuthorizationFamily } from "../harness/families/authorization.ts";
import type { ResourceStandIn, ResourcesFamily } from "../harness/families/resources.ts";
import type { TokenLifecycleFamily } from "../harness/families/tokens.ts";
import type { FamilyAdapters } from "../harness/family.ts";
import { createAuthorizationStandIn } from "../harness/standins/authorization.ts";
import { openStandInOwnerLifecycle } from "../harness/standins/owner-lifecycle-adapter.ts";
import { startResourceStandIn } from "../harness/standins/resources.ts";

/**
 * Stated on the whole subject and on every family the self-test supplies, so a reader of any part of its
 * report knows what the verdicts describe.
 */
export const SELF_TEST_LIMIT =
  "This is the suite's self-test: every case runs against the suite's own fault-free in-process stand-ins, a fresh one per family case. The verdicts show the suite's cases and oracles working end to end; they make no claim about any deployed implementation.";

/** The synthetic start time the authorization stand-in also uses; the token stand-in advances from it on request. */
const SYNTHETIC_START = Date.parse("2026-12-01T00:00:00Z");

/** The token stand-in's clock: held at one instant, or the running clock for a case that waits for a grant to end. */
export const tokenClockOptions = (realTime?: boolean): { readonly clock?: () => number } =>
  realTime ? {} : { clock: () => SYNTHETIC_START };
/** A registered client that authenticates at the token endpoint, as a deployment's own client would; a case that needs one says so. */
const CONFIDENTIAL_CLIENT = { clientId: "fixture-client", clientSecret: "synthetic + secret" };

type Supplied = {
  -readonly [Kind in "authorization" | "resources" | "tokens"]: FamilyAdapters[Kind];
};
type SuppliedKind = keyof Supplied;

/** The stand-in's own object, with the bundled target's limit added to the limits it states. */
function withLimit<Family extends { readonly limits: readonly string[] }>(family: Family): Family {
  const limits = [...family.limits, SELF_TEST_LIMIT];
  return new Proxy(family, {
    get: (target, property) => (property === "limits" ? limits : Reflect.get(target, property, target)),
  });
}

export class SelfTestFamilies {
  private readonly current: Partial<Supplied> = {};
  private readonly closers: Partial<Record<SuppliedKind, () => Promise<void>>> = {};

  /** `positiveCacheSeconds` shortens how long the resource stand-in caches an introspection answer (default: its own 60). */
  private readonly positiveCacheSeconds: number | undefined;

  constructor(positiveCacheSeconds?: number) {
    // Not a parameter property: the kit runs this file under Node's type stripping, which does not support them.
    this.positiveCacheSeconds = positiveCacheSeconds;
  }

  /** The families in use by the current case. A family no case has asked for yet is absent. */
  get families(): Partial<FamilyAdapters> {
    return this.current;
  }

  /** Replace the stand-in for `kind` with a fresh one. Other families keep theirs. */
  async begin(kind: keyof FamilyAdapters, options: FamilyCaseNeeds = {}): Promise<void> {
    if (!(kind === "authorization" || kind === "resources" || kind === "tokens")) {
      return;
    }
    await this.closeOne(kind);
    if (kind === "authorization") {
      this.current.authorization = withLimit<AuthorizationFamily>(
        createAuthorizationStandIn(undefined, options.ownerAcceptsDeclaration ? { declarationAcceptance: "owner" } : {})
      );
    } else if (kind === "resources") {
      const standIn: ResourceStandIn = await startResourceStandIn(
        undefined,
        undefined,
        this.positiveCacheSeconds === undefined ? {} : { positiveCacheSeconds: this.positiveCacheSeconds }
      );
      this.closers.resources = () => standIn.close();
      this.current.resources = withLimit<ResourcesFamily>(standIn);
    } else {
      // A case that waits for a grant to end by the clock gets the real one; the others keep a held instant so a
      // grant lifetime or a cache lapse they read is the same on every run.
      const peer = await startClientFixture(
        undefined,
        options.confidentialClient ? CONFIDENTIAL_CLIENT : undefined,
        undefined,
        undefined,
        tokenClockOptions(options.realTime)
      );
      this.closers.tokens = () => peer.close();
      // The owner-lifecycle fixture is a second server with its own clock. A real-time case needs that one on the real
      // clock too, because the grants it issues are the ones that must end.
      const tokens: TokenLifecycleFamily = options.realTime
        ? {
            ...peer.tokenLifecycle,
            openOwnerLifecycle: () => openStandInOwnerLifecycle(startClientFixture, undefined, { realClock: true }),
          }
        : peer.tokenLifecycle;
      this.current.tokens = withLimit<TokenLifecycleFamily>(tokens);
    }
  }

  async close(): Promise<void> {
    await Promise.all((["authorization", "resources", "tokens"] as const).map((kind) => this.closeOne(kind)));
  }

  private async closeOne(kind: SuppliedKind): Promise<void> {
    const close = this.closers[kind];
    delete this.closers[kind];
    delete this.current[kind];
    await close?.();
  }
}
