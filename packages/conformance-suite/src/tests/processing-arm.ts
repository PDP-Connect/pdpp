// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { request } from "../harness/http.ts";
import type { LifecycleFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { notRun } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { processingAdvertisementAbsent, UNREGISTERED_PROCESSING_PERMISSION } from "./authorization-profile-absence.ts";
import { object } from "./lifecycle-case.ts";
import { classifyProcessingRefusal } from "./processing-refusal.ts";

/**
 * The processing-permission arm of a lifecycle duty. Core 2660 reports an unsupported optional capability as not
 * applicable "with claim or metadata evidence, never passed", and applies that to processing subcases until the defining
 * profile is registered and supported. Core 1144: an absent or empty `pdpp_processing_permissions_supported` means the AS
 * supports none, so it issues no processing authority for the duty to cover.
 *
 * Metadata that advertises no processing permission is a claim, not an observation. The arm is read as not applicable
 * only when the server also refuses a request for a processing permission no registration defines (Core 1126), with
 * `invalid_authorization_details` and no credential: the refusal is what shows the server issues no processing authority.
 * Then this returns undefined, so the case keeps the verdict of the ordinary arm it measured. Without that measured
 * refusal (no authorization control, or any other answer) the case is Not run, and so it is when the metadata advertises
 * one, because the arm then needs an actual processing grant this case does not arrange.
 */
export async function processingArmVerdict(fixture: LifecycleFixture): Promise<CaseVerdict | undefined> {
  const metadata = await decidingRun(() => request(fixture.metadataUrl, fixture.metadataUrl));
  if (metadata.status === 200 && processingAdvertisementAbsent(object(metadata.json))) {
    if (!(fixture.authorizeDetails && fixture.ordinaryDetail)) {
      return notRun(
        reason.fixture(
          "processing-refusal-probe",
          "An isolated authorization request for a processing permission no registration defines, to observe that the server refuses it."
        )
      );
    }
    const { authorizeDetails, ordinaryDetail } = fixture;
    const probe = await decidingRun(() =>
      authorizeDetails([{ ...ordinaryDetail, processing_permissions: [UNREGISTERED_PROCESSING_PERMISSION] }])
    );
    if (classifyProcessingRefusal(probe, fixture.registeredRedirectUri) === "refused") {
      return undefined;
    }
    return notRun(
      reason.fixture(
        "processing-refusal-probe",
        "The server did not refuse a request for an unregistered processing permission with invalid_authorization_details, so the metadata alone does not show that no processing authority is issued."
      )
    );
  }
  return notRun(
    reason.fixture(
      "processing-profile-control",
      "A processing grant for this duty's processing arm: the authorization-server metadata did not show that no processing permission is supported."
    )
  );
}
