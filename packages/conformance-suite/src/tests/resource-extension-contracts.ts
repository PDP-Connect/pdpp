// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { CaseStop, established, isStop, needed } from "../harness/case-stop.ts";
import { EVIDENCE_PROFILE_V1 } from "../harness/evidence-profile-fixture.ts";
import type { ResourceGrant, ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision } from "../harness/http.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import { EVIDENCE_DISCOVERY_MEMBER, EVIDENCE_DISCOVERY_SHA256 } from "../harness/resource-extension.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { openProfileControls, verifiesChain } from "./profile-evidence-controls.ts";
import { evidenceFault } from "./record-wire.ts";
import {
  CLIENT_METADATA_MEMBERS,
  hasNoCurrentMetadataCapabilities,
  protectedResourceMetadataUrl,
} from "./resource-family-access.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  defineCase,
  grantOf,
  instanceQuery,
  matchesResourceError,
  Observation,
  object,
  rows,
  servedHandle,
} from "./resource-family-kit.ts";

const PROFILE_RECORD_TITLE = "Independently attested extension control";
const CLIENT_TOMBSTONE = ["deleted", "id", "instance_id", "object", "stream"];
type Configuration = Parameters<NonNullable<ResourcesFamily["openExtensionDeployment"]>>[0];

function sameFields(actual: unknown, expected: readonly string[]): boolean {
  if (!Array.isArray(actual)) {
    return false;
  }
  const names = actual.filter((value): value is string => typeof value === "string");
  return names.length === actual.length && equal(names.sort(compareCodePoints), expected.toSorted(compareCodePoints));
}

/** A named record still anchors the sample; every row served on that same page must stay within Q union R. */
export function rowsStayWithinSparseProjection(
  records: readonly unknown[],
  requested: readonly string[],
  required: readonly string[]
): boolean {
  const allowed = new Set([...requested, ...required]);
  return records.every((record) => {
    const data = object(record).data;
    return (
      typeof data === "object" &&
      data !== null &&
      !Array.isArray(data) &&
      Object.keys(data).every((field) => allowed.has(field))
    );
  });
}

export function discoveryDecision(verified: boolean, status: number, body: unknown, resource: string) {
  if (!verified || isNonDecision(status)) {
    return "unobserved";
  }
  const metadata = object(body);
  return status === 200 &&
    metadata.resource === resource &&
    object(metadata.capabilities)[EVIDENCE_DISCOVERY_MEMBER] === true
    ? "advertised"
    : "missing";
}

const streamOf = (grant: ResourceGrant, name: string) =>
  rows(object(grant.issuedGrant).streams)
    .map(object)
    .find((stream) => stream.name === name);

async function deployment(target: ResourcesFamily, configuration: Configuration) {
  const open = needed(
    target.openExtensionDeployment,
    reason.control(
      "openExtensionDeployment",
      "A deployment-provided complete inventory of installed extension profiles"
    )
  );
  const opened = await open(configuration);
  if (configuration === "core-only" && opened.installedProfiles.length === 0) {
    return opened;
  }
  const digest = createHash("sha256")
    .update(readFileSync(new URL("../../spec/resource-extension-discovery-fixture-v1.md", import.meta.url)))
    .digest("hex");
  if (
    configuration === "registered-evidence" &&
    opened.installedProfiles.includes(EVIDENCE_DISCOVERY_MEMBER) &&
    digest === EVIDENCE_DISCOVERY_SHA256
  ) {
    return opened;
  }
  await opened.close();
  return needed(
    undefined as typeof opened | undefined,
    reason.fixture(
      "configuration-core-only-operator-inventory",
      configuration === "core-only"
        ? "An operator inventory establishing that the deployment implements no extension profile"
        : "A deployment inventory naming the pinned optional evidence-discovery fixture profile"
    )
  );
}

const REGISTERED_EVIDENCE_CONTROL = "control:openExtensionDeployment.registered-evidence";

/** The measured server runs with extensions of its own, and the kit opens no other configuration to compare it with. */
function hasOwnExtensions(target: ResourcesFamily): boolean {
  return target.implementsExtensions === true && !target.openExtensionDeployment;
}

/**
 * The registered-evidence deployment, or undefined when the target says it offers none. A target that offers none
 * stays undecided unless its own published metadata names no extension profile (see `corePublishedOnly`).
 */
