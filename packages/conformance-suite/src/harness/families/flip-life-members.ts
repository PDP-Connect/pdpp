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

import { rfc8414Document } from "../evidence-routes.ts";
import { CaseStop, stop } from "../case-stop.ts";
import { mayReadAs } from "./declared-client.ts";
import { PRIVATE_CLIENT_PREFIX } from "./flip-auth-pushed-approval.ts";
import type { GrantRequest, IssuedGrant, TargetAdapter } from "../adapter.ts";
import { bodyDecided } from "../core-route-reads.ts";
import { type PdppResponse, request, requestCore } from "../http.ts";
import { baseValues, defaultOwnerSourceValues, heldConfidentialClient, type KitRun, routeContext } from "../kit/kit-config.ts";
import { type ClientProof, provenForm } from "../kit/client-proof.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { bootstrapHistoryRoute, historyNotCurrent, reestablishHistory, sendBootstrapHistory } from "../kit/history-recovery.ts";
import { callRoute, expandAddress, type RouteTemplate } from "../kit/route-template.ts";
import type { LifecycleDisposition } from "../lifecycle-deployment.ts";
import type { ProductLifecycleMembers } from "../run-lifecycle-deployment.ts";
import { DEFAULT_NAMES, resourceData } from "../standins/resources-data.ts";

export interface LifecycleRouteParts {
  /** The target's own grant issuance (the kit's routes answer it): the owner's approval of the request, as the product ran it. */
  readonly issueGrant: (wanted: GrantRequest) => Promise<IssuedGrant | null>;
  /**
   * Issue a grant for a second distinct owner label when the product serves one owner per server
   * (`ownerSubjects: "single"`): the target supplies a second instance's own owner, not a second login
   * attached to the first instance. Without this hook a single-owner fixture cannot supply a second owner.
   */
  readonly issueOtherOwnerGrant?: (wanted: GrantRequest) => Promise<IssuedGrant | null>;
  /**
   * One approval of two details that the product gave one credential for: its token reply. Null when the product did not
   * issue two grants under one credential.
   */
  readonly issueShared?: () => Promise<PdppResponse | null>;
  readonly run: KitRun;
  /**
   * Where the ordinary protocol steps go: the records read on the resource server (`queryBase`) and the authorization
   * server's discovery document, which names the RFC 7009 revocation endpoint. Left out, `read` and `revokeToken` are not built.
   */
  readonly protocol?: { readonly metadataUrl: string; readonly queryBase: string };
  /** The kit's `introspect` route as the target asks it (the owner's credential, scoped to the cast's source); its reply is the product's. */
  readonly introspect?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
  /**
   * Make the product hold the kit's `confidential` client: start it again with the `confidentialClient` configuration
   * (contract section 4.1), once per run, and take its new private values. Left out, a confidential client is not built.
   */
  readonly confidentialClient?: () => Promise<void>;
}

/** Two clocks may differ by this much between the product's `expires_in` and the moment the suite read the reply. */
const LIFETIME_TOLERANCE_MS = 2000;
/** The registered client whose grants end a few real seconds after issuance (`lifecycle_expiry` in the cases that wait for a grant to end). */
const EXPIRY_CLIENT_ID = "lifecycle_expiry";

