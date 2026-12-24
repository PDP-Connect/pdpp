// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Grant lifecycle negative oracles: revocation and expiry.
//
// These carry more weight than their case count suggests. GOVERNANCE.md Section
// 5 describes Verified Operator as the status for an implementation that
// "enforces the terms of each grant as recorded, refuses anything outside them,
// and revokes access when the user asks". The third clause is exactly what
// these cases test, and it is the one an implementation is most likely to get
// subtly wrong: revocation that updates a database row but not the token cache
// looks correct in every functional test and fails here.
//
// The revocation case is written as a before/after pair on the SAME token. A
// post-revocation 401 alone proves nothing — the token might have been invalid
// from the start, or the stream unreadable for an unrelated reason. Only the
// transition from a working read to a refused one isolates revocation as the
// cause. The resource server may lag revocation by up to the 60-second
// introspection-cache ceiling (the AS itself must not; a sibling case checks
// that), so the case polls until the ceiling rather than sleeping for a fixed
// interval and hoping.

import type { GrantRequest, TargetAdapter } from "../harness/adapter.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, requestCore } from "../harness/http.ts";
import { protocolValue, publishedCode } from "../harness/published-failure.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { shownValue } from "../harness/shown-value.ts";
import { reason } from "../report/verdict.ts";
import { SelfTestAdapter } from "../targets/self-test-adapter.ts";

/**
 * How long resource-server reads may keep serving a revoked grant before the
 * case fails.
 *
 * The AS must reflect revocation immediately in introspection, while reads
 * may continue until the RS cache expires, at most 60 seconds (Core: "No later
 * than 60 seconds after revocation, a request that uses the revoked grant
 * fails"). The clock starts when the revoke call returns, the earliest moment
 * the revocation is known to have happened, so a slow revoke call is never
 * counted against the server. There is no slack: the last read is sent at the
 * deadline, and a 200 answer to a request sent then is a violation.
 *
 * Targets that revoke immediately return on the first poll, so the ceiling
 * costs nothing on them. The object is mutable only so the proof test can
 * shorten the wait for the deliberately violating server.
 */
