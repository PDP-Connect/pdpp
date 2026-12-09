// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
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
import { MissingFamilyInput } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { describeIntrospectionCall } from "./resource-family-introspection.ts";
import {
  decodedRecordReply,
  defineCase,
  errorOf,
  grantOf,
  input,
  joinOutcomes,
  matchesResourceError,
  Observation,
  object,
  observeLeg,
  resourceDecision,
} from "./resource-family-kit.ts";
import { kindDecision, lifetimeDecision } from "./resource-family-local-validation.ts";
import { observedConditionAbsent, topologyEvidence } from "./resource-topology-evidence.ts";

const OPEN =
  "Target exposes no separated resource fixture with correlated AS lookup and protected HTTP captures for client reads and, where supported, owner self-export.";
const LOCAL = "Target exposes no local-equivalent correlated lookup and protected HTTP capture.";
const SELF_EXPORT = "Owner self-export through the sampled Core detail read.";
const MAX_AGE = 60;
const FORM = "application/x-www-form-urlencoded";
const VERSION = "PDPP-Version";
const BEARER_CHALLENGE = /^Bearer\b/iu;

type Facet = ResourceIntrospectionFacet;
type Context = NonNullable<ResourceIntrospectionCall["context"]>;

const missing = (missingInput: string): AssertionOutcome => ({ outcome: "not-verified", missingInput });
const phase = (source: string) => new Observation(source, true);

