// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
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

const EXPLICIT_RESOURCE_LISTS = new Set(["resources", "resource_identifiers", "resource_ids"]);

function listsAnotherResource(document: Record<string, unknown>, own: string): boolean {
  return Object.entries(document).some(
    ([name, member]) =>
      !NON_RESOURCE_MEMBERS.has(name) &&
      Array.isArray(member) &&
      member.some((item) => {
        // An issuer URL or purpose code in an extension is not a resource identifier.
        const identifier =
          typeof item === "string" && EXPLICIT_RESOURCE_LISTS.has(name) ? item : object(item).resource;
        return typeof identifier === "string" && bare(identifier) !== bare(own);
      })
  );
}

async function checkSharedIdentifier(target: ResourcesFamily, sourceIds: readonly string[]) {
  const seen = new Observation("Protected resource metadata for a shared identifier", true);
  if (sourceIds.length < 2 || new Set(sourceIds).size !== sourceIds.length || sourceIds.some((id) => id.trim() === "")) {
    return seen.unobservable(
      reason.fixture(
        "shared-protected-resource-sources",
        "An independent inventory of distinct connector sources using one resource identifier"
      )
    );
  }
  const metadata = await decidingRun(() => seen.raw(target, protectedResourceMetadataUrl(target.resource)));
  const document = object(metadata.json);
  const own = metadata.status === 200 && document.resource === target.resource;
  seen.expectResponse(
    metadata,
    own && !listsAnotherResource(document, target.resource),
    "The one resource identifier shared by several connector sources has a metadata document that names only that identifier.",
    own
      ? "The shared metadata document lists another resource identifier."
      : "The RFC 9728 metadata URL did not return a document bound to the shared resource identifier.",
    "The deciding protected resource metadata reply for the shared identifier"
  );
  return seen.sampledOutcome(
    "8.L2038b/each-protected-source-has-its-own-resource-metadata",
    "Several independently inventoried connector sources share the identifier; its RFC 9728 document was fetched once."
  );
}

export const PROTECTED_SOURCES_CASE = defineCase(
  "each-protected-source-has-its-own-resource-metadata",
  ["8.L2038b"],
  async (target) => {
    if (target.oneResourceConnectorSourceIds !== undefined) {
      return checkSharedIdentifier(target, target.oneResourceConnectorSourceIds);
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
