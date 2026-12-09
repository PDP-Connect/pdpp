// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { request, resolveResponseLink } from "../harness/http.ts";
import type { OwnerLifecycleFixture } from "../harness/owner-lifecycle.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import {
  answer,
  available,
  body,
  decodedAnswer,
  instruction,
  lifecycle,
  list,
  matchesClock,
  MINUTE,
  needOwnerEvidence,
  observed,
  sameInstruction,
  status,
} from "./owner-lifecycle-kit.ts";

function packageCase(partial: boolean): FamilyCase<"tokens"> {
  const records = requirementRecords(partial ? ["P1a-2", "P1a-3"] : ["P1a-1"]);
  return {
    caseId: partial
      ? "P1a-2/package-delete-retry-preserves-recorded-child"
      : "P1a-1/package-delete-includes-ended-child",
    family: "tokens",
    requirements: records,
    verdict: "per-record",
    async run(family) {
      const open = family.openPackageLifecycle ?? family.openOwnerLifecycle;
      const fixture = await open?.();
      try {
        const metadataUrl = fixture?.metadataUrl ?? family.metadataUrl;
        const discovery = await request(metadataUrl, metadataUrl);
        const advertised = body(discovery).pdpp_package_disconnect_endpoint;
        const condition = records[0].trigger;
        if (
          condition.kind !== "unconditional" &&
          discovery.status === 200 &&
          discovery.json &&
          typeof discovery.json === "object" &&
          !Array.isArray(discovery.json) &&
          advertised === undefined &&
          !fixture?.issuePackage
        ) {
          return sameResult({
            outcome: "not-applicable",
            condition,
            evidence: [
              {
                source: "Authorization server metadata",
                observation: "The metadata omits the extended access profile's package disconnect endpoint.",
              },
            ],
          });
        }
        if (!fixture?.issuePackage) {
          return sameResult({
            outcome: "not-run",
            reason: reason.fixture(
              "issued-package",
              "An issued package fixture for the advertised extended access profile."
            ),
          });
        }
        const endpoint = needOwnerEvidence(
          discovery.status === 200 && typeof advertised === "string" && resolveResponseLink(discovery, advertised),
          reason.fixture(
            "discovered-package-disconnect-endpoint",
            "The package disconnect endpoint defined by extended access profile §5.6"
          )
        );
        return { byRecord: await probePackage(fixture, endpoint, partial) };
      } finally {
        await fixture?.close();
      }
    },
  };

  function sameResult(outcome: AssertionOutcome) {
    return { byRecord: Object.fromEntries(records.map(({ id }) => [id, outcome])) };
  }
}

