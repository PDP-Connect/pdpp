// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product restored from a backup issues no owner token until the owner re-establishes its authorization history, so the
// owner's own pages are refused until then. The owner's history read says whether that is the state the product is in;
// the owner's declared recovery ends it. Both are the kit's declared routes; a kit without them has no such state to read.

import { baseValues, defaultOwnerSourceValues, type KitRun, routeContext } from "./kit-config.ts";
import { recordRestoreCredential, restoreStage } from "../restore-timeline.ts";
import { adoptedBootGeneration } from "./run-secrets-refresh.ts";
import { plainObject } from "./reply-reading.ts";
import { callRoute, expandAddress, kitFault, type RouteTemplate } from "./route-template.ts";

type HistoryRoute = "lifecycleHistory" | "lifecycleReestablish" | "ownerGrants";

/**
 * These protected controls start from the owner's independently provisioned bootstrap credential, even while the AS fails
 * closed. A route that names `{ownerToken}` cannot start there, so it is refused.
 */
export function bootstrapHistoryRoute(run: KitRun, name: HistoryRoute): RouteTemplate | undefined {
  const route = run.parameters.routes?.[name];
  if (route?.as !== "owner" || route.method.toUpperCase() !== (name === "lifecycleReestablish" ? "POST" : "GET")) return undefined;
  return /\{ownerToken\??\}/u.test(JSON.stringify([route.url, route.headers, route.body])) ? undefined : route;
}

/**
 * The read that proves the owner's access after a restart. A product that detects some restore answers whether its history
 * is current. One that states it detects none (`detectedRestorePaths: []`) has no such answer, so its owner-only grant list,
 * read with the credential of the new start, is the proof. A kit that says neither gives none.
 */
export function ownerProofRoute(run: KitRun): "lifecycleHistory" | "ownerGrants" | undefined {
  if (bootstrapHistoryRoute(run, "lifecycleHistory")) return "lifecycleHistory";
  return run.parameters.detectedRestorePaths?.length === 0 && bootstrapHistoryRoute(run, "ownerGrants") ? "ownerGrants" : undefined;
}

export async function sendBootstrapHistory(run: KitRun, name: HistoryRoute) {
  const route = bootstrapHistoryRoute(run, name);
  if (!route) throw kitFault(name, "owner history control requires an independent protected bootstrap route");
  const context = routeContext(run);
  const values = { ...baseValues(run), ...defaultOwnerSourceValues(run) };
  const target = new URL(expandAddress(route.url, values, context.secrets));
  const bootstrap = () => Boolean(context.credentials.owner || context.cookies?.owner?.origin === target.origin);
  if (!bootstrap()) await context.renew?.("owner");
  const bearer = Boolean(context.credentials.owner);
  recordRestoreCredential(bearer ? "bootstrap-bearer" : bootstrap() ? "owner-cookie" : "none", bearer ? adoptedBootGeneration(run) : undefined);
  if (!bootstrap()) throw kitFault(name, "owner history control has no bootstrap credential");
  // The bootstrap credential is asked first. A product that takes it only to mint answers 401 here; the running product is
  // then asked for one new owner token. `routeContext` made this minter for this call, so no token from before a restore
  // can be sent. A product that issues none while its history is unavailable leaves the 401 standing.
  const { mintOwnerToken: mint, scopedOwnerFirst: _scoped, ...rest } = context;
  const independent = { ...rest, ...(mint && { mintOwnerToken: async (asked: Parameters<typeof mint>[0]) => {
    const token = await mint(asked);
    recordRestoreCredential("minted-owner-token", bearer ? adoptedBootGeneration(run) : undefined);
    return token;
  } }) };
  return await restoreStage(name === "lifecycleReestablish" ? "history-repair" : "protected-read",
    () => callRoute(route, values, independent), (value) => value.reply.status);
}

/** True only when the owner's history read answers 200 with `current: false`; false when the route is not declared or does not answer. */
export async function historyNotCurrent(run: KitRun): Promise<boolean> {
  try {
    const sent = await sendBootstrapHistory(run, "lifecycleHistory");
    return sent.reply.status === 200 && plainObject(sent.reply.json).current === false;
  } catch {
    return false;
  }
}

/** The owner's declared recovery of a history found not current. True when the product answered 2xx. */
export async function reestablishHistory(run: KitRun): Promise<boolean> {
  try {
    const sent = await sendBootstrapHistory(run, "lifecycleReestablish");
    return sent.reply.status >= 200 && sent.reply.status < 300;
  } catch {
    return false;
  }
}

/**
 * The owner's page opened once, and once more after the owner's declared recovery when the page showed no review
 * ("stuck") because the product's history is not current. A page that showed a review, or a product whose history is
 * current, is the first opening as it came.
 */
export async function openRecovering<T extends { readonly outcome: { readonly kind: string } }>(run: KitRun, open: () => Promise<T>): Promise<T> {
  const first = await open();
  if (first.outcome.kind !== "stuck") return first;
  const notCurrent = await historyNotCurrent(run);
  process.stderr.write(`owner page showed no review; history ${notCurrent ? "not current" : "current or unread"}\n`);
  if (notCurrent && (await reestablishHistory(run))) return await open();
  return first;
}
