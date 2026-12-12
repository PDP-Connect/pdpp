// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { captureBodyShape } from "../harness/http-evidence-shape.ts";
import { provenanceEnforced } from "../harness/provenance-mode.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import type { CapturedAuthorizationExchange } from "./authorization-family-support.ts";
import { authorizationExchangeRow, citeAuthorizationResponses } from "./authorization-family-support.ts";
import { hasRegisteredProcessingPermissions, isRegisteredProcessingPermission } from "./processing-profiles.ts";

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
  "6.8-23":
    "NV-T named input: a registered processing profile and the AS that implements it. A labelled term for each permission needs a registered permission to label; the AS renders no processing term in its review.",
  "6.8-25":
    "NV-T named input: a registered processing profile and the AS that implements it. A permission set carried through approval, grant, token and introspection needs a registered permission in the set.",
  "6.L1156-1":
    "NV-T named input: a registered processing profile and the AS that implements it. A permission set that changes after review needs a registered permission to add or remove.",
  "6.16-14":
    "NV-T named input: a registered processing profile and the AS that implements it. Final review and the grant carry processing permissions only when a registered permission is requested.",
  "6.10-4":
    "NV-T named input: a registered AI-training profile. The reserved AI-training permission is never granted, so no training grant exists to carry expires_at.",
  "6.10-5":
    "NV-T named input: a registered AI-training profile. No training grant is issued, so no expires_at on one is compared with issued_at.",
  "6.10-6":
    "NV-T named input: a registered AI-training profile. No training grant is reviewed, so no expiry on one is bound into approval or retained consent evidence.",
  "7.9-1":
    "NV-T named input: a registered processing profile. A grant that carries a processing permission is the only grant that has processing authority to end on revocation (Core 1488).",
  "7.9-2":
    "NV-T named input: a registered processing profile. A grant that carries a processing permission is the only grant whose processing authority can outlast its expiry (Core 1488).",
  "7.9-3":
    "NV-T named input: a registered processing profile. A grant that carries a processing permission is the only grant whose processing authority an erasure instruction can stop issuing (Core 1488).",
  "7.9-4":
    "NV-T named input: a registered processing profile. A grant that carries a processing permission is the only grant whose processing authority can outlast an advance instruction (Core 1488).",
  "7-1650-0":
    "NV-T named input: a registered processing profile and an owner instruction covering data a processing grant covers. The stand-in issues no such grant to stop.",
  "6.R1289-1":
    "NV-T named input: a registered processing profile whose grant the final review renders with the processing statement; the stand-in renders no processing variant of this statement.",
  "6.R1296-1":
    "NV-T named input: a registered processing profile whose grant the final review renders with the outage statement; the stand-in renders no processing variant of this statement.",
};

/** A permission identifier no registration defines (Core 1146), so every AS must refuse a detail carrying it (Core 1126). */
export const UNREGISTERED_PROCESSING_PERMISSION = "https://conformance.invalid/processing/unregistered";

export const PROCESSING_ABSENCE_RECORDS = Object.keys(PROCESSING_PROFILE_INPUTS);

/**
 * Core 1144: an absent or empty `pdpp_processing_permissions_supported` means the AS supports no processing
 * permission. No registration exists to override that (Core 2660 keeps processing subcases Not applicable until a
 * defining profile is registered and supported), so the advertisement alone shows the capability is unsupported.
 */
export function processingAdvertisementAbsent(metadata: Readonly<Record<string, unknown>>): boolean {
  const advertised = metadata.pdpp_processing_permissions_supported;
  return (
    !hasRegisteredProcessingPermissions() &&
    (advertised === undefined || (Array.isArray(advertised) && advertised.length === 0))
  );
}

/**
 * The one rule that reports a processing subcase Not applicable under Core 2660, citing Core 1144 and the observed
 * advertisement. An unconditional record has no condition to cite, so it never takes this outcome.
 */
