// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { LifecycleGrantFixture, PersistedReaderObservation } from "../../src/harness/lifecycle-deployment.ts";

interface AuthorizationRecord {
  readonly binding?: string;
  readonly grant: { readonly id: string } | null;
  readonly version: string;
}

export function persistedReaderFixture(
  control: LifecycleGrantFixture,
  candidate: LifecycleGrantFixture,
  example: "unknown-version" | "unsupported-shape" | "missing-binding",
  ignoreValidation: boolean
) {
  const writerVersion = "authorization-v1";
  const records = new Map<string, AuthorizationRecord>();
  records.set(control.grantId, { version: writerVersion, grant: { id: control.grantId }, binding: control.clientId });
  records.set(candidate.grantId, {
    version: example === "unknown-version" ? "unknown-revision" : writerVersion,
    grant: example === "unsupported-shape" ? null : { id: candidate.grantId },
    ...(example !== "missing-binding" && { binding: candidate.clientId }),
  });
  const counters = new Map<string, { loads: number; continuations: number }>();
  const observation: PersistedReaderObservation = {
    supportedVersions: [writerVersion],
    inputs: [...records].map(([grantId, row]) => ({
      grantId,
      version: row.version,
      grantShape: row.grant === null ? "other" : "object",
      hasClientBinding: !!row.binding,
    })),
    counts: (id, surface) =>
      Promise.resolve({ ...(counters.get(`${surface}/${id}`) ?? { loads: 0, continuations: 0 }) }),
  };
  return {
    observation,
    load(id: string, surface: "introspection" | "records") {
      const row = records.get(id);
      if (!row) {
        return true;
      } // Fresh consents use the ordinary current writer.
      const key = `${surface}/${id}`;
      const counts = counters.get(key) ?? { loads: 0, continuations: 0 };
      counters.set(key, counts);
      counts.loads += 1;
      if (!ignoreValidation && (row.version !== writerVersion || row.grant?.id !== id || !row.binding)) {
        return false;
      }
      counts.continuations += 1;
      return true;
    },
  };
}
