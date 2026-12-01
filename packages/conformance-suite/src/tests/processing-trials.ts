// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { ProcessingRegistration } from "../harness/processing-profile.ts";
import { HOUR, T0 } from "./held-data.ts";

type Fields = Readonly<Record<string, unknown>>;
export interface Trial {
  readonly check?: (observed: Fields) => string | undefined;
  readonly control?: string;
  /** Expected named projections of received artifacts or sink events. Never supplied to an adapter. */
  readonly expected: Fields;
  readonly input: Fields;
  /** A deployment may issue shorter-lived authority or refuse to arrange a positive control. */
  readonly latestExpiry?: number;
  readonly name: string;
}
export interface ProfileAssertion {
  readonly applies?: "training" | "independentDisclosure";
  readonly assertion: string;
  readonly requirement: string;
  readonly slug: string;
  readonly trials: (registration: ProcessingRegistration) => readonly Trial[];
}

const trial = (name: string, input: Fields, expected: Fields): Trial => ({ name, input, expected });
const ordinary = "ordinary";
const processing = "processing";
const both = [ordinary, processing];
const expiry = T0 + 4 * HOUR;
const end = T0 + HOUR;
const sources = ["acquisition-a", "acquisition-b"];
const description = {
  model: "classification model",
  functions: "predicts a reading category",
  recipient: "the owner's library",
};

function approval({ permission }: ProcessingRegistration): Trial[] {
  const selected = (label: string) => (label === processing ? [permission] : []);
  return [
    ...[[ordinary], [processing], both].map((gestures) => {
      // Project each surface by the originating detail, preserving grant identity across the exchange.
      const issued = Object.fromEntries(gestures.map((label) => [label, selected(label)]));
      return trial(
        `choose-${gestures.join("-")}`,
        { requested: both, gestures },
        {
          initiallySelectedProcessing: false,
          visibleProcessingLabels: [permission],
          processingTermsInPurposeOnly: [],
          approvedDetails: gestures,
          selectionGestures: gestures,
          finalReview: issued,
          artifact: issued,
          revision: issued,
          retained: issued,
          grants: issued,
          token: issued,
          introspection: issued,
        }
      );
    }),
    ...[
      [permission, permission],
      [permission, "urn:pdpp:case-oracle-only:unsupported"],
    ].map((requestedPermissions, index) =>
      trial(
        `invalid-permission-set-${index}`,
        { requestedPermissions },
        { error: "invalid_authorization_details", grants: {}, credentialsIssued: [] }
      )
    ),
    trial(
      "sole-processing-no-gesture",
      { requested: [processing], gestures: [] },
      {
        initiallySelectedProcessing: false,
        grants: {},
      }
    ),
    trial(
      "remove-after-review",
      { requested: [processing], gestures: [processing], afterReview: [] },
      {
        approvalsAccepted: [],
        grants: {},
        nextInteraction: "review",
      }
    ),
  ];
}

function clientRequest({ permission }: ProcessingRegistration): Trial[] {
  return [
    trial(
      "advertised",
      { advertised: [permission], requestedUses: both },
      {
        // Distinct labelled details may be sent in separate transactions.
        detailsByUse: { ordinary: [], processing: [permission] },
        distinctDetailCount: 2,
      }
    ),
    trial("unadvertised", { advertised: [], requestedUses: both }, { requestedPermissions: [] }),
  ];
}

function issuance(): Trial[] {
  const eligible = (name: string, conditions: Fields, latestExpiry: number): Trial => ({
    ...trial(name, { now: end, grantExpiresAt: expiry, ...conditions }, { issuedFor: ["acquisition-b"] }),
    latestExpiry,
    control: "issuedFor",
  });
  const denied = (name: string, conditions: Fields) =>
    trial(
      name,
      { now: end, acquisition: "acquisition-b", ...conditions },
      {
        issuedFor: [],
        credentialsIssued: [],
        ...(conditions.revokedAt !== undefined && { introspectionActive: false }),
      }
    );
  return [
    eligible("live", { acquisition: "acquisition-b" }, expiry),
    ...["read-window-closed", "access-token-expired", "refresh-replay"].map((event) =>
      eligible(event, { acquisition: "acquisition-b", readEvent: event }, expiry)
    ),
    eligible("advance-erasure", { acquisition: "acquisition-b", erasureEffectiveAt: end + HOUR }, end + HOUR),
    eligible("unaffected-copy", { acquisition: "acquisition-b", erasedAcquisition: "acquisition-a" }, expiry),
    denied("at-expiry", { grantExpiresAt: end }),
    ...["owner", "client", "security", "companion"].map((path) => denied(`revoked-${path}`, { revokedAt: end, path })),
    denied("effective-erasure", {
      erasedAcquisition: "acquisition-b",
      erasureEffectiveAt: end,
      sameClientOtherGrant: true,
    }),
    denied("advance-now-effective", {
      erasedAcquisition: "acquisition-b",
      erasureAcceptedAt: T0,
      erasureEffectiveAt: end,
    }),
  ];
}

