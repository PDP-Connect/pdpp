// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { SignedBlobDeadline, SignedBlobExpiryFixture, TargetAdapter } from "../harness/adapter.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import { isNonDecision, requestBytes, requestCoreBytes, resolveResponseLink } from "../harness/http.ts";
import { judgeSignedLinkExpiry } from "../harness/resource-review-receipts.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { dataOf, grantOf, Observation, object, servedHandle } from "./resource-family-kit.ts";
import { discoverBlobInstance } from "./resource-server.ts";

function fixtureUrl(value: string | null, fixture: SignedBlobExpiryFixture): URL | undefined {
  const authority = URL.parse(fixture.authorityOrigin);
  const target = value ? URL.parse(value) : null;
  if (
    !authority ||
    authority.origin !== fixture.authorityOrigin ||
    authority.protocol !== "http:" ||
    authority.hostname !== "127.0.0.1" ||
    !authority.port ||
    target?.origin !== authority.origin ||
    target.pathname !== fixture.authorityPath ||
    target.username ||
    target.password ||
    target.hash ||
    !target.search
  ) {
    return;
  }
  return target;
}

async function readSignature(url: URL, expectedDigest: string) {
  // This storage hop is neither a Core operation nor a bearer-authenticated request.
  const response = await requestBytes(url.origin, url.href);
  const bytes = response.body;
  const matches = response.status === 200 && createHash("sha256").update(bytes).digest("hex") === expectedDigest;
  const evidence: Evidence = {
    request: { method: "GET", url: `${url.origin}${url.pathname}`, headers: {} },
    response: {
      status: response.status,
      headers: {},
      body: `<${bytes.length} bytes, expected digest ${matches ? "matched" : "unmatched"}>`,
    },
  };
  return {
    status: response.status,
    matches,
    evidence,
  };
}

/**
 * The ordinary blob read of a target that supplies no signed-expiry fixture: an authorized listing names the blob's
 * `fetch_url`, and that fetch is read. A 200 carrying the bytes and no `Location` shows the target delivers the blob
 * directly, so there is no redirect whose signed URL could expire (Core 2597). Any other answer, or a target with no
 * resources family, decides nothing here and leaves the case to its fixture.
 */
export async function directBlobDelivery(family: ResourcesFamily | undefined) {
  if (!family?.fixture) {
    return undefined;
  }
  const { streams, instances, records } = family.fixture.cast;
  const stream = family.fixture.streams.find(({ name }) => name === streams.primary);
  if (!stream) {
    return undefined;
  }
  const grant = await grantOf(family, [
    {
      name: stream.name,
      fields: [...new Set([...stream.requiredFields, "id", "blob_ref"])],
      instanceIds: [instances.first],
    },
  ]);
  const handle = servedHandle(grant, instances.first);
  const seen = new Observation("Ordinary authorized blob read", true);
  const list = await seen.get(family, `/streams/${encodeURIComponent(stream.name)}/records`, {
    token: grant.token,
    query: { limit: "100" },
  });
  const record = dataOf(list).find((row) => row.instance_id === handle && row.id === records.blobbed);
  const { fetch_url: fetchUrl } = object(object(record?.data).blob_ref);
  const url = list.status === 200 && typeof fetchUrl === "string" ? resolveResponseLink(list, fetchUrl) : undefined;
  if (!url) {
    return undefined;
  }
  const response = await seen.raw(family, url, { token: grant.token });
  return response.status === 200 && response.headers.get("location") === null ? { list, response, url } : undefined;
}

/** Real-time waiting. Core 2376 fixes the introspection bound at 60 s; the margin keeps each read clear of the deadline. */
export const SIGNED_BLOB_TIMING = { introspectionBoundMs: 60_000, marginMs: 2000, maxWaitMs: 600_000 };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function deadlineValue(
  timing: NonNullable<Awaited<ReturnType<SignedBlobExpiryFixture["timing"]>>>,
  kind: SignedBlobDeadline
) {
  if (
    ![timing.now, timing.introspectionSentAt].every(Number.isSafeInteger) ||
    timing.introspectionSentAt > timing.now
  ) {
    return;
  }
  const limits =
    timing.cacheExpiresAt === undefined
      ? { introspection: timing.introspectionSentAt + SIGNED_BLOB_TIMING.introspectionBoundMs, cache: undefined }
      : { cache: timing.cacheExpiresAt, introspection: undefined };
  const boundaries = { ...limits, token: timing.tokenExpiresAt, grant: timing.grantExpiresAt };
  const target = boundaries[kind];
  if (target === undefined || !Number.isSafeInteger(target) || target <= timing.now) {
    return;
  }
  const competitors = Object.entries(boundaries).filter(([name]) => name !== kind);
  return competitors.every(([, value]) => value === undefined || (Number.isSafeInteger(value) && value > target))
    ? target
    : undefined;
}