async function probePackage(fixture: OwnerLifecycleFixture, endpoint: string, partial: boolean) {
  const query = await lifecycle(fixture);
  const bundle = needOwnerEvidence(
    await fixture.issuePackage?.(),
    reason.fixture("issued-two-child-package", "A genuine issued package with two children under one credential")
  );
  const [a, b] = bundle.children;
  const disconnect = async () => {
    const auth = await b.lifecycleAuthentication?.(endpoint, bundle.accessToken);
    return request(fixture.metadataUrl, endpoint, {
      method: "POST",
      redirect: "manual",
      headers: { ...auth?.headers, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        ...auth?.fields,
        token: bundle.accessToken,
        token_type_hint: "access_token",
        pdpp_disposition: "delete",
      }).toString(),
    });
  };
  const shared = (child: typeof a) => query(child, {}, bundle.accessToken);
  await fixture.advanceTo(fixture.now() + MINUTE);
  needOwnerEvidence(
    (await fixture.ownerEnd([a.grantId], { [a.grantId]: "keep" })).acknowledged,
    reason.fixture(
      "package-child-with-recorded-keep",
      "An already-ended package child with an acknowledged keep disposition"
    )
  );
  const before = await shared(a);
  const live = await shared(b);
  needOwnerEvidence(
    status(before, a.grantId, "revoked", "permitted") && status(live, b.grantId, "active", "permitted"),
    reason.fixture(
      "shared-package-credential-with-distinct-child-states",
      "Lifecycle answers under a shared credential for one ended and one still-active package child"
    )
  );
  if (partial) {
    const failChild = fixture.failNextChildWrite;
    if (!failChild) {
      const gap = {
        outcome: "not-run",
        reason: reason.control(
          "tokens.openOwnerLifecycle.failNextChildWrite",
          "Adapter test control for isolating one package child's instruction persistence failure."
        ),
      } as const;
      return { "P1a-2": gap, "P1a-3": gap };
    }
    await failChild(a.grantId);
  }

  await fixture.advanceTo(fixture.now() + MINUTE);
  const firstAt = fixture.now();
  const first = await disconnect();
  const firstEnd = fixture.now();
  const pending = await shared(a);
  const recorded = await shared(b);
  const keepsEnding = (reply: typeof before) => {
    const starting = answer(before, a.grantId);
    const current = answer(reply, a.grantId);
    // Core 1731: the ending is an instant; compare instants, not their text.
    return (
      typeof starting.ended_at === "string" &&
      typeof current.ended_at === "string" &&
      Date.parse(starting.ended_at) === Date.parse(current.ended_at) &&
      starting.read_state === current.read_state
    );
  };
  // Core 1746: acceptance and effectiveness are when the AS durably records the request,
  // which falls between the request's start and end on the fixture clock.
  const recordedWithin = (entry: Readonly<Record<string, unknown>>, from: number, to: number) => {
    const bounded = (value: unknown) =>
      typeof value === "string" &&
      Number.isFinite(Date.parse(value)) &&
      Date.parse(value) >= from - (fixture.ownerHistory?.captures?.clockUncertaintyMs ?? 0) &&
      Date.parse(value) <= to + (fixture.ownerHistory?.captures?.clockUncertaintyMs ?? 0);
    const effective = typeof entry.effective_at === "string" ? Date.parse(entry.effective_at) : Number.NaN;
    return (
      typeof entry.instruction_id === "string" &&
      entry.instruction_id.length > 0 &&
      bounded(entry.accepted_at) &&
      bounded(entry.effective_at) &&
      Date.parse(entry.accepted_at as string) === effective &&
      matchesClock(fixture, entry.stop_use_by, effective + 48 * 60 * MINUTE)
    );
  };
  const erased = (reply: typeof before, grant: typeof a, from: number, to: number) =>
    status(reply, grant.grantId, "revoked", "erase") && recordedWithin(instruction(reply, grant.grantId), from, to);
  // The disconnect request follows RFC 7009 Section 2, whose success response is HTTP 200.
  const ok = (reply: typeof before) => reply.status === 200;
  if (!partial) {
    return {
      "P1a-1": observed(
        ok(first) &&
          erased(pending, a, firstAt, firstEnd) &&
          erased(recorded, b, firstAt, firstEnd) &&
          keepsEnding(pending),
        "Package delete covers both children and preserves the earlier ending",
        [before, first, pending, recorded],
        available(first) && decodedAnswer(pending) && decodedAnswer(recorded)
      ),
    };
  }

  await fixture.advanceTo(fixture.now() + MINUTE);
  const retryAt = fixture.now();
  const retry = await disconnect();
  const retryEnd = fixture.now();
  const afterA = await shared(a);
  const afterB = await shared(b);
  const entries = list(body(first).grants);
  const perChild =
    entries.length === 2 &&
    entries.some((entry) => entry.grant_id === a.grantId && entry.status === "pending") &&
    entries.some((entry) => entry.grant_id === b.grantId && entry.status === "recorded");
  return {
    "P1a-2": observed(
      first.status === 503 &&
        perChild &&
        body(first).complete !== true &&
        status(pending, a.grantId, "revoked", "permitted") &&
        erased(recorded, b, firstAt, firstEnd),
      "A partially applied package delete reports only the failed child pending",
      [first, pending, recorded],
      (available(first) || first.status === 503) && decodedAnswer(pending) && decodedAnswer(recorded)
    ),
    "P1a-3": observed(
      ok(retry) &&
        erased(afterA, a, retryAt, retryEnd) &&
        erased(afterB, b, firstAt, firstEnd) &&
        erased(recorded, b, firstAt, firstEnd) &&
        keepsEnding(afterA) &&
        sameInstruction(instruction(recorded, b.grantId), instruction(afterB, b.grantId)),
      "Retry records the pending child while preserving the previously recorded instruction and its clocks",
      [recorded, retry, afterA, afterB],
      available(retry) && decodedAnswer(recorded) && decodedAnswer(afterA) && decodedAnswer(afterB)
    ),
  };
}

export const OWNER_PACKAGE_CASES = [packageCase(false), packageCase(true)];