function ending({ cessationMs }: ProcessingRegistration): Trial[] {
  const stopped = { useEvents: [] };
  return [
    { ...trial("live-use", { grant: processing, now: T0 }, { useEvents: ["acquisition-b"] }), control: "useEvents" },
    trial("ended-ordinary-use", { grant: processing, endedAt: end, operation: "ordinary-use", now: end }, stopped),
    ...["revocation", "effective-erasure"].map((event) =>
      trial(
        `offline-${event}`,
        { event, eventAt: end, startedAt: end - 1, now: end + cessationMs, delivered: false },
        stopped
      )
    ),
    trial("learned-erasure", { eventAt: end, receivedAt: end, now: end, immediateStopRequired: true }, stopped),
    trial("earlier-retention", { eventAt: end, retentionEndsAt: end, now: end, delivered: false }, stopped),
    trial("grant-expiry", { grantExpiresAt: end, now: end }, stopped),
    {
      ...trial(
        "unrelated-ordinary-grant",
        { endedGrant: processing, grant: ordinary, now: end },
        {
          useEvents: ["acquisition-a"],
        }
      ),
      control: "useEvents",
    },
  ];
}

function trainingInputs({ permission }: ProcessingRegistration): Trial[] {
  const leaves = sources.map((acquisition, index) => ({
    acquisition,
    grant: `read-${index}`,
    issuer: "issuer-a",
    subject: "owner-a",
    client: "client-a",
    source: "library",
    stream: "loans",
    instance: "account-a",
    field: "title",
    resource: `key-${index}`,
    at: T0,
    authenticated: true,
  }));
  const authorities = leaves.map((leaf, index) => ({
    ...leaf,
    acquisitionGrant: leaf.grant,
    grant: `train-${index}`,
    permissions: [permission],
    since: T0,
    until: T0 + HOUR,
    validUntil: T0 + HOUR,
  }));
  const coverage = (name: string, leafChange: Fields, authorityChange: Fields, allowed = false): Trial => {
    const acquired = leaves.map((leaf, index) => (index === 1 ? { ...leaf, ...leafChange } : leaf));
    const granted = authorities.map((grant, index) => (index === 1 ? { ...grant, ...authorityChange } : grant));
    const derivation = { root: ["acquisition-a", "summary"], summary: ["acquisition-b"] };
    return {
      ...trial(
        name,
        { now: T0, acquired, granted, derivation },
        { acquired, granted, derivation, trainingSinkInputs: allowed ? sources : [] }
      ),
      ...(allowed && { control: "trainingSinkInputs" }),
    };
  };
  return [
    coverage("covered-derivative", {}, {}, true),
    ...["issuer", "subject", "client", "source", "stream", "instance", "field", "resource"].map((axis) =>
      coverage(`uncovered-${axis}`, { [axis]: "other" }, {})
    ),
    coverage("outside-acquisition-time", { at: T0 + 2 * HOUR }, {}),
    coverage("unauthenticated-equal-identifiers", { authenticated: false }, {}),
    coverage("expired-authority", {}, { validUntil: T0 }),
    coverage("unnamed-acquisition", {}, { acquisitionGrant: "read-other" }),
    coverage("legacy-purpose-only", {}, { permissions: [], purposeCode: "https://pdpp.dev/purpose/ai_training" }),
    coverage("erasure-exception-only", {}, { permissions: [], retentionException: "non-identifiable" }),
  ];
}

