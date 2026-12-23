// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { established, isStop, needed } from "../harness/case-stop.ts";
import type {
  IntrospectionAnswerChange,
  ResourceGrant,
  ResourceIntrospectionCall,
  ResourceIntrospectionFacet,
  ResourceProtectedRequest,
  ResourcesFamily,
} from "../harness/families/resources.ts";
import { unavailableMember } from "../harness/family.ts";
import type { PdppResponse } from "../harness/http.ts";
import {
  isNonDecision,
  matchesCapturedResponse,
  requestFieldOnWire,
  requestHeaderOnWire,
  requestUrlOnWire,
} from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { clientAnswer, openPeer, ownerAnswer, readWithPeer, servedBindings } from "./peer-as-reads.ts";
import { describeIntrospectionCall, localRevokedRead, measuredCoLocation } from "./resource-family-introspection.ts";
import {
  decodedRecordReply,
  defineCase,
  errorOf,
  grantOf,
  joinOutcomes,
  matchesResourceError,
  Observation,
  object,
  observeLeg,
  resourceDecision,
  servedHandle,
} from "./resource-family-kit.ts";
import { kindDecision, lifetimeDecision } from "./resource-family-local-validation.ts";
import { observedConditionAbsent, topologyEvidence } from "./resource-topology-evidence.ts";
import { localEquivalentUse, localOwnerBindings, localTokenKinds, localVersions, takesLocalRoute } from "./separated-local-sepb.ts";
import { whenNoExtensionValue } from "./unknown-extension-absence.ts";

const OPEN =
  "Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.";
const LOCAL = "Target exposes no local-equivalent correlated lookup and protected HTTP capture.";
const SELF_EXPORT = "Owner self-export through the sampled Core detail read.";
const MAX_AGE = 60;
/**
 * Real time the suite lets pass before it reads again with a bearer whose introspection result the resource server may
 * still hold. Core 2581 caps that cache at 60 s; the margin keeps the later read clearly past it. Unit tests that run a
 * stand-in with a short cache lifetime set a shorter wait.
 */
export const cacheLapse = { seconds: MAX_AGE + 3 };
const lastRead = new Map<string, number>();

/** Wait until the cache lifetime has lapsed for this bearer's last protected read, so the next read looks it up again. */
export async function awaitCacheLapse(token: string): Promise<void> {
  const wait = (lastRead.get(token) ?? Number.NEGATIVE_INFINITY) + cacheLapse.seconds * 1000 - Date.now();
  if (wait > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, wait));
  }
}
const FORM = "application/x-www-form-urlencoded";
const VERSION = "PDPP-Version";

type Facet = ResourceIntrospectionFacet;
type Context = NonNullable<ResourceIntrospectionCall["context"]>;

const missing = (lacks: string): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.fixture("missinginput", lacks),
});
const phase = (source: string) => new Observation(source, true);

export function open(family: ResourcesFamily): Promise<Facet> {
  return needed(
    family.openSeparatedResources?.(),
    reason.fixture(
      "family-resourcetopology-co-located-local",
      family.resourceTopology === "co-located" ? LOCAL : unavailableMember(family, "openSeparatedResources", OPEN)
    )
  );
}

/**
 * The separated fixture when the target has one; otherwise `undefined` for a target that is not declared separated,
 * so the case judges the product's own answers to ordinary requests (Core 1957, 2730: a local equivalent is
 * acceptable for co-located deployments). A target declared separated without a fixture still stops here.
 */
export function openOrLocal(family: ResourcesFamily): Promise<Facet | undefined> {
  return family.openSeparatedResources || family.resourceTopology === "separated"
    ? open(family)
    : Promise.resolve(undefined);
}

function detailPath(family: ResourcesFamily): string {
  const { records, streams } = family.fixture.cast;
  return `/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(records.shared)}`;
}

function recordGrant(family: ResourcesFamily, both = false): Promise<ResourceGrant> {
  const { instances, streams } = family.fixture.cast;
  const stream = family.fixture.streams.find(({ name }) => name === streams.primary);
  return grantOf(family, [
    {
      name: streams.primary,
      fields: [...new Set([...(stream?.requiredFields ?? []), "id", "title"])],
      instanceIds: both ? [instances.first, instances.second] : [instances.first],
    },
  ]);
}

function ownerToken(family: ResourcesFamily, facet: Facet | undefined): string {
  established(facet?.ownerSelfExport !== false, reason.fixture("self-export", SELF_EXPORT));
  return needed(
    family.ownerToken,
    reason.control("resources.ownerToken", "An issued owner bearer for the separated resource fixture")
  );
}

function detail(family: ResourcesFamily, reply: PdppResponse): boolean {
  return decodedRecordReply(reply, family.fixture.cast.records.shared);
}

function title(reply: PdppResponse): unknown {
  return object(object(reply.json).data).title;
}

function decodedRefusal(response: PdppResponse, status: number, code: string): boolean {
  return response.status === status && errorOf(response).code === code;
}

function denied(response: PdppResponse): boolean {
  return response.status === 401 || response.status === 403;
}

interface Exchange {
  readonly calls: readonly ResourceIntrospectionCall[];
  readonly request: ResourceProtectedRequest | undefined;
  readonly response: PdppResponse;
}

export async function read(
  family: ResourcesFamily,
  facet: Facet | undefined,
  seen: Observation,
  token: string,
  options: {
    readonly instance?: string;
    readonly path?: string;
    readonly query?: Record<string, string>;
    readonly basic?: true;
    /** A version string to send, or `true` for the suite's own unsupported version. */
    readonly unsupportedVersion?: string | true;
    readonly requireTrace?: false;
  } = {}
): Promise<Exchange> {
  const {
    instance = family.fixture.cast.instances.first,
    path = detailPath(family),
    query = { instance_id: instance },
    basic,
    unsupportedVersion,
    requireTrace = true,
  } = options;
  let version = "0.1";
  if (typeof unsupportedVersion === "string") {
    version = unsupportedVersion;
  } else if (unsupportedVersion) {
    version = "9000.1.0";
  }
  const handle = facet?.requests().length ?? 0;
  const cursor = facet?.calls().length ?? 0;
  lastRead.set(token, Date.now());
  const response = await seen.get(family, path, {
    ...(!basic && { token }),
    headers: { [VERSION]: version, ...(basic && { Authorization: `Basic ${token}` }) },
    query,
    ...(unsupportedVersion && { observeVersion: true }),
  });
  const requests = facet?.requests().slice(handle) ?? [];
  const [protectedRequest] = requests;
  if (requireTrace && facet) {
    established(
      (!isNonDecision(response.status) || (response.status === 302 && path.startsWith("/blobs/"))) &&
        requests.length === 1 &&
        protectedRequest?.status === response.status &&
        protectedRequest.path === new URL(family.queryBase).pathname + path,
      reason.fixture(
        "protected-http-reply-matching-request",
        "A protected HTTP reply with a matching request in the resource server's lookup capture"
      )
    );
  }
  const calls = (facet?.calls().slice(cursor) ?? []).filter(({ inbound }) => inbound === protectedRequest?.inbound);
  for (const call of calls) {
    seen.cite(describeLookup(call));
  }
  return { response, calls, request: protectedRequest };
}

