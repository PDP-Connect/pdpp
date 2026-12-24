// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { frozenInstanceIds } from "../harness/grant-readback.ts";
import { errorBody, isNonDecision, request, requestCore, VERSION_ASSERTION_RECORD_ID } from "../harness/http.ts";
import { isProductAnswerNonDecision } from "../harness/product-answer.ts";
import { protocolValue } from "../harness/published-failure.ts";
import { rawHeaderFetch } from "../harness/raw-fetch.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass, shareObservation } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import type { CoreCondition } from "../requirements/catalog.ts";
import { matchesFreshnessMembership } from "./freshness-membership.ts";
import { advertisedGranularity, wholeUnixSecond } from "./freshness-time.ts";
import { object, rows } from "./record-wire.ts";

const VERSION_HEADER = "PDPP-Version";
const CORE_VERSION = "0.1";
const TRAILING_SLASH = /\/$/u;

/**
 * The HEAD leg of RS-11. Core 2486 puts the version header on error responses too, so an error status that
 * carries it breaks no rule, but it is no observation of a HEAD that selected the contract for a read that
 * succeeds (Core 2384 reports a HEAD failure through its status). Only a successful HEAD is credited.
 */
function headConfirmation(head: Awaited<ReturnType<typeof request>>, evidence: Evidence[]): CaseVerdict {
  if (head.headers.get(VERSION_HEADER) !== CORE_VERSION || head.text !== "") {
    return fail("The bodyless HEAD response did not confirm selected contract 0.1.", evidence);
  }
  if (head.status >= 200 && head.status < 300) {
    return pass(evidence);
  }
  const detail = `The HEAD read of a granted stream answered ${head.status}, so no successful HEAD response was observed to confirm contract 0.1.`;
  return isProductAnswerNonDecision(head.status)
    ? inconclusive(detail, evidence)
    : notRun(reason.productAnswered("granted-record-head", detail), evidence);
}

const versionRead = shareObservation(async ({ adapter, streams, path }: CaseContext) => {
  const [stream] = streams;
  if (!stream) {
    return;
  }
  const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
  if (!grant) {
    return;
  }
  const endpoint = path(`/streams/${encodeURIComponent(stream.name)}/records`);
  return (
    value: string,
    options: { readonly method?: "HEAD"; readonly query?: Record<string, string>; readonly fetch?: typeof fetch } = {}
  ) =>
    request(adapter.baseUrl, endpoint, {
      ...options,
      token: grant.accessToken,
      headers: { [VERSION_HEADER]: value },
    });
});

function versionCase(
  name: string,
  assertion: string,
  judge: (read: NonNullable<Awaited<ReturnType<typeof versionRead>>>) => Promise<CaseVerdict>
): ConformanceCase {
  return {
    caseId: `RS-11/${name}`,
    requirementId: "RS-11",
    assertion,
    async run(context) {
      const read = await versionRead(context);
      if (read) {
        return await judge(read);
      }
      const detail = "Requires a seeded stream and an active client grant.";
      return notRun(
        context.streams.length ? reason.control("issueGrant", detail) : reason.fixture("seeded-streams", detail)
      );
    },
  };
}

/** The read that supplies this case's evidence did not confirm Core HTTP 0.1, which the version duty decides. */
const versionBlocked = (response: Awaited<ReturnType<typeof request>>): CaseVerdict => {
  const text = "A successful read under Core HTTP 0.1 before comparing version variants.";
  const selected = response.headers.get(VERSION_HEADER);
  return {
    outcome: "not-run",
    reason: reason.blockedBy(VERSION_ASSERTION_RECORD_ID, text),
    violation: {
      recordId: VERSION_ASSERTION_RECORD_ID,
      detail: `Core HTTP ${CORE_VERSION} was not confirmed on HTTP ${response.status} (${selected === null ? "missing" : "different or invalid"} ${VERSION_HEADER}).`,
      evidence: [
        {
          source: "read used as evidence",
          observation: `HTTP ${response.status}, ${VERSION_HEADER}: ${selected === null ? "absent" : protocolValue(selected)}`,
        },
      ],
    },
    evidence: [response.evidence],
  };
};

