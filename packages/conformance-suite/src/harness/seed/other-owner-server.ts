// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A second throwaway server run by a different owner, for a product that serves exactly one owner per server (the kit
// declares `ownerSubjects: "single"`). The run's case channel starts a second instance of the kit's own launcher; each
// instance holds its own owner, so no kit code is needed. The suite seeds the second server with the same cast and reads
// it back with that server's own owner credential (adapter contract section 4.2, `ownerSubjects`).

import type { SecondInstance } from "../case-channel-client.ts";
import { CaseStop, stop } from "../case-stop.ts";
import type { OtherOwnerServer } from "../families/resources.ts";
import type { GrantRequest, IssuedGrant } from "../adapter.ts";
import { type KitRun, secretOf } from "../kit/kit-config.ts";
import { secondRunOf } from "../families/flip-auth-privacy.ts";

/** Reject a repeated endpoint or a reused declared owner before attempting to seed the second instance. */
export function otherOwnerSetupProblem(primary: KitRun, secondary: KitRun): "endpoint" | "subject" | "callback" | undefined {
  const endpoints = ["as", "rs"] as const;
  let checked = false;
  for (const name of endpoints) {
    const first = primary.bases[name];
    if (!first) continue;
    const second = secondary.bases[name];
    const firstUrl = URL.parse(first);
    const secondUrl = second ? URL.parse(second) : null;
    if (!firstUrl || !secondUrl || firstUrl.origin === secondUrl.origin) return "endpoint";
    checked = true;
  }
  if (!checked) return "endpoint";
  const primaryCallback = primary.bases.callback;
  if (primaryCallback) {
    const secondCallback = secondary.bases.callback;
    const first = URL.parse(primaryCallback);
    const next = secondCallback ? URL.parse(secondCallback) : null;
    if (!first || !next || first.origin === next.origin) return "callback";
  }
  const primarySubject = primary.parameters.identities?.owner?.subject;
  const secondarySubject = secondary.parameters.identities?.owner?.subject;
  if (primarySubject || secondarySubject) {
    const a = secretOf(primarySubject, primary.secrets);
    const b = secretOf(secondarySubject, secondary.secrets);
    if (!(a && b) || a === b) return "subject";
  }
  return undefined;
}

/** A preregistered client cannot use an arbitrary port if the allocated listener failed to bind. */
export function matchesPreregisteredCallback(run: KitRun, redirectUri: string): boolean {
  const callback = run.bases.callback;
  if (!callback || !run.parameters.clients?.some(({ registration }) => registration === "preregistered")) return true;
  const allocated = URL.parse(callback);
  const actual = URL.parse(redirectUri);
  return allocated !== null && actual !== null && allocated.origin === actual.origin;
}

/** As for the primary kit, a multi-instance owner picks an instance of its own seed. */
export function secondOwnerInstancePicker(run: Pick<KitRun, "multiInstance">, seededFirst: string | undefined) {
  if (!run.multiInstance) return {};
  if (!seededFirst) throw stop.control("lifecycleDeployment.issue.secondOwner.seeded-instance",
    "The isolated owner's first seeded connection, to select it on the product's ordinary account picker");
  return { ownerInstance: async () => seededFirst };
}

/** Give the runner a precise prerequisite without writing raw page text, URLs, or session values. */
export async function atOtherOwnerPageStage<T>(stage: "sign-in" | "review", operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!(error instanceof CaseStop) || error.outcome.reason.code !== "control:kit.pages") throw error;
    const typed = stop.control(`lifecycleDeployment.issue.secondOwner.pages-${stage}`,
      stage === "sign-in" ? "The second owner's declared sign-in did not complete on the isolated instance"
        : "The second owner's ordinary consent review did not complete on the isolated instance");
    // biome-ignore lint/style/useErrorCause: the page stop's own text must not travel with the retyped stop.
    throw new CaseStop(typed.outcome, error.exchange ? { exchange: error.exchange } : undefined);
  }
}

/** What seeding the second server yields: a stream the second owner's read lists, and that owner's bearer. */
export interface SeededOtherOwner {
  readonly ownerToken: string;
  readonly stream: string;
}

export interface OtherOwnerChannel {
  readonly abilities: () => Promise<{ readonly secondInstance: boolean }>;
  readonly secondInstance: () => Promise<SecondInstance>;
}

/**
 * The opener the resources family offers as `openOtherOwnerServer`. Null when the run's channel cannot start a second
 * instance. The caller closes the server it is given; a failure while seeding stops the second instance before it throws.
 */
export function otherOwnerServerOpener(options: {
  readonly channel: OtherOwnerChannel | undefined;
  readonly queryBase: string;
  readonly run: KitRun;
  readonly seed: (second: KitRun, queryBase: string) => Promise<SeededOtherOwner>;
}): () => Promise<(OtherOwnerServer & { readonly close: () => Promise<void> }) | null> {
  const { channel, queryBase, run, seed } = options;
  const path = new URL(queryBase);
  return async () => {
    if (channel === undefined || !(await channel.abilities()).secondInstance) return null;
    const second = await channel.secondInstance();
    try {
      const secondRun = secondRunOf(run, second);
      const root = secondRun.bases.rs ?? secondRun.bases.as;
      if (root === undefined) return null;
      // The second server answers at its own address, on the same path the first one's Core routes use.
      const base = `${root.replace(/\/+$/u, "")}${path.pathname.replace(/\/+$/u, "")}`;
      const seeded = await seed(secondRun, base);
      return { queryBase: base, ownerToken: seeded.ownerToken, stream: seeded.stream, close: async () => void (await second.stop()) };
    } catch (error) {
      await second.stop().catch(() => undefined);
      throw error;
    }
  };
}

/**
 * The `issueOtherOwnerGrant` hook for lifecycle members (flip-life-members.ts), for a product that serves one
 * owner per server: the first issue starts one second instance, `prepare` builds that run's own grant issuance
 * (its journey, seeded cast and source), and later issues reuse it. Null when the run's channel cannot start a
 * second instance, so the caller keeps its existing missing-input stop. `close` stops the second instance once;
 * a failed `prepare` stops it and clears the cache, so a later issue may retry from a fresh instance.
 */
export function otherOwnerGrantIssuer(options: {
  readonly channel: OtherOwnerChannel | undefined;
  readonly run: KitRun;
  readonly prepare: (secondRun: KitRun) => Promise<(wanted: GrantRequest) => Promise<IssuedGrant | null>>;
}): {
  readonly issueOtherOwnerGrant: (wanted: GrantRequest) => Promise<IssuedGrant | null>;
  readonly close: () => Promise<void>;
} {
  let cached: Promise<{ readonly second: SecondInstance; readonly issue: (wanted: GrantRequest) => Promise<IssuedGrant | null> } | null> | undefined;
  const open = async () => {
    if (options.channel === undefined || !(await options.channel.abilities()).secondInstance) return null;
    const second = await options.channel.secondInstance();
    try {
      return { second, issue: await options.prepare(secondRunOf(options.run, second)) };
    } catch (error) {
      await second.stop().catch(() => undefined);
      throw error;
    }
  };
  return {
    issueOtherOwnerGrant: async (wanted) => {
      cached ??= open().catch((error: unknown) => {
        cached = undefined;
        throw error;
      });
      const opened = await cached;
      return opened === null ? null : opened.issue(wanted);
    },
    close: async () => {
      const opened = await cached?.catch(() => null);
      cached = undefined;
      if (opened) await opened.second.stop();
    },
  };
}
