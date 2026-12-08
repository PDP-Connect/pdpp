// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { captureBodyShape } from "../harness/http-evidence-shape.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import type { CapturedAuthorizationExchange } from "./authorization-family-support.ts";
import { hasRegisteredProcessingPermissions } from "./processing-profiles.ts";

// Locked Core 1119–1126, 1144–1146, 1166. Do not turn an unsupported request's
// rejection obligation or the ordinary grant's no-permission duty into Not applicable.
const PROCESSING_PROFILE_INPUTS = {
  "AS-36a":
    "NV-T named input: a registered processing profile and the AS that implements it. Distinct affirmative selection and non-preselection are observed by the approval trial (processing-trials.ts) only for a registered permission; the stand-in's unregistered permission has no such trial.",
  "AS-36b":
    "NV-T named input: a registered processing profile and the AS that implements it. A labelled term for the permission needs a registered label; the stand-in renders no processing term in its review.",
  "AS-36c":
    "NV-T named input: a registered AI-training profile. The stand-in never grants the reserved AI-training permission, so no AI-training detail reaches the purpose_description check.",
  "AS-36e":
    "NV-T named input: a registered processing profile and the AS that implements it. Binding the approved set to the review revision, retained evidence, grant, token and introspection needs a registered issued set that can change after review.",
  "AS-36f":
    "NV-T named input: a registered AI-training profile. The stand-in issues no training grant, so no reviewed expires_at on one is observed.",
  "AS-36g":
    "NV-T named input: a registered AI-training profile. The stand-in renders no AI-training detail, so its approval-surface statements cannot be compared with the profile's list.",
  "AS-37a":
    "NV-T named input: a registered processing profile and its issuance trials (processing-trials.ts). The stand-in issues no processing credential distinct from read access to compare.",
  "AS-37e":
    "NV-T named input: a registered processing profile. Read-window closure, access-token expiry and refresh-token replay as separate events need processing authority the stand-in does not issue.",
  "6.8-22-mn":
    "needs a request with a processing detail and another detail, where the owner approves the other while declining the processing one; the stand-in's review decides whole grants, not one detail.",
  "7-1650-0":
    "NV-T named input: a registered processing profile and an owner instruction covering data a processing grant covers. The stand-in issues no such grant to stop.",
  "6.R1289-1":
    "NV-T named input: a registered processing profile whose grant the final review renders with the processing statement; the stand-in renders no processing variant of this statement.",
  "6.R1296-1":
    "NV-T named input: a registered processing profile whose grant the final review renders with the outage statement; the stand-in renders no processing variant of this statement.",
};

export const PROCESSING_ABSENCE_RECORDS = Object.keys(PROCESSING_PROFILE_INPUTS);

export function processingAbsenceOutcomes(
  metadata: Readonly<Record<string, unknown>>,
  decidedWithoutProcessing: boolean,
  exchanges: readonly CapturedAuthorizationExchange[]
): Readonly<Record<string, AssertionOutcome>> {
  const advertised = metadata.pdpp_processing_permissions_supported;
  const absent =
    decidedWithoutProcessing &&
    exchanges.length > 0 &&
    exchanges.every(({ decisive }) => decisive) &&
    !hasRegisteredProcessingPermissions() &&
    (advertised === undefined || (Array.isArray(advertised) && advertised.length === 0));
  const shape = captureBodyShape(metadata, true);
  return Object.fromEntries(
    Object.entries(PROCESSING_PROFILE_INPUTS).map(([id, profileInput]): [string, AssertionOutcome] => {
      const { trigger } = requirementRecord(id);
      if (!absent || trigger.kind === "unconditional") {
        return [
          id,
          {
            outcome: "not-verified",
            missingInput: `A confirmed empty permission advertisement and refusal evidence, or the following profile evidence. ${profileInput}`,
          },
        ];
      }
      return [
        id,
        {
          outcome: "not-applicable",
          condition: { coreLine: trigger.coreLine, condition: trigger.condition },
          evidence: [
            {
              source: "AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166)",
              observation: `No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: ${shape}`,
            },
            ...exchanges.map(({ source, observation }) => ({ source, observation })),
          ],
        },
      ];
    })
  );
}