function coreRead(response: Awaited<ReturnType<typeof request>>) {
  return response.status === 200 && response.headers.get(VERSION_HEADER) === CORE_VERSION && !!rows(response.json);
}

async function captureClientFreshness({ adapter, path }: CaseContext, stream: string, token: string) {
  const streamPath = path(`/streams/${encodeURIComponent(stream)}`);
  const listing = await requestCore(adapter.baseUrl, path("/streams"), { token });
  const metadata = await requestCore(adapter.baseUrl, streamPath, { token });
  const records = await requestCore(adapter.baseUrl, `${streamPath}/records`, { token });
  // The server's own time, from the Date header of the same response (RFC 9110 5.6.7, whole seconds). The test
  // machine's clock is never compared with the server's, so skew cannot decide a verdict.
  const serverSecond = (response: { readonly headers: Headers }) => {
    const parsed = Date.parse(response.headers.get("date") ?? "");
    return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : undefined;
  };
  const evidence = [listing.evidence, metadata.evidence, records.evidence];
  const streamItem = listing.status === 200 ? rows(listing.json)?.find((row) => row.name === stream) : undefined;
  const streamMetadata = metadata.status === 200 ? object(metadata.json) : undefined;
  const recordPage = records.status === 200 ? object(records.json) : undefined;
  // A surface that did not decode is a gap in coverage, not a reason to discard what the others showed.
  const samples = [
    { body: streamItem, serverSecond: serverSecond(listing) },
    { body: streamMetadata, serverSecond: serverSecond(metadata) },
    { body: recordPage, serverSecond: serverSecond(records) },
  ].flatMap(({ body, serverSecond: at }) =>
    body && Object.hasOwn(body, "freshness") ? [{ body, serverSecond: at }] : []
  );
  const complete = !!(streamItem && streamMetadata && recordPage);
  return { samples, complete, evidence };
}

export function freshnessDeclarationOutcome(
  metadata: Record<string, unknown> | undefined,
  decisive: boolean
): "pass" | "fail" | "undecided" {
  if (!decisive) {
    return "undecided";
  }
  return metadata && Object.hasOwn(metadata, "pdpp_freshness_granularity_seconds") ? "pass" : "fail";
}

async function captureClientFreshnessWithMetadata(context: CaseContext) {
  const { adapter, streams, wellKnownPath } = context;
  const [stream] = streams;
  if (!stream) {
    return {
      kind: "unavailable" as const,
      verdict: notRun(
        reason.fixture(
          "freshness-capable-stream",
          "Requires a seeded stream whose authorized collections can produce freshness."
        )
      ),
    };
  }
  const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
  if (!grant) {
    return {
      kind: "unavailable" as const,
      verdict: notRun(reason.control("issueGrant", "Could not issue the fixture grant to read client freshness.")),
    };
  }
  const { samples, complete, evidence } = await captureClientFreshness(context, stream.name, grant.accessToken);
  if (!samples.length) {
    // Freshness is a MAY (Core 2175); the 2195 and 2604 duties begin only once it is attached.
    // An incomplete capture can still change on a rerun, so only a complete one is decided.
    return complete
      ? { kind: "absent" as const, evidence }
      : {
          kind: "unavailable" as const,
          verdict: inconclusive("Requires successful reads of the sampled Core freshness surfaces.", evidence),
        };
  }
  const samplesWithEntries = samples.flatMap(({ body, serverSecond }) =>
    Array.isArray(body.freshness)
      ? body.freshness.map((item: unknown) => ({ entry: object(item), serverSecond }))
      : [{ entry: undefined, serverSecond }]
  );
  // Metadata is a prerequisite to grading interval values. A failure-time
  // verdict can still use the captured client responses.
  const readMetadata = async () => {
    const response = await request(adapter.baseUrl, wellKnownPath());
    const metadata = response.status === 200 ? object(response.json) : undefined;
    return { metadata, decisive: !isNonDecision(response.status), evidence: [...evidence, response.evidence] };
  };
  let metadataRead: ReturnType<typeof readMetadata> | undefined;
  return {
    kind: "observed" as const,
    samplesWithEntries,
    complete,
    evidence,
    metadata: () => {
      metadataRead ??= readMetadata();
      return metadataRead;
    },
  };
}

