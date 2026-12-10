// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { SignedBlobDeadline, SignedBlobExpiryFixture } from "../harness/adapter.ts";
import { isNonDecision, requestBytes, requestCoreBytes } from "../harness/http.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { MARGIN_MS, missingLifetime, sleepUntil, usableLifetime } from "./real-lifetime.ts";

/** Core 2376: with no cached result the signed URL ends within this long of the RS's introspection request. */
const CORE_INTROSPECTION_CEILING_SECONDS = 60;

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
 * How long, after the blob request, the original URL may still serve. The token bound is the access-token lifetime the
 * deployment was started with (the token was issued before the request). The cache and introspection bounds are the
 * positive-cache lifetime when the deployment declares one, and otherwise the 60 second Core ceiling. A grant bound
 * needs a grant that ends within seconds, which this fixture does not supply.
 */
function lifetimeSeconds(kind: SignedBlobDeadline, fixture: SignedBlobExpiryFixture) {
  if (kind === "token") {
    return usableLifetime(fixture.lifetimes?.accessTokenSeconds)
      ? { seconds: fixture.lifetimes.accessTokenSeconds }
      : { missing: missingLifetime("accessTokenSeconds", "the signed URL may not outlive the access token") };
  }
  if (kind === "grant") {
    return {
      missing: notRun(
        reason.input(
          "grantEndingSoon",
          "needs a grant whose own expiry falls within seconds; the fixture supplies only an access-token lifetime"
        )
      ),
    };
  }
  const declared = fixture.lifetimes?.positiveCacheSeconds;
  if (declared !== undefined && !usableLifetime(declared)) {
    return { missing: missingLifetime("positiveCacheSeconds", "declared outside 4 to 600 seconds") };
  }
  return { seconds: Math.min(declared ?? CORE_INTROSPECTION_CEILING_SECONDS, CORE_INTROSPECTION_CEILING_SECONDS) };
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
  deadlineMs: number,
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
  // Real time: the deadline is read from the suite's own clock, and the product has no way to be early or late by it.
  await sleepUntil(deadlineMs + MARGIN_MS);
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
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one ordered request, redirect and storage sequence.
  async run({ adapter, path }) {
    const record = kind === "cache" || kind === "introspection" ? "RS-18c" : "RS-18d";
    const fixture = await adapter.signedBlobExpiryFixture?.(kind);
    if (!fixture) {
      return notRun(
        reason.input(
          "capability:signed-blob-redirect",
          "Requires signedBlobExpiryFixture with an independently configured loopback storage authority and the short lifetimes the deployment was started with."
        )
      );
    }
    const lifetime = lifetimeSeconds(kind, fixture);
    if (lifetime.missing) {
      return { ...lifetime.missing, byRecord: { [record]: lifetime.missing } };
    }
    const requestedAt = Date.now();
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
    const verdict = await checkStorageLifetime(fixture, signed, requestedAt + lifetime.seconds * 1000, evidence);
    return { ...verdict, byRecord: { [record]: verdict } };
  },
}));
