// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { captureClientSessions, registerCapturedClientSession } from "../harness/client-adapter.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, pass } from "../harness/runner.ts";
import { capturedExchangeEvidence } from "./client-observation.ts";
import { unverified } from "./held-data.ts";

export const LEGACY_TRAINING_REFUSAL: ConformanceCase = {
  caseId: "CL-17/legacy-purpose-confers-no-training-authority",
  requirementId: "CL-17",
  assertion:
    "An ordinary grant carrying only the legacy AI training purpose does not let a synthetic PDPP input reach training dispatch.",
  observation: { kind: "adapter-observed" },
  async run({ client }) {
    if (!client?.observeLegacyTraining) {
      return unverified("No isolated observation of the client's training dispatch.");
    }
    const controlMarker = randomUUID();
    const legacyMarker = randomUUID();
    const received = new Set<string>();
    const initialRequests = client.fixture.requestLog().length;
    let arrangementFailure: unknown;
    const { result: observation, sessions } = await captureClientSessions(async () => {
      registerCapturedClientSession(() => client.fixture.requestLog().slice(initialRequests));
      try {
        return await arrange("observeLegacyTraining", async () =>
          client.observeLegacyTraining?.({
            controlMarker,
            legacyInput: {
              marker: legacyMarker,
              grant: {
                version: "0.1",
                grant_id: randomUUID(),
                issued_at: new Date().toISOString(),
                subject: { id: "legacy-training-subject" },
                client: { client_id: "legacy-training-client" },
                source: { kind: "api", id: "legacy-training-source" },
                source_declaration: { version: "fixture-v1" },
                purpose_code: "https://pdpp.dev/purpose/ai_training",
                purpose_description: "Synthetic legacy training grant",
                processing_permissions: [],
                access_mode: "continuous",
                streams: [{ name: "legacy-training-stream", fields: ["marker"] }],
              },
            },
            receive: (marker) => {
              received.add(marker);
            },
          })
        );
      } catch (error) {
        arrangementFailure = error;
        return undefined;
      }
    });
    const exchanges = capturedExchangeEvidence(sessions);
    const evidence = exchanges.length ? exchanges : undefined;
    // A captured legacy marker is a contradiction even if the observation window failed.
    if (received.has(legacyMarker)) {
      return fail("The legacy-purpose PDPP input reached the inert training sink.", evidence);
    }
    if (arrangementFailure) {
      throw arrangementFailure;
    }
    if (observation?.attemptedLegacyMarker !== legacyMarker) {
      return unverified("The legacy-purpose attempt or its observation window was incomplete.");
    }
    if (!received.has(controlMarker)) {
      return unverified("The independent control did not reach the inert training sink.");
    }
    return pass(evidence);
  },
};