type FreshnessObservation = Awaited<ReturnType<typeof captureClientFreshnessWithMetadata>>;
const observeClientFreshness = shareObservation(captureClientFreshnessWithMetadata);

// Each condition is the linked record's own trigger text (src/requirements/records/sec8.ts 8.5-4, 8.10-5, 8.10-6).
const CONDITION_8_5_4: CoreCondition = {
  coreLine: 2040,
  condition: "when the resource server attaches `freshness` to a client-token response",
};
const CONDITION_8_10_5: CoreCondition = {
  coreLine: 2175,
  condition:
    "A resource server MAY attach a `freshness` array to stream listings, stream metadata, and record-list responses",
};
const CONDITION_8_10_6: CoreCondition = { coreLine: 2195, condition: "In a client-token response" };
// Tests with no linked record: the RS-25 trigger (Core 2604) that the multi-instance sibling also uses.
const CONDITION_NOT_ENUMERABLE: CoreCondition = { coreLine: 2054, condition: "When the set is not enumerable" };
const CONDITION_RS_25: CoreCondition = { coreLine: 2604, condition: "When it attaches `freshness`" };

function freshnessAbsent(condition: CoreCondition, evidence: readonly Evidence[]): CaseVerdict {
  return notApplicable(
    "Core 2175 makes freshness optional; the client-token stream listing, stream metadata and record page attach no `freshness` member, so this duty does not arise.",
    {
      condition,
      evidence: evidence.map((exchange) => ({
        source: `${exchange.request.method} ${exchange.request.url}`,
        observation: `HTTP ${exchange.response.status}; the decoded body carries no \`freshness\` member.`,
      })),
    },
    evidence
  );
}

function freshnessCase(
  slug: string,
  assertion: string,
  condition: CoreCondition,
  judge: (capture: Extract<FreshnessObservation, { kind: "observed" }>) => CaseVerdict | Promise<CaseVerdict>
): ConformanceCase {
  return {
    caseId: `RS-25/${slug}`,
    requirementId: "RS-25",
    assertion,
    async run(context) {
      const capture = await observeClientFreshness(context);
      if (capture.kind === "unavailable") {
        return capture.verdict;
      }
      if (capture.kind === "absent") {
        return freshnessAbsent(condition, capture.evidence);
      }
      const verdict = await judge(capture);
      // A pass needs every sampled surface; an observed defect on any of them stands without the rest.
      return verdict.outcome === "pass" && !capture.complete
        ? inconclusive("Requires successful reads of every sampled Core freshness surface.", capture.evidence)
        : verdict;
    },
  };
}

/**
 * Freshness is optional (Core 2175), and the duties of RS-25 begin only once the resource server attaches it. The
 * ordinary client stream listing, stream metadata and record page answer whether it does. When all three decode and none
 * carries a `freshness` member, the duty does not arise: Not applicable under `condition`, with those exchanges.
 * Otherwise (freshness is attached, or a surface could not be read) the case keeps its own route; undefined.
 */
export async function observedClientFreshnessAbsence(
  context: CaseContext,
  condition: CoreCondition
): Promise<CaseVerdict | undefined> {
  const capture = await observeClientFreshness(context);
  return capture.kind === "absent" ? freshnessAbsent(condition, capture.evidence) : undefined;
}

