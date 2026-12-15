// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The members of a lifecycle fixture only the product can supply (issue a grant, end it, erase it), built from the routes
// the kit declares (adapter contract section 6.2: `grantEnd`, `grantErase`) and from the grant members the target already
// has. The run supplies the process actions (restart, crash, whole-store copy, clock, second instance:
// harness/run-lifecycle-deployment.ts), so a kit needs no module of its own for the lifecycle records.
//
// The suite sends every request and reads every answer. Nothing here says a grant ended or was erased: a route that answers
// 200 and changes nothing is the product's answer, and the cases read Core afterwards. A request this file cannot make as the
// case asked (a second client, a second owner, a confidential client) ends the case `not-run` naming that input, as the
// self-test fixture would, never a grant of another kind.

import { stop } from "../case-stop.ts";
import type { GrantRequest, IssuedGrant } from "../adapter.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, type RouteTemplate } from "../kit/route-template.ts";
import type { LifecycleDisposition } from "../lifecycle-deployment.ts";
import type { ProductLifecycleMembers } from "../run-lifecycle-deployment.ts";
import { DEFAULT_NAMES, resourceData } from "../standins/resources-data.ts";

export interface LifecycleRouteParts {
  /** The target's own grant issuance (the kit's routes answer it): the owner's approval of the request, as the product ran it. */
  readonly issueGrant: (wanted: GrantRequest) => Promise<IssuedGrant | null>;
  readonly run: KitRun;
}

/** Two clocks may differ by this much between the product's `expires_in` and the moment the suite read the reply. */
const LIFETIME_TOLERANCE_MS = 2000;

const carries = (route: RouteTemplate, name: string): boolean => {
  const written = JSON.stringify(route);
  return written.includes(`{${name}}`) || written.includes(`{${name}?}`);
};

/** The suite's own cast: the stream a lifecycle grant reads, with every field the cast declares. */
function castStream(): { readonly fields: readonly string[]; readonly name: string } {
  const fixtures = resourceData().streamFixtures;
  const primary = fixtures.find(({ name }) => name === DEFAULT_NAMES.streams.primary);
  if (!primary) {
    throw stop.suiteError("The suite's cast has no primary stream.");
  }
  return { name: primary.name, fields: primary.fields };
}

const instantOf = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? undefined : parsed;
};

/** The grant document an approval carried: the first `authorization_details` entry's `grant`, or the grant the grant member returned. */
function grantDocument(issued: IssuedGrant): Record<string, unknown> {
  const raw = plainObject(issued.rawGrant);
  if (Object.keys(raw).length > 0) {
    return raw;
  }
  const details = plainObject(issued.tokenResponseBody).authorization_details;
  return plainObject(plainObject(Array.isArray(details) ? details[0] : undefined).grant);
}

/**
 * `issue`, `ownerEnd` and `ownerErase` for a kit that declares `grantEnd` (and `grantErase` for an ending that deletes).
 * A member whose route the kit does not declare is left out, so the case that needs it ends `not-run` naming it.
 */