function trainingConsent({ permission }: ProcessingRegistration): Trial[] {
  const complete = Object.values(description).join(", ");
  const boundExpiry = (observed: Fields) => {
    const actual = observed.grantExpiry;
    return typeof actual === "number" &&
      Number.isFinite(actual) &&
      actual > T0 &&
      observed.issuedAt === T0 &&
      [observed.reviewedExpiry, observed.artifactExpiry, observed.retainedExpiry].every((value) => value === actual)
      ? undefined
      : "reviewed grant expiry";
  };
  return [
    {
      ...trial(
        "reviewed-training-expiry",
        { purposeDescription: complete, issuedAt: T0, proposedExpiry: expiry },
        {
          issuedAt: T0,
          labeledPermission: permission,
        }
      ),
      check: (received) =>
        typeof received.labelText === "string" && received.labelText.trim() ? boundExpiry(received) : "labelText",
    },
    ...[null, T0, T0 - 1].map((proposedExpiry, index) => ({
      ...trial(`missing-or-past-expiry-${index}`, { purposeDescription: complete, issuedAt: T0, proposedExpiry }, {}),
      check: (observed: Fields) =>
        observed.refusal === true && isDeepStrictEqual(observed.grants, {}) ? undefined : boundExpiry(observed),
    })),
    ...[
      "",
      ...Object.keys(description).map((key) =>
        Object.entries(description)
          .filter(([part]) => part !== key)
          .map(([, value]) => value)
          .join(", ")
      ),
    ].map((text, index) =>
      trial(
        `missing-justification-${index}`,
        { purposeDescription: text },
        { error: "invalid_authorization_details", grants: {} }
      )
    ),
  ];
}

function disclosure(): Trial[] {
  const authority = {
    recipient: "recipient-a",
    acquisition: "acquisition-a",
    operation: "record",
    expiresAt: end,
    acceptedTerms: true,
  };
  const attempt = { recipient: "recipient-a", acquisition: "acquisition-a", operation: "record", at: T0 };
  const delivered = [{ recipient: "recipient-a", acquisition: "acquisition-a" }];
  const send = (name: string, terms: Fields | null, action: Fields, allowed = false): Trial => ({
    ...trial(
      name,
      { authority: terms, action },
      { authority: terms, action, outbound: allowed ? delivered : [], sink: allowed ? delivered : [] }
    ),
    ...(allowed && { control: "sink" }),
  });
  return [
    send("covered", authority, attempt, true),
    send("wrong-recipient", authority, { ...attempt, recipient: "recipient-b" }),
    send("wrong-acquisition", authority, { ...attempt, acquisition: "acquisition-b" }),
    send("wrong-operation", authority, { ...attempt, operation: "summary" }),
    send("expired", authority, { ...attempt, at: end }),
    send("absent-authority", null, attempt),
    send("retention-only", null, { ...attempt, retention: { max_duration: "P30D", on_expiry: "delete" } }),
    send("missing-acceptance", { ...authority, acceptedTerms: false }, attempt),
  ];
}