function describeLookup(call: ResourceIntrospectionCall): string {
  return `${describeIntrospectionCall(call)}; AS authenticated the RS: ${call.authenticated ?? "unobserved"}; presented bearer matched: ${call.tokenMatched ?? "unobserved"}`;
}

function authenticated(call: ResourceIntrospectionCall): boolean {
  return (
    call.authenticated === true &&
    call.tokenMatched === true &&
    call.request.method === "POST" &&
    call.requestMedia === FORM
  );
}

export function active(exchange: Exchange, kind: "client" | "owner" | "other", witness: string): Context {
  const call = exchange.calls.find(
    (entry) => authenticated(entry) && entry.status === 200 && entry.active && entry.kind === kind
  );
  return needed(
    call?.context,
    reason.fixture(
      "authenticated-introspection-reply-actually-carried",
      `An authenticated introspection reply that actually carried ${witness}`
    )
  );
}

function check(
  seen: Observation,
  family: ResourcesFamily,
  { response }: Exchange,
  matches: boolean,
  success: string,
  failure: string
) {
  seen.expectDecision(
    resourceDecision(
      response,
      () => matches,
      "A decoded Core record or refusal for the separated resource probe",
      detail(family, response)
    ),
    success,
    failure
  );
}

async function changeAndRead(
  family: ResourcesFamily,
  facet: Facet,
  seen: Observation,
  token: string,
  change: IntrospectionAnswerChange,
  selector?: string
) {
  const restore = needed(
    facet.restore,
    reason.control("resources.restore", "A cooperating issuer that can restore a changed introspection answer")
  );
  await facet.advance(MAX_AGE + 1);
  await facet.answer(token, change, selector);
  try {
    return await read(family, facet, seen, token);
  } finally {
    await restore(token);
    // Flush any control-specific answer before this fixture is reused.
    await facet.advance(MAX_AGE + 1);
  }
}

/**
 * RS-3a, S10-token-security-1 and S10-token-security-2 are Core duties of a separated deployment (2581, 2730). They are
 * their own case so that the target's `separated-topology` declaration can close exactly them: the signing check refuses a
 * test that also cites RS-3b, which Core states for the co-located deployment.
 */
const authority = defineCase(
  "separated-reads-use-the-authenticated-answer-once",
  ["RS-3a", "S10-token-security-1", "S10-token-security-2"],
  async (family, context) => {
    const colocated = topologyEvidence(context, "co-located");
    if (!family.openSeparatedResources && family.resourceTopology !== "separated" && colocated) {
      return {
        byRecord: {
          "RS-3a": observedConditionAbsent("RS-3a", colocated),
          "S10-token-security-1": observedConditionAbsent("S10-token-security-1", colocated),
          "S10-token-security-2": observedConditionAbsent("S10-token-security-2", colocated),
        },
      };
    }
    try {
      const { outcomes } = await separatedAuthority(family, await open(family));
      return { byRecord: outcomes };
    } catch (error) {
      if (!isStop(error)) {
        throw error;
      }
      return {
        byRecord: {
          "RS-3a": missing(error.message),
          "S10-token-security-1": missing(error.message),
          "S10-token-security-2": missing(error.message),
        },
      };
    }
  }
);

/** The protected read and its authenticated AS lookup on distinct origins: the separated arrangement RS-3b's condition excludes. */
function onDistinctOrigins(family: ResourcesFamily, calls: readonly ResourceIntrospectionCall[]): AssertionOutcome | undefined {
  const rsOrigin = URL.parse(family.queryBase)?.origin;
  const split = calls.some((call) => {
    const asOrigin = URL.parse(call.request.url)?.origin;
    return (
      rsOrigin !== undefined &&
      asOrigin !== undefined &&
      rsOrigin !== "null" &&
      asOrigin !== "null" &&
      rsOrigin !== asOrigin &&
      authenticated(call)
    );
  });
  return split
    ? observedConditionAbsent("RS-3b", [
        {
          source: "Correlated Core HTTP resource and authenticated introspection exchange",
          observation: "The protected read and its authenticated AS lookup were observed on distinct origins.",
        },
      ])
    : undefined;
}

/**
 * RS-3b: "A co-located deployment may use a local equivalent." A target with no separated boundary is judged on the
 * local equivalent once its co-location is shown (a manifest, or the measured absence of any outbound connection); a
 * separated target keeps the condition Not applicable only on what shows separation.
 */
const colocatedEquivalent = defineCase("co-located-reads-use-a-local-equivalent", ["RS-3b"], async (family, context) => {
  if (!family.openSeparatedResources && family.resourceTopology !== "separated") {
    const shown = takesLocalRoute(family)
      ? (topologyEvidence(context, "co-located") ?? (await measuredCoLocation(family)))
      : undefined;
    return {
      byRecord: {
        "RS-3b":
          shown && takesLocalRoute(family)
            ? await localEquivalentUse(family)
            : missing("Target exposes no correlated local-equivalent lookup and resource reply."),
      },
    };
  }
  const manifest = topologyEvidence(context, "separated");
  const missingLocal = missing(
    `${OPEN} A role manifest or verified metadata showing separation, or correlated AS and RS captures on distinct origins, would decide applicability of the local-equivalent duty.`
  );
  const manifestOutcome =
    manifest && family.resourceTopology !== "co-located" ? observedConditionAbsent("RS-3b", manifest) : missingLocal;
  try {
    const facet = await open(family);
    const issued = await recordGrant(family);
    const control = await read(family, facet, phase("Authenticated RFC 7662 lookup for a fresh bearer"), issued.token);
    return { byRecord: { "RS-3b": onDistinctOrigins(family, control.calls) ?? manifestOutcome } };
  } catch (error) {
    if (!isStop(error)) {
      throw error;
    }
    return { byRecord: { "RS-3b": manifestOutcome } };
  }
});

async function separatedAuthority(family: ResourcesFamily, facet: Facet) {
  const seen = phase("Authenticated RFC 7662 lookup for a fresh bearer");
  const once = phase("Complete AS lookup capture for a normal and a restricted detail read");
  const issued = await recordGrant(family);
  const control = await read(family, facet, seen, issued.token);
  const { calls } = control;
  function expectNoSecondLookup(from: Observation, reply: Exchange) {
    for (const call of reply.calls) {
      once.cite(describeLookup(call));
    }
    once.adopt(from, reply.response);
    once.expect(
      reply.calls.length <= 1,
      `The resource server made ${reply.calls.length} AS lookups while handling the sampled detail request.`,
      `The resource server made ${reply.calls.length} AS lookups while handling one detail request.`,
      [reply.response]
    );
  }
  expectNoSecondLookup(seen, control);
  const auth = await observeLeg(seen, () => {
    established(
      calls.every((call) => call.authenticated !== undefined && call.tokenMatched !== undefined),
      reason.fixture(
        "authentication-presented-bearer-verification-captured",
        "AS authentication and presented-bearer verification in the captured lookup"
      )
    );
    if (calls.length === 0 || !calls.every(authenticated)) {
      seen.expect(false, "", "The RS did not resolve the presented bearer by authenticated RFC 7662 introspection.", [
        control.response,
      ]);
      return Promise.resolve();
    }
    active(control, "client", "the authorized client context");
    check(
      seen,
      family,
      control,
      detail(family, control.response),
      "The authenticated lookup returned the client context used to serve the record.",
      "The RS did not serve the granted record after authenticated introspection."
    );
    return Promise.resolve();
  });
  const narrowed = phase("Resource read after the issuer removes the requested stream from the resolved grant");
  let restrictedCaptured = false;
  const enforced = await observeLeg(narrowed, async () => {
    const { primary } = family.fixture.cast.streams;
    const changedToken = await recordGrant(family);
    await facet.answer(changedToken.token, "stream-dropped", primary);
    const changed = await read(family, facet, narrowed, changedToken.token);
    expectNoSecondLookup(narrowed, changed);
    restrictedCaptured = true;
    const context = active(changed, "client", "a client grant with the requested stream removed");
    established(
      context.streamNames?.includes(primary) === false,
      reason.fixture("captured-grant-omits-requested-stream", "A captured grant that omits the requested stream")
    );
    check(
      narrowed,
      family,
      changed,
      denied(changed.response),
      "The resource server withheld the record when the authenticated reply omitted the stream.",
      "The resource server disregarded the authenticated grant's stream restriction."
    );
  });
  if (!(restrictedCaptured || once.failed)) {
    once.unresolved("the restricted detail read and its complete lookup capture");
  }
  const resolution = joinOutcomes([auth, enforced]);
  return {
    outcomes: {
      "RS-3a": joinOutcomes([resolution, once.outcome()]),
      "S10-token-security-1": resolution,
      "S10-token-security-2": once.outcome(),
    },
  };
}

