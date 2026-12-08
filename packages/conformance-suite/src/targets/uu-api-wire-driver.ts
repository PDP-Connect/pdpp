// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { setTimeout as waitForBoundary } from "node:timers/promises";
import { PreconditionFailed } from "../harness/adapter.ts";
import { startClientFixture } from "../harness/client-adapter.ts";
import type { UuAccountCase } from "./uu-api-account-authorizer.ts";
import { FIXTURE_CLIENT_ID } from "./uu-api-authorize.ts";
import type { UuApiEnvironment, UuIssuerContext } from "./uu-api-environment.ts";
import type { UuPassThrough } from "./uu-api-pass-through.ts";
import { createCredentialCapture, wireTraceFromPeerLog } from "./uu-api-wire-trace.ts";

/** Drive a lost credential from a live approval through the owner's recovery and the app's resend. */
export async function captureUuLifecycleWireTrace(
  { accountPeer, wireCapture }: Pick<UuApiEnvironment, "accountPeer" | "wireCapture">,
  context: UuIssuerContext,
  { authorizeGrant, entry, sources }: Pick<UuAccountCase, "authorizeGrant" | "entry" | "sources">,
  passThrough: Pick<
    UuPassThrough,
    "seedAnother" | "queryLifecycle" | "postJson" | "postRecovery" | "erasureRecordOf" | "recoverGrant"
  >
) {
  const { fixture } = context;
  /** Only the model and non-Account configurations need an already-issued grant for this capture. */
  const seededWireTrace = async () => {
    const grant = await passThrough.seedAnother();
    const before = fixture.requestLog().length;
    const sentBefore = wireCapture?.().length ?? 0;
    await passThrough.queryLifecycle(grant);
    const chosenAt = Date.now() - 5000;
    await passThrough.postJson(grant, "disconnect", {
      disposition: "delete",
      reported_at: new Date(chosenAt).toISOString(),
    });
    await passThrough.postRecovery(grant);
    return wireTraceFromPeerLog({
      accountOrigin: accountPeer?.origin,
      captureId: `uu-api-peer-log-${grant.grantId}`,
      clientCapture: wireCapture?.().slice(sentBefore),
      clientId: entry?.registration.clientId ?? FIXTURE_CLIENT_ID,
      controls: grant.controls,
      issuer: context.issuer,
      ownerChoice: { at: chosenAt, disposition: "delete" },
      requests: fixture.requestLog().slice(before),
      source: "seeded",
    });
  };

  if (!(accountPeer && entry && sources)) {
    return await seededWireTrace();
  }
  const events = createCredentialCapture(entry.registration.clientId);
  const issuer = await startClientFixture(undefined, entry.registration, undefined, undefined, {
    accessTokenSeconds: 2,
    onTokenIssued: events.record,
    sources,
  });
  const sentBefore = wireCapture?.().length ?? 0;
  const choices = new Map<string, { at: number; disposition: "keep" | "delete" }>();
  const liveContext: UuIssuerContext = { fixture: issuer, issuer: issuer.url };
  try {
    const kept = await authorizeGrant(liveContext, entry.selection);
    if (!kept) {
      throw new PreconditionFailed("An ordinary live UU approval before the keep disposition.");
    }
    await passThrough.queryLifecycle(kept);
    choices.set(kept.grantId, { at: Date.now(), disposition: "keep" });
    await passThrough.postJson(kept, "disconnect", { disposition: "keep" });

    const removed = await authorizeGrant(liveContext, { ...entry.selection, access_mode: "single_use" });
    if (!removed) {
      throw new PreconditionFailed("An ordinary live UU approval before the delete disposition.");
    }
    const at = Date.now() - 5000;
    choices.set(removed.grantId, { at, disposition: "delete" });
    await passThrough.postJson(removed, "disconnect", {
      disposition: "delete",
      reported_at: new Date(at).toISOString(),
    });
    const { instructionId } = await passThrough.erasureRecordOf(removed);
    const expiry = events
      .controls()
      .find(({ kind, grantIds }) => kind === "access" && grantIds.includes(removed.grantId))?.expiredAt;
    if (!(instructionId && expiry !== undefined)) {
      throw new PreconditionFailed(
        "An erasure instruction for the grant and an independently observed access-token deadline."
      );
    }
    // The trace compares peer receive times with issuance times, so let this short real boundary elapse.
    await waitForBoundary(Math.max(0, expiry - Date.now()) + 5);
    events.disableAccess(removed.grantId, issuer.disableLifecycleToken);
    const report = {
      grant_id: removed.grantId,
      instruction_id: instructionId,
      report: "completed",
      reported_at: new Date().toISOString(),
    };
    await passThrough.postJson(removed, "erasure-receipt", report);
    const recovered = await passThrough.recoverGrant(removed, issuer.url);
    if (recovered.ok) {
      await passThrough.postJson(removed, "erasure-receipt", report);
    }

    return wireTraceFromPeerLog({
      accountOrigin: accountPeer.origin,
      approvals: events.approvalRecords(),
      captureId: `uu-api-peer-log-${removed.grantId}`,
      clientCapture: wireCapture?.().slice(sentBefore),
      clientId: entry.registration.clientId,
      controls: events.controls(),
      issuer: issuer.url,
      ownerChoices: choices,
      requests: issuer.requestLog(),
      source: "live",
    });
  } finally {
    await issuer.close();
  }
}
