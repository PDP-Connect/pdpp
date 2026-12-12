// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { needed } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import { reason } from "../report/verdict.ts";
import { protectedResourceMetadataUrl } from "./resource-family-access.ts";
import { decodedRecordReply, defineCase, grantOf, instanceQuery, Observation, object } from "./resource-family-kit.ts";

async function sample(source: ResourcesFamily, see: Observation) {
  const { streams, instances, records, titles } = source.fixture.cast;
  const grant = await grantOf(source, [
    { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const detail = await see.get(
    source,
    `/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(records.shared)}`,
    {
      token: grant.token,
      query: instanceQuery(source, instances.first),
    }
  );
  const location = protectedResourceMetadataUrl(source.resource);
  const metadata = await see.raw(source, location);
  return {
    source,
    detail,
    metadata,
    certain:
      object(object(grant.issuedGrant).source).id === source.fixture.sourceId &&
      decodedRecordReply(detail, records.shared) &&
      object(object(detail.json).data).title === titles.sharedFirst,
  };
}

const TRAILING_SLASHES = /\/+$/u;
const bare = (identifier: string) => identifier.replace(TRAILING_SLASHES, "");

/**
 * RFC 9728 and PDPP members whose values name something other than protected resources: the issuers, the query
 * base and capability lists. A co-located server's issuer or query base can equal another source's resource
 * identifier, and naming it there lists no resource.
 */
const NON_RESOURCE_MEMBERS = new Set([
  "authorization_servers",
  "pdpp_core_query_base",
  "jwks_uri",
  "scopes_supported",
  "bearer_methods_supported",
  "resource_signing_alg_values_supported",
  "resource_encryption_alg_values_supported",
  "resource_encryption_enc_values_supported",
  "authorization_details_types_supported",
  "dpop_signing_alg_values_supported",
  "resource_documentation",
  "resource_policy_uri",
  "resource_tos_uri",
]);

const namesResource = (value: unknown, identifier: string): boolean =>
  (typeof value === "string" && bare(value) === bare(identifier)) ||
  (typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    namesResource(object(value).resource, identifier));

/**
 * True when the document lists `identifier` as a resource: as its `resource` member, or as an entry (a string or an
 * object with that `resource`) of a list member that does not name issuers, a query base or capabilities.
 */
export function listsResource(document: unknown, identifier: string): boolean {
  return Object.entries(object(document)).some(([name, member]) =>
    name === "resource"
      ? namesResource(member, identifier)
      : !NON_RESOURCE_MEMBERS.has(name) &&
        Array.isArray(member) &&
        member.some((item) => namesResource(item, identifier))
  );
}

/** The `resource_metadata` pointer of a Bearer challenge, or undefined. */
function challengePointer(header: string | null): string | undefined {
  return /resource_metadata="([^"]+)"/u.exec(header ?? "")?.[1];
}

/**
 * Core 2038 over what the deployment serves, with no control. Each served source is asked for a protected resource
 * without a token. The challenges name the metadata documents the deployment publishes: one when it has one resource
 * identifier, several when it has several. Each document must be bound to its own identifier and list no source's
 * identifier but its own, so a deployment with one identifier meets the duty with one document, and a deployment with
 * several is measured document by document.
 */
async function measuredFromServedSources(
  family: ResourcesFamily,
  probes: NonNullable<ResourcesFamily["servedSourceProbes"]>
) {
  const served = await probes();
  if (new Set(served.map(({ sourceId }) => sourceId)).size < 2) {
    return new Observation("Protected source metadata").unobservable(
      reason.fixture(
        "two-served-sources",
        "Two sources the deployment serves, each named by a protected request, to compare their metadata"
      )
    );
  }
  const seen = new Observation("Challenge and metadata document of each served source");
  const challenged = await Promise.all(
    served.map(async (probe) => ({
      probe,
      reply: await seen.get(family, probe.path, { query: { ...probe.query } }),
    }))
  );
  const pointers = new Map<string, readonly (typeof challenged)[number][]>();
  for (const entry of challenged) {
    const pointer = challengePointer(entry.reply.headers.get("www-authenticate"));
    seen.expectResponse(
      entry.reply,
      entry.reply.status === 401 && pointer !== undefined,
      "A served source's tokenless request was challenged with a metadata pointer.",
      "A served source's tokenless request carried no 401 challenge naming a metadata document.",
      "A decision for a served source's tokenless request"
    );
    if (pointer !== undefined) {
      pointers.set(pointer, [...(pointers.get(pointer) ?? []), entry]);
    }
  }
  if (pointers.size === 0 || seen.failed || seen.undecided) {
    return seen.outcome();
  }
  const documents = await Promise.all(
    [...pointers.keys()].map(async (url) => ({ url, reply: await seen.raw(family, url) }))
  );
  for (const { url, reply } of documents) {
    const resource = object(reply.json).resource;
    const bound = typeof resource === "string" && protectedResourceMetadataUrl(resource) === url;
    const foreign = served.some(
      ({ sourceId }) => sourceId !== resource && listsResource(reply.json, sourceId)
    );
    seen.expectResponse(
      reply,
      reply.status === 200 && bound && !foreign,
      pointers.size === 1
        ? "Every served source answered with the one metadata document of the deployment's one resource identifier, which names that identifier and lists no source."
        : "Each served source's metadata document is bound to its own resource identifier and lists no other.",
      bound
        ? "A metadata document listed served sources as resources instead of being one document per resource identifier."
        : "A served source's metadata document was not bound to the resource identifier its challenge pointed at.",
      "A decision for a served source's metadata document"
    );
  }
  return seen.sampledOutcome(
    "8.L2038b/each-protected-source-has-its-own-resource-metadata",
    "A tokenless challenge and one RFC 9728 metadata document for every served source"
  );
}

export const PROTECTED_SOURCES_CASE = defineCase(
  "each-protected-source-has-its-own-resource-metadata",
  ["8.L2038b"],
  async (target) => {
    if (!target.openProtectedSources && target.servedSourceProbes) {
      return measuredFromServedSources(target, target.servedSourceProbes);
    }
    const open = needed(
      target.openProtectedSources,
      reason.control(
        "openProtectedSources",
        "An operator inventory of multiple independently reachable protected sources in one deployment"
      )
    );
    const { sources, close } = await open();
    try {
      if (
        sources.length < 2 ||
        new Set(sources.map(({ resource }) => resource)).size !== sources.length ||
        new Set(sources.map(({ fixture }) => fixture.sourceId)).size !== sources.length
      ) {
        return new Observation("Protected source metadata").unobservable(
          reason.fixture(
            "distinct-protected-resource-source-identifiers",
            "Distinct protected resource and source identifiers in one deployment"
          )
        );
      }
      const seen = new Observation("Separate identifier-bound metadata from independently authorized sources", true);
      const results = await Promise.all(sources.map((source) => sample(source, seen)));
      if (!results.every(({ certain }) => certain)) {
        return seen.unobservable(
          reason.fixture(
            "matching-issued-grant-successful-independently",
            "A matching issued grant and successful independently seeded record read for each protected resource"
          )
        );
      }
      for (const { metadata, detail, source } of results) {
        const own = metadata.status === 200 && object(metadata.json).resource === source.resource;
        // Core 2038: one document per resource identifier, "rather than one document listing them".
        const listed = results.some(
          (other) => other.source !== source && listsResource(metadata.json, other.source.resource)
        );
        seen.expectResponse(
          metadata,
          own && !listed,
          "The independently reachable source published its own identifier, and no other configured source's identifier, in its metadata document.",
          own
            ? "The source's metadata document also named another configured source's resource identifier, so it listed several sources instead of being one document per resource identifier."
            : "The source's RFC 9728 metadata URL did not provide a document bound to that resource identifier.",
          "Each source's deciding protected resource metadata reply"
        );
        seen.expect(true, "The resource served its independently issued grant.", "", [detail]);
      }
      return seen.sampledOutcome(
        "8.L2038b/each-protected-source-has-its-own-resource-metadata",
        "One known authorized record read and one RFC 9728 metadata document for every independently configured source"
      );
    } finally {
      await close();
    }
  }
);