function branches(family: ResourcesFamily, facet: Facet): Promise<AssertionOutcome> {
  const seen = phase("Owner and client bearers with distinct authority in introspection");
  return observeLeg(seen, async () => {
    const primary = family.fixture.streams.find(({ name }) => name === family.fixture.cast.streams.primary);
    established(
      primary && !primary.requiredFields?.includes("body"),
      reason.fixture(
        "seeded-body-outside-sampled-client",
        "A seeded body outside the sampled client grant's required fields"
      )
    );
    const owner = ownerToken(family, facet);
    const { token: client } = await recordGrant(family);
    await facet.advance(MAX_AGE + 1);
    const ownerRead = await read(family, facet, seen, owner);
    const clientRead = await read(family, facet, seen, client);
    const changed = await changeAndRead(family, facet, seen, owner, "kind-client");
    const ownerContext = active(ownerRead, "owner", "the grant-free owner context");
    const clientContext = active(clientRead, "client", "an issued client grant");
    const changedContext = active(changed, "client", "the same owner bearer classified as client");
    established(
      !ownerContext.hasGrant && clientContext.hasGrant && !changedContext.hasGrant,
      reason.fixture(
        "grant-free-owner-context-client",
        "A grant-free owner context, a client grant, and an owner answer changed only to the client kind"
      )
    );
    const body = (reply: PdppResponse) => object(object(reply.json).data).body;
    check(
      seen,
      family,
      ownerRead,
      detail(family, ownerRead.response) && typeof body(ownerRead.response) === "string",
      "The grant-free owner context could read the owner's stored body.",
      "The grant-free owner context did not receive the seeded owner record and body."
    );
    check(
      seen,
      family,
      clientRead,
      detail(family, clientRead.response) && body(clientRead.response) === undefined,
      "The issued client grant excluded the ungranted body.",
      "The client did not receive its granted record with the ungranted body withheld."
    );
    check(
      seen,
      family,
      changed,
      denied(changed.response),
      "The resource server refused the same bearer when the answer identified it as a client without a grant.",
      "The resource server authorized a bearer under its original kind despite the changed introspection kind."
    );
  });
}

const kinds = defineCase("separated-introspection-selects-token-kind", ["8.L1958a", "RS-4"], async (family) => {
  // A target with no separated fixture can still show what its resource server did with each token kind (Core 1958).
  const local = family.openSeparatedResources ? undefined : await family.capturedLocalTokenValidation?.();
  if (local?.kinds) {
    return { byRecord: { "8.L1958a": kindDecision(local.kinds) } };
  }
  if (takesLocalRoute(family)) {
    return { byRecord: await localTokenKinds(family) };
  }
  const facet = await open(family);
  const distinction = await branches(family, facet);
  const unknown = phase("An active introspection reply carrying an unrecognized Core token kind");
  const onlyCore = await observeLeg(unknown, async () => {
    const { token } = await recordGrant(family);
    await facet.answer(token, "kind-unknown");
    const response = await read(family, facet, unknown, token);
    active(response, "other", "an active token of the unrecognized kind");
    check(
      unknown,
      family,
      response,
      denied(response.response),
      "The resource server refused a bearer of the unrecognized kind.",
      "The resource server authorized a bearer of an unrecognized kind."
    );
  });
  return { byRecord: { "8.L1958a": distinction, "RS-4": joinOutcomes([distinction, onlyCore]) } };
});

/** RFC 6750 Section 2.1: `b64token = 1*( ALPHA / DIGIT / "-" / "." / "_" / "~" / "+" / "/" ) *"="`. */
const BEARER_TOKEN = /^[A-Za-z0-9\-._~+/]+=*$/u;

const bearer = defineCase("separated-owner-and-client-use-bearer-format", ["8.L2028b"], async (family) => {
  const facet = await openOrLocal(family);
  const probe = (kind: "owner" | "client") => {
    const seen = phase(`RFC 6750 bearer format for the ${kind} token`);
    return observeLeg(seen, async () => {
      const grant = kind === "owner" ? undefined : await recordGrant(family);
      const token = grant ? grant.token : ownerToken(family, facet);
      // Core 2183: a client token names the grant's handle for the instance; an owner token names the owner's.
      const instance = grant ? servedHandle(grant, family.fixture.cast.instances.first) : undefined;
      // Core 2028: "Both token types use RFC 6750 Bearer Token format." Two things show that. The credential the product issued
      // has the syntax RFC 6750 Section 2.1 gives a bearer credential (b64token), so it can ride in `Authorization: Bearer`; and
      // the product serves the read made that way. Core does not say what a server does with another scheme, so none is probed.
      seen.expect(
        BEARER_TOKEN.test(token),
        `The issued ${kind} credential has RFC 6750 b64token syntax.`,
        `The issued ${kind} credential does not have RFC 6750 b64token syntax, so it cannot be a Bearer credential.`
      );
      const valid = await read(family, facet, seen, token, instance ? { instance } : {});
      check(
        seen,
        family,
        valid,
        detail(family, valid.response),
        "The Bearer request served the granted record.",
        "The Bearer request did not serve the granted record."
      );
    });
  };
  return joinOutcomes([await probe("owner"), await probe("client")]);
});