/** Admit only attributable storage evidence to the lifetime verdict. */
export function storageDeadlineVerdict(
  phase: "before" | "deadline",
  observation: { status: number; matches: boolean }
): "continue" | "served" | "refused" | "undecided" {
  if (phase === "before") {
    return observation.matches ? "continue" : "undecided";
  }
  if (isNonDecision(observation.status)) {
    return "undecided";
  }
  if (observation.matches) {
    return "served";
  }
  return [401, 403, 404, 410].includes(observation.status) ? "refused" : "undecided";
}

async function checkStorageLifetime(
  fixture: SignedBlobExpiryFixture,
  signed: URL,
  wait: {
    readonly deadline: number;
    readonly now: number;
    readonly redirectedAt: number;
    readonly kind: SignedBlobDeadline;
  },
  evidence: Evidence[]
) {
  const before = await readSignature(signed, fixture.sha256);
  evidence.push(before.evidence);
  if (storageDeadlineVerdict("before", before) !== "continue") {
    return inconclusive(
      `No pre-deadline storage response matched the fixture bytes (HTTP ${before.status}); the signature may expire early.`,
      evidence
    );
  }
  // Real waiting, no moved clock. The offset to the deadline is relative, so a deployment clock need not be wall time.
  const { marginMs, maxWaitMs, introspectionBoundMs } = SIGNED_BLOB_TIMING;
  let until = Date.now() + (wait.deadline - wait.now) + marginMs;
  if (wait.kind === "introspection") {
    // Core 2376: the RS sent the introspection request no later than the redirect it answered with.
    until = Math.max(until, wait.redirectedAt + introspectionBoundMs + marginMs);
  }
  if (until - Date.now() > maxWaitMs) {
    return notRun(
      reason.control(
        "signedBlobExpiryFixture.timing",
        `The ${wait.kind} deadline is more than ${maxWaitMs / 1000} s away; needs a settable shorter lifetime.`
      )
    );
  }
  await sleep(Math.max(0, until - Date.now()));
  const expired = await readSignature(signed, fixture.sha256);
  evidence.push(expired.evidence);
  const decision = storageDeadlineVerdict("deadline", expired);
  // Matching bytes disprove expiry even without the fresh control.
  if (decision === "served") {
    return fail("At the observed deadline the original signature still served the exact fixture bytes.", evidence);
  }
  if (decision !== "refused") {
    return inconclusive(
      `The deadline storage response neither served the fixture bytes nor gave a supported refusal (HTTP ${expired.status}).`,
      evidence
    );
  }
  const fresh = fixtureUrl(await arrange("mint a valid independent loopback control", fixture.controlUrl), fixture);
  if (!fresh || fresh.href === signed.href) {
    return notRun(
      reason.control(
        "signedBlobExpiryFixture.controlUrl",
        "The adapter did not supply a distinct control from the configured storage authority."
      )
    );
  }
  const control = await readSignature(fresh, fixture.sha256);
  evidence.push(control.evidence);
  if (isNonDecision(control.status)) {
    return inconclusive(`The independent storage control returned ${control.status} without a decision.`, evidence);
  }
  if (!control.matches) {
    return notRun(
      reason.fixture(
        "working-independent-storage-byte-control",
        "The independent signed storage control did not serve fixture bytes at the deadline."
      )
    );
  }
  return pass(evidence);
}

/**
 * A target with no signed-link fixture can still show the redirect duty absent through its ordinary blob route: the
 * seeded blob, read with an issued grant, answers 200 with the bytes and no redirect (Core 2597 binds a redirect's
 * signed URL only). Any other answer leaves the case undecided.
 */