/** Whether a route's template takes the named value. */
export const carries = (route: RouteTemplate, name: string): boolean => {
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
 * The clients a fixture names by label. A case names its clients by label ("fixture-a"), or by the id of a client the
 * fixture issued to. A label that is such an id means that client, the first other label is the kit's `client` and the
 * second distinct one is `client2`. A third label, or a second one when the kit declares no `client2`, has no client to
 * take: `clientFor` answers undefined, and the case stops naming the client it cannot have.
 */
/** A client label with this prefix asks for the kit's second client, which cases that leave grants active do not use. */
export const DEDICATED_CLIENT_PREFIX = "dedicated-";

/** Each fixture a run opens takes the next number, so a client of a case's own is never handed to another case. */
let fixtureSerial = 0;

/** Which fixture issue step issued each grant this run, so a case can name the step behind a grant it did not issue. */
const issuedGrantSteps = new Map<string, string>();
export function issuingStepOfGrant(grantId: string): string | undefined {
  return issuedGrantSteps.get(grantId);
}

export function clientRoster(run: KitRun, fixtureSerial = 0) {
  const declared = run.parameters.clients ?? [];
  const taken = new Map<string, string>();
  const idOf = new Map<string, string>();
  return {
    clientFor(label: string | undefined): string | undefined {
      if (label === undefined) {
        return "client";
      }
      const byId = declared.find(({ clientId }) => clientId === label)?.name ?? idOf.get(label);
      const known = byId ?? taken.get(label);
      if (known !== undefined) {
        return known;
      }
      // A kit that registers no short-lived client gives that label a client of its own, never the kit's `client`: the
      // cases read its grants as those of another client.
      if (label.startsWith(DEDICATED_CLIENT_PREFIX) || label === EXPIRY_CLIENT_ID) {
        // A run that registers its clients by document gives the case a client of its own, so its whole-app ending holds only its own grants.
        if (declared.some((client) => client.name === "client2" && client.registration === "metadata-document")) {
          const own = `${PRIVATE_CLIENT_PREFIX}${label}#${fixtureSerial}`;
          taken.set(label, own);
          return own;
        }
        // A case that needs a client no other case has grants on: the kit's second client, never the default one.
        // Never when an ordinary label already holds it: that client has other cases' grants.
        const heldByOrdinary = [...taken.entries()].some(([other, name]) => name === "client2" && !other.startsWith(DEDICATED_CLIENT_PREFIX));
        const second = declared.some((client) => client.name === "client2") && !heldByOrdinary ? "client2" : undefined;
        if (second !== undefined) {
          taken.set(label, second);
        }
        return second;
      }
      const next = ["client", "client2"].find((name) => declared.some((client) => client.name === name) && ![...taken.values()].includes(name));
      if (next !== undefined) {
        taken.set(label, next);
      }
      return next;
    },
    /** The id the product gave a kit client, so a later case can name that client by it. */
    bind(name: string, clientId: string): void {
      idOf.set(clientId, name);
    },
  };
}

/** Select the provisioned fixture; a single-owner server never treats another login as a separate owner. */
export function lifecycleSecondOwnerPath(
  parameters: Pick<KitRun["parameters"], "ownerSubjects" | "identities">,
  canStartIsolatedOwner: boolean
): "isolated" | "same-server" | "missing-isolated" | "missing-identity" {
  if (parameters.ownerSubjects === "single") return canStartIsolatedOwner ? "isolated" : "missing-isolated";
  return parameters.identities?.secondOwner ? "same-server" : "missing-identity";
}

/**
 * `issue`, `ownerEnd` and `ownerErase` for a kit that declares `grantEnd` (and `grantErase` for an ending that deletes).
 * A member whose route the kit does not declare is left out, so the case that needs it ends `not-run` naming it.
 */
export function lifecycleMembersFromRoutes(parts: LifecycleRouteParts): ProductLifecycleMembers {
  const { run } = parts;
  const { grantEnd, grantErase } = run.parameters.routes ?? {};
  const owners = new Set<string>();
  const serial = ++fixtureSerial;
  const roster = clientRoster(run, serial);
  /** The client each credential the fixture issued belongs to: a revocation names its own client. */
  const clientOfToken = new Map<string, string>();
  const send = async (route: RouteTemplate, values: Readonly<Record<string, unknown>>) => {
    const context = routeContext(run);
    if (context.credentials[route.as] === undefined && route.as === "owner") {
      throw stop.control("identities.owner", "An owner credential, to end or erase the grant");
    }
    return await callRoute(route, { ...baseValues(run), ...defaultOwnerSourceValues(run), ...values }, context);
  };

  /** The grant each credential the fixture issued belongs to: a route that disables a token names the grant, not the token. */
  const grantOfToken = new Map<string, string>();

  const issue: NonNullable<ProductLifecycleMembers["issue"]> = async (options) => {
    const confidential = options.clientAuthentication === "confidential";
    if (confidential) {
      if (!(parts.confidentialClient && run.parameters.clients?.some(({ name }) => name === "confidential"))) {
        throw stop.control("lifecycleDeployment.issue.identity", "A separately provisioned confidential client in this fixture (parameters.clients[confidential], and a product that starts with the confidentialClient configuration)");
      }
      await parts.confidentialClient();
    }
    const asking = confidential ? "confidential" : roster.clientFor(options.client);
    if (asking === undefined) {
      throw stop.control("lifecycleDeployment.issue.identity", "A second separately provisioned client in this fixture (parameters.clients)");
    }
    let owner: "owner" | "secondOwner" | undefined;
    let otherOwner = false;
    if (options.ownerId !== undefined) {
      // Labels select the first or second legitimately provisioned owner. They are not credentials.
      owners.add(options.ownerId);
      if (owners.size > 2) throw stop.control("lifecycleDeployment.issue.identity", "A third separately provisioned owner is not available in this fixture");
      if (owners.size > 1 && [...owners][1] === options.ownerId) {
        const path = lifecycleSecondOwnerPath(run.parameters, parts.issueOtherOwnerGrant !== undefined);
        if (path === "missing-isolated") {
          throw stop.control("lifecycleDeployment.issue.secondOwner.instance", "A separately provisioned second owner on a second instance, required by ownerSubjects single");
        }
        if (path === "missing-identity") {
          throw stop.control("lifecycleDeployment.issue.identity", "A second separately provisioned owner in this fixture (parameters.identities.secondOwner)");
        }
        otherOwner = path === "isolated";
        if (path === "same-server") owner = "secondOwner";
      }
    }
    if (options.refresh === false && options.accessMode !== "single_use") {
      throw stop.control("lifecycleDeployment.issue.refresh", "A continuous client configuration that does not issue refresh tokens");
    }
    const stream = castStream();
    const asked = Date.now();
    const routes = run.parameters.routes ?? {};
    // A product whose owner chooses the ending gives the grant exactly the ending the case asked for.
    const ownerEnding =
      options.expiresAt !== undefined && Number.isFinite(options.expiresAt) && [routes.reviewRead, routes.reviewDecision].some((route) => route !== undefined && carries(route, "ownerExpiresAt"))
        ? new Date(options.expiresAt).toISOString()
        : undefined;
    const issued = await (otherOwner && parts.issueOtherOwnerGrant ? parts.issueOtherOwnerGrant : parts.issueGrant)({
      streams: [{ name: stream.name, fields: options.fields ?? stream.fields }],
      ...(asking !== "client" && { client: asking }),
      ...(owner !== undefined && { owner }),
      ...(ownerEnding !== undefined && { ownerExpiresAt: ownerEnding }),
      ...(options.accessMode && { accessMode: options.accessMode }),
      ...(options.retentionDays !== undefined && { retention: { maxDuration: `P${options.retentionDays}D`, onExpiry: "delete" as const } }),
    }).catch(async (error: unknown) => {
      // A product that has not made its restored history current issues nothing: the owner's own pages are refused,
      // which is the product's answer, not a fault of the pages. Only the owner's history read says so.
      if (!otherOwner && error instanceof CaseStop && (await historyNotCurrent(run))) {
        return null;
      }
      throw error;
    });
    if (issued === null) {
      return null;
    }
    const answeredAt = Date.now();
    const token = plainObject(issued.tokenResponseBody);
    const grant = grantDocument(issued);
    // Core section 7: the grant names its client as `client.client_id`.
    const clientId = text(plainObject(grant.client).client_id) ?? run.parameters.clients?.find(({ name }) => name === "client")?.clientId;
    if (clientId === undefined) {
      throw stop.fixture("lifecycle-grant-client", "The client the product's approved grant names (the grant's client, or parameters.clients[client].clientId)");
    }
    const lifetime = typeof token.expires_in === "number" && Number.isFinite(token.expires_in) ? token.expires_in : undefined;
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
    // The access token ends `expires_in` seconds after the product sent it, which was between the request and the answer.
    // Core 2736: a token reply without `expires_in` gives the token no end of its own, so it ends with its grant.
    const tokenExpiresAt = lifetime === undefined ? expiresAt : answeredAt + lifetime * 1000;
    // The client the kit registers with a short grant lifetime: its own lifetime is fixed at start, so the ending the case
    // asked for is a lower bound and the ending the product answered is the deadline (the case reads it from the grant).
    const onExpiryClient = run.parameters.clients?.find(({ name }) => name === asking)?.clientId === EXPIRY_CLIENT_ID;
    if (onExpiryClient && !(expiresAt > asked)) {
      throw stop.control("lifecycleDeployment.issue.lifetimes", `The expiry client's grant ended ${Number.isFinite(expiresAt) ? new Date(expiresAt).toISOString() : "never"}, which is not after its issuance at ${new Date(asked).toISOString()}.`);
    }
    // A single-use case that names no token ending reads the product's own lifetimes.
    const observesServerLifetimes = options.accessMode === "single_use" && options.tokenExpiresAt === undefined;
    if (
      options.tokenExpiresAt !== undefined &&
      Math.abs(options.tokenExpiresAt - tokenExpiresAt) > LIFETIME_TOLERANCE_MS + (answeredAt - asked)
    ) {
      throw stop.control(
        "lifecycleDeployment.issue.lifetimes",
        `Independent grant and token lifetime controls: the access token ends ${Number.isFinite(tokenExpiresAt) ? new Date(tokenExpiresAt).toISOString() : "never"} (expires_in ${lifetime === undefined ? "absent" : `${lifetime} s`}), the request asked for ${new Date(options.tokenExpiresAt).toISOString()}. Lifetimes are set by the configuration the suite starts the product with, not per grant.`
      );
    }
    if (options.expiresAt !== undefined && !onExpiryClient && !observesServerLifetimes && Number.isFinite(expiresAt) && Math.abs(options.expiresAt - expiresAt) > LIFETIME_TOLERANCE_MS) {
      throw stop.control(
        "lifecycleDeployment.issue.lifetimes",
        `Independent grant and token lifetime controls: the grant ends ${new Date(expiresAt).toISOString()}, the request asked for ${new Date(options.expiresAt).toISOString()}.`
      );
    }
    const refreshToken = text(token.refresh_token);
    if (options.refresh === true && options.accessMode !== "single_use" && refreshToken === undefined) {
      throw stop.fixture("disposable-lifecycle-refresh", "The observed response did not issue a refresh token for this fixture");
    }
    issuedGrantSteps.set(issued.grantId, `fixture issue (client label ${options.client ?? "client"}, as ${asking}, fixture ${serial})`);
    roster.bind(asking, clientId);
    clientOfToken.set(issued.accessToken, clientId);
    grantOfToken.set(issued.accessToken, issued.grantId);
    if (refreshToken !== undefined) {
      grantOfToken.set(refreshToken, issued.grantId);
      clientOfToken.set(refreshToken, clientId);
    }
    const fields = plainObject((Array.isArray(grant.streams) ? grant.streams : []).find((entry) => plainObject(entry).name === stream.name)).fields;
    return {
      accessToken: issued.accessToken,
      clientId,
      expiresAt,
      grantId: issued.grantId,
      ...(grant && Object.keys(grant).length > 0 && { issuedGrant: grant }),
      tokenExpiresAt,
      ...(confidential && {
        // The client's own authentication at every lifecycle endpoint it calls (Core: confidential clients authenticate).
        lifecycleAuthentication: async () => {
          const held = heldConfidentialClient(run);
          if (held === undefined) {
            throw stop.control("clients.confidential", "The kit's confidential client secret, held after the product started with it");
          }
          return held.authenticate();
        },
      }),
      ...(issued.tokenRequest && { tokenRequest: issued.tokenRequest }),
      tokenResponseBody: issued.tokenResponseBody,
      ...(issued.issuanceCapture && { issuanceCapture: issued.issuanceCapture }),
      ...(Array.isArray(fields) && fields.every((field) => typeof field === "string") && { fields: fields as string[] }),
      ...(refreshToken !== undefined && { refreshToken }),
    };
  };

  const issuePackage = (issueShared: NonNullable<LifecycleRouteParts["issueShared"]>): NonNullable<ProductLifecycleMembers["issuePackage"]> => async () => {
    const reply = await issueShared();
    if (reply === null) return null;
    const answeredAt = Date.now();
    const token = plainObject(reply.json);
    const accessToken = text(token.access_token);
    const refreshToken = text(token.refresh_token);
    const lifetime = typeof token.expires_in === "number" && Number.isFinite(token.expires_in) ? token.expires_in * 1000 : Number.POSITIVE_INFINITY;
    const children = (Array.isArray(token.authorization_details) ? token.authorization_details : []).map((element) => {
      const grant = plainObject(plainObject(element).grant);
      const grantId = text(grant.grant_id);
      const clientId = text(plainObject(grant.client).client_id);
      if (accessToken === undefined || grantId === undefined || clientId === undefined) {
        throw stop.fixture("package-grants", "The access token, and the id and client of each grant, in the token reply for several grants");
      }
      const expiresAt = instantOf(grant.expires_at) ?? Number.POSITIVE_INFINITY;
      for (const credential of [accessToken, refreshToken]) {
        if (credential !== undefined) clientOfToken.set(credential, clientId);
      }
      issuedGrantSteps.set(grantId, `fixture issuePackage (fixture ${serial})`);
      return { accessToken, clientId, expiresAt, grantId, issuedGrant: grant, tokenExpiresAt: Math.min(answeredAt + lifetime, expiresAt), tokenRequest: reply.evidence.request };
    });
    const [first, second] = children;
    if (accessToken === undefined || first === undefined || second === undefined || children.length !== 2) return null;
    return {
      accessToken,
      children: [first, second],
      tokenRequest: reply.evidence.request,
      tokenResponseBody: reply.json,
      ...(refreshToken !== undefined && { refreshToken }),
    };
  };

  const ownerEnd: NonNullable<ProductLifecycleMembers["ownerEnd"]> = async (grants, dispositions) => {
    // An ending of no grant sends nothing: acknowledging it would read as an ending the product accepted.
    if (grants.length === 0) {
      throw stop.suiteError("The suite asked to end no grant: nothing was sent, so there is no answer to read.");
    }
    // One owner action that ends the grants together, each with its own choice, when the kit declares a route that carries them: the
    // product then records one ending for all of them (the signed adapter sent the action the same way).
    const { grantsEnd } = run.parameters.routes ?? {};
    if (grantsEnd && carries(grantsEnd, "dispositions")) {
      // A missing or invalid choice goes as it is (left out, or sent): that is the probe, and the product's refusal is its answer.
      const together = await send(grantsEnd, { grantIds: [...grants], dispositions: Object.fromEntries(grants.filter((grantId) => dispositions[grantId] !== undefined).map((grantId) => [grantId, dispositions[grantId]])) });
      return { acknowledged: together.reply.status >= 200 && together.reply.status < 300, status: together.reply.status };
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
      // An ending that deletes is an erasure now: a route that asks for its timing is told the erasure is not deferred.
      const sent = await send(route, { grantId, timing: "now", advance: false });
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
    // The acknowledged identity is the product's own: the kit's mapped returns, else the Core-shaped
    // erasure instruction in the acknowledgement reply itself. Never a later read (that would be circular).
    const erasure = plainObject(plainObject(sent.reply.json).erasure);
    const acceptedAt = instantOf(sent.returned.instructionAcceptedAt) ?? instantOf(erasure.accepted_at);
    const id = text(sent.returned.instructionId) ?? text(erasure.instruction_id);
    return {
      acknowledged: sent.reply.status >= 200 && sent.reply.status < 300,
      ...(id !== undefined && acceptedAt !== undefined && { instruction: { id, acceptedAt } }),
      reply: { status: sent.reply.status, retryAfter: sent.reply.headers.get("retry-after"), body: sent.reply.json },
    };
  };

  const { securityEnd, tokenDisable } = run.parameters.routes ?? {};
  const grantOf = (token: string, member: string): string => {
    const grantId = grantOfToken.get(token);
    if (grantId === undefined) {
      throw stop.control(member, "A credential this fixture issued: the product's route names the grant, and the suite knows only the grants it issued");
    }
    return grantId;
  };
  const answerOk = (status: number) => status >= 200 && status < 300;

  const disableToken: NonNullable<ProductLifecycleMembers["disableToken"]> = async (token) => {
    if (!tokenDisable) {
      throw stop.control("tokenDisable", "A route by which the owner disables a grant's tokens for lifecycle use (parameters.routes.tokenDisable)");
    }
    // The route names the client the grant belongs to (`{client.id}`): the client the fixture issued the token to.
    const clientId = clientOfToken.get(token);
    const sent = await send(tokenDisable, { grantId: grantOf(token, "lifecycleDeployment.open.disableToken"), ...(clientId !== undefined && { client: { id: clientId } }) });
    if (!answerOk(sent.reply.status)) {
      throw stop.control("lifecycleDeployment.open.disableToken", `The product refused to disable the token (status ${sent.reply.status})`);
    }
  };

  const securityRevoke: NonNullable<ProductLifecycleMembers["securityRevoke"]> = async (grantId, reason) => {
    if (!securityEnd) {
      throw stop.control("securityEnd", "A route by which the operator ends a grant for a security reason (parameters.routes.securityEnd)");
    }
    const sent = await callRoute(securityEnd, { ...baseValues(run), grantId, reason }, routeContext(run));
    if (!answerOk(sent.reply.status)) {
      throw stop.control("lifecycleDeployment.open.securityRevoke", `The product refused the operator's security ending (status ${sent.reply.status})`);
    }
  };

  // Core 1814 to 1828: the owner's read of the history's currency, and the owner's declared recovery of a history found not current.
  const lifecycleHistory = bootstrapHistoryRoute(run, "lifecycleHistory");
  const lifecycleReestablish = bootstrapHistoryRoute(run, "lifecycleReestablish");
  const exchangeOf = (sent: Awaited<ReturnType<typeof sendBootstrapHistory>>) => ({ status: sent.reply.status, body: sent.reply.json });
  const readRestoreHistory: NonNullable<ProductLifecycleMembers["readRestoreHistory"]> = async () => exchangeOf(await sendBootstrapHistory(run, "lifecycleHistory"));
  const reestablishHistory: NonNullable<ProductLifecycleMembers["reestablishHistory"]> = async () => exchangeOf(await sendBootstrapHistory(run, "lifecycleReestablish"));
  const restoreAuthoritativeHistory: NonNullable<ProductLifecycleMembers["restoreAuthoritativeHistory"]> = async () => {
    const answered = await reestablishHistory();
    if (answered.status < 200 || answered.status >= 300) {
      throw stop.control("lifecycleDeployment.open.restoreAuthoritativeHistory", `The product refused the owner's re-establishment of the history (status ${answered.status})`);
    }
  };

  // The owner's narrowing is the owner ending the wider grant and approving a new request for fewer fields through the same
  // ordinary issuance: the product's answers say whether the old grant reads as ended and the new one as bound to the fewer fields.
  const cast = castStream();
  const ownerNarrow: NonNullable<ProductLifecycleMembers["ownerNarrow"]> = async (grantId, fields, disposition) => {
    const ended = await ownerEnd([grantId], { [grantId]: disposition });
    return ended.acknowledged ? await issue({ fields }) : null;
  };
  const narrowing = cast.fields.length >= 2 && (grantEnd || grantErase)
    ? { narrowingFixture: { wider: [...cast.fields], narrower: cast.fields.slice(0, -1) }, ownerNarrow }
    : {};

  const protocol = parts.protocol && protocolMembers(run, parts.protocol, clientOfToken, grantOfToken, heldConfidentialClient, parts.introspect);

  return {
    ...protocol,
    ...(parts.introspect && { introspect: async (token: string) => (await (parts.introspect as NonNullable<typeof parts.introspect>)(token)).body }),
    ...(tokenDisable ? { disableToken } : {}),
    ...(securityEnd ? { securityRevoke } : {}),
    ...(grantEnd || grantErase ? { issue } : {}),
    ...(parts.issueShared && { issuePackage: issuePackage(parts.issueShared) }),
    ...(grantEnd || grantErase ? { ownerEnd } : {}),
    ...(grantErase ? { ownerErase } : {}),
    ...narrowing,
    ...(lifecycleHistory ? { readRestoreHistory } : {}),
    ...(lifecycleReestablish ? { reestablishHistory, restoreAuthoritativeHistory } : {}),
  };
}

/**
 * The two protocol steps a lifecycle case takes with a credential it holds, with no product route: an ordinary records
 * read (Core RS, 0.1 pinned) and the client's own RFC 7009 revocation at the endpoint the AS's discovery names. Both are
 * the client's requests, so the reply is the product's; nothing here says what a revocation did.
 */
function protocolMembers(
  run: KitRun,
  where: { readonly metadataUrl: string; readonly queryBase: string },
  clientOfToken: Map<string, string>,
  grantOfToken: Map<string, string>,
  confidentialHeld: typeof heldConfidentialClient,
  introspect?: LifecycleRouteParts["introspect"]
): ProductLifecycleMembers {
  const stream = castStream().name;
  const read: NonNullable<ProductLifecycleMembers["read"]> = async (accessToken, clientId) => {
    // The read carries no client claim (the token names its client), so a read as any client the kit
    // declares is this same ordinary read; only a client the kit does not declare stops the case.
    // The product's own grant record can name a declared client by another id (a hosted client document's address): the
    // token the suite itself issued to that client is its own, so it is one the kit declared.
    if (clientId !== undefined && !mayReadAs(run.parameters.clients, clientOfToken.get(accessToken), clientId)) {
      throw stop.control("lifecycleDeployment.open.read.client", "A read as a second client the kit does not declare (parameters.clients)");
    }
    const reply = await requestCore(where.queryBase, `${where.queryBase}/streams/${encodeURIComponent(stream)}/records`, { token: accessToken, query: { limit: "1" } });
    return reply.status;
  };
  // The same ordinary read, as the status of the answer and whether its body is the resource server's own decision (Core RS).
  const readObservation: NonNullable<ProductLifecycleMembers["readObservation"]> = async (accessToken) => {
    const reply = await requestCore(where.queryBase, `${where.queryBase}/streams/${encodeURIComponent(stream)}/records`, { token: accessToken, query: { limit: "1" } });
    return { status: reply.status, evidence: [reply.evidence], decodedDecision: bodyDecided(reply), request: reply.evidence.request };
  };
  // The read of five records, with the grant and client the product's own introspection reports for the presented token
  // (Core RS): only a token the product reports active is named; any other answer leaves the identity unobserved. The read
  // carries no client claim, so the `clientId` argument is not sent: another client's identity asked with this client's
  // token reports this client's own, which is what the case compares.
  const readAsRecipient: NonNullable<ProductLifecycleMembers["readAsRecipient"]> = async (accessToken) => {
    const reply = await requestCore(where.queryBase, `${where.queryBase}/streams/${encodeURIComponent(stream)}/records`, { token: accessToken, query: { limit: "5" } });
    const data = plainObject(reply.json).data;
    if (reply.status !== 200 || !Array.isArray(data)) return { status: reply.status, evidence: [reply.evidence], request: reply.evidence.request };
    const recordIds = data.flatMap((row) => {
      const id = plainObject(row).id;
      return typeof id === "string" ? [id] : [];
    });
    const asked = introspect && (await introspect(accessToken));
    const resolved = asked?.status === 200 ? plainObject(asked.body) : {};
    const active = resolved.active === true;
    return {
      status: reply.status,
      evidence: [reply.evidence],
      request: reply.evidence.request,
      ...(active && typeof resolved.grant_id === "string" && { grantId: resolved.grant_id }),
      ...(active && typeof resolved.client_id === "string" && { clientId: resolved.client_id }),
      recordIds,
    };
  };
  // The read as an introspection probe: the product's answer to the ordinary records read, with no cache claim (a probe that declares `cached` claims a positive cache this kit does not state).
  const introspectionProbe: NonNullable<ProductLifecycleMembers["introspectionProbe"]> = {
    read: async (accessToken, surface) => {
      if (surface !== "records") {
        throw stop.control("lifecycleDeployment.introspectionProbe.read.signed-blob", "A signed-blob read: the kit declares no signed blob route");
      }
      const reply = await requestCore(where.queryBase, `${where.queryBase}/streams/${encodeURIComponent(stream)}/records`, { token: accessToken, query: { limit: "1" } });
      return { status: reply.status, request: reply.evidence.request, authorized: reply.status === 200 };
    },
  };
  const revokeToken: NonNullable<ProductLifecycleMembers["revokeToken"]> = async (token, hint, options) => {
    const held = options?.clientAuthentication === "confidential" ? confidentialHeld(run) : undefined;
    if (options?.clientAuthentication === "confidential" && held === undefined) {
      throw stop.control("lifecycleDeployment.open.revokeToken", "A revocation by a separately provisioned confidential client (parameters.clients[confidential], once the product holds it)");
    }
    // RFC 7009 has neither a keep or delete choice nor a reported time: the suite sends them only under the field names the kit declares.
    const extension = run.parameters.revocationExtension ?? {};
    const fields: Record<string, string> = {};
    if (options?.disposition !== undefined) {
      if (extension.disposition === undefined) {
        throw stop.control("revocationExtension.disposition", "The form field name of the owner's keep or delete choice on the product's revocation endpoint");
      }
      fields[extension.disposition] = options.disposition;
    }
    if (options?.reportedAt !== undefined) {
      if (extension.reportedAt === undefined) {
        throw stop.control("revocationExtension.reportedAt", "The form field name of the time the client reported the choice, on the product's revocation endpoint");
      }
      fields[extension.reportedAt] = new Date(options.reportedAt).toISOString();
    }
    try {
      const reply = await clientRevocation(run, where.metadataUrl, token, hint, held?.clientId ?? clientOfToken.get(token), held?.authenticate, fields);
      options?.observeHeaders?.(reply.headers);
      return reply.status;
    } catch (error) {
      if (error instanceof CaseStop) {
        throw error;
      }
      // The transport broke before an answer: the case reads null as an interrupted revocation.
      return null;
    }
  };
  // The ordinary refresh grant (RFC 6749 section 6) at the token endpoint the AS's discovery names: the client's own request.
  const exchangeRefresh: NonNullable<ProductLifecycleMembers["exchangeRefresh"]> = async (token) => {
    // A grant the confidential client holds is refreshed with that client's own authentication.
    const refreshClient = clientOfToken.get(token);
    const held = confidentialHeld(run);
    const authenticate = held !== undefined && held.clientId === refreshClient ? held.authenticate : undefined;
    const reply = await clientRefresh(run, where.metadataUrl, token, refreshClient, authenticate);
    const body = plainObject(reply.json);
    const access = text(body.access_token);
    const refresh = text(body.refresh_token);
    // The rotated credentials belong to the client and the grant of the refresh token that produced them.
    for (const issued of [access, refresh]) {
      if (issued === undefined) continue;
      const client = clientOfToken.get(token);
      const grant = grantOfToken.get(token);
      if (client !== undefined) clientOfToken.set(issued, client);
      if (grant !== undefined) grantOfToken.set(issued, grant);
    }
    return {
      ...(reply.evidence?.request && { request: reply.evidence.request }),
      status: reply.status,
      tokenResponseBody: reply.json,
      ...(access !== undefined && { accessToken: access }),
      ...(refresh !== undefined && { refreshToken: refresh }),
    };
  };
  return { read, readObservation, ...(introspect && { readAsRecipient }), introspectionProbe, revokeToken, exchangeRefresh };
}

/**
 * The grant's own public client presents a refresh token at the `token_endpoint` of the AS's discovery document (RFC 6749
 * section 6), naming itself as `clientRevocation` does. The product's reply is returned as it came.
 */
export async function clientRefresh(run: KitRun, metadataUrl: string, refreshToken: string, clientId?: string, authenticate?: () => ClientProof): Promise<PdppResponse> {
  const client = clientId === undefined ? run.parameters.clients?.find(({ name }) => name === "client") : { clientId };
  if (client?.clientId === undefined) {
    throw stop.control("clients.client", "The public client's id (parameters.clients[client].clientId), which a refresh names");
  }
  const metadata = await request(metadataUrl, "");
  const document = rfc8414Document(run.bases.as, metadataUrl, {
    status: metadata.status, headers: metadata.headers, body: metadata.json,
  });
  if (!document) throw stop.input("issuer-bound-metadata", "An RFC 8414 JSON document for the exact configured issuer.");
  const endpoint = text(document.token_endpoint);
  if (endpoint === undefined) {
    throw stop.control("lifecycleDeployment.open.exchangeRefresh", "A token_endpoint in the authorization server's discovery document");
  }
  const proof = authenticate?.();
  return await request(endpoint, "", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...proof?.headers },
    body: provenForm(new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: client.clientId }), proof).toString(),
  });
}

