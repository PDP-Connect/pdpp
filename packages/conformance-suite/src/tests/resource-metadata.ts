// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { frozenInstanceIds } from "../harness/grant-readback.ts";
import { errorBody, request, requestCore } from "../harness/http.ts";
import type { CaseContext, ConformanceCase } from "../harness/runner.ts";
import { fail, pass, skip, unsupported } from "../harness/runner.ts";
import { matchesFreshnessMembership } from "./freshness-membership.ts";
import { object, rows } from "./record-wire.ts";

const VERSION_HEADER = "PDPP-Version";
const CORE_VERSION = "0.1";
const TRAILING_SLASH = /\/$/u;

function inspectFreshnessTiming(
  freshness: unknown,
  intervalMs: number,
  receivedAt: number
): { failure: string } | { observedTimestamp: boolean } {
  if (!Array.isArray(freshness)) {
    return { failure: "A freshness member was not an array." };
  }
  let observedTimestamp = false;
  for (const item of freshness) {
    const entry = object(item);
    if (!entry) {
      return { failure: "A freshness entry was not an object." };
    }
    if (Object.hasOwn(entry, "last_failure_at")) {
      return { failure: "Client freshness disclosed last_failure_at." };
    }
    if (entry.last_success_at === null) {
      continue;
    }
    const value = typeof entry.last_success_at === "string" ? Date.parse(entry.last_success_at) : Number.NaN;
    if (!Number.isFinite(value) || value % intervalMs !== 0) {
      return { failure: "Client last_success_at did not identify a boundary at the declared granularity." };
    }
    if (value + intervalMs > receivedAt) {
      return { failure: "Client last_success_at disclosed a freshness interval before the interval ended." };
    }
    observedTimestamp = true;
  }
  return { observedTimestamp };
}

async function captureClientFreshness({ adapter, path }: CaseContext, stream: string, token: string) {
  const streamPath = path(`/streams/${encodeURIComponent(stream)}`);
  const listing = await requestCore(adapter.baseUrl, path("/streams"), { token });
  const metadata = await requestCore(adapter.baseUrl, streamPath, { token });
  const records = await requestCore(adapter.baseUrl, `${streamPath}/records`, { token });
  const receivedAt = Date.now();
  const evidence = [listing.evidence, metadata.evidence, records.evidence];
  const streamItem = rows(listing.json)?.find((row) => row.name === stream);
  const streamMetadata = object(metadata.json);
  const recordPage = object(records.json);
  if (
    [listing, metadata, records].some((read) => read.status !== 200) ||
    !streamItem ||
    !streamMetadata ||
    !recordPage
  ) {
    return { samples: null, evidence, receivedAt };
  }
  const samples = [streamItem, streamMetadata, recordPage].filter((item) => Object.hasOwn(item, "freshness"));
  return { samples, evidence, receivedAt };
}