async function directBlobAnswer(
  adapter: TargetAdapter,
  path: (suffix: string) => string,
  record: string
): Promise<CaseVerdict | undefined> {
  const fixture = await adapter.blobFixture?.();
  if (!fixture) {
    return;
  }
  const grant = await adapter.issueGrant(fixture.grantRequest);
  if (!grant) {
    return;
  }
  const instanceId = await discoverBlobInstance(adapter, path, fixture, grant.accessToken);
  if (typeof instanceId !== "string") {
    return;
  }
  const response = await requestCoreBytes(adapter.baseUrl, path(`/blobs/${encodeURIComponent(fixture.blobId)}`), {
    token: grant.accessToken,
    query: { instance_id: instanceId },
  });
  if (response.status !== 200 || response.headers.get("location") !== null) {
    return;
  }
  const { location: _location, ...safeHeaders } = response.evidence.response.headers;
  const evidence = [{ ...response.evidence, response: { ...response.evidence.response, headers: safeHeaders } }];
  const verdict = notApplicable(
    "Core 2597: the authorized blob read answered HTTP 200 with the bytes and no redirect, so there is no signed URL to expire.",
    {
      condition: { coreLine: 2597, condition: "a redirect's signed URL" },
      evidence: [
        {
          source: `/blobs/${fixture.blobId}`,
          observation: "An authorized blob GET answered 200 with the blob bytes and no Location header.",
        },
      ],
    },
    evidence
  );
  return { ...verdict, byRecord: { [record]: verdict } };
}

const DEADLINES = ["cache", "introspection", "token", "grant"] as const;
type Deadline = (typeof DEADLINES)[number];

/** The records each deadline judges: the RS-18 statement of the Core 2597 duty and the Core 2376 sentence that states
 * the same deadline (the matrix links the 2376 clause to the same case). */
const DEADLINE_RECORDS: Readonly<Record<Deadline, readonly [string, string]>> = {
  cache: ["RS-18c", "8.15-7"],
  introspection: ["RS-18c", "8.15-8"],
  token: ["RS-18d", "8.15-9"],
  grant: ["RS-18d", "8.15-9"],
};

/**
 * One verdict per record the deadline judges. A pass, fail or stop is the same observation of the same deadline for
 * both records. A Not applicable the case observed (the authorized read answered 200 with the bytes and no redirect)
 * is filed under each record's own Core condition, with the observation first: no redirect means no signed URL, so
 * neither the 2597 statement nor the 2376 sentence has a URL to bound. A record without a Core condition gets an error.
 */
function perDeadlineRecord(kind: Deadline, verdict: CaseVerdict): CaseVerdict {
  const { byRecord: _own, observation: _provenance, ...aggregate } = verdict;
  const byRecord = Object.fromEntries(
    DEADLINE_RECORDS[kind].map((id): [string, CaseVerdict] => {
      if (aggregate.outcome !== "not-applicable") {
        return [id, aggregate];
      }
      const { trigger } = requirementRecord(id);
      const observed = aggregate.applicability.condition;
      const seen = aggregate.applicability.evidence ?? [];
      if (trigger.kind === "unconditional" || !observed || seen.length === 0) {
        return [
          id,
          {
            outcome: "error",
            reason: reason.suiteError(`A Core condition on ${id}, and observed evidence that it is absent`),
          },
        ];
      }
      const condition = { coreLine: trigger.coreLine, condition: trigger.condition };
      const same = observed.coreLine === condition.coreLine && observed.condition === condition.condition;
      return [
        id,
        same
          ? aggregate
          : {
              ...aggregate,
              applicability: {
                ...aggregate.applicability,
                condition,
                evidence: [
                  ...seen,
                  {
                    source: "PDPP Core spec-core.md:2372-2376, 2597",
                    observation: `The ${id} expiry binds the signed URL a redirect (HTTP 302) hands out; the observed read handed out none.`,
                  },
                ],
              },
            },
      ];
    })
  );
  return { ...verdict, byRecord };
}

export const SIGNED_BLOB_EXPIRY_CASES: readonly ConformanceCase[] = DEADLINES.map((kind) => ({
  caseId: `RS-18/loopback-signed-url-expires-by-${kind}-deadline`,
  requirementId: "RS-18",
  observation: { kind: "adapter-observed" },
  assertion: `An independently reachable fixture signed URL expires by the binding ${kind} deadline.`,
  appliesWhen: (adapter) => adapter.capabilities.blobs === true,
  async run(context) {
    return perDeadlineRecord(kind, await deadlineVerdict(kind, context));
  },
}));