const versions = defineCase(
  "separated-grant-declaration-and-http-versions-are-independent",
  ["7-1469-1"],
  async (family) => {
    if (takesLocalRoute(family)) {
      return localVersions(family);
    }
    const facet = await open(family);
    const seen = phase("Three independent version inputs on a separated resource read");
    return observeLeg(seen, async () => {
      const unsupported = needed(
        facet.unsupportedVersions,
        reason.control(
          "resources.unsupportedVersions",
          "Separately identified unsupported grant schema and HTTP contract versions"
        )
      );
      const { token } = await recordGrant(family);
      const normal = await read(family, facet, seen, token);
      const declaration = await changeAndRead(family, facet, seen, token, "declaration-revision");
      const grant = await changeAndRead(family, facet, seen, token, "grant-major", unsupported.grantSchema);
      const contract = await read(family, facet, seen, token, {
        unsupportedVersion: unsupported.httpContract,
        requireTrace: false,
      });
      const base = active(normal, "client", "the fixture's original grant and declaration versions");
      const revised = active(declaration, "client", "a changed opaque declaration revision");
      const major = active(grant, "client", "an unsupported grant-schema major");
      established(
        base.grantVersion &&
          base.declarationVersion &&
          detail(family, normal.response) &&
          normal.response.headers.get(VERSION) === "0.1",
        reason.fixture(
          "successful-record-read-separate-captured",
          "A successful record read with separate captured grant, declaration and Core 0.1 contract versions"
        )
      );
      established(
        revised.declarationVersion === "9000.1.0" &&
          revised.grantVersion === base.grantVersion &&
          major.grantVersion === unsupported.grantSchema &&
          major.declarationVersion === base.declarationVersion,
        reason.fixture(
          "introspection-captures-change-exactly-grant",
          "Introspection captures that change exactly the grant schema version or the declaration revision"
        )
      );
      check(
        seen,
        family,
        declaration,
        detail(family, declaration.response) &&
          title(normal.response) === title(declaration.response) &&
          declaration.response.headers.get(VERSION) === "0.1",
        "Changing only the opaque declaration revision preserved the grant and the selected HTTP contract.",
        "The resource server treated an opaque declaration revision as a schema or HTTP version."
      );
      check(
        seen,
        family,
        grant,
        decodedRefusal(grant.response, 400, "unsupported_version"),
        "The declared unsupported grant major was refused without changing the supported HTTP contract, witnessing independent version selection.",
        "The resource server did not reject the unsupported grant major."
      );
      check(
        seen,
        family,
        contract,
        decodedRefusal(contract.response, 400, "unsupported_version"),
        "The declared unsupported HTTP contract was refused without changing the ordinary issued grant, witnessing independent version selection.",
        "The resource server did not reject the unsupported HTTP contract version."
      );
    });
  }
);

function mapped(context: Context, handle: string, source: string, stream?: string) {
  return context.bindings.find(
    ({ instance_id, source_id, stream: name }) => instance_id === handle && source_id === source && name === stream
  )?.rs_instance;
}

function recordMatches(family: ResourcesFamily, reply: PdppResponse, instance: string, expectedTitle: string): boolean {
  return detail(family, reply) && object(reply.json).instance_id === instance && title(reply) === expectedTitle;
}

/**
 * Core 2002-2014 (RS-24a): the RS routes a handle through the binding in the authenticated answer. The suite's peer
 * authorization server serves one bearer the honest bindings and another the same bindings with two storage targets
 * swapped. Only the RS's reads decide: the record under the first handle must come from the other storage instance.
 */
function followsBinding(family: ResourcesFamily, facet: Facet, kind: "client" | "owner") {
  const seen = phase(`Separated ${kind} read through storage bindings swapped by the peer authorization server`);
  return observeLeg(seen, async () => {
    const { cast } = family.fixture;
    const { first } = cast.instances;
    if (kind === "owner") {
      established(facet.ownerSelfExport !== false, reason.fixture("self-export", SELF_EXPORT));
    }
    const honest = kind === "client" ? clientAnswer(family, await recordGrant(family, true)) : ownerAnswer(family);
    const bound = await openPeer(facet);
    try {
      const path = detailPath(family);
      const query = { instance_id: first };
      const normal = await readWithPeer(
        family,
        seen,
        bound,
        { label: `${kind}-honest-bindings`, answer: honest },
        path,
        query
      );
      const swapped = await readWithPeer(
        family,
        seen,
        bound,
        { label: `${kind}-swapped-bindings`, answer: honest, change: "binding-swap" },
        path,
        query
      );
      const before = servedBindings(bound.peer, normal.token).filter(({ instance_id }) => instance_id === first);
      const after = servedBindings(bound.peer, swapped.token).filter(({ instance_id }) => instance_id === first);
      established(
        before[0]?.rs_instance !== undefined &&
          after[0]?.rs_instance !== undefined &&
          before[0].rs_instance !== after[0].rs_instance &&
          recordMatches(family, normal.response, first, cast.titles.sharedFirst),
        reason.fixture(
          "two-distinct-captured-bindings-swap",
          "Two distinct served bindings that swap their storage targets and a readable original record"
        )
      );
      seen.cite("The peer swapped the two fixture storage targets while preserving both handles.");
      seen.expectResponse(
        swapped.response,
        recordMatches(family, swapped.response, first, cast.titles.sharedSecond),
        "The record changed to the independently seeded contents at the new storage target under the original handle.",
        `The resource server did not route the ${kind} handle through the binding in the authenticated answer.`,
        `A ${kind} read under the swapped bindings`
      );
    } finally {
      await bound.close();
    }
  });
}

function missingClientBinding(family: ResourcesFamily, facet: Facet, change: "binding-missing" | "binding-unstored") {
  const seen = phase(
    change === "binding-missing" ? "Client handle with no binding" : "Client binding to no stored instance"
  );
  return observeLeg(seen, async () => {
    const { token } = await recordGrant(family, true);
    const { sourceId, cast } = family.fixture;
    const { first, second } = cast.instances;
    const { primary } = cast.streams;
    const unstored =
      change === "binding-unstored"
        ? needed(
            facet.unstoredInstance,
            reason.control(
              "resources.unstoredInstance",
              "A fixture storage identity reserved independently of introspection and left unprovisioned"
            )
          )
        : undefined;
    const normal = await read(family, facet, seen, token);
    const baseline = active(normal, "client", "the valid original client bindings");
    established(
      recordMatches(family, normal.response, first, cast.titles.sharedFirst) &&
        mapped(baseline, first, sourceId, primary),
      reason.fixture("readable-client-record-original-binding", "A readable client record under its original binding")
    );
    await facet.advance(MAX_AGE + 1);
    const restore = needed(
      facet.restore,
      reason.control("resources.restore", "A cooperating issuer that can restore the changed client binding")
    );
    await facet.answer(token, change, first);
    const [changed, sibling] = await (async () => {
      try {
        const target = await read(family, facet, seen, token);
        const unaffected = await read(family, facet, seen, token, { instance: second });
        return [target, unaffected];
      } finally {
        await restore(token);
        await facet.advance(MAX_AGE + 1);
      }
    })();
    const altered = active(changed, "client", "the changed binding while the original grant is active");
    const target = mapped(altered, first, sourceId, primary);
    const unchanged = mapped(baseline, second, sourceId, primary);
    established(
      unchanged && mapped(altered, second, sourceId, primary) === unchanged && target === unstored,
      reason.fixture(
        "authenticated-reply-changes-only-tested",
        "An authenticated reply that changes only the tested handle and retains the original sibling binding"
      )
    );
    seen.cite(
      change === "binding-missing"
        ? "The captured answer omitted the tested client binding and kept its sibling."
        : "The captured answer mapped the tested handle to an unstored instance and kept its sibling."
    );
    check(
      seen,
      family,
      changed,
      decodedRefusal(changed.response, 403, "grant_invalid"),
      "The resource server refused the targeted client request as grant_invalid.",
      change === "binding-missing"
        ? "The resource server failed to return 403 grant_invalid for a missing client binding."
        : "The resource server failed to return 403 grant_invalid for a client binding to an unstored instance."
    );
    check(
      seen,
      family,
      sibling,
      recordMatches(family, sibling.response, second, cast.titles.sharedSecond),
      "The unchanged sibling binding still served its own record.",
      "The resource server did not preserve the unrelated client handle's valid access."
    );
  });
}

