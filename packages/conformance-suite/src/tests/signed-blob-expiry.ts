// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { performControl } from "../controls/perform.ts";
import type { ControlObservationsV1 } from "../controls/v1.ts";
import type { SignedBlobDeadline, SignedBlobExpiryFixture, TargetAdapter } from "../harness/adapter.ts";
import { isNonDecision, requestBytes, requestCoreBytes } from "../harness/http.ts";
import { judgeSignedLinkExpiry } from "../harness/resource-review-receipts.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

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
      ? { introspection: timing.introspectionSentAt + 60_000, cache: undefined }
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

/**
 * The fixture's own clock, performed as the clock control. It reports the instant it was set to, or nothing when the
 * fixture refused the advance. The caller reads the clock back independently, so this step only acts.
 */
async function advanceFixtureClock(
  fixture: SignedBlobExpiryFixture,
  untilMs: number | undefined
): Promise<ControlObservationsV1["clock"]> {
  if (untilMs === undefined) {
    return {};
  }
  const moved = await arrange("advance the adapter-owned clock to the deadline", () => fixture.advanceClock(untilMs));
  return moved ? { effectiveTime: String(untilMs) } : {};
}

async function checkStorageLifetime(
  adapter: TargetAdapter,
  fixture: SignedBlobExpiryFixture,
  signed: URL,
  deadline: number,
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
  const advanced = await performControl(
    "clock",
    { action: "advance", untilMs: deadline },
    {
      adapter,
      bindings: { clock: { kind: "binding", run: (request) => advanceFixtureClock(fixture, request.untilMs) } },
    }
  );
  if (advanced.outcome !== "observed" || advanced.observation.effectiveTime === undefined) {
    return notRun(
      reason.control("signedBlobExpiryFixture.advanceClock", "The fixture clock did not reach the selected deadline.")
    );
  }
  const atDeadline = await arrange("read back the adapter-owned clock", fixture.timing);
  if (atDeadline?.now !== deadline) {
    return notRun(
      reason.control(
        "signedBlobExpiryFixture.timing",
        "The independent clock readback did not match the selected deadline."
      )
    );
  }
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

const DEADLINES = ["cache", "introspection", "token", "grant"] as const;

export const SIGNED_BLOB_EXPIRY_CASES: readonly ConformanceCase[] = DEADLINES.map((kind) => ({
  caseId: `RS-18/loopback-signed-url-expires-by-${kind}-deadline`,
  requirementId: "RS-18",
  observation: { kind: "adapter-observed" },
  assertion: `An independently reachable fixture signed URL expires by the binding ${kind} deadline.`,
  appliesWhen: (adapter) => adapter.capabilities.blobs === true,
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the receipt branch and the live-link branch return the same verdict shape in order.
  async run({ adapter, path }) {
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
    const verdict = await checkStorageLifetime(adapter, fixture, signed, deadline, evidence);
    return { ...verdict, byRecord: { [record]: verdict } };
  },
}));