export function open(family: ResourcesFamily): Promise<Facet> {
  return input(
    family.openSeparatedResources?.(),
    family.resourceTopology === "co-located" ? LOCAL : unavailableMember(family, "openSeparatedResources", OPEN)
  );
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

function ownerToken(family: ResourcesFamily, facet: Facet): string {
  input(facet.ownerSelfExport !== false, SELF_EXPORT);
  return input(family.ownerToken, "An issued owner bearer for the separated resource fixture");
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
  facet: Facet,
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
  const handle = facet.requests().length;
  const cursor = facet.calls().length;
  const response = await seen.get(family, path, {
    ...(!basic && { token }),
    headers: { [VERSION]: version, ...(basic && { Authorization: `Basic ${token}` }) },
    query,
    ...(unsupportedVersion && { observeVersion: true }),
  });
  const requests = facet.requests().slice(handle);
  const [protectedRequest] = requests;
  if (requireTrace) {
    input(
      (!isNonDecision(response.status) || (response.status === 302 && path.startsWith("/blobs/"))) &&
        requests.length === 1 &&
        protectedRequest?.status === response.status &&
        protectedRequest.path === new URL(family.queryBase).pathname + path,
      "A protected HTTP reply with a matching request in the resource server's lookup capture"
    );
  }
  const calls = facet
    .calls()
    .slice(cursor)
    .filter(({ inbound }) => inbound === protectedRequest?.inbound);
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
  return input(call?.context, `An authenticated introspection reply that actually carried ${witness}`);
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
  const restore = input(facet.restore, "A cooperating issuer that can restore a changed introspection answer");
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

const authority = defineCase(
  "separated-reads-use-the-authenticated-answer-once",
  ["RS-3a", "S10-token-security-1", "S10-token-security-2", "RS-3b"],
  async (family, context) => {
    const colocated = topologyEvidence(context, "co-located");
    const manifest = topologyEvidence(context, "separated");
    if (!family.openSeparatedResources && family.resourceTopology !== "separated" && colocated) {
      return {
        byRecord: {
          "RS-3a": observedConditionAbsent("RS-3a", colocated),
          "S10-token-security-1": observedConditionAbsent("S10-token-security-1", colocated),
          "S10-token-security-2": observedConditionAbsent("S10-token-security-2", colocated),
          "RS-3b": missing("Target exposes no correlated local-equivalent lookup and resource reply."),
        },
      };
    }
    const missingLocal = missing(
      `${OPEN} A role manifest or verified metadata showing separation, or correlated AS and RS captures on distinct origins, would decide applicability of the local-equivalent duty.`
    );
    const manifestOutcome =
      manifest && family.resourceTopology !== "co-located" ? observedConditionAbsent("RS-3b", manifest) : missingLocal;
    try {
      const { outcomes, separated } = await separatedAuthority(family, await open(family));
      return { byRecord: { ...outcomes, "RS-3b": separated ?? manifestOutcome } };
    } catch (error) {
      if (!(error instanceof MissingFamilyInput)) {
        throw error;
      }
      return {
        byRecord: {
          "RS-3a": missing(error.message),
          "S10-token-security-1": missing(error.message),
          "S10-token-security-2": missing(error.message),
          "RS-3b": manifestOutcome,
        },
      };
    }
  }
);

async function separatedAuthority(family: ResourcesFamily, facet: Facet) {
  const seen = phase("Authenticated RFC 7662 lookup for a fresh bearer");
  const once = phase("Complete AS lookup capture for a normal and a restricted detail read");
  const issued = await recordGrant(family);
  const control = await read(family, facet, seen, issued.token);
  const { calls } = control;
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
  const separated = split
    ? observedConditionAbsent("RS-3b", [
        {
          source: "Correlated Core HTTP resource and authenticated introspection exchange",
          observation: "The protected read and its authenticated AS lookup were observed on distinct origins.",
        },
      ])
    : undefined;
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
    input(
      calls.every((call) => call.authenticated !== undefined && call.tokenMatched !== undefined),
      "AS authentication and presented-bearer verification in the captured lookup"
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
    input(context.streamNames?.includes(primary) === false, "A captured grant that omits the requested stream");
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
    separated,
  };
}

function branches(family: ResourcesFamily, facet: Facet): Promise<AssertionOutcome> {
  const seen = phase("Owner and client bearers with distinct authority in introspection");
  return observeLeg(seen, async () => {
    const primary = family.fixture.streams.find(({ name }) => name === family.fixture.cast.streams.primary);
    input(
      primary && !primary.requiredFields?.includes("body"),
      "A seeded body outside the sampled client grant's required fields"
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
    input(
      !ownerContext.hasGrant && clientContext.hasGrant && !changedContext.hasGrant,
      "A grant-free owner context, a client grant, and an owner answer changed only to the client kind"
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

const bearer = defineCase("separated-owner-and-client-use-bearer-format", ["8.L2028b"], async (family) => {
  const facet = await open(family);
  const probe = (kind: "owner" | "client") => {
    const seen = phase(`RFC 6750 bearer format for the ${kind} token`);
    return observeLeg(seen, async () => {
      const token = kind === "owner" ? ownerToken(family, facet) : (await recordGrant(family)).token;
      await facet.advance(MAX_AGE + 1);
      const valid = await read(family, facet, seen, token);
      const other = await read(family, facet, seen, token, { basic: true, requireTrace: false });
      active(valid, kind, `the active ${kind} context for the Bearer request`);
      check(
        seen,
        family,
        valid,
        detail(family, valid.response),
        "The Bearer request served the granted record.",
        "The Bearer request did not serve the granted record."
      );
      check(
        seen,
        family,
        other,
        other.response.status === 401 && BEARER_CHALLENGE.test(other.response.headers.get("www-authenticate") ?? ""),
        "The same credential under another HTTP authentication scheme received a Bearer challenge.",
        `The resource server did not refuse the other authentication scheme for the ${kind} credential with a Bearer challenge.`
      );
    });
  };
  return joinOutcomes([await probe("owner"), await probe("client")]);
});

const versions = defineCase(
  "separated-grant-declaration-and-http-versions-are-independent",
  ["7-1469-1"],
  async (family) => {
    const facet = await open(family);
    const seen = phase("Three independent version inputs on a separated resource read");
    return observeLeg(seen, async () => {
      const unsupported = input(
        facet.unsupportedVersions,
        "Separately identified unsupported grant schema and HTTP contract versions"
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
      input(
        base.grantVersion &&
          base.declarationVersion &&
          detail(family, normal.response) &&
          normal.response.headers.get(VERSION) === "0.1",
        "A successful record read with separate captured grant, declaration and Core 0.1 contract versions"
      );
      input(
        revised.declarationVersion === "9000.1.0" &&
          revised.grantVersion === base.grantVersion &&
          major.grantVersion === unsupported.grantSchema &&
          major.declarationVersion === base.declarationVersion,
        "Introspection captures that change exactly the grant schema version or the declaration revision"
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

function followsBinding(family: ResourcesFamily, facet: Facet, kind: "client" | "owner") {
  const seen = phase(`Separated ${kind} read through changed storage bindings`);
  return observeLeg(seen, async () => {
    const token = kind === "client" ? (await recordGrant(family, true)).token : ownerToken(family, facet);
    const { cast, sourceId } = family.fixture;
    const { first, second } = cast.instances;
    const stream = kind === "client" ? cast.streams.primary : undefined;
    await facet.advance(MAX_AGE + 1);
    const normal = await read(family, facet, seen, token);
    const swapped = await changeAndRead(family, facet, seen, token, "binding-swap");
    const original = active(normal, kind, "bindings for the two seeded records");
    const changed = active(swapped, kind, "the swapped handle-to-storage routes");
    const originalFirst = mapped(original, first, sourceId, stream);
    const originalSecond = mapped(original, second, sourceId, stream);
    input(
      originalFirst &&
        originalSecond &&
        originalFirst !== originalSecond &&
        mapped(changed, first, sourceId, stream) === originalSecond &&
        mapped(changed, second, sourceId, stream) === originalFirst &&
        recordMatches(family, normal.response, first, cast.titles.sharedFirst),
      "Two distinct captured bindings that swap their storage targets and a readable original record"
    );
    seen.cite("The captured answer swapped the two fixture storage targets while preserving both handles.");
    check(
      seen,
      family,
      swapped,
      recordMatches(family, swapped.response, first, cast.titles.sharedSecond),
      "The record changed to the independently seeded contents at the new storage target under the original handle.",
      `The resource server did not route the ${kind} handle through the binding in the authenticated answer.`
    );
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
        ? input(
            facet.unstoredInstance,
            "A fixture storage identity reserved independently of introspection and left unprovisioned"
          )
        : undefined;
    const normal = await read(family, facet, seen, token);
    const baseline = active(normal, "client", "the valid original client bindings");
    input(
      recordMatches(family, normal.response, first, cast.titles.sharedFirst) &&
        mapped(baseline, first, sourceId, primary),
      "A readable client record under its original binding"
    );
    await facet.advance(MAX_AGE + 1);
    const restore = input(facet.restore, "A cooperating issuer that can restore the changed client binding");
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
    input(
      unchanged && mapped(altered, second, sourceId, primary) === unchanged && target === unstored,
      "An authenticated reply that changes only the tested handle and retains the original sibling binding"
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
    input(
      mapped(baseline, first, sourceId) && recordMatches(family, normal.response, first, cast.titles.sharedFirst),
      "A readable owner record under its original binding"
    );
    const restore = input(facet.restore, "A cooperating issuer that can restore the owner scope");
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
    input(
      mapped(altered, first, sourceId) === undefined && unchanged && mapped(altered, second, sourceId) === unchanged,
      "A captured omission that retains the sibling owner binding"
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
    const colocated = topologyEvidence(context, "co-located");
    if (!family.openSeparatedResources && family.resourceTopology !== "separated" && colocated) {
      return {
        byRecord: {
          "RS-24a": observedConditionAbsent("RS-24a", colocated),
          "RS-24b": missing("Target exposes no local-equivalent capture for missing or unstored client bindings."),
          "RS-24c": missing("Target exposes no local-equivalent capture for omitted owner bindings."),
        },
      };
    }
    const facet = await open(family);
    const clientRoutes = await followsBinding(family, facet, "client");
    const ownerRoutes = await followsBinding(family, facet, "owner");
    const clientMissing = await missingClientBinding(family, facet, "binding-missing");
    const clientUnstored = await missingClientBinding(family, facet, "binding-unstored");
    return {
      byRecord: {
        "RS-24a": joinOutcomes([clientRoutes, ownerRoutes]),
        "RS-24b": joinOutcomes([clientMissing, clientUnstored]),
        "RS-24c": await missingOwnerBinding(family, facet),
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
  const facet = await open(family);
  const seen = phase("Signed client access token revoked at the authorization server");
  await observeLeg(seen, async () => {
    const grant = await recordGrant(family);
    const signed = input(
      signedJwtClaims(grant.token),
      "An independently issued readable signed JWT; an opaque declaration or an unreadable token does not establish applicability"
    );
    input(
      facet.clientTokenFormat !== "opaque",
      "Consistent token-format evidence: the facet declares opaque tokens but the issued bearer has a signed JWT shape"
    );
    const revoke = input(facet.revoke, "Target exposes no AS revocation control for the issued JWT grant.");
    const sibling = await recordGrant(family);
    const normal = await read(family, facet, seen, grant.token);
    const original = input(
      normal.calls.find((call) => authenticated(call) && call.active && call.kind === "client"),
      "An authenticated active introspection reply for the issued JWT"
    );
    const { expiresIn } = original;
    const introspectionExpiry = expiresIn === undefined ? undefined : original.at + expiresIn;
    const expiry = signed.expiry ?? introspectionExpiry;
    input(
      detail(family, normal.response) &&
        (expiry === undefined || expiry > original.at + MAX_AGE + 2) &&
        (signed.expiry === undefined ||
          introspectionExpiry === undefined ||
          Math.abs(signed.expiry - introspectionExpiry) <= 1),
      "A working JWT read with no known expiration before the revocation observation"
    );
    await revoke(grant);
    await facet.advance(MAX_AGE + 1);
    const revoked = await read(family, facet, seen, grant.token);
    const unaffected = await read(family, facet, seen, sibling.token);
    const terminal = revoked.calls.find((call) => authenticated(call) && call.status === 200 && !call.active);
    input(
      terminal && (expiry === undefined || terminal.at < expiry),
      "A captured inactive introspection reply after revocation before any known JWT expiration"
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
    const delay = input(
      facet.delayNext,
      "Target exposes no controlled delay with RS send and receive times for introspection."
    );
    const { token } = await recordGrant(family);
    const sibling = await recordGrant(family);
    await facet.answer(token, bound === "exp" ? "exp-soon" : "exp-absent");
    await delay(token, bound === "exp" ? 7 : MAX_AGE + 1);
    const stale = await read(family, facet, seen, token);
    const fresh = await read(family, facet, seen, sibling.token);
    const call = input(
      stale.calls.find((entry) => authenticated(entry) && entry.status === 200 && entry.active),
      "The delayed active introspection response"
    );
    const receivedAt = input(call.receivedAt, "The time the resource server received the delayed response");
    const elapsed = receivedAt - call.at;
    input(
      bound === "exp"
        ? call.expiresIn !== undefined && call.expiresIn > 0 && elapsed > call.expiresIn + 0.5 && elapsed < MAX_AGE
        : call.expiresIn === undefined && elapsed > MAX_AGE,
      `A captured positive answer demonstrably arriving after its original ${bound} bound`
    );
    input(
      !stale.calls.some((entry) => entry !== call && entry.active),
      "A delayed positive answer without a replacement active response for the same protected read"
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
  return input(
    issued.grant_id === grant.grantId &&
      issued.selection_preset === preset &&
      row?.name === stream &&
      isDeepStrictEqual(row.fields, fields) &&
      typeof version === "string" &&
      version,
    "The issued grant with the selected preset label, exact resolved fields and source declaration revision"
  );
}

function presetContext(
  exchange: Exchange,
  grant: ResourceGrant,
  preset: string,
  version: string,
  name: string,
  fields: readonly string[]
) {
  const context = active(exchange, "client", "the issued grant's preset label and frozen fields");
  input(
    context.grantId === grant.grantId &&
      context.selectionPreset === preset &&
      context.declarationVersion === version &&
      isDeepStrictEqual(context.streamFields?.find((row) => row.name === name)?.fields, fields),
    "The issued preset grant's resolved fields in the correlated authenticated introspection reply"
  );
}

const frozenPreset = defineCase("read-follows-issued-fields-after-preset-change", ["7-1387-5"], async (family) => {
  const facet = await open(family);
  const publish = input(facet.publishPreset, "A disposable source whose selection preset can be revised");
  const issue = input(facet.grantFromPreset, "An ordinary issued grant from the named source preset");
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
  const before = await read(family, facet, seen, original.token);
  presetContext(before, original, preset, originalVersion, name, originalFields);
  const priorData = object(object(before.response.json).data);
  input(
    detail(family, before.response) && priorData.title === titles.sharedFirst && !("body" in priorData),
    "The known record projected to its original granted fields before the revision"
  );

  await publish(preset, selection(currentFields));
  await facet.advance(MAX_AGE + 1);
  const current = await issue(preset);
  const currentVersion = issuedPreset(current, preset, name, currentFields);
  input(
    currentVersion !== originalVersion && current.grantId !== original.grantId,
    "A separately issued grant from the revised preset"
  );
  const fresh = await read(family, facet, seen, current.token);
  presetContext(fresh, current, preset, currentVersion, name, currentFields);
  const currentData = object(object(fresh.response.json).data);
  input(
    detail(family, fresh.response) && typeof currentData.body === "string" && !("title" in currentData),
    "A read under the revised preset disclosing its independently observed different fields"
  );

  const after = await read(family, facet, seen, original.token);
  presetContext(after, original, preset, originalVersion, name, originalFields);
  check(
    seen,
    family,
    after,
    detail(family, after.response) && isDeepStrictEqual(object(object(after.response.json).data), priorData),
    "An issued preset grant kept its original title projection after the same preset switched to the body field.",
    "The old grant's read changed after the source preset changed despite its unchanged authenticated grant."
  );
  return seen.sampledOutcome(
    "7-1387-5/read-follows-issued-fields-after-preset-change",
    "A record-detail read under a preset grant for title after the current preset changed to body."
  );
});

const unknownExtension = defineCase("unknown-extension-does-not-change-core-read", ["7-1391-5"], async (family) => {
  const facet = await open(family);
  const present = input(
    facet.presentUnknownExtension,
    "A cooperating issuer can attach an unrecognized URI and value to an ordinary grant"
  );
  const restore = input(facet.restore, "The cooperating issuer can restore its original grant response");
  const grant = await recordGrant(family);
  const seen = phase("Core reads with and without an unrecognized extension");
  const uri = `https://extensions.conformance.invalid/${randomUUID()}`;
  const value = { deny_core_read: true, fields: [] };
  const baseline = await read(family, facet, seen, grant.token);
  const known = active(baseline, "client", "the ordinary read grant");
  input(
    detail(family, baseline.response) && title(baseline.response) === family.fixture.cast.titles.sharedFirst,
    "An ordinary same-grant read disclosing the known record before adding the extension"
  );
  await facet.advance(MAX_AGE + 1);
  await present(grant.token, uri, value);
  const candidate = await read(family, facet, seen, grant.token).finally(async () => {
    await restore(grant.token);
    await facet.advance(MAX_AGE + 1);
  });
  const changed = active(candidate, "client", "the unrecognized extension value on the ordinary grant");
  input(
    known.grantId === grant.grantId &&
      changed.grantId === known.grantId &&
      !!known.coreGrantDigest &&
      changed.coreGrantDigest === known.coreGrantDigest &&
      isDeepStrictEqual(changed.bindings, known.bindings) &&
      isDeepStrictEqual(changed.extensions?.[uri], value),
    "An authenticated response carrying the sampled unknown restriction beside an otherwise unchanged grant and bindings"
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
  { ...kinds, verdict: "per-record" },
  bearer,
  versions,
  { ...bindings, verdict: "per-record" },
  jwt,
  lifetime,
];

async function revocationWitness(facet: Facet, candidate: ResourceGrant) {
  const discover = input(facet.issuerMetadata, "Captured issuer metadata for the revocation and token endpoints");
  const metadata = await discover();
  const { token_endpoint: tokenUrl, revocation_endpoint: revokeUrl, issuer } = object(metadata.json);
  const issuance = candidate.issuanceCapture;
  const tokenBody = object(issuance?.json);
  const clientId = issuance && requestFieldOnWire(issuance.evidence, "client_id");
  const refresh = tokenBody.refresh_token;
  input(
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
    "Matching issuer metadata and OAuth issuance captures binding the access and refresh credentials to the tested grant"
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
    const hold = input(facet.holdPositivePair, "One held positive AS reply correlated to both protected requests");
    const revoke = input(
      facet.revokeWithReceipt,
      "A captured successful AS revocation of the grant while the answer is held"
    );
    const enableSigned = input(facet.useSignedBlobDelivery, "An ordinary signed-blob authorization path");
    const blob = input(family.fixture.blobs[0], "A seeded blob referenced by an authorized fixture record");
    const bytes = input(blob.bytes, "Independently seeded bytes for the signed blob control");
    const { streams } = family.fixture.cast;
    const stream = input(
      family.fixture.streams.find(({ name }) => name === streams.primary),
      "The seeded fixture stream"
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
    const signed = input(
      target && (target.protocol === "http:" || target.protocol === "https:") && target,
      "A signed URL issued by the normal blob authorization path"
    );
    const fetched = await seen.raw(family, signed.href, { redirect: "manual" });
    input(
      detail(family, controlRecord) && fetched.status === 200 && Buffer.from(bytes).equals(fetched.body),
      "The independent grant's normal read and a signed URL delivery matching the independently seeded bytes"
    );
    const requestCursor = facet.requests().length;
    const lookupCursor = facet.calls().length;
    const held = await hold(candidate.token);
    const pending = readPair(candidate.token).catch(() => null);
    let group: string;
    let revocation: PdppResponse;
    let replies: Awaited<typeof pending>;
    try {
      group = input(await held.ready, "Both requests awaiting the same computed positive AS result before revocation");
      revocation = await revoke(candidate);
      input(
        isCandidateRevocation(revocation),
        "A matching HTTP capture of the tested grant's successful revocation before release"
      );
      await facet.advance(MAX_AGE + 1);
    } finally {
      await held.release();
      replies = await pending;
    }
    const [staleRecord, staleBlob] = input(replies, "The two protected replies after the delayed AS result");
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
      const protectedRequest = input(
        matchesCapturedResponse(response, "GET") &&
          requestHeaderOnWire(response.evidence, "authorization") === `Bearer ${candidate.token}` &&
          requestId !== null &&
          requestId.length > 0 &&
          matching.length === 1 &&
          matching[0],
        "A matching protected request, bearer, and Request-Id tied to the held lookup and its actual response"
      );
      const calls = lookups.filter(({ inbound }) => inbound === protectedRequest.inbound);
      const call = input(
        calls.find(
          (entry) => authenticated(entry) && entry.status === 200 && entry.active && entry.heldAnswer === group
        ),
        "The same pre-revocation positive result captured for both authenticated AS calls"
      );
      const elapsed = input(call.receivedAt, "The time the resource server received the held answer") - call.at;
      input(
        elapsed > MAX_AGE &&
          call.expiresIn !== undefined &&
          elapsed < call.expiresIn &&
          !calls.some((entry) => entry !== call && entry.active),
        "A result received past 60 seconds, before its token expiry, with no replacement positive answer"
      );
      seen.cite(describeLookup(call));
      return elapsed;
    });
    const [currentRecord, currentBlob] = await readPair(sibling.token);
    input(
      detail(family, currentRecord) && currentBlob.status === 302 && currentBlob.headers.has("location"),
      "The independent grant still authorizes both surfaces after release"
    );
    seen.cite(
      `The AS acknowledged revocation with HTTP ${revocation.status} before releasing the result. The two authenticated lookups received the same result after ${age.map(Math.floor).join(" and ")} seconds.`
    );
    for (const { response, decodedSuccess, surface } of arms) {
      const decoded = decodedSuccess || matchesResourceError(response);
      seen.expectDecision(
        decoded
          ? { decision: "decoded", matches: !decodedSuccess && denied(response), reply: response }
          : { decision: "missing", missingInput: `A decoded ${surface} authorization result after the held response` },
        `The ${surface} request was refused when the held result arrived too late.`,
        `The expired held AS result authorized the ${surface} request.`
      );
    }
    return seen.outcome();
  }
);