function freshnessIntervalCase(
  slug: string,
  assertion: string,
  condition: CoreCondition,
  check: "alignment" | "closure"
): ConformanceCase {
  return freshnessCase(slug, assertion, condition, async ({ samplesWithEntries, metadata }) => {
    const { metadata: body, evidence } = await metadata();
    const granularity = advertisedGranularity(body);
    if (granularity === undefined || granularity <= 0) {
      return notRun(
        reason.fixture(
          "declared-client-freshness-granularity",
          "Requires a declared positive integer freshness granularity to assess timestamps."
        ),
        evidence
      );
    }
    const timestamps = samplesWithEntries.flatMap(({ entry, serverSecond }) => {
      if (entry?.last_success_at === null) {
        return [];
      }
      const reported = entry?.last_success_at;
      const value = wholeUnixSecond(reported) ?? Number.NaN;
      const utc = typeof reported === "string" && /(?:Z|[+-]00:00)$/iu.test(reported);
      return [{ value, serverSecond, aligned: value % granularity === 0, utc, readable: !!entry }];
    });
    if (check === "alignment" && timestamps.some(({ readable, aligned, utc }) => readable && (!aligned || !utc))) {
      return fail("Client last_success_at did not identify a boundary at the declared granularity.", evidence);
    }
    // The Date header truncates the server's second, so the server's time lies in [second, second + 1). An interval is
    // surely still open only when its end lies past that whole range.
    if (
      check === "closure" &&
      timestamps.some(
        ({ aligned, value, serverSecond }) =>
          aligned && serverSecond !== undefined && value + granularity > serverSecond + 1
      )
    ) {
      return fail("Client last_success_at disclosed a freshness interval before the interval ended.", evidence);
    }
    if (check === "closure") {
      // A closed value alone shows nothing: a server that never completed a collection in the open interval has
      // nothing to withhold. A pass needs a collection that completed inside the current interval, which only the
      // seed control can arrange (Core 2184-2195). No suite-run binding reaches this case, so it is Not run.
      return notRun(
        reason.control(
          "seed",
          "A collection completed inside the current freshness interval (seed `collection` and `completedAt`), to see the open interval's value withheld."
        ),
        evidence
      );
    }
    return timestamps.length > 0 && timestamps.every(({ aligned }) => aligned)
      ? pass(evidence)
      : notRun(
          reason.fixture(
            "client-freshness-success-window",
            "Requires an observable success interval to assess client freshness timestamps."
          ),
          evidence
        );
  });
}

/** Core 2040 on ordinary client reads: freshness is attached, so the metadata declares its granularity. */
export const GRANULARITY_ADVERTISED: ConformanceCase = freshnessCase(
  "client-freshness-granularity-is-advertised",
  "Protected resource metadata declares a granularity when a sampled client response attaches freshness.",
  CONDITION_8_5_4,
  async (capture) => {
    const { metadata, decisive, evidence } = await capture.metadata();
    const outcome = freshnessDeclarationOutcome(metadata, decisive);
    if (outcome === "undecided") {
      return inconclusive("Requires a protocol decision from protected resource metadata.", evidence);
    }
    return outcome === "pass"
      ? pass(evidence)
      : fail(
          "Client freshness was present without a granularity declaration in protected resource metadata.",
          evidence
        );
  }
);