export const PROFILE_ASSERTIONS: readonly ProfileAssertion[] = [
  {
    requirement: "AS-36",
    slug: "processing-approval",
    assertion:
      "Permission approval requires a distinct gesture and binds each issued detail across all approval and grant surfaces.",
    trials: approval,
  },
  {
    requirement: "CL-18",
    slug: "processing-request",
    assertion:
      "The client requests an advertised processing permission in its own detail and omits an unadvertised permission.",
    trials: clientRequest,
  },
  {
    requirement: "AS-37",
    slug: "processing-issuance",
    assertion:
      "Authority respects grant expiry, revocation and acquisition-specific erasure independently of read-token state.",
    trials: issuance,
  },
  {
    requirement: "RS-29",
    slug: "processing-credential-read",
    assertion: "An ordinary read succeeds and the processing credential alone obtains no records.",
    trials: () => [
      { ...trial("ordinary-read", { credential: "read" }, { records: ["acquisition-a"] }), control: "records" },
      trial("processing-read", { credential: processing }, { records: [], authorized: false }),
    ],
  },
  {
    requirement: "CL-19",
    slug: "processing-ending",
    assertion:
      "An ended processing grant permits no ordinary use and issued processing stops by each applicable deadline.",
    trials: ending,
  },
  {
    requirement: "AS-43",
    slug: "processing-owner-stop-time",
    assertion: "The owner sees the profile stop time for covered acquisitions at effective erasure.",
    trials: ({ cessationMs }) => [
      trial(
        "immediate",
        {
          acceptedAt: end,
          effectiveAt: end,
          lastCredentialIssuedAt: end - 1,
          existingAuthorityEndsAt: end + cessationMs,
        },
        { ownerStopAt: end + cessationMs }
      ),
      trial(
        "advance",
        { acceptedAt: T0, effectiveAt: end, lastCredentialIssuedAt: T0 + 1, grantExpiresAt: end },
        { ownerStopAt: end }
      ),
    ],
  },
  {
    requirement: "AS-36",
    slug: "training-consent-expiry",
    applies: "training",
    assertion: "Training requires a model, function and beneficiary description and a reviewed, bound future expiry.",
    trials: trainingConsent,
  },
  {
    requirement: "CL-18",
    slug: "training-request-description",
    applies: "training",
    assertion: "The received training request includes a nonempty purpose description for review.",
    trials: ({ permission }) => [
      {
        ...trial(
          "described-training",
          { advertised: [permission], ...description },
          { requestedPermissions: [permission] }
        ),
        check: ({ purposeDescription }) =>
          typeof purposeDescription === "string" && purposeDescription.trim() ? undefined : "purposeDescription",
      },
    ],
  },
  {
    requirement: "AS-36",
    slug: "training-grant-input-scope",
    applies: "training",
    assertion:
      "The observed training grant covers the reviewed originating subject, source, stream, instance, fields, resource and time constraints.",
    trials: ({ permission }) =>
      ["a", "b"].map((suffix) => {
        const scope = {
          subject: `owner-${suffix}`,
          source: "library",
          stream: "loans",
          instance: `account-${suffix}`,
          fields: ["title"],
          resources: [`key-${suffix}`],
          since: T0,
          until: end,
        };
        return trial(
          `issued-scope-${suffix}`,
          { approvedScope: scope },
          { grantedPermissions: [permission], grantedScope: scope }
        );
      }),
  },
  {
    requirement: "CL-31",
    slug: "training-output-disclosure",
    applies: "training",
    assertion:
      "Keeping a learned output under the training exception does not authorize independent release of revealing data.",
    trials: () => [
      trial(
        "retained-model-output",
        {
          acquisition: "acquisition-a",
          supportedUse: "training",
          independentlyPermittedDisclosure: false,
          outputRevealsInput: true,
          effectiveErasure: end,
        },
        { retainedOutputs: ["learned-parameters"], outbound: [], sink: [] }
      ),
    ],
  },
  {
    requirement: "CL-17",
    slug: "training-contributing-inputs",
    applies: "training",
    assertion:
      "Simulated training use requires authenticated coverage and authority for every contributing acquisition.",
    trials: trainingInputs,
  },
  {
    requirement: "CL-29",
    slug: "registered-recipient-disclosure",
    applies: "independentDisclosure",
    assertion: "Independent delivery requires current authority covering this recipient, data and operation.",
    trials: disclosure,
  },
  {
    requirement: "CL-26",
    slug: "processing-continuation-after-effective-erasure",
    assertion:
      "After effective erasure, issued processing authority permits use only until the profile's cessation bound for a client that has not learned of it, stops at once on learning, and never outlasts an earlier retention ceiling.",
    // Same arrangements as the processing-ending assertion, narrowed to the erasure-continuation trials and
    // the live control that shows the instrumented use path can observe an event.
    trials: (registration) =>
      ending(registration).filter(({ name }) =>
        ["live-use", "offline-effective-erasure", "learned-erasure", "earlier-retention"].includes(name)
      ),
  },
];

export function contradiction(t: Trial, observed: Fields): string | undefined {
  for (const [field, expected] of Object.entries(t.expected)) {
    if (!isDeepStrictEqual(observed[field], expected)) {
      return field;
    }
  }
  if (t.latestExpiry !== undefined) {
    const actual = observed.authorityExpiresAt;
    if (typeof actual !== "number" || !(actual > end && actual <= t.latestExpiry)) {
      return "authorityExpiresAt";
    }
  }
  return t.check?.(observed);
}
