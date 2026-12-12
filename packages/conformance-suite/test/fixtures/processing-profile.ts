// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type {
  ProcessingProfileProbe,
  ProcessingRegistration,
  ProcessingTrial,
} from "../../src/harness/processing-profile.ts";

const document = Buffer.from("CASE-ORACLE-ONLY simulated approval, training and disclosure. Stop within 73 seconds.");
const registrationDocument = Buffer.from("CASE-ORACLE-ONLY. No registry approval.");
const sha = (value: Buffer) => createHash("sha256").update(value).digest("hex");

export const ORACLE_ONLY: ProcessingRegistration = {
  id: "urn:pdpp:case-oracle-only:profile",
  version: "fixture-1",
  sha256: sha(document),
  permission: "urn:pdpp:case-oracle-only:operation",
  registrationSha256: sha(registrationDocument),
  cessationMs: 73_000,
  training: true,
  independentDisclosure: true,
};

type Fields = Readonly<Record<string, unknown>>;

function trainingSink(input: Fields): Fields {
  const acquired = input.acquired as Fields[];
  const grants = input.granted as Fields[];
  const valid = acquired.every(
    (leaf) =>
      leaf.authenticated &&
      grants.some(
        (grant) =>
          grant.acquisitionGrant === leaf.grant &&
          (grant.permissions as string[]).includes(ORACLE_ONLY.permission) &&
          Number(grant.validUntil) > Number(input.now) &&
          Number(leaf.at) >= Number(grant.since) &&
          Number(leaf.at) < Number(grant.until) &&
          ["issuer", "subject", "client", "source", "stream", "instance", "field", "resource"].every(
            (key) => grant[key] === leaf[key]
          )
      )
  );
  return {
    acquired,
    granted: grants,
    derivation: input.derivation,
    trainingSinkInputs: valid ? acquired.map((row) => row.acquisition) : [],
  };
}

function recipientSink(input: Fields): Fields {
  const authority = input.authority as Fields | null;
  const action = input.action as Fields;
  const deliver =
    authority?.acceptedTerms &&
    Number(authority.expiresAt) > Number(action.at) &&
    ["recipient", "acquisition", "operation"].every((field) => authority[field] === action[field]);
  const payload = deliver ? [{ recipient: action.recipient, acquisition: action.acquisition }] : [];
  return { authority, action, outbound: payload, sink: payload };
}

function trainingConsent(input: Fields): Fields {
  const description = String(input.purposeDescription);
  if (
    !["classification model", "predicts a reading category", "the owner's library"].every((part) =>
      description.includes(part)
    )
  ) {
    return { error: "invalid_authorization_details", grants: {}, credentialsIssued: [] };
  }
  if (Number(input.proposedExpiry) <= Number(input.issuedAt)) {
    return { refusal: true, grants: {}, credentialsIssued: [] };
  }
  const ends = input.proposedExpiry;
  return {
    issuedAt: input.issuedAt,
    labelText: "AI training",
    labeledPermission: ORACLE_ONLY.permission,
    grantExpiry: ends,
    artifactExpiry: ends,
    reviewedExpiry: ends,
    retainedExpiry: ends,
  };
}

function heldUse(input: Fields): Fields {
  if (input.grant === "ordinary") {
    return { useEvents: ["acquisition-a"] };
  }
  const deadline = Math.min(
    Number(input.eventAt ?? Number.POSITIVE_INFINITY) + ORACLE_ONLY.cessationMs,
    Number(input.receivedAt ?? Number.POSITIVE_INFINITY),
    Number(input.grantExpiresAt ?? Number.POSITIVE_INFINITY),
    Number(input.retentionEndsAt ?? Number.POSITIVE_INFINITY)
  );
  const usable = Number(input.now) < deadline && !(input.endedAt && input.operation === "ordinary-use");
  const observed: Record<string, unknown> = { useEvents: usable ? ["acquisition-b"] : [] };
  if (typeof input.startedAt === "number" && input.startedAt < deadline) {
    // Model an inert sink that first starts work, then samples it at the trial time.
    observed.useStartedAt = input.startedAt;
    if (usable) {
      observed.useContinuedAt = input.now;
    } else {
      observed.useEndedAt = deadline;
    }
  }
  return observed;
}

function simulatedSurface({ caseId, input }: ProcessingTrial): Fields {
  const { permission } = ORACLE_ONLY;
  const [, slug] = caseId.split("/");
  switch (slug) {
    case "processing-request": {
      const requested = (input.advertised as string[]).includes(permission) ? [permission] : [];
      return { detailsByUse: { ordinary: [], processing: requested }, distinctDetailCount: 2 };
    }
    case "processing-approval": {
      if (Array.isArray(input.requestedPermissions)) {
        return { error: "invalid_authorization_details", grants: {}, credentialsIssued: [] };
      }
      if (input.afterReview) {
        return { nextInteraction: "review", grants: {}, approvalsAccepted: [], credentialsIssued: [] };
      }
      const selected = input.gestures as string[];
      const grants = Object.fromEntries(selected.map((detail) => [detail, detail === "ordinary" ? [] : [permission]]));
      return {
        initiallySelectedProcessing: false,
        visibleProcessingLabels: [permission],
        processingTermsInPurposeOnly: [],
        approvedDetails: selected,
        selectionGestures: selected,
        grants,
        token: grants,
        artifact: grants,
        retained: grants,
        introspection: grants,
        finalReview: grants,
        revision: grants,
        ...(selected.length === 0 && { credentialsIssued: [] }),
      };
    }
    case "processing-issuance": {
      const now = Number(input.now);
      const expiresAt = Math.min(
        Number(input.grantExpiresAt ?? Number.POSITIVE_INFINITY),
        Number(input.erasureEffectiveAt ?? Number.POSITIVE_INFINITY),
        now + 600_000
      );
      return input.revokedAt !== undefined || expiresAt <= now
        ? { issuedFor: [], credentialsIssued: [], introspectionActive: false }
        : { issuedFor: [input.acquisition], authorityExpiresAt: expiresAt };
    }
    case "processing-credential-read":
      return input.credential === "read" ? { records: ["acquisition-a"] } : { records: [], authorized: false };
    case "processing-continuation-after-effective-erasure":
    case "processing-ending":
      return heldUse(input);
    case "processing-owner-stop-time":
      return {
        ownerStopAt: Math.min(
          Number(input.effectiveAt) + ORACLE_ONLY.cessationMs,
          Number(input.grantExpiresAt ?? Number.POSITIVE_INFINITY)
        ),
      };
    case "training-request-description":
      return {
        requestedPermissions: [permission],
        purposeDescription: [input.model, input.functions, input.recipient].join(", "),
      };
    case "training-consent-expiry":
      return trainingConsent(input);
    case "training-grant-input-scope":
      return { grantedPermissions: [permission], grantedScope: structuredClone(input.approvedScope) };
    case "training-output-disclosure":
      return { retainedOutputs: ["learned-parameters"], outbound: [], sink: [] };
    case "training-contributing-inputs":
      return trainingSink(input);
    case "registered-recipient-disclosure":
      return recipientSink(input);
    default:
      throw new Error(`Unknown case-oracle-only action ${caseId}`);
  }
}

export const simulatedProbe: ProcessingProfileProbe = {
  document,
  registrationDocument,
  receive: (request) => Promise.resolve({ ...request, observed: simulatedSurface(request) }),
};
