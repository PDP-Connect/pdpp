// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { SignedBlobDeadline, SignedBlobExpiryFixture, TargetAdapter } from "../harness/adapter.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import { isNonDecision, requestBytes, requestCoreBytes, resolveResponseLink } from "../harness/http.ts";
import { judgeSignedLinkExpiry, judgeSignedLinkTiming } from "../harness/resource-review-receipts.ts";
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
  if (response.status !== 200 || response.headers.get("location") !== null) {
    return undefined;
  }
  // The family's own fixture states the blob's bytes independently of the target, so a reply that matches them shows
  // the direct delivery was the stored blob (the same standard directBlobAnswer applies with a fixture digest).
  const known = family.fixture.blobs.find(
    ({ recordId, instanceId }) => recordId === records.blobbed && instanceId === instances.first
  )?.bytes;
  const bytesVerified = known !== undefined && Buffer.from(response.body).equals(Buffer.from(known));
  return { list, response, url, bytesVerified };
}

/** Real-time waiting. Core 2376 fixes the introspection bound at 60 s; the margin keeps each read clear of the deadline. */
export const SIGNED_BLOB_TIMING = { introspectionBoundMs: 60_000, marginMs: 2000, maxWaitMs: 600_000 };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function signedBlobDeadline(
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
async function directBlobAnswer(adapter: TargetAdapter, path: (suffix: string) => string) {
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
  const bytesVerified =
    fixture.digest !== undefined &&
    response.body.length === fixture.digest.length &&
    createHash("sha256").update(response.body).digest("hex") === fixture.digest.sha256;
  return { verdict, bytesVerified };
}

const DEADLINES = ["cache", "introspection", "token", "grant"] as const;

const exactDeadlineRecord = {
  cache: "8.15-7",
  introspection: "8.15-8",
  token: "8.15-9",
  grant: "8.15-9",
} as const satisfies Record<SignedBlobDeadline, string>;

function deadlineFinding(kind: SignedBlobDeadline, legacy: CaseVerdict, exact: CaseVerdict): CaseVerdict {
  const summary = kind === "cache" || kind === "introspection" ? "RS-18c" : "RS-18d";
  return { ...legacy, byRecord: { ...legacy.byRecord, [summary]: legacy, [exactDeadlineRecord[kind]]: exact } };
}

function directDeadline(kind: SignedBlobDeadline, verdict: CaseVerdict, bytesVerified: boolean): CaseVerdict {
  if (verdict.outcome !== "not-applicable" || !bytesVerified) {
    return deadlineFinding(
      kind,
      verdict,
      notRun(
        reason.input(
          "direct-delivery-bytes",
          "Independently known bytes and a captured authorized direct response with no redirect."
        )
      )
    );
  }
  const trigger = requirementRecord(exactDeadlineRecord[kind]).trigger;
  if (trigger.kind === "unconditional") {
    return deadlineFinding(
      kind,
      verdict,
      notRun(reason.fixture("deadline-condition", "The exact signed-link Core condition."))
    );
  }
  return deadlineFinding(kind, verdict, {
    ...verdict,
    applicability: {
      ...verdict.applicability,
      condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    },
  });
}

export const SIGNED_BLOB_EXPIRY_CASES: readonly ConformanceCase[] = DEADLINES.map((kind) => ({
  caseId: `RS-18/loopback-signed-url-expires-by-${kind}-deadline`,
  requirementId: "RS-18",
  observation: { kind: "adapter-observed" },
  assertion: `An independently reachable fixture signed URL expires by the binding ${kind} deadline.`,
  appliesWhen: (adapter) => adapter.capabilities.blobs === true,
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the receipt branch and the live-link branch return the same verdict shape in order.
  async run({ adapter, path }) {
    const receipts = adapter.families?.resources?.reviewReceipts?.signedLinkExpiry;
    if (receipts) {
      const receipt = receipts[kind];
      const scalar = receipt?.timing ? judgeSignedLinkTiming(kind, receipt.timing) : undefined;
      const observedLifetime = judgeSignedLinkExpiry(kind, receipt);
      // Passing scalar evidence does not replace the three independent storage observations.
      const observation =
        scalar?.outcome === "fail" || (kind === "introspection" && scalar?.outcome === "not-run")
          ? scalar
          : observedLifetime;
      const scalarNote = scalar && scalar.outcome !== "not-run" ? scalar.evidence[0].observation : "";
      const verdict: CaseVerdict =
        observation.outcome === "not-run"
          ? notRun(observation.reason)
          : { outcome: observation.outcome, detail: [observation.evidence[0].observation, scalarNote].filter(Boolean).join(" ") };
      // The current passive receipt does not identify the declared authority or bind the timing
      // sample to the three stored delivery observations. It can still be reported as a legacy sample.
      return deadlineFinding(
        kind,
        {
          ...verdict,
          observation: {
            kind: "adapter-observed",
            provenanceNote: "Receipt already captured independently; this case did not access a link.",
          },
        },
        notRun(
          reason.control(
            "reviewReceipts.signedLinkExpiry",
            "An independently saved deadline receipt binding the declared authority, the same redirect and delivery controls, and the cache or original uncached send and token/grant bounds."
          )
        )
      );
    }
    const fixture = await adapter.signedBlobExpiryFixture?.(kind);
    if (!fixture) {
      const answered = await directBlobAnswer(adapter, path);
      if (answered) {
        return directDeadline(kind, answered.verdict, answered.bytesVerified);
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
                observation: "The blob's own fetch_url, read with the grant's bearer, answered 200 with the blob bytes and no Location header.",
              },
            ],
          },
          [direct.list.evidence, direct.response.evidence]
        );
        return directDeadline(kind, verdict, direct.bytesVerified);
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
    if (response.status === 200 && response.headers.get("location") === null) {
      // Core 2597 gives a redirect's signed URL an expiry; a 200 with the bytes is direct delivery, so there is no redirect to bound.
      const verdict = notApplicable(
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
      return directDeadline(kind, verdict, createHash("sha256").update(response.body).digest("hex") === fixture.sha256);
    }
    if (response.status !== 302 && isNonDecision(response.status)) {
      return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
    }
    if (response.status !== 302) {
      const verdict = fail(
        `Expected a redirect for the authorized fixture blob, received HTTP ${response.status}.`,
        evidence
      );
      return deadlineFinding(
        kind,
        verdict,
        notRun(
          reason.fixture("authorized-signed-redirect", "An authorized blob redirect to the declared storage authority.")
        )
      );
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
    const deadline = timing ? signedBlobDeadline(timing, kind) : undefined;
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
    return deadlineFinding(kind, verdict, verdict);
  },
}));
