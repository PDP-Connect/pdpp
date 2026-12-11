// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { request } from "../harness/http.ts";
import type { LifecycleFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { notRun } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { processingAdvertisementAbsent } from "./authorization-profile-absence.ts";
import { object } from "./lifecycle-case.ts";

/**
 * The processing-permission arm of a lifecycle duty. Core 2660 reports an unsupported optional capability as not
 * applicable "with claim or metadata evidence, never passed", and applies that to processing subcases until the defining
 * profile is registered and supported. Core 1144: an absent or empty `pdpp_processing_permissions_supported` means the AS
 * supports none, so it issues no processing authority for the duty to cover.
 *
 * The authorization-server metadata the case reads decides. When it advertises no processing permission the arm has
 * nothing to exercise and this returns undefined, so the case keeps the verdict of the ordinary arm it measured. When the
 * metadata advertises one, the arm needs an actual processing grant this case does not arrange, so the case is Not run.
 */
export async function processingArmVerdict(fixture: LifecycleFixture): Promise<CaseVerdict | undefined> {
  const metadata = await decidingRun(() => request(fixture.metadataUrl, fixture.metadataUrl));
  if (metadata.status === 200 && processingAdvertisementAbsent(object(metadata.json))) {
    return undefined;
  }
  return notRun(
    reason.fixture(
      "processing-profile-control",
      "A processing grant for this duty's processing arm: the authorization-server metadata did not show that no processing permission is supported."
    )
  );
}