async function deadlineVerdict(
  kind: Deadline,
  { adapter, path }: Parameters<ConformanceCase["run"]>[0]
): Promise<CaseVerdict> {
  const record = kind === "cache" || kind === "introspection" ? "RS-18c" : "RS-18d";
  const receipts = adapter.families?.resources?.reviewReceipts?.signedLinkExpiry;
  if (receipts) {
    const observation = judgeSignedLinkExpiry(kind, receipts[kind]);
    const verdict: CaseVerdict =
      observation.outcome === "not-run"
        ? notRun(observation.reason)
        : { outcome: observation.outcome, detail: observation.evidence[0].observation };
    return {
      ...verdict,
      observation: {
        kind: "adapter-observed",
        provenanceNote: "Receipt already captured independently; this case did not access a link.",
      },
      byRecord: { [record]: verdict },
    };
  }
  const fixture = await adapter.signedBlobExpiryFixture?.(kind);
  if (!fixture) {
    const answered = await directBlobAnswer(adapter, path, record);
    if (answered) {
      return answered;
    }
    const direct = await directBlobDelivery(adapter.families?.resources);
    if (direct) {
      const verdict = notApplicable(
        "Core 2597: the authorized blob read answered HTTP 200 with the bytes and no redirect, so there is no signed URL to expire.",
        {
          condition: { coreLine: 2597, condition: "a redirect's signed URL" },
          evidence: [
            {
              source: "authorized record listing and its blob_ref fetch_url",
              observation:
                "The blob's own fetch_url, read with the grant's bearer, answered 200 with the blob bytes and no Location header.",
            },
          ],
        },
        [direct.list.evidence, direct.response.evidence]
      );
      return { ...verdict, byRecord: { [record]: verdict } };
    }
    return notRun(
      reason.input(
        "capability:signed-blob-redirect",
        "Requires signedBlobExpiryFixture with a controlled clock and an independently configured loopback storage authority."
      )
    );
  }
  const response = await requestCoreBytes(adapter.baseUrl, path(`/blobs/${encodeURIComponent(fixture.blobId)}`), {
    token: fixture.grant.accessToken,
    query: { instance_id: fixture.instanceId },
  });
  const { location: _location, ...safeHeaders } = response.evidence.response.headers;
  const evidence = [{ ...response.evidence, response: { ...response.evidence.response, headers: safeHeaders } }];
  if (response.status === 200) {
    // Core 2597 gives a redirect's signed URL an expiry; a 200 with the bytes is direct delivery, so there is no redirect to bound.
    return notApplicable(
      "Core 2597: the authorized blob read answered HTTP 200 with the bytes and no redirect, so there is no signed URL to expire.",
      {
        condition: {
          coreLine: 2597,
          condition: "a redirect's signed URL",
        },
        evidence: [
          {
            source: `/blobs/${fixture.blobId}`,
            observation: "An authorized blob GET answered 200 with the blob bytes and no Location header.",
          },
        ],
      },
      evidence
    );
  }
  if (response.status !== 302 && isNonDecision(response.status)) {
    return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
  }
  if (response.status !== 302) {
    return fail(`Expected a redirect for the authorized fixture blob, received HTTP ${response.status}.`, evidence);
  }
  const redirectedAt = Date.now();
  const signed = fixtureUrl(response.headers.get("location"), fixture);
  if (!signed) {
    return notRun(
      reason.fixture(
        "redirect-to-configured-storage-authority",
        "The redirect did not point to the exact adapter-owned loopback authority and storage path."
      )
    );
  }
  const timing = await arrange("read the original deadline observations", fixture.timing);
  const deadline = timing ? deadlineValue(timing, kind) : undefined;
  if (deadline === undefined) {
    return notRun(
      reason.control(
        "signedBlobExpiryFixture.timing",
        "The fixture did not independently establish the selected deadline as the earliest bound."
      )
    );
  }
  const verdict = await checkStorageLifetime(
    fixture,
    signed,
    { deadline, now: timing?.now ?? 0, redirectedAt, kind },
    evidence
  );
  return { ...verdict, byRecord: { [record]: verdict } };
}