/**
 * The grant's own client revokes a credential (RFC 7009) at the `revocation_endpoint` of the AS's discovery document,
 * naming itself as the public client: `clientId` when the caller knows which client holds the credential (a client the run
 * registered by document has no id the kit declares), else the kit's `client`. The product's reply is returned as it came.
 */
/** The revocation endpoint the kit declares, on the product's bases; undefined when it declares none usable. */
export function declaredRevocationEndpoint(run: KitRun): string | undefined {
  const declared = run.parameters.revocationEndpoint?.url;
  if (!declared) {
    return undefined;
  }
  try {
    const endpoint = expandAddress(declared, baseValues(run), run.secrets);
    return URL.canParse(endpoint) ? endpoint : undefined;
  } catch {
    return undefined;
  }
}

/** Discovery's revocation endpoint, read once per metadata address (see clientRevocation). */
const discoveredRevocationEndpoints = new Map<string, string>();

export async function clientRevocation(
  run: KitRun,
  metadataUrl: string,
  token: string,
  hint: "access_token" | "refresh_token",
  clientId?: string,
  authenticate?: () => ClientProof,
  /** Form fields beyond RFC 7009, under the names the kit declared (`revocationExtension`). */
  extra: Readonly<Record<string, string>> = {}
): Promise<PdppResponse> {
  const client = clientId === undefined ? run.parameters.clients?.find(({ name }) => name === "client") : { clientId };
  if (client?.clientId === undefined) {
    throw stop.control("clients.client", "The public client's id (parameters.clients[client].clientId), which a revocation names");
  }
  // The endpoint the kit declares (`parameters.revocationEndpoint`) is used as declared, with no discovery
  // round-trip before the POST: an in-request crash kill is timed from when the revocation request is sent
  // (run-lifecycle-deployment.ts), so a discovery fetch inside that window would move every kill point
  // before the request it is meant to interrupt. Without a declaration, discovery is read once per
  // metadata address and kept, for the same reason. The declared endpoint is still held against discovery
  // by the case that checks it; a wrong declaration answers as the product answers, never as a pass.
  const discoveryKey = JSON.stringify([run.bases.as, metadataUrl]);
  let endpoint = declaredRevocationEndpoint(run) ?? discoveredRevocationEndpoints.get(discoveryKey);
  if (endpoint === undefined) {
    const metadata = await request(metadataUrl, "");
    const issuer = run.bases.as;
    const document = rfc8414Document(issuer, metadataUrl, { status: metadata.status, headers: metadata.headers, body: metadata.json });
    endpoint = text(document?.revocation_endpoint);
    if (endpoint === undefined) {
      throw stop.control("lifecycleDeployment.open.revokeToken", "A revocation_endpoint in the authorization server's discovery document");
    }
    discoveredRevocationEndpoints.set(discoveryKey, endpoint);
  }
  const proof = authenticate?.();
  return await request(endpoint, "", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...proof?.headers },
    body: provenForm(new URLSearchParams({ token, token_type_hint: hint, client_id: client.clientId, ...extra }), proof).toString(),
  });
}