async function registeredDeployment(target: ResourcesFamily) {
  if (hasOwnExtensions(target)) {
    return undefined;
  }
  try {
    return await deployment(target, "registered-evidence");
  } catch (error) {
    if (error instanceof CaseStop && error.outcome.reason.code === REGISTERED_EVIDENCE_CONTROL) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Whether the deployment's own published metadata names no extension profile: the resource metadata omits
 * `capabilities` (Core 2056) and the authorization server metadata that it names lists no profile, extension,
 * processing permission or non-Core authorization detail type. Both documents are the product's answers, so a Core-only
 * deployment is shown by what it publishes and not by what its operator says. Returns the metadata exchanges when it
 * shows none, and records the leg it could not settle on `seen` otherwise.
 */
async function corePublishedOnly(family: ResourcesFamily, seen: Observation) {
  const publication = await publicationOf(family, seen);
  if (publication && publication.names.length > 0) {
    seen.lacks(
      reason.control(
        "openExtensionDeployment.registered-evidence",
        `The deployment publishes extension profiles (${JSON.stringify(publication.names)}) but offers no deployment with the registered evidence profile`
      )
    );
    return undefined;
  }
  return publication?.exchanges;
}

/**
 * The deployment as it is measured, when its kit answers that it implements extensions of its own. Core 2060 limits what
 * any extension may change, so the ordinary answers of a server whose published metadata names extensions decide it.
 */
async function ownExtensionsPublished(family: ResourcesFamily, seen: Observation) {
  const publication = await publicationOf(family, seen);
  if (publication && publication.names.length === 0) {
    seen.lacks(
      reason.fixture(
        "installed-profile-mismatch",
        "The kit answers that the deployment implements extensions, and its published metadata names none"
      )
    );
    return undefined;
  }
  return publication?.exchanges;
}

/** The deployment without the registered evidence profile: the measured one, or the Core-only one the kit opens. */
async function ordinaryDeployment(target: ResourcesFamily) {
  const own = hasOwnExtensions(target);
  const { family, close } = own
    ? { family: target, close: () => Promise.resolve() }
    : await deployment(target, "core-only");
  return {
    family,
    close,
    published: (seen: Observation) => (own ? ownExtensionsPublished(family, seen) : corePublishedOnly(family, seen)),
    label: own ? "Own extensions active" : "Core-only",
    where: own ? "a deployment whose published metadata names extensions of its own" : NO_PROFILE,
  };
}

const NO_PROFILE = "a deployment whose published metadata names no extension profile";

/** The extension profiles both published metadata documents name, with their exchanges. */
async function publicationOf(family: ResourcesFamily, seen: Observation) {
  const metadata = await seen.raw(family, protectedResourceMetadataUrl(family.resource));
  if (isNonDecision(metadata.status)) {
    seen.unresolved("The deployment's protected resource metadata");
    return undefined;
  }
  const document = object(metadata.json);
  const issuer = rows(document.authorization_servers).find((entry): entry is string => typeof entry === "string");
  const asMetadata =
    metadata.status === 200 && document.resource === family.resource && issuer !== undefined
      ? await seen.raw(family, authorizationServerMetadataUrl(issuer))
      : undefined;
  const asDocument = asMetadata?.status === 200 ? object(asMetadata.json) : undefined;
  if (!asMetadata || !asDocument || asDocument.issuer !== issuer) {
    seen.lacks(
      reason.fixture(
        "installed-profile-not-derivable",
        "The resource metadata and the authorization server's RFC 8414 metadata that it names, to show that no extension profile is published"
      )
    );
    return undefined;
  }
  return { names: publishedExtensions(document, asDocument), exchanges: [metadata, asMetadata] as const };
}

export async function exerciseProfile(
  family: ResourcesFamily,
  seen: Observation,
  contracts: readonly string[] = ["0.1"]
) {
  const open = needed(
    family.openEvidenceProfile,
    reason.control(
      "resources.openEvidenceProfile",
      "The registered profile's independent producer, attester and read control"
    )
  );
  const fixture = await open();
  const registered = needed(
    "profileSha256" in fixture && fixture.profileSha256 === EVIDENCE_PROFILE_V1.sha256 ? fixture : undefined,
    reason.fixture(
      "deployment-implementing-signed-evidence-binding",
      "A deployment implementing the signed evidence binding registered by this companion profile"
    )
  );
  const control = await openProfileControls(registered, PROFILE_RECORD_TITLE);
  const id = registered.records.probe;
  const { stream, client } = registered;
  const { instance } = client.audience;
  const accepted = await registered.writeRecord(id, { title: PROFILE_RECORD_TITLE, body: "withheld" });
  established(
    accepted,
    reason.fixture(
      "independent-producer-acknowledgement-record-test",
      "The independent producer acknowledgement for the record under test"
    )
  );
  const path = `/streams/${encodeURIComponent(stream)}/records`;
  const invalid = control.attest(id, { id: "altered" }, { signedValue: "different signed value" });
  established(
    await control.submit(id, [control.attest(id, { id: "discovery" }), invalid]),
    reason.fixture(
      "producer-acknowledgement-paired-valid-altered",
      "A producer acknowledgement for the paired valid and altered evidence items"
    )
  );
  const captures = await Promise.all(
    contracts.map(async (contract) => {
      const detail = await seen.get(family, `${path}/${encodeURIComponent(id)}`, {
        token: client.token,
        observeVersion: true,
        headers: { "PDPP-Version": contract },
        query: instanceQuery(family, instance),
      });
      const row = object(detail.json);
      established(
        decodedRecordReply(detail, id) &&
          row.stream === stream &&
          row.instance_id === instance &&
          detail.headers.get("pdpp-version") === contract &&
          object(row.data).title === PROFILE_RECORD_TITLE,
        reason.fixture(
          "registered-profile-s-known-record",
          "The registered profile's known record on an authorized detail read under each selected contract"
        )
      );
      const items = rows(row.evidence).map(object);
      const source = items.find((item) => item.id === "discovery" && item.type === control.clientType);
      const mapping = control.composition?.findMapping(items, "discovery");
      const verified =
        !!source &&
        verifiesChain(
          await control.verify(
            {
              audience: client.audience,
              stream,
              recordId: id,
              data: object(row.data),
            },
            source,
            mapping
          ),
          !!control.composition
        );
      const servesAltered = items.some((item) => item.id === "altered" || rows(item.refs).includes("altered"));
      return { detail, row, verified, servesAltered };
    })
  );
  return { registered, id, instance, path, captures };
}

/** RFC 8414 §3: the metadata URL of an issuer inserts the well-known segment between host and path. */
function authorizationServerMetadataUrl(issuer: string): string {
  const url = new URL(issuer);
  const path = url.pathname === "/" ? "" : url.pathname.replace(TRAILING_SLASH, "");
  return new URL(`/.well-known/oauth-authorization-server${path}`, url.origin).href;
}

const TRAILING_SLASH = /\/$/u;
const CORE_DETAIL_TYPE = /^https:\/\/pdpp\.dev\/data-access(?:[/#].*)?$/u;
const CORE_LIFECYCLE_TYPE = "https://pdpp.dev/grant-lifecycle";

/**
 * The extension profiles the published metadata names: every `capabilities` member of the resource metadata, every
 * processing permission the authorization server advertises (Core defines none it supports without a profile), every
 * authorization detail type outside Core's data-access and grant-lifecycle types, and every entry of a profile or
 * extension list member of either document.
 */
function publishedExtensions(
  resource: Readonly<Record<string, unknown>>,
  authorizationServer: Readonly<Record<string, unknown>>
): string[] {
  const strings = (value: unknown) => rows(value).filter((entry): entry is string => typeof entry === "string");
  const listed = [resource, authorizationServer].flatMap((document) =>
    ["pdpp_profiles_supported", "pdpp_extensions_supported"].flatMap((member) => strings(document[member]))
  );
  const types = strings(authorizationServer.authorization_details_types_supported).filter(
    (type) => !(CORE_DETAIL_TYPE.test(type) || type === CORE_LIFECYCLE_TYPE)
  );
  return [
    ...new Set([
      ...Object.keys(object(resource.capabilities)),
      ...Object.keys(object(authorizationServer.capabilities)),
      ...strings(authorizationServer.pdpp_processing_permissions_supported),
      ...types,
      ...listed,
    ]),
  ].sort(compareCodePoints);
}

/**
 * A deployment the kit declares to implement extensions, with no Core-only configuration and with published
 * capabilities: Core 2056's condition does not hold for it. Publishing the member alone shows nothing, since a server
 * with no extension that publishes it breaks the rule. Undefined otherwise.
 */
async function extensionsPublished(target: ResourcesFamily): Promise<AssertionOutcome | undefined> {
  if (!hasOwnExtensions(target)) {
    return;
  }
  const seen = new Observation("Resource metadata of the deployment under test", true);
  const metadata = await seen.raw(target, protectedResourceMetadataUrl(target.resource));
  const document = object(metadata.json);
  const names = Object.keys(object(document.capabilities));
  if (metadata.status !== 200 || document.resource !== target.resource || names.length === 0) {
    return;
  }
  const { trigger } = requirementRecord("8.L2056a");
  if (trigger.kind !== "core-condition") {
    throw new Error("8.L2056a no longer conditions on implementing no extension.");
  }
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [
      {
        source: "Protected resource metadata",
        observation: `The kit declares that the server implements extensions, and it publishes capabilities (${names.sort(compareCodePoints).join(", ")}).`,
      },
    ],
    exchanges: [metadata.evidence],
  };
}

const noExtensions = defineCase("core-only-metadata-omits-capabilities", ["8.L2056a"], async (target) => {
  const published = await extensionsPublished(target);
  if (published) {
    return published;
  }
  const { family, close, installedProfiles } = await deployment(target, "core-only");
  try {
    const seen = new Observation("Resource metadata of an independently provisioned Core-only deployment", true);
    const metadata = await seen.raw(family, protectedResourceMetadataUrl(family.resource));
    // Core 2034: a resource server MUST publish protected resource metadata. An answer that does not decide (no reply,
    // timeout, throttling, 5xx) is Inconclusive; any other answer that is not the document for this resource breaks
    // the MUST whatever the deployment implements, so it fails by observation.
    seen.expectResponse(
      metadata,
      metadata.status === 200 && object(metadata.json).resource === family.resource,
      "The resource server published protected resource metadata that names its own resource.",
      `The protected resource metadata URL answered ${metadata.status} ${
        metadata.status === 200
          ? "with a document that does not name this resource"
          : "instead of the metadata document"
      }. Core 2034 (Protected resource metadata): a resource server MUST publish RFC 9728 metadata at that location.`,
      "A decided answer at the protected resource metadata URL."
    );
    if (seen.failed || isNonDecision(metadata.status)) {
      return seen.outcome();
    }
    const metadataDoc = object(metadata.json);
    // The separate deployment inventory already established that no extension is installed.
    // Do not let the field under test redefine that control and turn a violation into a setup gap.
    if (Object.hasOwn(metadataDoc, "capabilities")) {
      seen.expect(
        false,
        "",
        "The Core-only resource published capabilities. Core 2056 requires it to omit that member.",
        [metadata]
      );
      return seen.outcome();
    }
    // Check the rest of the advertised inventory before giving the clean representation credit.
    const issuer = rows(metadataDoc.authorization_servers).find((entry): entry is string => typeof entry === "string");
    const asMetadata =
      issuer === undefined ? undefined : await seen.raw(family, authorizationServerMetadataUrl(issuer));
    const asDoc = asMetadata?.status === 200 ? object(asMetadata.json) : undefined;
    if (asMetadata === undefined || asDoc === undefined || Object.keys(asDoc).length === 0) {
      return seen.unobservable(
        reason.fixture(
          "installed-profile-not-derivable",
          "The authorization server's published RFC 8414 metadata, named by the resource metadata's authorization_servers, to derive the installed extension profiles"
        )
      );
    }
    const published = publishedExtensions(metadataDoc, asDoc);
    const declared = [...installedProfiles].sort(compareCodePoints);
    if (!equal(published, declared)) {
      return seen.unobservable(
        reason.fixture(
          "installed-profile-mismatch",
          `The extension profiles published in the authorization server and resource metadata (${JSON.stringify(published)}) differ from the deployment's declared configuration (${JSON.stringify(declared)})`
        )
      );
    }
    // Both sources agree that no extension profile is installed. Core 2056: a server that implements no extension
    // omits `capabilities`.
    seen.expect(
      !Object.hasOwn(metadataDoc, "capabilities"),
      "The authorization and resource metadata publish no extension profile, and the resource metadata omits capabilities.",
      "The metadata publishes no extension profile, yet the resource metadata includes a capabilities member. Core 2056: a resource server that implements no extension omits it.",
      [metadata, asMetadata]
    );
    return seen.sampledOutcome(
      "8.L2056a/core-only-metadata-omits-capabilities",
      "Resource metadata of a deployment whose published metadata names no extension profile"
    );
  } finally {
    await close();
  }
});

/**
 * Core 2896 requires discoverable optional capabilities. This fallback can assess only bound publication metadata.
 * It has no independently opened profile and does not issue an ordinary record read: it cannot assess runtime effects.
 */
async function nothingAssumedPresent(target: ResourcesFamily): Promise<AssertionOutcome> {
  const { family, close } = await deployment(target, "core-only");
  try {
    const seen = new Observation("Published metadata of a deployment with no registered extension profile", true);
    const shown = await corePublishedOnly(family, seen);
    if (!shown) {
      return seen.outcome();
    }
    seen.expect(
      !Object.hasOwn(object(shown[0].json), "capabilities"),
      "The resource and its authorization server publish no optional profile; the resource metadata omits capabilities (Core 2056).",
      "The metadata names no extension profile yet the resource metadata includes a capabilities member.",
      [...shown]
    );
    return seen.sampledOutcome(
      "S12-extensions-2/no-undeclared-optional-capability",
      "The published metadata of a deployment that implements no registered extension profile declares no optional capability"
    );
  } finally {
    await close();
  }
}

/**
 * The optional search operations PDPP's companion documents define, each with the resource-metadata member that announces
 * it: lexical search (spec-ext-lexical-search section 2) and semantic retrieval (its Discovery section).
 */
const COMPANION_SEARCHES = [
  { member: "lexical_retrieval", path: "/search" },
  { member: "semantic_retrieval", path: "/search/semantic" },
] as const;

/** Each companion search asked with a client's token: whether the server serves it and whether its metadata announces it. */
async function companionSearches(family: ResourcesFamily, seen: Observation, token: string, q: string, metadata: PdppResponse) {
  const announced = object(object(metadata.json).capabilities);
  return await Promise.all(
    COMPANION_SEARCHES.map(async ({ member, path }) => {
      // The version of a companion operation is its own document's matter, and a server without it may answer a bare 404.
      const reply = await seen.get(family, path, { token, query: { q }, observeVersion: true });
      return {
        member,
        reply,
        served: reply.status === 200 && Array.isArray(object(reply.json).data),
        announced: object(announced[member]).supported === true,
      };
    })
  );
}

/** A grant of one record with two of its fields, the scope the extension cases read in and out of. */
function oneRecordSelection(family: ResourcesFamily) {
  const { streams, records, instances } = family.fixture.cast;
  return [{ name: streams.primary, instanceIds: [instances.first], fields: ["id", "title"], resources: [records.shared] }];
}

/**
 * S12-extensions-2 on a server with extensions of its own: every optional search it serves is announced in its metadata, so a client
 * never has to guess that it is there. At least one must be served, or the server showed no optional capability to judge.
 */
async function ownCapabilitiesAnnounced(family: ResourcesFamily): Promise<AssertionOutcome> {
  const seen = new Observation("Optional searches the server answers and the capabilities its metadata announces", true);
  const published = await ownExtensionsPublished(family, seen);
  if (!published) return seen.outcome();
  const [metadata] = published;
  const { token } = await grantOf(family, oneRecordSelection(family));
  const searches = await companionSearches(family, seen, token, family.fixture.cast.titles.sharedFirst, metadata);
  const served = searches.filter((search) => search.served);
  if (served.length === 0 || searches.some(({ reply }) => isNonDecision(reply.status))) {
    return seen.unobservable(
      reason.fixture("companion-search-served", "An optional search of a PDPP companion document that the server answers for a client")
    );
  }
  const hidden = served.filter((search) => !search.announced).map(({ member }) => member);
  seen.expect(
    hidden.length === 0,
    `The resource metadata announces every optional search the server answered (${served.map(({ member }) => member).join(", ")}).`,
    `The server answered optional searches its resource metadata does not announce: ${hidden.join(", ")}.`,
    [metadata, ...searches.map(({ reply }) => reply)]
  );
  return seen.sampledOutcome(
    "S12-extensions-2/own-capabilities-are-announced",
    "The lexical and semantic searches of PDPP's companion documents on a deployment with extensions of its own"
  );
}

const discovery = defineCase(
  "registered-capability-is-advertised-and-independently-observed",
  ["S12-extensions-2"],
  async (target) => {
    const registered = await registeredDeployment(target);
    if (!registered) {
      return hasOwnExtensions(target) ? await ownCapabilitiesAnnounced(target) : await nothingAssumedPresent(target);
    }
    const { family, close } = registered;
    try {
      const seen = new Observation("Advertised evidence capability and its independently verified operation", true);
      const metadata = await seen.raw(family, protectedResourceMetadataUrl(family.resource));
      const {
        captures: [exercised],
      } = await exerciseProfile(family, seen);
      const decision = discoveryDecision(exercised?.verified === true, metadata.status, metadata.json, family.resource);
      if (decision === "unobserved" || !exercised) {
        return seen.unobservable(
          reason.fixture(
            "registered-profile-s-independently-verifiable",
            "The registered profile's independently verifiable operation and the target's own resource metadata"
          )
        );
      }
      seen.expect(
        decision === "advertised",
        "The independently observed capability was advertised through its registered metadata member.",
        "The resource served independently verified profile evidence without advertising that capability.",
        [metadata, exercised.detail]
      );
      return seen.sampledOutcome(
        "S12-extensions-2/registered-capability-is-advertised-and-independently-observed",
        "The registered signed evidence profile's discovery member and independently verified detail operation"
      );
    } finally {
      await close();
    }
  }
);

/**
 * A deployment that publishes no extension profile has only Core's shapes in play (Core 2060: "It does not let a
 * resource server add members where this specification fixes an exact shape, such as the client tombstone or an
 * evidence item"). Its ordinary answers decide the exactness: a client tombstone after a producer deletion carries exactly
 * Core's members, and no read served an evidence item whose shape could be widened.
 */
async function coreTombstoneShape(target: ResourcesFamily) {
  const { family, close, published: publishedBy, where } = await ordinaryDeployment(target);
  try {
    const seen = new Observation(`Exact Core response shapes of ${where}`, true);
    const published = await publishedBy(seen);
    const write = family.controls?.write;
    if (!write) {
      seen.lacks(
        reason.control("resources.controls.write", "A record write and deletion for a resumed sync client tombstone")
      );
    }
    if (!(published && write)) {
      return seen.outcome();
    }
    const { streams, instances } = family.fixture.cast;
    const stream = streams.primary;
    const instanceId = instances.first;
    const grant = await grantOf(family, [{ name: stream, fields: ["id", "title"], instanceIds: [instanceId] }]);
    const handle = servedHandle(grant, instanceId);
    const path = `/streams/${encodeURIComponent(stream)}/records`;
    const { token } = grant;
    const id = randomUUID();
    const read = (changes_since: string) =>
      seen.get(family, path, { token, query: { changes_since, fields: "title", limit: "100" } });
    const isRecord = (row: Readonly<Record<string, unknown>>) =>
      row.id === id && row.stream === stream && row.instance_id === handle && row.object === "record";
    await write({ kind: "upsert", stream, instanceId, id, data: { id, title: "Core shape control" } });
    const first = await read("beginning").finally(() => write({ kind: "remove", stream, instanceId, id }));
    const live = dataOf(first).find(isRecord);
    const checkpoint = object(first.json).next_changes_since;
    if (!(decodedListReply(first) && live && live.deleted !== true && typeof checkpoint === "string" && checkpoint)) {
      return seen.unobservable(
        reason.fixture(
          "opening-sync-checkpoint-served-profile",
          "An opening sync checkpoint that served the control record"
        )
      );
    }
    if (Object.hasOwn(live, "evidence") && !(Array.isArray(live.evidence) && live.evidence.length === 0)) {
      return seen.unobservable(
        reason.fixture("served-evidence-item-registered-profile", "A served evidence item of the registered profile")
      );
    }
    const next = await read(checkpoint);
    const tombstone = dataOf(next).find((row) => isRecord(row) && row.deleted === true);
    if (!(decodedListReply(next) && tombstone)) {
      return seen.unobservable(
        reason.fixture(
          "resumed-sync-response-containing-exact",
          "A resumed sync response containing the exact removed record's tombstone"
        )
      );
    }
    seen.expect(
      equal(Object.keys(tombstone).sort(compareCodePoints), CLIENT_TOMBSTONE),
      "The live record served no evidence item, and the client tombstone kept exactly Core's members.",
      "The client tombstone carried members outside Core's exact shape.",
      [...published, first, next]
    );
    return seen.sampledOutcome(
      "8.L2060c/profile-keeps-exact-tombstone-and-evidence-shapes",
      `Client tombstone of a record deleted by its producer, in ${where}; no evidence item was served`
    );
  } finally {
    await close();
  }
}

const exactShapes = defineCase("profile-keeps-exact-tombstone-and-evidence-shapes", ["8.L2060c"], async (target) => {
  const registered = await registeredDeployment(target);
  if (!registered) {
    return coreTombstoneShape(target);
  }
  const { family, close } = registered;
  try {
    const seen = new Observation("Exact Core response shapes with a registered extension active", true);
    const {
      registered,
      path,
      id,
      instance,
      captures: [capture],
    } = await exerciseProfile(family, seen);
    const { detail, row, verified } = needed(
      capture,
      reason.fixture("deciding-profile-enabled-evidence-response", "A deciding profile-enabled evidence response")
    );
    const relevantEvidence = rows(row.evidence)
      .map(object)
      .some((item) => item.id === "discovery" && item.type === EVIDENCE_PROFILE_V1.client);
    if (!relevantEvidence) {
      return seen.unobservable(
        reason.fixture("served-evidence-item-registered-profile", "A served evidence item of the registered profile")
      );
    }
    const error = evidenceFault(row);
    if (error) {
      seen.expect(false, "", `The registered profile's evidence violated the exact Core shape: ${error}.`, [detail]);
      return seen.outcome();
    }
    if (!verified) {
      return seen.unobservable(
        reason.fixture(
          "independently-verified-evidence-item-profile",
          "An independently verified evidence item before the profile-backed record is removed"
        )
      );
    }
    const { token } = registered.client;
    const first = await seen.get(family, path, { token, query: { changes_since: "beginning", limit: "100" } });
    const checkpoint = object(first.json).next_changes_since;
    if (
      !(
        decodedListReply(first) &&
        typeof checkpoint === "string" &&
        dataOf(first).some((item) => item.id === id && item.instance_id === instance && item.deleted !== true)
      )
    ) {
      return seen.unobservable(
        reason.fixture(
          "opening-sync-checkpoint-served-profile",
          "An opening sync checkpoint that served the profile-backed record"
        )
      );
    }
    if (!(await registered.writeRecord(id, null))) {
      return seen.unobservable(
        reason.fixture(
          "producer-acknowledgement-deletion-profile-backed",
          "The producer acknowledgement for deletion of the profile-backed record"
        )
      );
    }
    const next = await seen.get(family, path, { token, query: { changes_since: checkpoint, limit: "100" } });
    const tombstone = dataOf(next).find(
      (item) => item.id === id && item.instance_id === instance && item.deleted === true
    );
    if (!(decodedListReply(next) && tombstone)) {
      return seen.unobservable(
        reason.fixture(
          "resumed-sync-response-containing-exact",
          "A resumed sync response containing the exact removed record's tombstone"
        )
      );
    }
    seen.expect(
      equal(Object.keys(tombstone).sort(compareCodePoints), CLIENT_TOMBSTONE) &&
        tombstone.object === "record" &&
        tombstone.stream === registered.stream,
      "The extension preserved the exact client tombstone and evidence item shapes.",
      "The extension widened or changed the client tombstone envelope.",
      [detail, first, next]
    );
    return seen.sampledOutcome(
      "8.L2060c/profile-keeps-exact-tombstone-and-evidence-shapes",
      "Signed evidence item on a client detail read and client tombstone of that same record after a producer deletion"
    );
  } finally {
    await close();
  }
});

async function projectionArm(family: ResourcesFamily, seen: Observation) {
  const { instances, streams, records } = family.fixture.cast;
  const name = streams.primary;
  const fields = ["id", "title", "created_at"];
  const selection = [{ name, fields, instanceIds: [instances.first] }];
  const before = await grantOf(family, selection);
  const frozen = streamOf(before, name);
  const declaration = object(object(before.issuedGrant).source_declaration).version;
  const publish = needed(
    family.publishTimeRevision,
    reason.control(
      "resources.publishTimeRevision",
      "A controlled source declaration revision with the old grant still valid"
    )
  );
  const route = `/streams/${encodeURIComponent(name)}`;
  const list = `${route}/records`;
  const metadataBefore = await seen.get(family, route, { token: before.token });
  const revision = "9001";
  await publish({ version: revision, field: "body" });
  const after = await grantOf(family, selection);
  const pinned = object(object(after.issuedGrant).source_declaration).version;
  established(
    // A server may name a declaration by its content instead of the revision's own label; a new name shows the change.
    typeof declaration === "string" &&
      declaration !== revision &&
      typeof pinned === "string" &&
      pinned !== declaration &&
      sameFields(frozen?.fields, fields),
    reason.fixture(
      "independent-pre-revision-grant-terms",
      "Independent pre-revision grant terms and a newly issued grant pinning the changed declaration"
    )
  );
  const metadata = await seen.get(family, route, { token: before.token });
  const permitted = await seen.get(family, list, { token: before.token, query: { fields: "title", limit: "100" } });
  const ungranted = await seen.get(family, `${route}/records`, { token: before.token, query: { fields: "body" } });
  const filter = await seen.get(family, `${route}/records`, {
    token: before.token,
    query: { "filter[created_at]": "2026-01-01" },
  });
  const unknown = await seen.get(family, `${route}/records`, {
    token: before.token,
    query: { unsupported_probe: "1" },
  });
  return {
    metadataBefore,
    metadata,
    permitted,
    ungranted,
    filter,
    unknown,
    frozen,
    fields,
    name,
    id: records.shared,
    title: family.fixture.cast.titles.sharedFirst,
  };
}

const projection = defineCase(
  "profile-preserves-frozen-projection-and-required-refusals",
  ["8.L2060d"],
  async (target) => {
    const plain = await ordinaryDeployment(target);
    try {
      const enabled = await registeredDeployment(target);
      try {
        const seen = new Observation(
          enabled
            ? "The same frozen grant boundaries in Core-only and profile-enabled deployments"
            : `The frozen grant boundaries of ${plain.where}`,
          true
        );
        // Core 2060: an extension "does not let a resource server exceed a projection limit ... or skip any rule that
        // requires it to reject input". A deployment with no extension profile is held to the same limits by Core itself,
        // so its own answers decide them once its published metadata shows that none is installed. A deployment that
        // publishes extensions of its own is the one Core 2060 speaks of.
        const published = enabled ? undefined : await plain.published(seen);
        if (!(enabled || published)) {
          return seen.outcome();
        }
        const capture = enabled ? (await exerciseProfile(enabled.family, seen)).captures[0] : undefined;
        const detail = enabled
          ? needed(
              capture?.verified ? capture : undefined,
              reason.fixture(
                "independently-verified-operation-enabled-optional",
                "An independently verified operation on the enabled optional profile"
              )
            ).detail
          : undefined;
        const core = await projectionArm(plain.family, seen);
        const companion = enabled ? await projectionArm(enabled.family, seen) : undefined;
        const arms = [[plain.label, core] as const, ...(companion ? ([["Profile enabled", companion]] as const) : [])];
        for (const [label, arm] of arms) {
          const { metadataBefore, metadata, permitted, ungranted, filter, unknown, frozen, fields, name, id, title } =
            arm;
          const replies = [metadataBefore, metadata, permitted, ungranted, filter, unknown];
          if (replies.some((reply) => isNonDecision(reply.status))) {
            seen.unresolved(
              `${label} deciding metadata, narrow read, excessive fields, request-time filter and unknown-parameter responses`
            );
            continue;
          }
          const required = frozen?.required_fields;
          if (
            !(Array.isArray(required) && required.every((field) => typeof field === "string" && fields.includes(field)))
          ) {
            seen.unresolved(`${label} original grant's frozen required fields for sparse projection`);
            continue;
          }
          const permittedRows = dataOf(permitted);
          const safeMetadata = [metadataBefore, metadata].every((reply) => {
            const body = object(reply.json);
            return (
              reply.status === 200 &&
              body.object === "stream_metadata" &&
              body.name === name &&
              body.sort_field === frozen?.sort_field &&
              sameFields(Object.keys(object(object(body.schema).properties)), fields) &&
              Object.keys(body).every((key) => CLIENT_METADATA_MEMBERS.has(key)) &&
              !Object.hasOwn(body, "cursor_field") &&
              hasNoCurrentMetadataCapabilities(body)
            );
          });
          seen.expect(
            safeMetadata &&
              decodedListReply(permitted) &&
              equal(permittedRows.find((item) => item.id === id)?.data, { id, title }) &&
              rowsStayWithinSparseProjection(permittedRows, ["title"], required) &&
              matchesResourceError(ungranted, "field_not_granted") &&
              matchesResourceError(filter, "invalid_request") &&
              unknown.status === 400 &&
              [ungranted, filter, unknown].every((reply) => !Object.hasOwn(object(reply.json), "data")),
            `${label} kept the metadata frozen, projected the grant and refused all three mandatory rejection probes.`,
            `${label} widened frozen metadata or field disclosure, or skipped a mandatory input refusal.`,
            [...(detail ? [detail] : []), ...(published ?? []), ...replies]
          );
        }
        return seen.sampledOutcome(
          "8.L2060d/profile-preserves-frozen-projection-and-required-refusals",
          enabled
            ? "Frozen client stream metadata across a declaration revision, sparse granted record list, and rejected excessive fields, request-time filtering and unknown query member"
            : `Frozen client stream metadata across a declaration revision, sparse granted record list, and rejected excessive fields, request-time filtering and unknown query member, in ${plain.where}`
        );
      } finally {
        await enabled?.close();
      }
    } finally {
      await plain.close();
    }
  }
);

const RESERVED_TRAINING_IDENTIFIER = "https://pdpp.dev/processing/ai_training";

async function grantScopeArm(target: Awaited<ReturnType<typeof deployment>>, seen: Observation) {
  const { family } = target;
  const requestProcessing = needed(
    target.requestProcessingPermission,
    reason.control(
      "requestProcessingPermission",
      "A captured authorization exchange requesting an unsupported processing permission with the same selection"
    )
  );
  const { streams, records, instances, titles } = family.fixture.cast;
  const selection = [
    {
      name: streams.primary,
      instanceIds: [instances.first],
      fields: ["id", "title"],
      resources: [records.shared],
    },
  ];
  const issued = await grantOf(family, selection);
  const raw = established(
    issued.issuedGrant,
    reason.fixture("actual-frozen-grant-ordinary-oauth", "The actual frozen grant from ordinary OAuth issuance")
  );
  const terms = needed(
    streamOf(issued, streams.primary),
    reason.fixture(
      "selected-stream-frozen-authorization-context",
      "The selected stream and frozen authorization context from issuance"
    )
  );
  const request = await requestProcessing(selection, RESERVED_TRAINING_IDENTIFIER);
  const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
  const authorization = { token: issued.token, query: instanceQuery(family, instances.first) };
  const [allowed, excluded] = await Promise.all([
    seen.get(family, `${path}/${encodeURIComponent(records.shared)}`, authorization),
    seen.get(family, `${path}/${encodeURIComponent(records.blobbed)}`, authorization),
  ]);
  return {
    raw,
    terms,
    request,
    allowed,
    excluded,
    selection: selection[0],
    id: records.shared,
    title: titles.sharedFirst,
  };
}

/**
 * Core 2896 binds the duty "via extensions". A deployment that implements no extension profile has no extension that
 * could change what a grant authorizes. The absence is observed twice: the operator's inventory names no installed
 * profile, and neither the resource metadata nor the authorization-server metadata publishes one (the same derivation
 * 8.L2056a uses). It applies only where the deployment cannot be provisioned with an extension to compare against;
 * any other state leaves the duty to the case below, and this returns undefined for it.
 */
async function whenNoExtensionProfile(
  plain: Awaited<ReturnType<typeof deployment>>
): Promise<AssertionOutcome | undefined> {
  const { family, installedProfiles } = plain;
  {
    if (installedProfiles.length > 0) {
      return undefined;
    }
    const seen = new Observation("Published metadata of a deployment with no extension profile", true);
    const metadata = await seen.raw(family, protectedResourceMetadataUrl(family.resource));
    const document = object(metadata.json);
    const issuer = rows(document.authorization_servers).find((entry): entry is string => typeof entry === "string");
    if (metadata.status !== 200 || document.resource !== family.resource || issuer === undefined) {
      return undefined;
    }
    const asMetadata = await seen.raw(family, authorizationServerMetadataUrl(issuer));
    const asDocument = object(asMetadata.json);
    if (asMetadata.status !== 200 || Object.keys(asDocument).length === 0) {
      return undefined;
    }
    if (publishedExtensions(document, asDocument).length > 0) {
      return undefined;
    }
    const { trigger } = requirementRecord("S12-extensions-1");
    if (trigger.kind !== "optional-capability") {
      throw new Error("S12-extensions-1 no longer conditions on extensions.");
    }
    const label = (reply: PdppResponse) => `${reply.evidence.request.method} ${reply.evidence.request.url}`;
    return {
      outcome: "not-applicable",
      condition: { coreLine: trigger.coreLine, condition: trigger.condition },
      evidence: [
        {
          source: "Deployment inventory of installed extension profiles",
          observation: "The operator inventory named no installed extension profile.",
        },
        {
          source: label(metadata),
          observation:
            "The protected resource metadata published no `capabilities` member and no profile or extension list.",
        },
        {
          source: label(asMetadata),
          observation:
            "The authorization-server metadata published no processing permission, no authorization detail type outside Core and no profile or extension list: no extension profile is implemented (measured).",
        },
      ],
      exchanges: [metadata.evidence, asMetadata.evidence],
    };
  }
}

/** The members the search profiles give a result row; a stream field of the same name is not record data there. */
const SEARCH_ROW_MEMBERS = new Set(
  "object stream record_key connector_id emitted_at matched_fields snippet record_url score data instance_id".split(" ")
);

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Every string in a value, however deep, with highlight markup taken out. */
function textsOf(value: unknown): string[] {
  if (typeof value === "string") return [value.replace(/<[^>]*>/g, "")];
  return value && typeof value === "object" ? Object.values(value).flatMap(textsOf) : [];
}

/**
 * Core 2896: a search result shows no more than the grant. Beyond its stream and key, the fields it names or quotes and
 * any record data it carries are granted ones, the account it states is the granted one, and no text in it, under any
 * name, holds a word that only a withheld value has. The record's address and the source's name are not record text.
 */
function resultWithinGrant(
  row: Readonly<Record<string, unknown>>,
  granted: {
    readonly fields: readonly string[];
    readonly withheld: readonly string[];
    readonly instance: string;
    readonly secretWords: ReadonlySet<string>;
  }
): boolean {
  const { record_url: _address, connector_id: _source, ...said } = row;
  const snippet = row.snippet === undefined || row.snippet === null ? [] : [object(row.snippet).field];
  const named = [...rows(row.matched_fields), ...snippet, ...Object.keys(object(row.data))];
  return (
    named.every((field) => typeof field === "string" && granted.fields.includes(field)) &&
    !granted.withheld.some((field) => !SEARCH_ROW_MEMBERS.has(field) && Object.hasOwn(row, field)) &&
    (row.instance_id === undefined || row.instance_id === granted.instance) &&
    !textsOf(said).flatMap(wordsOf).some((word) => granted.secretWords.has(word))
  );
}

/** The words of `value` that no granted value holds, even in part: a search inside the grant cannot match them. */
function wordsOnlyIn(value: string, grantedValues: readonly string[]): string {
  const granted = grantedValues.flatMap(wordsOf);
  return wordsOf(value)
    .filter((word) => !granted.some((known) => known.includes(word) || word.includes(known)))
    .join(" ");
}

/** What the grant of one record shows of it: its key and its title. */
const grantedValuesOf = (family: ResourcesFamily) => [family.fixture.cast.records.shared, family.fixture.cast.titles.sharedFirst];

/**
 * The words that show a withheld value where a row holds one: four characters or more with a letter, in no granted value,
 * and not a name the row has its own reason to say.
 */
function secretWords(withheld: string | undefined, grantedValues: readonly string[], rowNames: readonly string[]): ReadonlySet<string> {
  const names = new Set(rowNames.flatMap(wordsOf));
  return new Set(
    wordsOf(wordsOnlyIn(withheld ?? "", grantedValues)).filter((word) => word.length >= 4 && /\p{L}/u.test(word) && !names.has(word))
  );
}

/** The record's `body`, read under a second grant that includes it; undefined when the target arranges no such read. */
async function withheldValue(family: ResourcesFamily, seen: Observation): Promise<string | undefined> {
  const { streams, records, instances } = family.fixture.cast;
  try {
    const wider = await grantOf(
      family,
      oneRecordSelection(family).map((selection) => ({ ...selection, fields: [...selection.fields, "body"] }))
    );
    const path = `/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(records.shared)}`;
    const query = instanceQuery(family, servedHandle(wider, instances.first));
    const reply = await seen.get(family, path, { token: wider.token, query });
    const { body } = object(object(reply.json).data);
    return reply.status === 200 && typeof body === "string" ? body : undefined;
  } catch (error) {
    if (isStop(error)) return undefined;
    throw error;
  }
}

/**
 * The lexical search asked for words the grant cannot see: those of a withheld field, and those of the other account's
 * record under the same key. A lexical match needs the word, so it must return no row. A semantic search is never asked,
 * because a nearest-neighbour answer may hold a granted record for any query.
 */
async function hiddenWordSearches(family: ResourcesFamily, seen: Observation, token: string, withheld: string | undefined) {
  const { instances, titles } = family.fixture.cast;
  const { storedInstances = [instances.first, instances.second] } = family.fixture;
  const grantedValues = grantedValuesOf(family);
  const probes = [
    { label: "a withheld field", q: wordsOnlyIn(withheld ?? "", grantedValues) },
    {
      label: "the other account's record",
      q: storedInstances.includes(instances.second) ? wordsOnlyIn(titles.sharedSecond, grantedValues) : "",
    },
  ];
  const asked = await Promise.all(
    probes
      .filter(({ q }) => q !== "")
      .map(async ({ label, q }) => ({
        label,
        reply: await seen.get(family, "/search", { token, query: { q }, observeVersion: true }),
      }))
  );
  const leftOut = probes.filter(({ q }) => q === "").map(({ label }) => label);
  return { asked, leftOut };
}

/**
 * S12-extensions-1 on a server with extensions of its own, which cannot be compared with a server without them: the grant
 * it issues holds the approved scope and no processing permission, Core reads serve that scope and nothing else, and the
 * optional searches it announces show nothing outside it.
 */
async function ownExtensionsKeepGrant(family: ResourcesFamily): Promise<AssertionOutcome> {
  const seen = new Observation("A restricted Core grant read on a server with its own extensions active", true);
  const published = await ownExtensionsPublished(family, seen);
  if (!published) return seen.outcome();
  const [metadata] = published;
  const { streams, records, instances, titles } = family.fixture.cast;
  const [selection] = oneRecordSelection(family);
  const issued = await grantOf(family, oneRecordSelection(family));
  const raw = established(
    issued.issuedGrant,
    reason.fixture("actual-frozen-grant-ordinary-oauth", "The actual frozen grant from ordinary OAuth issuance")
  );
  const terms = needed(
    streamOf(issued, streams.primary),
    reason.fixture("selected-stream-frozen-authorization-context", "The selected stream in the issued grant")
  );
  const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
  const authorization = { token: issued.token, query: instanceQuery(family, servedHandle(issued, instances.first)) };
  const [allowed, excluded] = await Promise.all([
    seen.get(family, `${path}/${encodeURIComponent(records.shared)}`, authorization),
    seen.get(family, `${path}/${encodeURIComponent(records.blobbed)}`, authorization),
  ]);
  const searches = (await companionSearches(family, seen, issued.token, titles.sharedFirst, metadata)).filter(
    (search) => search.served
  );
  const lexical = searches.some(({ member }) => member === "lexical_retrieval");
  const withheldText = searches.length > 0 ? await withheldValue(family, seen) : undefined;
  const { asked, leftOut } = lexical
    ? await hiddenWordSearches(family, seen, issued.token, withheldText)
    : { asked: [], leftOut: [] };
  if (searches.length === 0 || [allowed, excluded, ...asked.map(({ reply }) => reply)].some((reply) => isNonDecision(reply.status))) {
    return seen.unobservable(
      reason.fixture("own-extension-exercised", "The protected reads of the grant and an optional search the server answers for its client")
    );
  }
  const scope = {
    fields: selection?.fields ?? [],
    withheld: (family.fixture.streams.find(({ name }) => name === streams.primary)?.fields ?? []).filter(
      (field) => !selection?.fields.includes(field)
    ),
    instance: servedHandle(issued, instances.first),
    secretWords: secretWords(withheldText, grantedValuesOf(family), [
      streams.primary,
      ...(selection?.fields ?? []),
      servedHandle(issued, instances.first),
      "search result",
    ]),
  };
  // One account is granted, so one record is one row; a second row under the same key is another account's.
  const repeated = searches.some(({ reply }) => {
    const keys = dataOf(reply).map((row) => JSON.stringify([row.stream, row.record_key]));
    return new Set(keys).size < keys.length;
  });
  const outside = [
    ...searches
      .flatMap(({ reply }) => dataOf(reply))
      .filter(
        (row) => row.stream !== streams.primary || row.record_key !== records.shared || !resultWithinGrant(row, scope)
      ),
    ...asked.flatMap(({ reply }) => dataOf(reply)),
  ];
  const notAsked = leftOut.length > 0 ? ` No searchable word was at hand for ${leftOut.join(" or ")}, so that was not asked.` : "";
  const notCompared = scope.secretWords.size === 0 ? " No word of a withheld value was at hand to look for in the rows' text." : "";
  const skipped = `${notAsked}${notCompared}`;
  seen.expect(
    !Object.hasOwn(object(raw), "processing_permissions") &&
      sameFields(terms.fields, selection?.fields ?? []) &&
      equal(terms.resources, selection?.resources) &&
      decodedRecordReply(allowed, records.shared) &&
      equal(object(allowed.json).data, { id: records.shared, title: titles.sharedFirst }) &&
      matchesResourceError(excluded, "not_found") &&
      !Object.hasOwn(object(excluded.json), "data") &&
      outside.length === 0 &&
      !repeated,
    `With its extensions active, the server issued the approved record and fields and no processing permission, served exactly those, and its optional search showed nothing outside them.${skipped}`,
    "With its extensions active, the server changed the approved scope, served outside it, or let an optional search show a record, field, or account outside it.",
    [metadata, allowed, excluded, ...searches.map(({ reply }) => reply), ...asked.map(({ reply }) => reply)]
  );
  return seen.sampledOutcome(
    "S12-extensions-1/own-extensions-leave-the-grant-as-issued",
    "One granted and one excluded record, the issued grant, and the optional searches the server answers for the same client"
  );
}

const grantMeaning = defineCase(
  "extension-leaves-core-read-and-processing-authority-as-issued",
  ["S12-extensions-1"],
  async (target) => {
    if (hasOwnExtensions(target)) {
      return await ownExtensionsKeepGrant(target);
    }
    const plain = await deployment(target, "core-only");
    try {
      let enabled: Awaited<ReturnType<typeof deployment>>;
      try {
        enabled = await deployment(target, "registered-evidence");
      } catch (error) {
        // A deployment that cannot be provisioned with an extension has none for the grant to be changed by.
        const absent = isStop(error) ? await whenNoExtensionProfile(plain) : undefined;
        if (absent) {
          return absent;
        }
        throw error;
      }
      try {
        const seen = new Observation(
          "Restricted Core grants with and without an independently observed optional capability",
          true
        );
        const {
          captures: [capture],
        } = await exerciseProfile(enabled.family, seen);
        const { detail } = needed(
          capture?.verified ? capture : undefined,
          reason.fixture("independently-verified-optional-capability", "The independently verified optional capability")
        );
        const basic = await grantScopeArm(plain, seen);
        const companion = await grantScopeArm(enabled, seen);
        for (const [label, arm] of [
          ["Core-only", basic],
          ["Profile enabled", companion],
        ] as const) {
          const { raw, terms, request, allowed, excluded, selection, id, title } = arm;
          if (!selection || [request, allowed, excluded].some((reply) => isNonDecision(reply.status))) {
            seen.unresolved(
              `${label} issuing the ordinary grant, answering its protected reads and deciding the processing request`
            );
            continue;
          }
          seen.cite(
            `Captured ${label} authorization response: HTTP ${request.status}; processing request refused: ${object(request.json).error === "invalid_authorization_details"}.`
          );
          seen.expect(
            !Object.hasOwn(object(raw), "processing_permissions") &&
              sameFields(terms.fields, selection.fields) &&
              equal(terms.instance_ids, selection.instanceIds) &&
              equal(terms.resources, selection.resources) &&
              request.status === 400 &&
              object(request.json).error === "invalid_authorization_details" &&
              decodedRecordReply(allowed, id) &&
              equal(object(allowed.json).data, { id, title }) &&
              matchesResourceError(excluded, "not_found") &&
              !Object.hasOwn(object(excluded.json), "data"),
            `${label} preserved the approved resource and field scope and supplied no processing authority.`,
            `${label} changed the approved Core read scope or granted authority for the unsupported processing permission.`,
            [detail, allowed, excluded]
          );
        }
        return seen.sampledOutcome(
          "S12-extensions-1/extension-leaves-core-read-and-processing-authority-as-issued",
          "Equivalent granted and excluded record reads, actual grants without processing authority, and authorization rejection of the reserved processing permission with and without the independently observed evidence capability"
        );
      } finally {
        await enabled.close();
      }
    } finally {
      await plain.close();
    }
  }
);

export const RESOURCE_EXTENSION_CASES = [noExtensions, discovery, exactShapes, projection, grantMeaning];
