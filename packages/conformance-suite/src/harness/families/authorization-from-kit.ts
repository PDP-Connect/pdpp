// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The authorization-server family, built by the suite from a product's `parameters.json` (adapter contract
// `pdpp-conformance-controls/2`). The suite sends every authorization request itself, plays the owner on the product's
// own pages in its own browser, and reads what the product sent back to the client on its own listener. The product
// supplies addresses, the client's registration and page tasks. It answers no question for the suite.
//
// A member this file cannot build from those parameters is left out of the family, so a case that needs it stops with
// the member's name (a missing input), never with a verdict.

import { stop } from "../case-stop.ts";
import type { AuthorizationJourney } from "../journey/authorization-journey.ts";
import { enterByApi, sessionOfLocation } from "../journey/api-approval-entry.ts";
import { reviewBySession } from "../journey/api-approval-review.ts";
import type { KitRun } from "../kit/kit-config.ts";
import { plainObject } from "../kit/reply-reading.ts";
import { KIT_SELECTION_FIXTURE } from "../selection-fixture.ts";
import { ProductAnswer, type SentParameters } from "../product-answer.ts";
import { admitDeclarationDocument, declarationDocumentMember } from "../seed/declaration-submit.ts";
import type { SeededSelection } from "../seed/selection-seed.ts";
import type { AuthorizationControls, AuthorizationFamily, AuthorizationOwnerChoice, AuthorizationReview } from "./authorization.ts";

const REQUEST_TIMEOUT_MS = 30_000;

/** An owner's choice that changes what the review shows or approves. Only the plain approval is playable from page tasks alone. */
function needsOwnerChoice(choice: AuthorizationOwnerChoice | undefined): string | undefined {
  if (choice === undefined) {
    return undefined;
  }
  if (choice.streams !== undefined && Object.keys(choice.streams).length > 0) return "owner-review.narrow";
  if (choice.expiresAt !== undefined) return "owner-review.set-expiry";
  if (choice.language !== undefined) return "owner-review.set-language";
  if (choice.representativeSessions !== undefined && choice.representativeSessions.length > 0) {
    return "owner-review.approve-as-grantor";
  }
  return undefined;
}

export interface KitAuthorizationParts {
  /** Open, with the suite's client registered. */
  readonly journey: AuthorizationJourney;
  readonly metadataUrl: string;
  /** What seeding the suite's fixture source did: the source in the product, or the product's own answer that kept it out. */
  readonly selection?: { readonly failure: Error } | { readonly seeded: SeededSelection };
  /** The kit's `authorizationEntry.flow`: the entry the product's client requests take. */
  readonly entryFlow?: "authorization-code" | "pushed-authorization-request" | "device";
  /**
   * The run, when its owner approves by the product's own routes and the kit names the owner's review address
   * (`reviewEntry`): the entry is sent, or played, by journey/api-approval-entry.ts and the review is read from the routes.
   */
  readonly run?: KitRun;
}

/** True when the owner's review of this run is read from the product's routes rather than played on its pages. */
export const reviewsByRoutes = (run: KitRun | undefined): run is KitRun =>
  run?.parameters.authorizationEntry?.flow === "api-approval" && run.parameters.addresses?.reviewEntry !== undefined;

/**
 * What the suite builds from parameters alone. A redirect to the client's address is the product's answer to the
 * owner's decision: the suite's listener received it, and the response handed to a case is that redirect as received.
 */