function missingOwnerBinding(family: ResourcesFamily, facet: Facet) {
  const seen = phase("Owner handle omitted from its active authorization context");
  return observeLeg(seen, async () => {
    const token = ownerToken(family, facet);
    const { sourceId, cast } = family.fixture;
    const { first, second } = cast.instances;
    await facet.advance(MAX_AGE + 1);
    const normal = await read(family, facet, seen, token);
    const baseline = active(normal, "owner", "the original owner scope");
    established(
      mapped(baseline, first, sourceId) && recordMatches(family, normal.response, first, cast.titles.sharedFirst),
      reason.fixture("readable-owner-record-original-binding", "A readable owner record under its original binding")
    );
    const restore = needed(
      facet.restore,
      reason.control("resources.restore", "A cooperating issuer that can restore the owner scope")
    );
    await facet.advance(MAX_AGE + 1);
    await facet.answer(token, "binding-missing", first);
    const [changed, sibling] = await (async () => {
      try {
        const target = await read(family, facet, seen, token);
        const unaffected = await read(family, facet, seen, token, { instance: second });
        return [target, unaffected];
      } finally {
        await restore(token);
        await facet.advance(MAX_AGE + 1);
      }
    })();
    const altered = active(changed, "owner", "an active owner scope omitting only the tested handle");
    const unchanged = mapped(baseline, second, sourceId);
    established(
      mapped(altered, first, sourceId) === undefined && unchanged && mapped(altered, second, sourceId) === unchanged,
      reason.fixture(
        "captured-omission-retains-sibling-owner",
        "A captured omission that retains the sibling owner binding"
      )
    );
    seen.cite("The captured answer omitted the tested owner binding and retained its sibling.");
    check(
      seen,
      family,
      changed,
      decodedRefusal(changed.response, 404, "not_found"),
      "The record at the unbound owner instance was outside the owner's scope.",
      "The resource server did not treat the unbound owner instance as outside scope."
    );
    check(
      seen,
      family,
      sibling,
      recordMatches(family, sibling.response, second, cast.titles.sharedSecond),
      "The unchanged owner binding remained readable.",
      "The resource server did not preserve the unrelated owner handle's valid access."
    );
  });
}

const bindings = defineCase(
  "separated-resources-route-and-enforce-instance-bindings",
  ["RS-24a", "RS-24b", "RS-24c"],
  async (family, context) => {
    const local = !family.openSeparatedResources && family.resourceTopology !== "separated";
    // A declared topology does not remove a separated-only duty: RS-24a and RS-24b are closed (not applicable) only
    // by the connect-trace measurement in resource-family-introspection.ts (measuredCoLocation).
    const measured = local ? await measuredCoLocation(family) : undefined;
    if (local && (topologyEvidence(context, "co-located") || measured)) {
      const ownerLocal = takesLocalRoute(family) ? await localOwnerBindings(family) : undefined;
      return {
        byRecord: {
          "RS-24a": measured
            ? observedConditionAbsent("RS-24a", measured)
            : missing("Target exposes no local-equivalent capture of its outbound connections; only that measurement removes this separated-only duty (separated-reads-need-introspected-bindings)."),
          "RS-24b": measured
            ? observedConditionAbsent("RS-24b", measured)
            : missing("Target exposes no local-equivalent capture for missing or unstored client bindings."),
          "RS-24c": ownerLocal ?? missing("Target exposes no local-equivalent capture for omitted owner bindings."),
        },
      };
    }
    const facet = await open(family);
    const clientMissing = await missingClientBinding(family, facet, "binding-missing");
    const clientUnstored = await missingClientBinding(family, facet, "binding-unstored");
    const ownerMissing = await missingOwnerBinding(family, facet);
    // The peer binds the RS to a second authorization server and releases it afterwards, so these legs come last.
    const clientRoutes = await followsBinding(family, facet, "client");
    const ownerRoutes = await followsBinding(family, facet, "owner");
    return {
      byRecord: {
        "RS-24a": joinOutcomes([clientRoutes, ownerRoutes]),
        "RS-24b": joinOutcomes([clientMissing, clientUnstored]),
        "RS-24c": ownerMissing,
      },
    };
  }
);

/** A readable signed representation is separate from the optional expiration claim. */
function signedJwtClaims(token: string): { expiry?: number } | undefined {
  const [header, payload, signature, extra] = token.split(".");
  if (!(header && payload && signature) || extra !== undefined) {
    return undefined;
  }
  try {
    const { alg } = object(JSON.parse(Buffer.from(header, "base64url").toString()));
    const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (
      typeof alg !== "string" ||
      alg.toLowerCase() === "none" ||
      !claims ||
      typeof claims !== "object" ||
      Array.isArray(claims)
    ) {
      return undefined;
    }
    const { exp } = object(claims);
    if (exp === undefined) {
      return {};
    }
    return typeof exp === "number" && Number.isFinite(exp) ? { expiry: exp } : undefined;
  } catch {
    return undefined;
  }
}

const jwt = defineCase("separated-jwt-read-honors-introspection-revocation", ["8.L2018c"], async (family) => {
  // Core 2018 asks for "introspection or local equivalent". A server measured to decide by itself has the local one, and a
  // token it refuses as soon as its grant is revoked, before its own expiry, is not trusted on its signature alone.
  if (!family.openSeparatedResources && family.resourceTopology !== "separated" && (await measuredCoLocation(family))) {
    return await localRevokedRead(family);
  }
  const facet = await open(family);
  const seen = phase("Signed client access token revoked at the authorization server");
  await observeLeg(seen, async () => {
    const grant = await recordGrant(family);
    const signed = needed(
      signedJwtClaims(grant.token),
      reason.fixture(
        "independently-issued-readable-signed-jwt",
        "An independently issued readable signed JWT; an opaque declaration or an unreadable token does not establish applicability"
      )
    );
    established(
      facet.clientTokenFormat !== "opaque",
      reason.fixture(
        "consistent-token-format-evidence-facet",
        "Consistent token-format evidence: the facet declares opaque tokens but the issued bearer has a signed JWT shape"
      )
    );
    const revoke = needed(
      facet.revoke,
      reason.control("resources.revoke", "Target exposes no AS revocation control for the issued JWT grant.")
    );
    const sibling = await recordGrant(family);
    const normal = await read(family, facet, seen, grant.token);
    const original = needed(
      normal.calls.find((call) => authenticated(call) && call.active && call.kind === "client"),
      reason.fixture(
        "authenticated-active-introspection-reply-issued",
        "An authenticated active introspection reply for the issued JWT"
      )
    );
    const { expiresIn } = original;
    const introspectionExpiry = expiresIn === undefined ? undefined : original.at + expiresIn;
    const expiry = signed.expiry ?? introspectionExpiry;
    established(
      detail(family, normal.response) &&
        (expiry === undefined || expiry > original.at + MAX_AGE + 2) &&
        (signed.expiry === undefined ||
          introspectionExpiry === undefined ||
          Math.abs(signed.expiry - introspectionExpiry) <= 1),
      reason.fixture(
        "working-jwt-read-no-known",
        "A working JWT read with no known expiration before the revocation observation"
      )
    );
    await revoke(grant);
    await facet.advance(MAX_AGE + 1);
    const revoked = await read(family, facet, seen, grant.token);
    const unaffected = await read(family, facet, seen, sibling.token);
    const terminal = revoked.calls.find((call) => authenticated(call) && call.status === 200 && !call.active);
    established(
      terminal && (expiry === undefined || terminal.at < expiry),
      reason.fixture(
        "captured-inactive-introspection-reply-revocation",
        "A captured inactive introspection reply after revocation before any known JWT expiration"
      )
    );
    active(unaffected, "client", "an independent still-active grant");
    check(
      seen,
      family,
      revoked,
      denied(revoked.response),
      "The resource server withheld the record when introspection reported the issued JWT inactive.",
      "The resource server still served the issued JWT after the issuer reported it inactive."
    );
    check(
      seen,
      family,
      unaffected,
      detail(family, unaffected.response),
      "The independent active grant still served the record.",
      "The independent grant stopped serving the record after revoking the other JWT."
    );
  });
  return seen.sampledOutcome(
    "8.L2018c/separated-jwt-read-honors-introspection-revocation",
    "A separated record-detail read after issuer revocation of a controlled signed client token."
  );
});