export const RESOURCE_METADATA_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-14/compound-key-schema-requires-each-string-component",
    requirementId: "RS-14",
    assertion: "The owner's stream schema lists each compound primary-key field in required with type exactly string.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((entry) => entry.primaryKey.length > 1);
      const owner = await adapter.ownerToken();
      if (!(stream && owner)) {
        return skip("Requires the full owner schema for a populated stream with a compound primary key.");
      }
      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}`), {
        token: owner,
        query: adapter.ownerReadParams ?? {},
      });
      const evidence = [response.evidence];
      const schema = object(object(response.json)?.schema);
      const properties = object(schema?.properties);
      if (response.status !== 200 || !properties) {
        return fail("The stream metadata did not return the owner's current schema.", evidence);
      }
      const required = Array.isArray(schema?.required) ? new Set(schema.required) : new Set();
      const badKey = stream.primaryKey.find((key) => object(properties[key])?.type !== "string" || !required.has(key));
      return badKey === undefined
        ? pass(evidence)
        : fail(
            `Primary-key field ${badKey} must appear in schema.required and have schema type exactly string.`,
            evidence
          );
    },
  },
  {
    caseId: "RS-16/metadata-issuer-list-matches-deployment-topology",
    requirementId: "RS-16",
    assertion:
      "Protected resource metadata publishes its complete configured issuer inventory or omits authorization_servers for a non-enumerable topology.",
    async run({ adapter, wellKnownPath }) {
      const expected = adapter.expectedAuthorizationServers;
      if (expected === undefined) {
        return skip(
          "Requires an independently configured issuer inventory or evidence that the deployment cannot enumerate issuers."
        );
      }
      const response = await request(adapter.baseUrl, wellKnownPath());
      const evidence = [response.evidence];
      const metadata = object(response.json);
      if (response.status !== 200 || !metadata) {
        return fail("The published protected resource metadata could not be read as an object.", evidence);
      }
      if (expected === null) {
        return Object.hasOwn(metadata, "authorization_servers")
          ? fail("A resource with non-enumerable issuers published an authorization_servers member.", evidence)
          : pass(evidence);
      }
      const actual = metadata.authorization_servers;
      return Array.isArray(actual) &&
        actual.length === expected.length &&
        expected.every((issuer) => actual.includes(issuer))
        ? pass(evidence)
        : fail(
            "The published authorization_servers did not contain exactly the configured issuer identifiers.",
            evidence
          );
    },
  },
  {
    caseId: "8.5-5/advertised-default-resolves-at-query-base",
    clauseId: "8.5-5",
    assertion:
      "Protected resource metadata advertises the literal 0.1 HTTP contract, which is the default and can be selected at the advertised query base.",
    async run({ adapter, streams, wellKnownPath }) {
      const [stream] = streams;
      if (!stream) {
        return skip("Requires a seeded stream and a grant for the advertised base.");
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
      if (!grant) {
        return skip("Could not issue the fixture grant to verify the advertised query base.");
      }
      const metadata = await request(adapter.baseUrl, wellKnownPath());
      const body = object(metadata.json);
      const evidence = [metadata.evidence];
      const advertised = body?.pdpp_core_query_base;
      const base =
        typeof advertised === "string" && advertised.startsWith("/") && URL.parse(advertised, adapter.baseUrl);
      if (
        metadata.status !== 200 ||
        !base ||
        base.origin !== new URL(adapter.baseUrl).origin ||
        base.search ||
        base.hash
      ) {
        return fail("Metadata did not publish a usable Core query base path at the resource origin.", evidence);
      }
      if (body?.pdpp_provider_connect_version !== CORE_VERSION) {
        return fail("The protected resource metadata default contract must be the JSON string 0.1.", evidence);
      }
      const endpoint = `${base.pathname.replace(TRAILING_SLASH, "")}/streams`;
      const token = grant.accessToken;
      const implicit = await request(adapter.baseUrl, endpoint, { token });
      const explicit = await request(adapter.baseUrl, endpoint, { token, headers: { [VERSION_HEADER]: CORE_VERSION } });
      evidence.push(implicit.evidence, explicit.evidence);
      return [implicit, explicit].every(
        (read) =>
          read.status === 200 &&
          read.headers.get(VERSION_HEADER) === CORE_VERSION &&
          rows(read.json)?.some((row) => row.name === stream.name)
      )
        ? pass(evidence)
        : fail(
            "The advertised query base failed to list the granted stream with the default and explicitly selected 0.1 contract.",
            evidence
          );
    },
  },
  {
    caseId: "RS-11/exact-version-and-response-confirmation-variants",
    requirementId: "RS-11",
    assertion:
      "Whitespace around 0.1 is allowed, invalid field syntax selects no version, and selected errors and HEAD responses confirm 0.1.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return skip("Requires a seeded stream and an active client grant.");
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
      if (!grant) {
        return skip("Could not issue an active client grant for version negotiation.");
      }
      const token = grant.accessToken;
      const endpoint = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const padded = await request(adapter.baseUrl, endpoint, { token, headers: { [VERSION_HEADER]: " \t0.1\t " } });
      const evidence = [padded.evidence];
      if (padded.status !== 200 || padded.headers.get(VERSION_HEADER) !== CORE_VERSION || !rows(padded.json)) {
        return fail("A 0.1 request with surrounding whitespace did not select 0.1 and return records.", evidence);
      }
      for (const value of ["", "0.1, 0.1", "00.1", "v0.1", "2026-04-06"]) {
        // biome-ignore lint/performance/noAwaitInLoops: keep the first failing version exchange identifiable.
        const probe = await request(adapter.baseUrl, endpoint, { token, headers: { [VERSION_HEADER]: value } });
        evidence.push(probe.evidence);
        const valid = value !== "" && !value.includes(",");
        if (valid && probe.status === 200 && probe.headers.get(VERSION_HEADER) === value) {
          continue;
        }
        const error = errorBody(probe);
        const expected = valid ? "unsupported_version" : "invalid_request";
        if (
          probe.status !== 400 ||
          error?.code !== expected ||
          error.param !== VERSION_HEADER ||
          probe.headers.has(VERSION_HEADER) ||
          Object.hasOwn(object(probe.json) ?? {}, "data")
        ) {
          return fail(
            `Version value ${JSON.stringify(value)} did not give 400 ${expected} naming PDPP-Version without selecting a contract or returning data.`,
            evidence
          );
        }
      }
      const headers = { [VERSION_HEADER]: CORE_VERSION };
      const rejected = await request(adapter.baseUrl, endpoint, {
        token,
        headers,
        query: { pdpp_conformance_unknown_param: "1" },
      });
      const head = await request(adapter.baseUrl, endpoint, { token, headers, method: "HEAD" });
      evidence.push(rejected.evidence, head.evidence);
      if (rejected.status !== 400 || rejected.headers.get(VERSION_HEADER) !== CORE_VERSION) {
        return fail("The unknown-parameter error under selected contract 0.1 failed to confirm 0.1.", evidence);
      }
      return head.headers.get(VERSION_HEADER) === CORE_VERSION && head.text === ""
        ? pass(evidence)
        : fail("The bodyless HEAD response did not confirm selected contract 0.1.", evidence);
    },
  },
  {
    caseId: "RS-25/client-freshness-uses-closed-intervals",
    requirementId: "RS-25",
    assertion:
      "Client freshness is published only at a declared granularity of at least one hour and never in an open interval or with last_failure_at.",
    async run(context) {
      const { adapter, streams, wellKnownPath } = context;
      const [stream] = streams;
      if (!stream) {
        return skip("Requires a seeded stream whose authorized collections can produce freshness.");
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
      if (!grant) {
        return skip("Could not issue the fixture grant to read client freshness.");
      }
      const { samples, evidence, receivedAt } = await captureClientFreshness(context, stream.name, grant.accessToken);
      if (!samples) {
        return fail("The client grant could not read all three Core freshness surfaces.", evidence);
      }
      if (!samples.length) {
        return unsupported("The stream listing, metadata and record page attached no freshness.");
      }
      const protectedMetadata = await request(adapter.baseUrl, wellKnownPath());
      evidence.push(protectedMetadata.evidence);
      const granularity = object(protectedMetadata.json)?.pdpp_freshness_granularity_seconds;
      if (
        protectedMetadata.status !== 200 ||
        typeof granularity !== "number" ||
        !Number.isInteger(granularity) ||
        granularity < 3600
      ) {
        return fail("Client freshness requires declared granularity in integer seconds of at least 3600.", evidence);
      }
      const checks = samples.map((item) => inspectFreshnessTiming(item.freshness, granularity * 1000, receivedAt));
      const fault = checks.find((check) => "failure" in check);
      if (fault) {
        return fail(fault.failure, evidence);
      }
      return checks.some((check) => "observedTimestamp" in check && check.observedTimestamp)
        ? pass(evidence)
        : skip(
            "Freshness was present but had no non-null timestamp. Arrange a completed authorized collection in a prior interval to assess coarsening."
          );
    },
  },
  {
    caseId: "RS-25/client-freshness-matches-frozen-instance-membership",
    requirementId: "RS-25",
    observation: { kind: "adapter-observed" },
    assertion: "Client freshness lists each instance from the frozen grant exactly once and omits the stream member.",
    async run(context) {
      const { adapter, streams } = context;
      const [stream] = streams;
      if (!stream) {
        return skip("Requires a seeded stream and a frozen client grant.");
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
      const instances = grant && frozenInstanceIds(grant, stream.name);
      if (!(grant && instances)) {
        return skip("Requires instance handles from the issued grant for the sampled stream.");
      }
      const { samples, evidence } = await captureClientFreshness(context, stream.name, grant.accessToken);
      if (!samples) {
        return skip("Requires successful reads of the sampled Core freshness surfaces.", evidence);
      }
      if (!samples.length) {
        return unsupported("The stream listing, metadata and record page attached no freshness.");
      }
      return samples.every(({ freshness }) => matchesFreshnessMembership(freshness, instances))
        ? pass(evidence)
        : fail(
            "A client freshness array did not list exactly the frozen grant's instance handles without stream.",
            evidence
          );
    },
  },
];