export const REVOCATION_TIMING = {
  ceilingMs: 60_000,
  pollIntervalMs: 250,
  slowPollAfterMs: 5000,
  slowPollIntervalMs: 1000,
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Statuses that say the server could not answer yet, not that it refused the token. */
const TRANSIENT_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

/** True for a status that is no decision about the token: a timeout, a throttle or a server fault. */
export const isTransientStatus = (status: number): boolean => TRANSIENT_STATUSES.has(status);

/** A records read decoded as a list; a stream that seeds records must show at least one. */
export function servedList(response: PdppResponse, seededRecords: number): boolean {
  const body = response.json;
  if (response.status !== 200 || typeof body !== "object" || body === null) {
    return false;
  }
  const { object, data } = body as { object?: unknown; data?: unknown };
  return (
    object === "list" &&
    Array.isArray(data) &&
    (seededRecords === 0 || data.length > 0) &&
    data.every((row) => typeof row === "object" && row !== null)
  );
}

/**
 * Polls a records read with `token` until the resource server refuses it
 * (`refused`: the first answer that is neither 200 nor transient, for the caller
 * to classify), still serves it in a read sent at the propagation deadline
 * (`stillServed`), or answers only with transient statuses at the deadline
 * (`undecided`). A 429 or 5xx during propagation is not the refusal, so polling
 * goes on. Every case that waits for the RS to reflect an AS-side revocation
 * uses this one clock, so none of them demands more immediacy than Section 8's
 * 60-second introspection-cache ceiling allows.
 */
export async function pollResourceServerRefusal(
  baseUrl: string,
  recordsPath: string,
  token: string,
  sharedDeadline?: number
): Promise<
  { readonly refused: PdppResponse } | { readonly stillServed: PdppResponse } | { readonly undecided: PdppResponse }
> {
  const startedAt = Date.now();
  const deadline = sharedDeadline ?? startedAt + REVOCATION_TIMING.ceilingMs;
  let decision:
    | { readonly refused: PdppResponse }
    | { readonly stillServed: PdppResponse }
    | { readonly undecided: PdppResponse }
    | undefined;
  while (!decision) {
    const sentAt = Date.now();
    // Polling is the point: the case measures how long revocation takes to
    // become visible, which requires sequential reads of a changing state.
    const after = await requestCore(baseUrl, recordsPath, { token });
    if (after.status !== 200 && !isTransientStatus(after.status)) {
      decision = { refused: after };
    } else if (sentAt >= deadline) {
      // This read was sent at the deadline: a 200 here is proof, a transient answer decides nothing.
      decision = after.status === 200 ? { stillServed: after } : { undecided: after };
    } else {
      await sleep(
        Math.min(
          sentAt - startedAt < REVOCATION_TIMING.slowPollAfterMs
            ? REVOCATION_TIMING.pollIntervalMs
            : REVOCATION_TIMING.slowPollIntervalMs,
          Math.max(0, deadline - Date.now())
        )
      );
    }
  }
  return decision;
}

const BEARER_INVALID_TOKEN = /(?:^|,\s*)Bearer\s+[^\r\n]*?\berror=(?:"invalid_token"|invalid_token)(?=\s|,|$)/iu;

function inactiveTokenViolation(response: PdppResponse, cause: "grant_expired" | "grant_revoked"): string | undefined {
  const error = errorBody(response);
  const challenge = response.headers.get("www-authenticate") ?? "";
  if (response.status !== 401 || !BEARER_INVALID_TOKEN.test(challenge)) {
    return `An inactive token must return HTTP 401 with Bearer error=invalid_token. It returned HTTP ${response.status}, error type ${protocolValue(error?.type)}, error code ${publishedCode(error?.code)}, and ${BEARER_INVALID_TOKEN.test(challenge) ? "a challenge carrying error=invalid_token" : "no challenge carrying error=invalid_token"}.`;
  }
  if (error?.type !== "authentication_error" || !["authentication_error", cause].includes(error.code ?? "")) {
    return `Expected authentication_error or ${cause} with type authentication_error, got ${error?.code ?? "no structured error"}.`;
  }
  return undefined;
}

function revokedGrantOutcome(verdict: CaseVerdict): CaseVerdict {
  return { ...verdict, byRecord: { "8.L2425a": verdict, "RS-19-revoked": verdict } };
}

type StagedGrant = NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["stageApproval"]>>>>;

/** The status the owner's grant list shows for a grant just issued under `request`, read in the same case. */
async function listedStatus(
  adapter: TargetAdapter,
  request: GrantRequest
): Promise<{ readonly status: unknown } | CaseVerdict> {
  const staged: StagedGrant | null = (await adapter.stageApproval?.(request)) ?? null;
  if (!staged?.storedGrant) {
    return notRun(
      reason.control("storedGrant", "The adapter cannot read the owner's grant list row for a grant it issued.")
    );
  }
  const issued = await staged.approve(staged.reviewRevision);
  if (!issued) {
    return notRun(reason.fixture("issued-grant", "The target did not issue the grant that the list read needs."));
  }
  const row = await decidingRun(() => staged.storedGrant?.(issued.grantId) ?? Promise.resolve(null));
  if (!row) {
    return inconclusive("The owner's grant list did not show the grant that was just issued.");
  }
  return { status: (row.rawGrant as { status?: unknown } | undefined)?.status };
}

/**
 * AS-10 measured on the owner's grant list, for a list that shows consumption: an ordinary grant reads active (the list
 * does not call everything consumed), and a single_use grant reads consumed once its first token has been issued.
 */
async function ownerListShowsConsumed(
  adapter: TargetAdapter,
  stream: { readonly name: string; readonly fields: string[] }
): Promise<CaseVerdict> {
  const control = await listedStatus(adapter, { streams: [stream] });
  if ("status" in control === false) {
    return control as CaseVerdict;
  }
  if (control.status !== "active") {
    return inconclusive(
      `The owner's grant list showed ${shownValue(control.status)}, not active, for an ordinary grant, so a consumed reading would not isolate consumption.`
    );
  }
  const single = await listedStatus(adapter, { streams: [stream], accessMode: "single_use" });
  if ("status" in single === false) {
    return single as CaseVerdict;
  }
  if (single.status === "consumed") {
    return pass();
  }
  // Core 1726: a single_use grant reads `active` until its read window ends, so a list that shows the read state says nothing of issuance.
  return single.status === "active"
    ? notRun(
        reason.fixture(
          "owner-list-that-shows-consumption",
          "The owner's grant list shows the read state, which stays active while the one read window is open (Core 1726), and does not say that the grant is consumed."
        )
      )
    : inconclusive(`The owner's grant list showed ${shownValue(single.status)} for the redeemed single_use grant.`);
}

export const GRANT_LIFECYCLE_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-19/revoked-grant-refused",
    requirementId: "RS-19",
    assertion:
      "A token that read successfully is refused by the resource server after its grant is revoked, no later than the 60-second propagation ceiling.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.fixture("issued-seeded-grant", "The target could not issue a grant for a seeded stream."));
      }

      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);

      // Before: establish that this exact token reads the stream. Without this
      // control a later 401 would not isolate revocation as its cause.
      const before = await requestCore(adapter.baseUrl, recordsPath, {
        token: grant.accessToken,
      });
      if (!servedList(before, stream.recordCount)) {
        return inconclusive(
          `The grant did not return a decoded record list before revocation (${before.status}), so revocation cannot be isolated.`
        );
      }

      await adapter.revokeGrant(grant.grantId);

      const polled = await pollResourceServerRefusal(adapter.baseUrl, recordsPath, grant.accessToken);
      if ("undecided" in polled) {
        return {
          ...inconclusive(
            `Every read until the ${REVOCATION_TIMING.ceilingMs}ms propagation deadline answered ${polled.undecided.status}, a timeout, throttle or server fault, so no refusal was observed.`
          ),
          evidence: [before.evidence, polled.undecided.evidence],
        };
      }
      if ("refused" in polled) {
        const after = polled.refused;
        const violation = inactiveTokenViolation(after, "grant_revoked");
        if (violation) {
          return revokedGrantOutcome(fail(violation, [before.evidence, after.evidence]));
        }
        const independent = await adapter.issueGrant({
          streams: [{ name: stream.name, fields: [...stream.fields] }],
        });
        if (!independent || independent.grantId === grant.grantId || independent.accessToken === grant.accessToken) {
          return notRun(
            reason.fixture(
              "independent-active-grant",
              "The adapter could not arrange an independently active grant for the same stream."
            )
          );
        }
        const active = await requestCore(adapter.baseUrl, recordsPath, { token: independent.accessToken });
        const evidence = [before.evidence, after.evidence, active.evidence];
        if (!servedList(active, stream.recordCount)) {
          return {
            ...inconclusive(
              "The independent active grant returned no decoded record list after revocation, so the denial is ambiguous."
            ),
            evidence,
          };
        }
        return revokedGrantOutcome(pass(evidence));
      }
      const last = polled.stillServed;

      return revokedGrantOutcome(
        fail(
          `Revoked grant still served records ${REVOCATION_TIMING.ceilingMs}ms after revocation. Section 8 (Revocation) bounds propagation to the resource server at 60 seconds; Section 8 caps positive introspection caching at min(token_exp, 60s).`,
          [before.evidence, last.evidence]
        )
      );
    },
  },

  {
    caseId: "RS-19/expired-grant-refused",
    requirementId: "RS-19",
    assertion: "A token bound to an expired grant is refused with 401 and Bearer error=invalid_token.",
    async run({ adapter, streams, path }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      if (!adapter.expiredGrantToken) {
        return notRun(
          reason.control(
            "expiredGrantToken",
            "The adapter cannot produce a token bound to an expired grant, so expiry enforcement is not demonstrable."
          )
        );
      }
      const active = await adapter.issueGrant({ streams: [{ name: stream.name, fields: [...stream.fields] }] });
      if (!active) {
        return notRun(
          reason.fixture(
            "active-expiry-control",
            "The target could not arrange an active control for the expired grant's stream."
          )
        );
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const control = await requestCore(adapter.baseUrl, recordsPath, { token: active.accessToken });
      if (!servedList(control, stream.recordCount)) {
        return inconclusive("The active control returned no decoded record list for the same stream.");
      }
      const token = await adapter.expiredGrantToken(stream.name);
      if (!token || token === active.accessToken) {
        return notRun(
          reason.fixture(
            "expired-grant-token",
            "The adapter did not arrange a separate expired-grant token covering the same stream."
          )
        );
      }
      const response = await requestCore(adapter.baseUrl, recordsPath, { token });
      const evidence = [control.evidence, response.evidence];
      if (isTransientStatus(response.status)) {
        const verdict = inconclusive("The expired-grant read did not give a deciding answer.", evidence);
        return { ...verdict, byRecord: { "8.L2424a": verdict, "RS-19-expired": verdict } };
      }
      const violation = inactiveTokenViolation(response, "grant_expired");
      const verdict = violation ? fail(violation, evidence) : pass(evidence);
      return { ...verdict, byRecord: { "8.L2424a": verdict, "RS-19-expired": verdict } };
    },
  },

  {
    caseId: "AS-10/single-use-grant-consumed",
    requirementId: "AS-10",
    appliesWhen: (adapter) => adapter.capabilities.singleUseGrants,
    assertion:
      "After issuing a single-use token, the AS refuses another issuance against the same grant outside its refresh family.",
    observation: { kind: "adapter-observed" },
    async run({ adapter, streams }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      if (!adapter.reissueAgainstConsumedGrant) {
        // Core 1483: the grant cannot issue again. Where the AS has no way to aim issuance at the consumed grant, the
        // owner's grant list is the surface that shows it. The reissue refusal is then a signed statement, not this case.
        return ownerListShowsConsumed(adapter, { name: stream.name, fields: [...stream.fields] });
      }
      const first = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
        accessMode: "single_use",
      });
      if (!first) {
        return notRun(
          reason.fixture(
            "single-use-grant",
            "The target could not arrange the first token issuance for a single-use grant."
          )
        );
      }

      const attempt = await adapter.reissueAgainstConsumedGrant(first.grantId);
      const evidence = attempt.evidence ? [attempt.evidence] : [];
      // Only the bundled diagnostic target can exercise this without an HTTP exchange. A live adapter's flag is not evidence.
      const localDiagnostic = adapter instanceof SelfTestAdapter && adapter.answersInProcess === true;
      if (attempt.kind === "inconclusive" || !(evidence.length || (localDiagnostic && attempt.inProcess))) {
        const detail = attempt.kind === "inconclusive" ? attempt.detail : "The issuance decision carried no evidence.";
        return { ...inconclusive(detail), evidence };
      }
      if (attempt.grantId !== first.grantId) {
        return {
          ...notRun(
            reason.fixture("same-consumed-grant", "The issuance decision did not concern the same consumed grant.")
          ),
          evidence,
        };
      }
      if (attempt.kind === "refused") {
        if (!attempt.evidence) {
          return pass(evidence);
        }
        const { status } = attempt.evidence.response;
        return status >= 400 && status < 500 && !isTransientStatus(status)
          ? pass(evidence)
          : {
              ...inconclusive(
                `The refusal evidence carried status ${status}, not a client-error decision about the consumed grant.`
              ),
              evidence,
            };
      }
      if (attempt.accessToken === first.accessToken) {
        return {
          ...inconclusive("The target returned the original token; a second issuance was not observed."),
          evidence,
        };
      }
      return fail("The AS issued another access token for the same consumed single-use grant.", evidence);
    },
  },
];