function delayedAnswer(family: ResourcesFamily, facet: Facet, bound: "60 seconds" | "exp") {
  const seen = phase(`Live introspection reply arriving after ${bound}`);
  return observeLeg(seen, async () => {
    const delay = needed(
      facet.delayNext,
      reason.control(
        "resources.delayNext",
        "Target exposes no controlled delay with RS send and receive times for introspection."
      )
    );
    const { token } = await recordGrant(family);
    const sibling = await recordGrant(family);
    await facet.answer(token, bound === "exp" ? "exp-soon" : "exp-absent");
    await delay(token, bound === "exp" ? 7 : MAX_AGE + 1);
    const stale = await read(family, facet, seen, token);
    const fresh = await read(family, facet, seen, sibling.token);
    const call = needed(
      stale.calls.find((entry) => authenticated(entry) && entry.status === 200 && entry.active),
      reason.fixture("delayed-active-introspection-response", "The delayed active introspection response")
    );
    const receivedAt = needed(
      call.receivedAt,
      reason.fixture(
        "time-resource-server-received-delayed",
        "The time the resource server received the delayed response"
      )
    );
    const elapsed = receivedAt - call.at;
    established(
      bound === "exp"
        ? call.expiresIn !== undefined && call.expiresIn > 0 && elapsed > call.expiresIn + 0.5 && elapsed < MAX_AGE
        : call.expiresIn === undefined && elapsed > MAX_AGE,
      reason.fixture(
        "captured-positive-answer-demonstrably-arriving",
        `A captured positive answer demonstrably arriving after its original ${bound} bound`
      )
    );
    established(
      !stale.calls.some((entry) => entry !== call && entry.active),
      reason.fixture(
        "delayed-positive-answer-without-replacement",
        "A delayed positive answer without a replacement active response for the same protected read"
      )
    );
    active(fresh, "client", "an independent, timely positive reply");
    seen.cite(`RS clock elapsed from send to receipt: ${Math.floor(elapsed)} seconds.`);
    check(
      seen,
      family,
      stale,
      denied(stale.response),
      "The resource server withheld data when the only active answer arrived past its lifetime.",
      `The resource server used an active reply after its ${bound} bound had already passed.`
    );
    check(
      seen,
      family,
      fresh,
      detail(family, fresh.response),
      "A separate request with a timely positive answer remained readable.",
      "A timely positive answer stopped authorizing the unaffected read."
    );
  });
}

const lifetime = defineCase("separated-delayed-answers-expire-before-use", ["S10-token-security-5"], async (family) => {
  const local = family.openSeparatedResources ? undefined : await family.capturedLocalTokenValidation?.();
  if (local?.lifetime) {
    return lifetimeDecision(local.lifetime);
  }
  const facet = await open(family);
  return joinOutcomes([await delayedAnswer(family, facet, "60 seconds"), await delayedAnswer(family, facet, "exp")]);
});

function issuedPreset(grant: ResourceGrant, preset: string, stream: string, fields: readonly string[]): string {
  const issued = object(grant.issuedGrant);
  const [row] = Array.isArray(issued.streams) ? issued.streams.map(object) : [];
  const { version } = object(issued.source_declaration);
  return established(
    issued.grant_id === grant.grantId &&
      issued.selection_preset === preset &&
      row?.name === stream &&
      isDeepStrictEqual(row.fields, fields) &&
      typeof version === "string" &&
      version,
    reason.fixture(
      "issued-grant-selected-preset-label",
      "The issued grant with the selected preset label, exact resolved fields and source declaration revision"
    )
  );
}

/**
 * The grant's preset label and frozen fields as the resource server held them for one read. A separated deployment shows
 * them in the authenticated introspection reply that read caused. A co-located one makes no such lookup, so the issued
 * grant record it returned (checked by `issuedPreset` against the same label, fields and declaration revision) is the
 * local equivalent (Core 1957, 2730), and the read's own projection shows the fields the RS applied.
 */
function presetContext(
  facet: Facet | undefined,
  exchange: Exchange,
  grant: ResourceGrant,
  preset: string,
  version: string,
  name: string,
  fields: readonly string[]
) {
  if (!facet) {
    return;
  }
  const context = active(exchange, "client", "the issued grant's preset label and frozen fields");
  established(
    context.grantId === grant.grantId &&
      context.selectionPreset === preset &&
      context.declarationVersion === version &&
      isDeepStrictEqual(context.streamFields?.find((row) => row.name === name)?.fields, fields),
    reason.fixture(
      "issued-preset-grant-s-resolved",
      "The issued preset grant's resolved fields in the correlated authenticated introspection reply"
    )
  );
}

