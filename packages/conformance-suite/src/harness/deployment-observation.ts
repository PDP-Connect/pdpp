// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { DeploymentObservation } from "../report/result.ts";

/** What a deployment's `observationFor` may be: called with no argument. A parameter an older kit declares is ignored. */
export type ObservationFor = (...legacyCaseId: never[]) => Omit<DeploymentObservation, "adapterId">;

/**
 * The surfaces, storage and failure domains a deployment declares, asked once and with nothing about the case that is
 * running. Product-supplied code must not learn which case it is answering, so it is never given the case id; a kit
 * written for the older `observationFor(caseId)` still runs and simply receives no argument. Returns `undefined` when
 * the product's own function throws (an older kit that reads its parameter does): the caller ends the case Not run
 * rather than treat the missing answer as an ordinary declaration.
 */
export function declaredObservation(
  deployment: DeploymentObservation & { readonly observationFor?: ObservationFor }
): Omit<DeploymentObservation, "adapterId"> | undefined {
  if (!deployment.observationFor) {
    return deployment;
  }
  try {
    return deployment.observationFor();
  } catch {
    return undefined;
  }
}
