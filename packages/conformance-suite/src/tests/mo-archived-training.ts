// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// This review consumes already-verified metadata for the locked Core snapshot.
// It never registers, requests, creates, or exercises any processing permission.
export const TRAINING_PERMISSION = "https://pdpp.dev/processing/ai_training";

interface Archive {
  readonly review: "linked-metadata" | "unverified";
  readonly permissions: unknown;
}

type Applicability = "not-applicable" | "not-run";

export interface TrainingAssessment {
  readonly reservedAdvertisement: "pass" | "fail" | "not-run";
  readonly "AS-36c": Applicability;
  readonly "AS-36f": Applicability;
  readonly "AS-36g": Applicability;
}

export function assessArchivedTraining(archive?: Archive): TrainingAssessment {
  const permissions = archive?.permissions;
  const trustworthy = archive?.review === "linked-metadata" &&
    (permissions === undefined || (Array.isArray(permissions) &&
      permissions.every((entry: unknown) => typeof entry === "string" && entry.trim().length > 0)));
  let reservedAdvertisement: TrainingAssessment["reservedAdvertisement"] = "not-run";
  let applicability: Applicability = "not-run";
  if (trustworthy) {
    if (Array.isArray(permissions) && permissions.includes(TRAINING_PERMISSION)) {
      // Core 1166: this is a discovery violation, not a legitimate enabled trial.
      reservedAdvertisement = "fail";
    } else {
      reservedAdvertisement = "pass";
      // Core 1144 and 2660. Require a verified absence instead of claiming
      // that the separate enabled-consent or issuance behaviors were tested.
      if (permissions === undefined || (Array.isArray(permissions) && permissions.length === 0)) {
        applicability = "not-applicable";
      }
    }
  }
  return {
    reservedAdvertisement,
    "AS-36c": applicability,
    "AS-36f": applicability,
    "AS-36g": applicability,
  };
}
