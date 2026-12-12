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
  immediateClocks,
  instruction,
  lifecycle,
  list,
  needOwnerEvidence,
  observed,
  pauseReal,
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
            // The metadata reply itself, so the absence rests on the product's recorded answer.
            exchanges: [discovery.evidence],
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
    const sentAt = fixture.now();
    const reply = await request(fixture.metadataUrl, endpoint, {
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
    return { reply, window: { sentAt, receivedAt: fixture.now() } };
  };
  const shared = (child: typeof a) => query(child, {}, bundle.accessToken);
  await pauseReal(fixture);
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

  await pauseReal(fixture);
  const { reply: first, window: firstWindow } = await disconnect();
  const pending = await shared(a);
  const recorded = await shared(b);
  const keepsEnding = (reply: typeof before) => {
    const starting = answer(before, a.grantId);
    const current = answer(reply, a.grantId);
    return (
      typeof starting.ended_at === "string" &&
      starting.ended_at === current.ended_at &&
      starting.read_state === current.read_state
    );
  };
  const erased = (reply: typeof before, grant: typeof a, window: Parameters<typeof immediateClocks>[2]) =>
    status(reply, grant.grantId, "revoked", "erase") &&
    immediateClocks(fixture, instruction(reply, grant.grantId), window);
  if (!partial) {
    return {
      "P1a-1": observed(
        first.status === 200 &&
          erased(pending, a, firstWindow) &&
          erased(recorded, b, firstWindow) &&
          keepsEnding(pending),
        "Package delete covers both children and preserves the earlier ending",
        [before, first, pending, recorded],
        available(first) && decodedAnswer(pending) && decodedAnswer(recorded)
      ),
    };
  }

  await pauseReal(fixture);
  const { reply: retry, window: retryWindow } = await disconnect();
  const afterA = await shared(a);
  const afterB = await shared(b);
  const firstBody = body(first);
  const entries = list(firstBody.grants);
  const perChild =
    entries.length === 2 &&
    entries.some((entry) => entry.grant_id === a.grantId && entry.status === "pending") &&
    entries.some((entry) => entry.grant_id === b.grantId && entry.status === "recorded");
  const hasChildAnswer = (reply: typeof before, child: typeof a) => {
    const children = list(body(reply).grants).filter(({ grant_id }) => grant_id === child.grantId);
    return (
      reply.status === 200 &&
      children.length === 1 &&
      typeof children[0]?.read_state === "string" &&
      typeof children[0]?.held_data === "string"
    );
  };
  const firstReported = Array.isArray(firstBody.grants) || typeof firstBody.complete === "boolean";
  const firstChildrenObserved = hasChildAnswer(pending, a) && hasChildAnswer(recorded, b);
  // Core 2667: the AS "does not report the action complete" while a child is pending. A 2xx reply to the package delete reports
  // it complete, so with both children's lifecycle answers in hand it needs no further body to be judged.
  const reportedComplete = first.status >= 200 && first.status < 300;
  const firstObserved = (firstReported || reportedComplete) && firstChildrenObserved;
  const retryObserved =
    retry.status >= 200 &&
    retry.status < 300 &&
    firstChildrenObserved &&
    status(pending, a.grantId, "revoked", "permitted") &&
    hasChildAnswer(afterA, a) &&
    hasChildAnswer(afterB, b);
  return {
    "P1a-2": firstObserved
      ? observed(
          first.status === 503 &&
            perChild &&
            firstBody.complete !== true &&
            status(pending, a.grantId, "revoked", "permitted") &&
            erased(recorded, b, firstWindow),
          "A partially applied package delete reports only the failed child pending",
          [first, pending, recorded],
          firstObserved
        )
      : {
          outcome: "not-run" as const,
          reason: reason.fixture(
            "partial-package-result",
            "An attributable partial package response and lifecycle answers for both of its children."
          ),
        },
    "P1a-3": retryObserved
      ? observed(
          erased(afterA, a, retryWindow) &&
            erased(afterB, b, firstWindow) &&
            erased(recorded, b, firstWindow) &&
            keepsEnding(afterA) &&
            sameInstruction(instruction(recorded, b.grantId), instruction(afterB, b.grantId)),
          "Retry records the pending child while preserving the previously recorded instruction and its clocks",
          [before, pending, recorded, retry, afterA, afterB],
          retryObserved
        )
      : {
          outcome: "not-run" as const,
          reason: reason.fixture(
            "package-retry-result",
            "An acknowledged retry and attributable lifecycle answers before and after it for both package children."
          ),
        },
  };
}

export const OWNER_PACKAGE_CASES = [packageCase(false), packageCase(true)];
