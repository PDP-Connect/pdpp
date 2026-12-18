// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The product's own answer to a request its consent page could not show. A page maps every error it does not know to one
// generic message, so a request the product refused by name (a grant over two accounts of one stream, which Core does not
// oblige it to offer) reaches the owner as "Request could not be completed". The kit's `reviewRead` route returns that same
// answer as data. When the owner's pages stop on a request that lists several accounts of one stream, the suite reads the
// review once through that route and takes the product's fan-in refusal from it. Nothing is guessed: any other reply,
// a page that names no session, or a route the kit does not declare, leaves the page failure as it was.

import { ProductAnswer, registeredCode } from "../product-answer.ts";
import type { ResourceStreamSelection } from "../families/resources.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute } from "../kit/route-template.ts";

/** The one named refusal Core lets a product give a grant over several accounts of one stream (Core 1398, 1184). */
const FAN_IN_REFUSAL = "unsupported_instance_fan_in";
const SESSION_ID = /^[A-Za-z0-9_-]{8,128}$/u;

/** The consent session a page names as the last segment of its path, or undefined when the path names none. */
export function sessionIdOfPage(pathname: string | undefined): string | undefined {
  const last = (pathname ?? "").split("/").filter((part) => part !== "").pop();
  return last !== undefined && SESSION_ID.test(last) ? last : undefined;
}

/** True when the request lists more than one account of a stream: the only request a product may refuse as fan-in. */
export const listsSeveralAccounts = (selection: readonly ResourceStreamSelection[]): boolean =>
  selection.some(({ instanceIds }) => instanceIds.length > 1);

/** The product's refusal of the request as the review route returns it, or undefined when it gives none. */
export async function reviewRefusalAfterPage(options: {
  readonly run: KitRun;
  readonly selection: readonly ResourceStreamSelection[];
  readonly pagePath: string | undefined;
  readonly session: Parameters<typeof routeContext>[1];
}): Promise<ProductAnswer | undefined> {
  const { run, selection, pagePath, session } = options;
  const route = run.parameters.routes?.reviewRead;
  const sessionId = sessionIdOfPage(pagePath);
  if (!(route && sessionId && listsSeveralAccounts(selection))) return undefined;
  try {
    const read = await callRoute(route, { ...baseValues(run), sessionId }, routeContext(run, session));
    if (read.reply.status === 400 && registeredCode(read.reply.json) === FAN_IN_REFUSAL) {
      return new ProductAnswer("issueGrant", { status: read.reply.status, body: read.reply.json });
    }
  } catch {
    // The route could not be read: the page failure stands.
  }
  return undefined;
}
