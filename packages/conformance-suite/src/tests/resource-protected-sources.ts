// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ResourcesFamily } from "../harness/families/resources.ts";
import { protectedResourceMetadataUrl } from "./resource-family-access.ts";
import {
  decodedRecordReply,
  defineCase,
  grantOf,
  input,
  instanceQuery,
  Observation,
  object,
} from "./resource-family-kit.ts";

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

/** True when `identifier` is a member name or a string value anywhere in the document, compared whole. */
function namesIdentifier(document: unknown, identifier: string): boolean {
  if (typeof document === "string") {
    return bare(document) === bare(identifier);
  }
  if (Array.isArray(document)) {
    return document.some((item) => namesIdentifier(item, identifier));
  }
  return Object.entries(object(document)).some(
    ([name, member]) => bare(name) === bare(identifier) || namesIdentifier(member, identifier)
  );
}

export const PROTECTED_SOURCES_CASE = defineCase(
  "each-protected-source-has-its-own-resource-metadata",
  ["8.L2038b"],
  async (target) => {
    const open = input(
      target.openProtectedSources,
      "An operator inventory of multiple independently reachable protected sources in one deployment"
    );
    const { sources, close } = await open();
    try {
      if (
        sources.length < 2 ||
        new Set(sources.map(({ resource }) => resource)).size !== sources.length ||
        new Set(sources.map(({ fixture }) => fixture.sourceId)).size !== sources.length
      ) {
        return new Observation("Protected source metadata").unobservable(
          "Distinct protected resource and source identifiers in one deployment"
        );
      }
      const seen = new Observation("Separate identifier-bound metadata from independently authorized sources", true);
      const results = await Promise.all(sources.map((source) => sample(source, seen)));
      if (!results.every(({ certain }) => certain)) {
        return seen.unobservable(
          "A matching issued grant and successful independently seeded record read for each protected resource"
        );
      }
      for (const { metadata, detail, source } of results) {
        const own = metadata.status === 200 && object(metadata.json).resource === source.resource;
        // Core 2038: one document per resource identifier, "rather than one document listing them".
        const listed = results.some(
          (other) => other.source !== source && namesIdentifier(metadata.json, other.source.resource)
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
