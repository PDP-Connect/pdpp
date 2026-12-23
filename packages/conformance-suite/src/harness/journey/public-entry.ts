// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a client sees of a product's entry before any owner has signed in, with the owner's one connection present and
// with it removed (the authorization family's public capability decision, AS-52). The suite, as the client, pushes the
// ordinary valid request through the kit's `pushedRequest` route and opens the kit's `consentEntry` address with no
// credential and without following a redirect, in each state; in the connected state it does so a second time, a second
// apart, so the case can read from the pair which members the product varies per request. The owner's connection is
// removed and put back through the kit's owner routes `instanceDisconnect` and `instanceRegister`; which instances the
// owner may read in each state is read by the suite through Core (`eligibleInstances`), never taken from a route's reply.
//
// This file records what the product answered, as it answered it. It labels no value and names no dependency the product
// consulted; `selectionFixture.publicEntry`'s case decides from the transcripts alone. A kit without either owner route
// gives no `publicEntry`, so the case keeps its not-run reason.

import type { AuthorizationPrivacyTranscript } from "../adapter.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute } from "../kit/route-template.ts";
import type { SelectionFixture } from "../selection-fixture.ts";
import { routeRefusal } from "../seed/record-writes.ts";
import { pushedStartUrl } from "./pushed-request.ts";
import { createHash, randomBytes } from "node:crypto";
import type { PdppResponse } from "../http.ts";

type PublicEntry = NonNullable<SelectionFixture["publicEntry"]>;

const STATE = "synthetic-public-entry-state";
const SECOND_APART_MS = 1_100;
const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

export interface PublicEntryParts {
  /** The kit: its `pushedRequest` route, `consentEntry` address, and the owner routes that remove and restore the connection. */
  readonly run: KitRun;
  /** The ordinary valid request the client makes. The challenge is the suite's own. */
  readonly request: {
    readonly authorizationDetails: readonly unknown[];
    readonly authorizeUrl: string;
    readonly clientId: string;
    readonly redirectUri: string;
  };
  /** The handle of the owner's one instance of the fixture source: the instance the routes remove in the second state. */
  readonly instanceId?: string;
  /**
   * Put the owner's connection in the state, and leave it there; a product that has its own way (the suite's other
   * controls) gives it here and the kit needs no `instanceDisconnect` or `instanceRegister` route. When it is absent the
   * suite removes and restores the connection through those two routes.
   */
  readonly setEligible?: (eligible: boolean) => Promise<void>;
  /** The instances the owner may read now, read through Core with the owner's credential. */
  readonly eligibleInstances: () => Promise<readonly string[]>;
  /** Put the records the removed state erased back, once the connection is registered again (the suite's own seed). */
  readonly restore?: () => Promise<void>;
  /** Sends the signed-out opening of the entry. */
  readonly send?: typeof fetch;
  /** Waits (tests pass a no-op). */
  readonly wait?: (milliseconds: number) => Promise<void>;
}

async function transcriptOf(reply: PdppResponse | Response): Promise<AuthorizationPrivacyTranscript> {
  const headers = reply.headers;
  let text: string;
  let json: unknown;
  if (reply instanceof Response) {
    text = await reply.text();
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  } else {
    ({ text, json } = reply);
  }
  return {
    // A page body stays text, as the product sent it.
    body: json ?? text,
    headers: Object.fromEntries([...headers].map(([name, value]) => [name.toLowerCase(), value])),
    requestState: STATE,
    status: reply.status,
    transactionStates: [],
  };
}

/** The ordinary request, then the entry page for it, as the product answers them with no owner credential. */
async function enter(parts: PublicEntryParts): Promise<readonly AuthorizationPrivacyTranscript[]> {
  const { request, run } = parts;
  const verifier = randomBytes(32).toString("base64url");
  let pushed: PdppResponse | undefined;
  const start = await pushedStartUrl({
    authorizationDetails: request.authorizationDetails,
    authorizeUrl: request.authorizeUrl,
    clientId: request.clientId,
    codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    onPushed: (reply) => {
      pushed = reply;
    },
    redirectUri: request.redirectUri,
    run,
    state: STATE,
    ...(parts.wait && { wait: parts.wait }),
  });
  const first = pushed;
  if (!first) {
    return [];
  }
  const page = await (parts.send ?? fetch)(new Request(start, { credentials: "omit", redirect: "manual" }));
  return [await transcriptOf(first), await transcriptOf(page)];
}

/**
 * `selectionFixture.publicEntry` from the kit's routes, or undefined when the kit cannot remove and restore the owner's
 * connection or push the client's request. The removed state is always left again, even when a step fails.
 */
export function publicEntryFromKit(parts: PublicEntryParts): PublicEntry | undefined {
  const { routes = {}, addresses = {} } = parts.run.parameters;
  const { instanceDisconnect, instanceRegister } = routes;
  const restorable = parts.run.parameters.instanceRemoval !== "retires-handle";
  if (!(routes.pushedRequest && addresses.consentEntry !== undefined && (parts.setEligible || (restorable && instanceDisconnect && instanceRegister && parts.instanceId !== undefined)))) {
    return undefined;
  }
  const values = { ...baseValues(parts.run), ...(parts.instanceId !== undefined && { instance: parts.instanceId, instanceId: parts.instanceId }) };
  const owner = async (name: "instanceDisconnect" | "instanceRegister", route: typeof instanceDisconnect) => {
    if (!route) {
      return;
    }
    const sent = await callRoute(route, values, routeContext(parts.run));
    // A product that already holds the instance answers 409 to its registration: that is the instance being there.
    const there = name === "instanceRegister" && sent.reply.status === 409;
    if ((sent.reply.status < 200 || sent.reply.status >= 300) && !there) {
      throw routeRefusal(name, name === "instanceRegister" ? "instance registration route" : "instance removal route", sent.reply);
    }
  };
  const wait = parts.wait ?? sleep;
  return async (eligible) => {
    if (parts.setEligible) {
      await parts.setEligible(eligible);
    } else if (!eligible) {
      await owner("instanceDisconnect", instanceDisconnect);
    }
    try {
      const eligibleInstances = await parts.eligibleInstances();
      const preAuthentication = await enter(parts);
      let control: readonly AuthorizationPrivacyTranscript[] | undefined;
      if (eligible) {
        await wait(SECOND_APART_MS);
        control = await enter(parts);
      }
      return { eligibleInstances, preAuthentication, ...(control && { control }) };
    } finally {
      if (!eligible) {
        // The removed state erased the owner's records for the source; leave the state as it was found.
        if (parts.setEligible) {
          await parts.setEligible(true);
        } else {
          await owner("instanceRegister", instanceRegister);
        }
        await parts.restore?.();
      }
    }
  };
}