export function authorizationFamilyFromKit(parts: KitAuthorizationParts): AuthorizationFamily {
  const { journey } = parts;
  const target = journey.client();
  const authorizationEndpoint = new URL(journey.authorizationEndpoint());
  const request = async (outbound: Request): Promise<Response> => {
    if (parts.selection && "failure" in parts.selection) {
      // The seeding step's own stop or product answer, as it was: the cases that need the fixture name it.
      throw parts.selection.failure;
    }
    const url = new URL(outbound.url);
    const atEndpoint = outbound.method === "GET" && url.origin === authorizationEndpoint.origin && url.pathname === authorizationEndpoint.pathname;
    if (atEndpoint && reviewsByRoutes(parts.run)) {
      const entered = await enterByApi({ run: parts.run, request: outbound, session: await journey.signedInOwner(), direct: send });
      if (entered.played !== undefined) played.set(entered.response, { played: entered.played, sent: entered.sent ?? {} });
      return entered.response;
    }
    return send(outbound);
  };
  /** Played client entries: what the suite sent in place of the product's entry, by the response it answered the case with. */
  const played = new WeakMap<Response, { readonly played: string; readonly sent: SentParameters }>();
  const send = async (outbound: Request): Promise<Response> => {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const url = new URL(outbound.url);
    // The authorization endpoint is reached by the owner's browser, which carries the owner's session when the product's
    // owner is signed in (the product's sign-in page set it). A back-channel request (a push, a token request) carries none.
    // The session goes back only to the origin it was opened on, as a browser sends it. That origin and the endpoint are
    // both ones the kit declared, and need not be the issuer's: a product may serve its authorization page elsewhere.
    if (outbound.method === "GET" && url.origin === authorizationEndpoint.origin && url.pathname === authorizationEndpoint.pathname) {
      const session = await journey.signedInOwner();
      if (session !== undefined && session.origin === url.origin) {
        const headers = new Headers(outbound.headers);
        headers.set("cookie", session.cookie);
        return fetch(new Request(outbound, { headers, redirect: "manual", signal }));
      }
    }
    return fetch(new Request(outbound, { redirect: "manual", signal }));
  };
  const review = async (location: string, choice?: AuthorizationOwnerChoice): Promise<AuthorizationReview | null> => {
    if (reviewsByRoutes(parts.run)) {
      const sessionId = sessionOfLocation(parts.run, location);
      if (sessionId === undefined) {
        throw stop.control("owner-review", "A review location at the kit's reviewEntry address, from which the suite reads the pending session");
      }
      return reviewBySession({ run: parts.run, sessionId, session: await journey.signedInOwner(), ...(choice && { choice }) });
    }
    const unplayable = needsOwnerChoice(choice);
    if (unplayable !== undefined) {
      throw stop.control(unplayable, "A page task for this owner choice, which the product's page tasks do not offer");
    }
    const opened = await journey.openReview(location);
    if (opened.outcome.kind === "returned") {
      // The product sent the owner straight back to the client: that redirect is the product's answer to the request.
      const arrival = journey.lastArrival();
      throw new ProductAnswer("authorization.review", {
        status: 302,
        ...(arrival && { body: Object.fromEntries(arrival) }),
        request: { method: "GET", url: location },
      });
    }
    if (opened.outcome.kind === "stuck") {
      const refusal = await journey.shownRefusal();
      if (refusal !== undefined) {
        throw new ProductAnswer("authorization.review", {
          status: 400,
          body: refusal,
          request: { method: "GET", url: location },
        });
      }
      throw stop.control("owner-review", `The product's own pages did not open the owner's review: ${opened.outcome.reason}`);
    }
    const shown = opened.outcome.captures.at(-1)?.html;
    return {
      artifact: null,
      revision: "",
      shown: null,
      ...(shown !== undefined && { renderedHtml: shown }),
      retained: () => Promise.resolve(null),
      finish: async (decision) => {
        const decided = await journey.decideOpenReview(decision === "approve" ? "approve" : "deny", opened);
        if (decided.arrival === undefined) {
          const reason = decided.outcome.kind === "stuck" ? decided.outcome.reason : "The owner was never sent back to the client";
          throw stop.control("owner-review", `The product's own pages did not take the owner's decision: ${reason}`);
        }
        const callback = new URL(target.redirectUri);
        callback.search = decided.arrival.toString();
        return new Response(null, { status: 302, headers: { location: callback.href } });
      },
    };
  };
  const submitDeclaration = parts.run && declarationDocumentMember({
    run: parts.run,
    session: () => journey.signedInOwner(),
  });
  const seeded = parts.selection && "seeded" in parts.selection ? parts.selection.seeded : undefined;
  return {
    kind: "authorization",
    limits: [
      "The suite sent each request itself and played the owner in its own browser on the product's pages. The redirect to the client is the one the suite's listener received.",
    ],
    client: target,
    // A product that says its clients start at the authorization endpoint is asked there; PAR is then judged by the cases about it.
    ...(parts.entryFlow === "authorization-code" && { authorizationEntry: "direct" as const }),
    metadataUrl: parts.metadataUrl,
    ...((seeded || submitDeclaration) && {
      declarations: {
        admit: (document: unknown, protectedResource?: string) => {
          if (!submitDeclaration) {
            throw stop.control("declarations.admit", "A route that submits a declaration document to the product's own admission");
          }
          return admitDeclarationDocument(submitDeclaration, document, protectedResource);
        },
        ...(submitDeclaration && { submit: submitDeclaration }),
        ...(seeded && {
          // The publisher's input for building a request. Only the product can supply a retained read.
          input: (sourceId: string, revision: string) =>
            Promise.resolve(sourceId === seeded.sourceId && revision === seeded.declaration.declaration_version ? seeded.declaration : null),
        }),
      },
    }),
    ...(seeded?.readStream && { controls: selectionDeclarationControls(seeded.readStream) }),
    request,
    review,
    // The representative sessions are kit actors the suite may send the decision as: the grantor has authority over the
    // owner's request, the second owner has none. Both need an identity in the kit.
    ...(reviewsByRoutes(parts.run) &&
      parts.run.parameters.identities?.grantor &&
      parts.run.parameters.identities.secondOwner && {
        representativeSessions: { authorized: ["grantor"], unauthorized: "secondOwner" },
      }),
    ...(reviewsByRoutes(parts.run) && {
      playedEntry: {
        exchangeOf: (response: Response) => played.get(response)?.played,
        sentParameters: (response: Response) => played.get(response)?.sent,
        missing: "A client-reachable authorization entry: the product's advertised authorization_endpoint serves no client request, so the suite played the step on the kit's authorizeRequest route",
      },
    }),
  };
}