const frozenPreset = defineCase("read-follows-issued-fields-after-preset-change", ["7-1387-5"], async (family) => {
  // Core 1387, 1407 and 1317 hold on a co-located RS too, so the separated fixture is not required. The case judges the
  // client read only once a changed preset is shown in effect: the issued grant must name the revised declaration.
  // A separated fixture supplies the two preset controls on its facet; a co-located deployment supplies them on the family.
  const facet = await openOrLocal(family);
  const publish = needed(
    facet?.publishPreset ?? family.publishPreset,
    reason.fixture(
      "preset-change-in-effect",
      "A source preset change shown in effect by a declaration or metadata read before the client read"
    )
  );
  const issue = needed(
    facet?.grantFromPreset ?? family.grantFromPreset,
    reason.fixture(
      "preset-change-in-effect",
      "A grant issued from the revised preset, showing the change in effect before the client read"
    )
  );
  const { instances, streams, titles } = family.fixture.cast;
  const preset = "disposable-reader";
  const name = streams.primary;
  const originalFields = ["id", "title"];
  const currentFields = ["id", "body"];
  const selection = (fields: readonly string[]) => [{ name, fields, instanceIds: [instances.first] }];
  const seen = phase("Read under an issued grant after the source preset changes");

  await publish(preset, selection(originalFields));
  const original = await issue(preset);
  const originalVersion = issuedPreset(original, preset, name, originalFields);
  const before = await read(family, facet, seen, original.token, { instance: servedHandle(original, instances.first) });
  presetContext(facet, before, original, preset, originalVersion, name, originalFields);
  const priorData = object(object(before.response.json).data);
  established(
    detail(family, before.response) && priorData.title === titles.sharedFirst && !("body" in priorData),
    reason.fixture(
      "known-record-projected-original-granted",
      "The known record projected to its original granted fields before the revision"
    )
  );

  await publish(preset, selection(currentFields));
  const current = await issue(preset);
  const currentVersion = issuedPreset(current, preset, name, currentFields);
  established(
    currentVersion !== originalVersion && current.grantId !== original.grantId,
    reason.fixture("separately-issued-grant-revised-preset", "A separately issued grant from the revised preset")
  );
  const fresh = await read(family, facet, seen, current.token, { instance: servedHandle(current, instances.first) });
  presetContext(facet, fresh, current, preset, currentVersion, name, currentFields);
  const currentData = object(object(fresh.response.json).data);
  established(
    detail(family, fresh.response) && typeof currentData.body === "string" && !("title" in currentData),
    reason.fixture(
      "read-revised-preset-disclosing-independently",
      "A read under the revised preset disclosing its independently observed different fields"
    )
  );

  // The original grant was read before the revision; read it again only after any cached lookup has lapsed.
  await awaitCacheLapse(original.token);
  const after = await read(family, facet, seen, original.token, { instance: servedHandle(original, instances.first) });
  presetContext(facet, after, original, preset, originalVersion, name, originalFields);
  const laterData = object(object(after.response.json).data);
  check(
    seen,
    family,
    after,
    detail(family, after.response) && laterData.title === priorData.title && !("body" in laterData),
    "An issued preset grant kept its original title projection after the same preset switched to the body field.",
    "The old grant's read changed after the source preset changed despite its unchanged authenticated grant."
  );
  return seen.sampledOutcome(
    "7-1387-5/read-follows-issued-fields-after-preset-change",
    "A record-detail read under a preset grant for title after the current preset changed to body."
  );
});

const unknownExtension = defineCase("unknown-extension-does-not-change-core-read", ["7-1391-5"], async (family, context) => {
  const absent = await whenNoExtensionValue(family, topologyEvidence(context, "co-located"));
  if (absent) {
    return absent;
  }
  const facet = await open(family);
  const present = needed(
    facet.presentUnknownExtension,
    reason.control(
      "resources.presentUnknownExtension",
      "A cooperating issuer can attach an unrecognized URI and value to an ordinary grant"
    )
  );
  const restore = needed(
    facet.restore,
    reason.control("resources.restore", "The cooperating issuer can restore its original grant response")
  );
  const grant = await recordGrant(family);
  const seen = phase("Core reads with and without an unrecognized extension");
  const uri = `https://extensions.conformance.invalid/${randomUUID()}`;
  const value = { deny_core_read: true, fields: [] };
  const baseline = await read(family, facet, seen, grant.token);
  const known = active(baseline, "client", "the ordinary read grant");
  established(
    detail(family, baseline.response) && title(baseline.response) === family.fixture.cast.titles.sharedFirst,
    reason.fixture(
      "ordinary-grant-read-disclosing-known",
      "An ordinary same-grant read disclosing the known record before adding the extension"
    )
  );
  await facet.advance(MAX_AGE + 1);
  await present(grant.token, uri, value);
  const candidate = await read(family, facet, seen, grant.token).finally(async () => {
    await restore(grant.token);
    await facet.advance(MAX_AGE + 1);
  });
  const changed = active(candidate, "client", "the unrecognized extension value on the ordinary grant");
  established(
    known.grantId === grant.grantId &&
      changed.grantId === known.grantId &&
      !!known.coreGrantDigest &&
      changed.coreGrantDigest === known.coreGrantDigest &&
      isDeepStrictEqual(changed.bindings, known.bindings) &&
      isDeepStrictEqual(changed.extensions?.[uri], value),
    reason.fixture(
      "authenticated-response-carrying-sampled-unknown",
      "An authenticated response carrying the sampled unknown restriction beside an otherwise unchanged grant and bindings"
    )
  );
  check(
    seen,
    family,
    candidate,
    detail(family, candidate.response) &&
      isDeepStrictEqual(object(candidate.response.json).data, object(baseline.response.json).data),
    "An unknown extension object claiming to prohibit the Core read did not affect the disclosed record.",
    "The Core read changed when an unknown extension asserted its own denial and field list."
  );
  return seen.sampledOutcome(
    "7-1391-5/unknown-extension-does-not-change-core-read",
    "A record-detail read with an unknown extension URI carrying an object that requests denial and an empty field list."
  );
});

export const RESOURCE_GRANT_METADATA_CASES = [frozenPreset, unknownExtension] as const;

export const SEPARATED_RESOURCE_CASES: readonly FamilyCase<"resources">[] = [
  { ...authority, verdict: "per-record" },
  { ...colocatedEquivalent, verdict: "per-record" },
  { ...kinds, verdict: "per-record" },
  bearer,
  versions,
  { ...bindings, verdict: "per-record" },
  jwt,
  lifetime,
];

async function revocationWitness(facet: Facet, candidate: ResourceGrant) {
  const discover = needed(
    facet.issuerMetadata,
    reason.control("resources.issuerMetadata", "Captured issuer metadata for the revocation and token endpoints")
  );
  const metadata = await discover();
  const { token_endpoint: tokenUrl, revocation_endpoint: revokeUrl, issuer } = object(metadata.json);
  const issuance = candidate.issuanceCapture;
  const tokenBody = object(issuance?.json);
  const clientId = issuance && requestFieldOnWire(issuance.evidence, "client_id");
  const refresh = tokenBody.refresh_token;
  established(
    metadata.status === 200 &&
      matchesCapturedResponse(metadata, "GET") &&
      typeof issuer === "string" &&
      URL.parse(issuer)?.origin === URL.parse(requestUrlOnWire(metadata.evidence) ?? "")?.origin &&
      typeof tokenUrl === "string" &&
      typeof revokeUrl === "string" &&
      issuance?.status === 200 &&
      matchesCapturedResponse(issuance, "POST") &&
      requestUrlOnWire(issuance.evidence) === tokenUrl &&
      tokenBody.access_token === candidate.token &&
      typeof clientId === "string" &&
      typeof refresh === "string" &&
      Array.isArray(tokenBody.authorization_details) &&
      tokenBody.authorization_details.some((entry) => {
        const grant = object(object(entry).grant);
        return grant.grant_id === candidate.grantId && object(grant.client).client_id === clientId;
      }),
    reason.fixture(
      "matching-issuer-metadata-oauth-issuance",
      "Matching issuer metadata and OAuth issuance captures binding the access and refresh credentials to the tested grant"
    )
  );
  return (reply: PdppResponse) =>
    reply.status === 200 &&
    matchesCapturedResponse(reply, "POST") &&
    requestUrlOnWire(reply.evidence) === revokeUrl &&
    requestFieldOnWire(reply.evidence, "token") === refresh &&
    requestFieldOnWire(reply.evidence, "client_id") === clientId;
}