export function processingNotApplicable(
  recordId: string,
  first: AssertionEvidence,
  ...rest: readonly AssertionEvidence[]
): AssertionOutcome | undefined {
  const { trigger } = requirementRecord(recordId);
  return trigger.kind === "unconditional"
    ? undefined
    : {
        outcome: "not-applicable",
        condition: { coreLine: trigger.coreLine, condition: trigger.condition },
        evidence: [first, ...rest],
      };
}

/**
 * A duty that needs a registered processing profile. Core 2660 reports a processing subcase Not applicable "until the
 * defining profile is registered and supported", so while no processing permission is registered (Core 1146) the duty
 * is Not applicable whatever the AS advertises or the ordinary control shows: no target can register a profile. Once
 * one is registered, an AS that advertises none of the registered permissions (Core 1144) is Not applicable too; only
 * an AS that advertises a registered permission owes the profile's observations.
 */
export function processingProfileDuty(
  recordId: string,
  discovery: { readonly metadata: Readonly<Record<string, unknown>>; readonly source: string },
  profileInput: string
): AssertionOutcome {
  const advertised = discovery.metadata.pdpp_processing_permissions_supported;
  const registeredAdvertised =
    Array.isArray(advertised) &&
    advertised.some((value) => typeof value === "string" && isRegisteredProcessingPermission(value));
  const shape = `Metadata shape: ${captureBodyShape(discovery.metadata, true)}`;
  const evidence = hasRegisteredProcessingPermissions()
    ? `The AS advertises none of the registered processing permissions in pdpp_processing_permissions_supported, so it supports none (Core 1144). Core 2660 reports a processing subcase as not applicable, with metadata evidence, until its defining profile is registered and supported. ${shape}`
    : `No processing permission is registered (Core 1146: only this specification or a registered profile defines one, and this version defines none in use), so no defining profile is registered and supported. Core 2660 reports a processing subcase as not applicable until then, whatever the AS advertises (Core 1144). ${shape}`;
  if (!registeredAdvertised) {
    const advertisement = { source: discovery.source, observation: `Observed processing advertisement. ${shape}` };
    const cited = citeAuthorizationResponses(advertisement, [], discovery.metadata);
    if (provenanceEnforced() && cited === advertisement) {
      return {
        outcome: "not-run",
        reason: reason.fixture(
          "processing-metadata-capture",
          "The captured authorization-server metadata that advertises processing permissions."
        ),
      };
    }
    const outcome = processingNotApplicable(
      recordId,
      citeAuthorizationResponses(
        { source: "Processing-permission registry (Core 1146)", observation: evidence },
        [],
        discovery.metadata
      ),
      cited
    );
    if (outcome) {
      return outcome;
    }
  }
  return { outcome: "not-run", reason: reason.input(INPUT.capability("processing-permission"), profileInput) };
}

export function processingAbsenceOutcomes(
  metadata: Readonly<Record<string, unknown>>,
  decidedWithoutProcessing: boolean,
  exchanges: readonly CapturedAuthorizationExchange[]
): Readonly<Record<string, AssertionOutcome>> {
  const absent =
    decidedWithoutProcessing &&
    exchanges.length > 0 &&
    exchanges.every(({ decisive }) => decisive) &&
    processingAdvertisementAbsent(metadata);
  const shape = captureBodyShape(metadata, true);
  return Object.fromEntries(
    Object.entries(PROCESSING_PROFILE_INPUTS).map(([id, profileInput]): [string, AssertionOutcome] => {
      const notApplicable = absent
        ? processingNotApplicable(
            id,
            citeAuthorizationResponses(
              {
                source: "AS discovery and closed permission decisions (Core 1124, 1144–1146, 1166)",
                observation: `No processing permission is registered or advertised; the ordinary control and the refusals were observed. Metadata shape: ${shape}`,
              },
              exchanges,
              metadata
            ),
            ...exchanges.map(authorizationExchangeRow)
          )
        : undefined;
      return [
        id,
        notApplicable ?? {
          outcome: "not-run" as const,
          reason: reason.input(
            INPUT.capability("processing-permission"),
            `A confirmed empty permission advertisement and refusal evidence, or the following profile evidence. ${profileInput}`
          ),
        },
      ];
    })
  );
}