/**
 * The code's exchange, sent again as the owner's declared recovery allows: a redemption made after an earlier one answered 200
 * and refused with 503 `temporarily_unavailable` while the history is not current is sent again once the owner has
 * re-established it. The first exchange is never retried; a failed recovery returns the original answer.
 */
function recoveringAfterRedemption(attempt: StagedCodeAttempt, run: KitRun) {
  let redeemed = false;
  return async () => {
    let reply = await attempt();
    const refusedFailClosed =
      redeemed && reply.status === 503 && plainObject(reply.body).error === "temporarily_unavailable";
    if (refusedFailClosed && (await historyNotCurrent(run)) && (await reestablishHistory(run))) reply = await attempt();
    if (reply.status === 200) redeemed = true;
    return reply;
  };
}
type StagedCodeAttempt = NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["stageUnredeemed"]>>>>["attempt"];

/**
 * `stageSingleUseCode` and `stageAuthorizationCode`: the owner's ordinary approval of a fresh request, stopping before the
 * client redeems the code (the target's `stageUnredeemed`). The attempt is the kit's own code exchange, sent as often as the
 * case asks; every answer is the product's. A product whose decision answer names no grant leaves `stageAuthorizationCode`
 * unable to hand the owner the grant to end, so it stops naming the route value the kit would have to map.
 */
export function stagedCodeMembers(
  stage: ((request: GrantRequest) => ReturnType<NonNullable<TargetAdapter["stageUnredeemed"]>>) | undefined,
  run?: KitRun
): Pick<ProductLifecycleMembers, "stageAuthorizationCode" | "stageSingleUseCode"> {
  if (stage === undefined) return {};
  const wanted = (accessMode: "continuous" | "single_use"): GrantRequest => {
    const stream = castStream();
    return { streams: [{ name: stream.name, fields: [...stream.fields] }], accessMode };
  };
  return {
    stageSingleUseCode: async () => {
      const attempt = (await stage(wanted("single_use")))?.attempt;
      return attempt === undefined ? null : run === undefined ? attempt : recoveringAfterRedemption(attempt, run);
    },
    stageAuthorizationCode: async () => {
      const staged = await stage(wanted("continuous"));
      if (staged === null) return null;
      if (staged.grantId === undefined) {
        throw stop.control("routes.reviewDecision.returns.grantId", "The grant the owner's approval created, in the product's decision answer, so the owner can end it before the code is redeemed");
      }
      return { grantId: staged.grantId, attempt: staged.attempt };
    },
  };
}