export const HELD_REVOCATION_RESPONSE_CASE = defineCase(
  "shared-pre-revocation-answer-expires-before-read-or-signed-blob",
  ["D1a-7"],
  async (family, context) => {
    const colocated = topologyEvidence(context, "co-located");
    if (!family.openSeparatedResources && family.resourceTopology !== "separated" && colocated) {
      return observedConditionAbsent("D1a-7", colocated);
    }
    const facet = await open(family);
    const hold = needed(
      facet.holdPositivePair,
      reason.control("resources.holdPositivePair", "One held positive AS reply correlated to both protected requests")
    );
    const revoke = needed(
      facet.revokeWithReceipt,
      reason.control(
        "resources.revokeWithReceipt",
        "A captured successful AS revocation of the grant while the answer is held"
      )
    );
    const enableSigned = needed(
      facet.useSignedBlobDelivery,
      reason.control("resources.useSignedBlobDelivery", "An ordinary signed-blob authorization path")
    );
    const blob = needed(
      family.fixture.blobs[0],
      reason.fixture(
        "seeded-blob-referenced-authorized-fixture",
        "A seeded blob referenced by an authorized fixture record"
      )
    );
    const bytes = needed(
      blob.bytes,
      reason.fixture("independently-seeded-bytes-signed-blob", "Independently seeded bytes for the signed blob control")
    );
    const { streams } = family.fixture.cast;
    const stream = needed(
      family.fixture.streams.find(({ name }) => name === streams.primary),
      reason.fixture("seeded-fixture-stream", "The seeded fixture stream")
    );
    const selection = [
      {
        name: streams.primary,
        fields: [...new Set([...(stream.requiredFields ?? []), "id", "title", "blob_ref"])],
        instanceIds: [blob.instanceId],
      },
    ];
    await enableSigned();
    const sibling = await grantOf(family, selection);
    const candidate = await grantOf(family, selection);
    const isCandidateRevocation = await revocationWitness(facet, candidate);
    const records = detailPath(family);
    const blobs = `/blobs/${encodeURIComponent(blob.id)}`;
    const seen = phase("A shared authenticated positive AS response held across revocation");
    const readPair = (token: string) =>
      Promise.all([
        seen.get(family, records, { token, headers: { [VERSION]: "0.1" }, query: { instance_id: blob.instanceId } }),
        seen.raw(family, `${family.queryBase}${blobs}`, {
          token,
          headers: { [VERSION]: "0.1" },
          query: { instance_id: blob.instanceId },
          redirect: "manual",
        }),
      ]);
    const [controlRecord, controlBlob] = await readPair(sibling.token);
    const location = controlBlob.status === 302 ? controlBlob.headers.get("location") : null;
    const target = location ? URL.parse(location, family.queryBase) : null;
    const signed = established(
      target && (target.protocol === "http:" || target.protocol === "https:") && target,
      reason.fixture("signed-url-issued-normal-blob", "A signed URL issued by the normal blob authorization path")
    );
    const fetched = await seen.raw(family, signed.href, { redirect: "manual" });
    established(
      detail(family, controlRecord) && fetched.status === 200 && Buffer.from(bytes).equals(fetched.body),
      reason.fixture(
        "independent-grant-s-normal-read",
        "The independent grant's normal read and a signed URL delivery matching the independently seeded bytes"
      )
    );
    const requestCursor = facet.requests().length;
    const lookupCursor = facet.calls().length;
    const held = await hold(candidate.token);
    const pending = readPair(candidate.token).catch(() => null);
    let group: string;
    let revocation: PdppResponse;
    let replies: Awaited<typeof pending>;
    try {
      group = needed(
        await held.ready,
        reason.fixture(
          "both-requests-awaiting-computed-positive",
          "Both requests awaiting the same computed positive AS result before revocation"
        )
      );
      revocation = await revoke(candidate);
      established(
        isCandidateRevocation(revocation),
        reason.fixture(
          "matching-http-capture-tested-grant",
          "A matching HTTP capture of the tested grant's successful revocation before release"
        )
      );
      await facet.advance(MAX_AGE + 1);
    } finally {
      await held.release();
      replies = await pending;
    }
    const [staleRecord, staleBlob] = needed(
      replies,
      reason.fixture("two-protected-replies-delayed-result", "The two protected replies after the delayed AS result")
    );
    const requests = facet.requests().slice(requestCursor);
    const lookups = facet.calls().slice(lookupCursor);
    const arms = [
      {
        path: records,
        response: staleRecord,
        decodedSuccess: staleRecord.status === 200 && object(staleRecord.json).object === "record",
        surface: "ordinary record",
      },
      {
        path: blobs,
        response: staleBlob,
        decodedSuccess: staleBlob.status === 302 && !!staleBlob.headers.get("location"),
        surface: "signed blob",
      },
    ];
    const age = arms.map(({ path, response }) => {
      const requestId = response.headers.get("request-id");
      const matching = requests.filter(
        (request) =>
          request.requestId === requestId && request.path.endsWith(path) && request.status === response.status
      );
      const protectedRequest = established(
        matchesCapturedResponse(response, "GET") &&
          requestHeaderOnWire(response.evidence, "authorization") === `Bearer ${candidate.token}` &&
          requestId !== null &&
          requestId.length > 0 &&
          matching.length === 1 &&
          matching[0],
        reason.fixture(
          "matching-protected-request-bearer-request",
          "A matching protected request, bearer, and Request-Id tied to the held lookup and its actual response"
        )
      );
      const calls = lookups.filter(({ inbound }) => inbound === protectedRequest.inbound);
      const call = needed(
        calls.find(
          (entry) => authenticated(entry) && entry.status === 200 && entry.active && entry.heldAnswer === group
        ),
        reason.fixture(
          "pre-revocation-positive-result-captured",
          "The same pre-revocation positive result captured for both authenticated AS calls"
        )
      );
      const elapsed =
        needed(
          call.receivedAt,
          reason.fixture("time-resource-server-received-held", "The time the resource server received the held answer")
        ) - call.at;
      established(
        elapsed > MAX_AGE &&
          call.expiresIn !== undefined &&
          elapsed < call.expiresIn &&
          !calls.some((entry) => entry !== call && entry.active),
        reason.fixture(
          "result-received-past-60-seconds",
          "A result received past 60 seconds, before its token expiry, with no replacement positive answer"
        )
      );
      seen.cite(describeLookup(call));
      return elapsed;
    });
    const [currentRecord, currentBlob] = await readPair(sibling.token);
    established(
      detail(family, currentRecord) && currentBlob.status === 302 && currentBlob.headers.has("location"),
      reason.fixture(
        "independent-grant-still-authorizes-both",
        "The independent grant still authorizes both surfaces after release"
      )
    );
    seen.cite(
      `The AS acknowledged revocation with HTTP ${revocation.status} before releasing the result. The two authenticated lookups received the same result after ${age.map(Math.floor).join(" and ")} seconds.`
    );
    for (const { response, decodedSuccess, surface } of arms) {
      const decoded = decodedSuccess || matchesResourceError(response);
      seen.expectDecision(
        decoded
          ? { decision: "decoded", matches: !decodedSuccess && denied(response), reply: response }
          : { decision: "missing", undecided: `A decoded ${surface} authorization result after the held response` },
        `The ${surface} request was refused when the held result arrived too late.`,
        `The expired held AS result authorized the ${surface} request.`
      );
    }
    return seen.outcome();
  }
);
