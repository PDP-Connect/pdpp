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

import { disclosureStatementsOf } from "./flip-auth-disclosure.ts";
import { stop } from "../case-stop.ts";
import type { AuthorizationJourney } from "../journey/authorization-journey.ts";
import { enterByApi, sessionOfLocation } from "../journey/api-approval-entry.ts";
import { reviewBySession } from "../journey/api-approval-review.ts";
import type { KitRun } from "../kit/kit-config.ts";
import { ProductAnswer, type SentParameters } from "../product-answer.ts";
import type { SeededSelection } from "../seed/selection-seed.ts";
import type { AuthorizationFamily, AuthorizationOwnerChoice, AuthorizationReview } from "./authorization.ts";
import { type EligibilityMembers, identityClientMember } from "./authorization-kit-members.ts";
import { isUnplayable, planOwnerPageChoice } from "./owner-page-choice.ts";

const REQUEST_TIMEOUT_MS = 30_000;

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
  /** The kit's second client, when the run registered one (in another sector than `client`). */
  readonly otherClient?: { readonly id: string; readonly redirectUri: string } | undefined;
  /** The valid, malformed and policy-denied hosted client ids the run published. */
  readonly hostedClients?: AuthorizationFamily["hostedClients"] | undefined;
  /** The owner's eligibility made through the kit's owner routes. */
  readonly eligibility?: EligibilityMembers | undefined;
  /**
   * The product keeps no owner language preference: the kit lists `owner-review.set-language` as not offered. The cases then
   * judge the request-language and default vectors and leave out the one that needs an owner preference (Core, Display language).
   */
  readonly ownerLanguageUnsupported?: boolean;
}

/** The fields each stream of the suite's own declaration of the seeded source declares: what an owner who keeps some may clear. */
function declaredFieldsOf(selection: KitAuthorizationParts["selection"]): (stream: string) => readonly string[] | undefined {
  const streams = selection && "seeded" in selection ? selection.seeded.declaration.streams : undefined;
  return (name) => {
    const row = Array.isArray(streams) ? (streams as readonly Record<string, unknown>[]).find((entry) => entry.name === name) : undefined;
    const properties = (row?.schema as { properties?: Record<string, unknown> } | undefined)?.properties;
    return properties === undefined ? undefined : Object.keys(properties);
  };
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
  const disclosureDeclaration = parts.run?.parameters.disclosure;
  const pageTasks: ReadonlySet<string> = new Set((parts.run?.parameters.pages ?? []).map(({ task }) => task));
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
    const plan = choice === undefined ? undefined : planOwnerPageChoice(choice, pageTasks, declaredFieldsOf(parts.selection));
    if (plan !== undefined && isUnplayable(plan)) {
      throw stop.control(plan.control, plan.needs);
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
    // The statements the kit's `show` task captured from the final review, when the kit named where they are.
    const disclosure = disclosureDeclaration;
    const statements =
      disclosure === undefined
        ? undefined
        : disclosureStatementsOf(disclosure, opened.outcome.ran.find(({ task }) => task === "show")?.captured);
    return {
      artifact: null,
      revision: "",
      shown: null,
      ...(statements !== undefined && { disclosureStatements: statements }),
      ...(shown !== undefined && { renderedHtml: shown }),
      retained: () => Promise.resolve(null),
      finish: async (decision) => {
        // The owner's choice goes with an approval only: a decline needs no narrowing.
        const taking = decision === "approve" && plan !== undefined ? plan : undefined;
        const decided = await journey.decideOpenReview(taking?.decision ?? (decision === "approve" ? "approve" : "deny"), opened, taking?.choice);
        if (decided.arrival === undefined) {
          const reason = decided.outcome.kind === "stuck" ? decided.outcome.reason : "The owner was never sent back to the client";
          if (taking !== undefined) {
            throw stop.control(`owner-review.${taking.decision === "narrow" ? "narrow" : taking.decision}`, `The product's own pages did not take this owner choice: ${reason}`);
          }
          throw stop.control("owner-review", `The product's own pages did not take the owner's decision: ${reason}`);
        }
        const callback = new URL(target.redirectUri);
        callback.search = decided.arrival.toString();
        return new Response(null, { status: 302, headers: { location: callback.href } });
      },
    };
  };
  return {
    kind: "authorization",
    limits: [
      "The suite sent each request itself and played the owner in its own browser on the product's pages. The redirect to the client is the one the suite's listener received.",
    ],
    client: target,
    ...(parts.otherClient && { otherClient: parts.otherClient }),
    ...(parts.hostedClients && { hostedClients: parts.hostedClients }),
    ...(parts.eligibility && { beforeCase: parts.eligibility.restore }),
    controls: {
      ...(parts.run?.parameters.identityClients !== undefined && { identityClient: identityClientMember(parts.run.parameters.identityClients, target) }),
      ...parts.eligibility?.controls,
    },
    // A product that says its clients start at the authorization endpoint is asked there; PAR is then judged by the cases about it.
    ...(parts.entryFlow === "authorization-code" && { authorizationEntry: "direct" as const }),
    ...(parts.ownerLanguageUnsupported && { ownerLanguagePreference: "unsupported" as const }),
    metadataUrl: parts.metadataUrl,
    ...(parts.selection && "seeded" in parts.selection && {
      // The declaration as a test input only: the suite's own copy, which names the presets and views. It is not something the
      // product served back and never stands in for `declarations.read`.
      declarations: {
        admit: () => {
          throw stop.control("declarations.admit", "A route that submits a declaration document to the product's own admission");
        },
        input: (sourceId: string, revision: string) =>
          Promise.resolve(
            parts.selection && "seeded" in parts.selection && sourceId === parts.selection.seeded.sourceId &&
              revision === parts.selection.seeded.declaration.declaration_version
              ? parts.selection.seeded.declaration
              : null
          ),
      },
    }),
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

/** The authorization family comes from the suite, not the kit, when the run says so (the per-family switch). */
export function suiteBuildsAuthorizationFamily(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PDPP_CONFORMANCE_SUITE_AUTHORIZATION === "suite";
}