/** Fixture controls report the source shape from the authenticated Core read, not the submitted document. */
export function selectionDeclarationControls(read: NonNullable<SeededSelection["readStream"]>): Pick<
  AuthorizationControls, "declareEmptyRequiredFloor" | "declareFieldsOnlySelection" | "declareNullableConsentTime"
> {
  const { emptyFloor, fieldsOnly, nullableTime } = KIT_SELECTION_FIXTURE;
  const property = (metadata: Record<string, unknown> | undefined, field: string) =>
    plainObject(plainObject(plainObject(metadata?.schema).properties)[field]);
  return {
    async declareEmptyRequiredFloor() {
      const metadata = await read(emptyFloor.stream);
      const required = plainObject(metadata?.schema).required;
      if (Array.isArray(required) && required.length === 0 && property(metadata, emptyFloor.field).type === "string") {
        return emptyFloor;
      }
      throw stop.fixture("empty-required-floor", "Owner stream metadata with an empty required field list and the selectable fixture field");
    },
    async declareFieldsOnlySelection() {
      const metadata = await read(fieldsOnly.stream);
      const selection = plainObject(metadata?.selection);
      if (selection.fields === true && selection.resources === false && property(metadata, fieldsOnly.field).type === "string") {
        return fieldsOnly;
      }
      throw stop.fixture("fields-only-selection", "Owner stream metadata showing the fixture supports field selection only");
    },
    async declareNullableConsentTime() {
      const metadata = await read(nullableTime.stream);
      const { type, format } = property(metadata, nullableTime.field);
      return metadata?.consent_time_field === nullableTime.field &&
        Array.isArray(type) && type.length === 2 && type.includes("string") && type.includes("null") &&
        (format === "date" || format === "date-time")
        ? { ...nullableTime, schema: { type, format } }
        : null;
    },
  };
}

/** The authorization family comes from the suite, not the kit, when the run says so (the per-family switch). */
export function suiteBuildsAuthorizationFamily(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PDPP_CONFORMANCE_SUITE_AUTHORIZATION === "suite";
}
