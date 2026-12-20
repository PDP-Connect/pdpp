// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product restored from a backup issues no owner token until the owner re-establishes its authorization history, so the
// owner's own pages are refused until then. The owner's history read says whether that is the state the product is in;
// the owner's declared recovery ends it. Both are the kit's declared routes; a kit without them has no such state to read.

import { baseValues, defaultOwnerSourceValues, type KitRun, routeContext } from "./kit-config.ts";
import { plainObject } from "./reply-reading.ts";
import { callRoute, type RouteTemplate } from "./route-template.ts";

const sendAsOwner = (run: KitRun, route: RouteTemplate) =>
  callRoute(route, { ...baseValues(run), ...defaultOwnerSourceValues(run) }, routeContext(run));

/** True only when the owner's history read answers 200 with `current: false`; false when the route is not declared or does not answer. */
export async function historyNotCurrent(run: KitRun): Promise<boolean> {
  const { lifecycleHistory } = run.parameters.routes ?? {};
  if (lifecycleHistory === undefined) return false;
  try {
    const sent = await sendAsOwner(run, lifecycleHistory as RouteTemplate);
    return sent.reply.status === 200 && plainObject(sent.reply.json).current === false;
  } catch {
    return false;
  }
}

/** The owner's declared recovery of a history found not current. True when the product answered 2xx. */
export async function reestablishHistory(run: KitRun): Promise<boolean> {
  const { lifecycleReestablish } = run.parameters.routes ?? {};
  if (lifecycleReestablish === undefined) return false;
  try {
    const sent = await sendAsOwner(run, lifecycleReestablish as RouteTemplate);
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