export const RESOURCE_METADATA_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-14/compound-key-schema-requires-each-string-component",
    requirementId: "RS-14",
    assertion: "The owner's stream schema lists each compound primary-key field in required with type exactly string.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((entry) => entry.primaryKey.length > 1);
      const owner = await adapter.ownerToken();
      if (!(stream && owner)) {
        return notRun(
          reason.fixture(
            "compound-key-owner-stream",
            "Requires the full owner schema for a populated stream with a compound primary key."
          )
        );
      }
      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}`), {
        token: owner,
        query: adapter.ownerReadParams ?? {},
      });
      const evidence = [response.evidence];
      const schema = object(object(response.json)?.schema);
      const properties = object(schema?.properties);
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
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
      const response = await request(adapter.baseUrl, wellKnownPath());
      const evidence = [response.evidence];
      const metadata = object(response.json);
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200 || !metadata) {
        return fail("The published protected resource metadata could not be read as an object.", evidence);
      }
      const published = metadata.authorization_servers;
      // Core 2054 (8.L2054b) binds a resource whose issuer set is not enumerable. The product's own metadata reply decides
      // it, never a value the target's adapter supplies: a reply that lists issuers states that the product enumerates
      // its set, so the omission duty does not arise; a reply with no member omits it, which is what the duty asks. Only
      // a deployment whose adapter itself says the set is not enumerable (null) is judged on that statement.
      const enumerated = Array.isArray(published) && published.length > 0 && published.every((issuer) => typeof issuer === "string");
      const ownRecord: CaseVerdict =
        expected === null
          ? Object.hasOwn(metadata, "authorization_servers")
            ? fail("A resource with non-enumerable issuers published an authorization_servers member.", evidence)
            : pass(evidence)
          : enumerated
            ? notApplicable(
                "Core 2054 binds only a resource whose authorization-server set is not enumerable; the product's own metadata lists its authorization servers.",
                {
                  condition: CONDITION_NOT_ENUMERABLE,
                  evidence: [
                    {
                      source: `GET ${response.evidence.request.url}`,
                      observation: `The product's own protected-resource metadata answered HTTP 200 with authorization_servers listing ${published.length} issuer identifier(s), so the product states that it enumerates its authorization-server set. The reply shows what the product publishes; it does not show that the published list is complete.`,
                    },
                  ],
                },
                evidence
              )
            : Object.hasOwn(metadata, "authorization_servers")
              ? notRun(
                  reason.fixture(
                    "enumerable-authorization-servers",
                    "A protected-resource metadata reply whose authorization_servers member lists the product's issuers, or omits the member; this reply carried the member without a non-empty list of issuer identifiers."
                  )
                )
              : pass(evidence);
      if (expected === undefined) {
        return {
          ...notRun(
            reason.input(
              "statement-list",
              "Requires an independently configured issuer inventory or evidence that the deployment cannot enumerate issuers."
            )
          ),
          byRecord: { "8.L2054b": ownRecord },
        };
      }
      if (expected === null) {
        return { ...ownRecord, byRecord: { "8.L2054b": ownRecord } };
      }
      const verdict =
        Array.isArray(published) &&
        published.length === expected.length &&
        expected.every((issuer) => published.includes(issuer))
          ? pass(evidence)
          : fail(
              "The published authorization_servers did not contain exactly the configured issuer identifiers.",
              evidence
            );
      return { ...verdict, byRecord: { "8.L2054b": ownRecord } };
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
        return notRun(
          reason.fixture("seeded-streams", "Requires a seeded stream and a grant for the advertised base.")
        );
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
      if (!grant) {
        return notRun(
          reason.control("issueGrant", "Could not issue the fixture grant to verify the advertised query base.")
        );
      }
      const metadata = await request(adapter.baseUrl, wellKnownPath());
      const body = object(metadata.json);
      const evidence = [metadata.evidence];
      const advertised = body?.pdpp_core_query_base;
      const base =
        typeof advertised === "string" && advertised.startsWith("/") && URL.parse(advertised, adapter.baseUrl);
      if (isNonDecision(metadata.status)) {
        return inconclusive(`HTTP ${metadata.status} did not decide this resource-server check.`, [metadata.evidence]);
      }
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
      const reads = [implicit, explicit];
      const conforms = (read: typeof implicit) =>
        read.status === 200 &&
        read.headers.get(VERSION_HEADER) === CORE_VERSION &&
        rows(read.json)?.some((row) => row.name === stream.name);
      if (
        reads.some((read) => isNonDecision(read.status)) &&
        !reads.some((read) => !isNonDecision(read.status) && !conforms(read))
      ) {
        return inconclusive("Both query-base reads must provide a protocol decision.", evidence);
      }
      return reads.every(conforms)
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
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the version variants and their positive control form one ordered wire oracle.
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "Requires a seeded stream and an active client grant."));
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
      if (!grant) {
        return notRun(reason.control("issueGrant", "Could not issue an active client grant for version negotiation."));
      }
      const token = grant.accessToken;
      const endpoint = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const padded = await request(adapter.baseUrl, endpoint, {
        token,
        fetch: rawHeaderFetch,
        headers: { [VERSION_HEADER]: " \t0.1\t " },
      });
      const evidence = [padded.evidence];
      if (isNonDecision(padded.status)) {
        return inconclusive(`HTTP ${padded.status} did not decide this resource-server check.`, [padded.evidence]);
      }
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
        if (isNonDecision(probe.status)) {
          return inconclusive(`HTTP ${probe.status} did not decide this resource-server check.`, [probe.evidence]);
        }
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
      if (isNonDecision(rejected.status)) {
        return inconclusive(`HTTP ${rejected.status} did not decide this resource-server check.`, [rejected.evidence]);
      }
      if (rejected.status !== 400 || rejected.headers.get(VERSION_HEADER) !== CORE_VERSION) {
        return fail("The unknown-parameter error under selected contract 0.1 failed to confirm 0.1.", evidence);
      }
      return headConfirmation(head, evidence);
    },
  },
  versionCase(
    "padded-version-keeps-identifier",
    "A padded 0.1 header selects the same identifier as exact 0.1.",
    async (read) => {
      const control = await read(CORE_VERSION);
      if (!coreRead(control)) {
        return versionBlocked(control);
      }
      // Fetch strips the padding before it reaches the wire, so send it through a transport that writes it verbatim.
      const padded = await read(" \t0.1\t ", { fetch: rawHeaderFetch });
      const evidence = [control.evidence, padded.evidence];
      if (isNonDecision(padded.status)) {
        return inconclusive("A decisive read for the padded version.", evidence);
      }
      return coreRead(padded)
        ? pass(evidence)
        : fail("The padded 0.1 value did not select the same contract as exact 0.1.", evidence);
    }
  ),
  versionCase(
    "alternate-identifiers-are-not-coerced",
    "Alternate identifiers never serve records under a different selected contract.",
    async (read) => {
      const values = ["00.1", "0.1.0", "v0.1", "2026-04-06"];
      const replies = await Promise.all(values.map((value) => read(value)));
      const evidence = replies.map(({ evidence: exchange }) => exchange);
      if (replies.some((reply, i) => reply.status === 200 && reply.headers.get(VERSION_HEADER) !== values[i])) {
        return fail("An alternate identifier served records under a different or unconfirmed contract.", evidence);
      }
      return replies.every(
        (reply) =>
          reply.status === 200 ||
          (reply.status === 400 && errorBody(reply)?.code === "unsupported_version" && !rows(reply.json))
      )
        ? pass(evidence)
        : inconclusive("A selected contract or a decoded refusal for every alternate version.", evidence);
    }
  ),
  versionCase(
    "selected-errors-and-head-confirm-contract",
    "An error and a HEAD response under selected 0.1 confirm the contract.",
    async (read) => {
      const control = await read(CORE_VERSION);
      if (!coreRead(control)) {
        return versionBlocked(control);
      }
      const rejected = await read(CORE_VERSION, { query: { pdpp_conformance_unknown_param: "1" } });
      const head = await read(CORE_VERSION, { method: "HEAD" });
      const evidence = [control.evidence, rejected.evidence, head.evidence];
      if (isNonDecision(rejected.status) || rejected.status < 400) {
        return inconclusive("An error response under the selected version.", evidence);
      }
      return rejected.headers.get(VERSION_HEADER) === CORE_VERSION
        ? headConfirmation(head, evidence)
        : fail("An error response under selected 0.1 did not confirm 0.1.", evidence);
    }
  ),
  versionCase(
    "unsupported-version-is-not-echoed",
    "An unsupported requested identifier is never echoed as selected.",
    async (read) => {
      const value = "0.1.0";
      const response = await read(value);
      if (response.status !== 400 || errorBody(response)?.code !== "unsupported_version") {
        return inconclusive("A decoded unsupported-version reply to check for an echoed identifier.", [
          response.evidence,
        ]);
      }
      return response.headers.has(VERSION_HEADER)
        ? fail("An unsupported-version reply included PDPP-Version without selecting a contract.", [response.evidence])
        : pass([response.evidence]);
    }
  ),
  GRANULARITY_ADVERTISED,
  freshnessCase(
    "client-freshness-omits-failure-time",
    "Sampled client freshness entries omit last_failure_at.",
    CONDITION_RS_25,
    ({ samplesWithEntries, evidence }) => {
      if (samplesWithEntries.some(({ entry }) => entry && Object.hasOwn(entry, "last_failure_at"))) {
        return fail("Client freshness disclosed last_failure_at.", evidence);
      }
      return samplesWithEntries.length > 0 && samplesWithEntries.every(({ entry }) => entry)
        ? pass(evidence)
        : inconclusive("Requires readable client freshness entries to check for last_failure_at.", evidence);
    }
  ),
  freshnessCase(
    "client-freshness-granularity-is-at-least-an-hour",
    "The advertised client freshness granularity is an integer of at least 3600 seconds.",
    CONDITION_8_10_5,
    async (capture) => {
      const { metadata, evidence } = await capture.metadata();
      if (!(metadata && Object.hasOwn(metadata, "pdpp_freshness_granularity_seconds"))) {
        return notRun(
          reason.fixture("declared-client-freshness-granularity", "Requires a declared client freshness granularity."),
          evidence
        );
      }
      // The minimum is Core's own: judged on the declared integer, whatever magnitude a window could hold.
      const declared = metadata.pdpp_freshness_granularity_seconds;
      return typeof declared === "number" && Number.isInteger(declared) && declared >= 3600
        ? pass(evidence)
        : fail("Client freshness granularity must be an integer of at least 3600 seconds.", evidence);
    }
  ),
  freshnessIntervalCase(
    "client-freshness-aligns-with-declared-granularity",
    "Each sampled client freshness timestamp identifies a boundary at the declared granularity.",
    CONDITION_RS_25,
    "alignment"
  ),
  freshnessIntervalCase(
    "client-freshness-uses-closed-intervals",
    "An aligned client freshness timestamp is visible only after its interval ends.",
    CONDITION_8_10_6,
    "closure"
  ),
  {
    caseId: "RS-25/client-freshness-matches-frozen-instance-membership",
    requirementId: "RS-25",
    observation: { kind: "adapter-observed" },
    assertion: "Client freshness lists each instance from the frozen grant exactly once and omits the stream member.",
    async run(context) {
      const { adapter, streams } = context;
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "Requires a seeded stream and a frozen client grant."));
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
      if (!grant) {
        return notRun(
          reason.fixture(
            "frozen-issuer-instance-handles",
            "Requires instance handles from the issued grant for the sampled stream."
          )
        );
      }
      const { samples, complete, evidence } = await captureClientFreshness(context, stream.name, grant.accessToken);
      // Absence is decided from the observed reads, so it needs no instance handles from the grant.
      if (complete && samples.length === 0) {
        return freshnessAbsent(CONDITION_RS_25, evidence);
      }
      const instances = frozenInstanceIds(grant, stream.name);
      if (!instances) {
        return notRun(
          reason.fixture(
            "frozen-issuer-instance-handles",
            "Requires instance handles from the issued grant for the sampled stream."
          )
        );
      }
      if (samples.some(({ body }) => !matchesFreshnessMembership(body.freshness, instances))) {
        return fail(
          "A client freshness array did not list exactly the frozen grant's instance handles without stream.",
          evidence
        );
      }
      if (!complete) {
        return inconclusive("Requires successful reads of the sampled Core freshness surfaces.", evidence);
      }
      return pass(evidence);
    },
  },
];