export function lifecycleMembersFromRoutes(parts: LifecycleRouteParts): ProductLifecycleMembers {
  const { run } = parts;
  const { grantEnd, grantErase } = run.parameters.routes ?? {};
  const owners = new Set<string>();
  const send = async (route: RouteTemplate, values: Readonly<Record<string, unknown>>) => {
    const context = routeContext(run);
    if (context.credentials[route.as] === undefined && route.as === "owner") {
      throw stop.control("identities.owner", "An owner credential, to end or erase the grant");
    }
    return await callRoute(route, { ...baseValues(run), ...values }, context);
  };

  const issue: NonNullable<ProductLifecycleMembers["issue"]> = async (options) => {
    if (options.clientAuthentication === "confidential") {
      throw stop.control("lifecycleDeployment.issue.identity", "A separately provisioned confidential client in this fixture (parameters.clients)");
    }
    if (options.client !== undefined) {
      throw stop.control("lifecycleDeployment.issue.identity", "A second separately provisioned client in this fixture (parameters.clients)");
    }
    if (options.ownerId !== undefined) {
      // One owner is provisioned. A second label is a second owner, which the kit's identities do not give this fixture.
      owners.add(options.ownerId);
      if (owners.size > 1) {
        throw stop.control("lifecycleDeployment.issue.identity", "A second separately provisioned owner in this fixture (parameters.identities.secondOwner)");
      }
    }
    if (options.refresh === false && options.accessMode !== "single_use") {
      throw stop.control("lifecycleDeployment.issue.refresh", "A continuous client configuration that does not issue refresh tokens");
    }
    const stream = castStream();
    const asked = Date.now();
    const issued = await parts.issueGrant({
      streams: [{ name: stream.name, fields: options.fields ?? stream.fields }],
      ...(options.accessMode && { accessMode: options.accessMode }),
      ...(options.retentionDays !== undefined && { retention: { maxDuration: `P${options.retentionDays}D`, onExpiry: "delete" as const } }),
    });
    if (issued === null) {
      return null;
    }
    const answeredAt = Date.now();
    const token = plainObject(issued.tokenResponseBody);
    const grant = grantDocument(issued);
    const clientId = text(grant.client_id) ?? text(plainObject(grant.client).id) ?? run.parameters.clients?.find(({ name }) => name === "client")?.clientId;
    if (clientId === undefined) {
      throw stop.fixture("lifecycle-grant-client", "The client the product's approved grant names (the grant's client, or parameters.clients[client].clientId)");
    }
    const lifetime = typeof token.expires_in === "number" && Number.isFinite(token.expires_in) ? token.expires_in : undefined;
    if (lifetime === undefined) {
      throw stop.fixture("lifecycle-token-expiry", "The token reply's expires_in, from which the suite reads when the access token ends");
    }
    // The access token ends `expires_in` seconds after the product sent it, which was between the request and the answer.
    const tokenExpiresAt = answeredAt + lifetime * 1000;
    const expires = grant.expires_at;
    const hasEnd = expires !== undefined && expires !== null;
    const grantEnds = hasEnd ? instantOf(expires) : undefined;
    // A grant with no `expires_at` has no end: the product's own answer. A request that names a grant ending needs one.
    if (hasEnd && grantEnds === undefined) {
      throw stop.fixture("lifecycle-grant-expiry", "The approved grant's expires_at as a time");
    }
    if (!hasEnd && options.expiresAt !== undefined) {
      throw stop.control("lifecycleDeployment.issue.lifetimes", "A grant that has an end, to compare with the end the case asked for: the approved grant names none");
    }
    const expiresAt = grantEnds ?? Number.POSITIVE_INFINITY;
    if (
      options.tokenExpiresAt !== undefined &&
      Math.abs(options.tokenExpiresAt - tokenExpiresAt) > LIFETIME_TOLERANCE_MS + (answeredAt - asked)
    ) {
      throw stop.control(
        "lifecycleDeployment.issue.lifetimes",
        `Independent grant and token lifetime controls: the access token ends ${new Date(tokenExpiresAt).toISOString()} (expires_in ${lifetime} s), the request asked for ${new Date(options.tokenExpiresAt).toISOString()}. Lifetimes are set by the configuration the suite starts the product with, not per grant.`
      );
    }
    if (options.expiresAt !== undefined && Number.isFinite(expiresAt) && Math.abs(options.expiresAt - expiresAt) > LIFETIME_TOLERANCE_MS) {
      throw stop.control(
        "lifecycleDeployment.issue.lifetimes",
        `Independent grant and token lifetime controls: the grant ends ${new Date(expiresAt).toISOString()}, the request asked for ${new Date(options.expiresAt).toISOString()}.`
      );
    }
    const refreshToken = text(token.refresh_token);
    if (options.refresh === true && options.accessMode !== "single_use" && refreshToken === undefined) {
      throw stop.fixture("disposable-lifecycle-refresh", "The observed response did not issue a refresh token for this fixture");
    }
    const fields = plainObject((Array.isArray(grant.streams) ? grant.streams : []).find((entry) => plainObject(entry).name === stream.name)).fields;
    return {
      accessToken: issued.accessToken,
      clientId,
      expiresAt,
      grantId: issued.grantId,
      ...(grant && Object.keys(grant).length > 0 && { issuedGrant: grant }),
      tokenExpiresAt,
      ...(issued.tokenRequest && { tokenRequest: issued.tokenRequest }),
      tokenResponseBody: issued.tokenResponseBody,
      ...(Array.isArray(fields) && fields.every((field) => typeof field === "string") && { fields: fields as string[] }),
      ...(refreshToken !== undefined && { refreshToken }),
    };
  };

  const ownerEnd: NonNullable<ProductLifecycleMembers["ownerEnd"]> = async (grants, dispositions) => {
    // An ending of no grant sends nothing: acknowledging it would read as an ending the product accepted.
    if (grants.length === 0) {
      throw stop.suiteError("The suite asked to end no grant: nothing was sent, so there is no answer to read.");
    }
    let status = 200;
    let acknowledged = true;
    for (const grantId of grants) {
      const choice: LifecycleDisposition | undefined = dispositions[grantId];
      // A route per choice cannot carry a missing or invalid one: the suite does not make one up.
      if (choice !== "keep" && choice !== "delete") {
        throw stop.control("grantEnd.disposition", "A way to send an ending with no keep or delete choice, which a route per choice cannot carry");
      }
      const route = choice === "delete" ? grantErase : grantEnd;
      if (!route) {
        throw stop.control(choice === "delete" ? "grantErase" : "grantEnd", choice === "delete" ? "A route that ends the grant and erases what the client holds (parameters.routes.grantErase)" : "A route by which the owner ends one grant (parameters.routes.grantEnd)");
      }
      const sent = await send(route, { grantId });
      if (sent.reply.status < 200 || sent.reply.status >= 300) {
        acknowledged = false;
        status = sent.reply.status;
      }
    }
    return { acknowledged, status };
  };

  const ownerErase: NonNullable<ProductLifecycleMembers["ownerErase"]> = async (grantId, timing) => {
    if (!grantErase) {
      throw stop.control("grantErase", "A route that ends the grant and erases what the client holds (parameters.routes.grantErase)");
    }
    if (timing === "at-end" && !(carries(grantErase, "timing") || carries(grantErase, "advance"))) {
      throw stop.control("grantErase.timing", "A grantErase route that carries {timing} or {advance}, to ask for the erasure at the end of the grant");
    }
    // `advance` is the same choice as a boolean, for a route whose body asks for one; `timing` is the case's word for it.
    const sent = await send(grantErase, { grantId, timing, advance: timing === "at-end" });
    const acceptedAt = instantOf(sent.returned.instructionAcceptedAt);
    const id = text(sent.returned.instructionId);
    return {
      acknowledged: sent.reply.status >= 200 && sent.reply.status < 300,
      ...(id !== undefined && acceptedAt !== undefined && { instruction: { id, acceptedAt } }),
      reply: { status: sent.reply.status, retryAfter: sent.reply.headers.get("retry-after"), body: sent.reply.json },
    };
  };

  return {
    ...(grantEnd || grantErase ? { issue } : {}),
    ...(grantEnd || grantErase ? { ownerEnd } : {}),
    ...(grantErase ? { ownerErase } : {}),
  };
}
