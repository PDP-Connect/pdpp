// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ClientFixtureSource } from "./client-selection.ts";
import type { ResourceTimeRevision } from "./families/resources.ts";

/** Update how future grants interpret time while leaving the source's identity and record fields intact. */
export function revisedResourceSource(
  source: ClientFixtureSource,
  primary: string,
  { field, version }: ResourceTimeRevision
): ClientFixtureSource {
  const previous = source.streams.find(({ name }) => name === primary);
  if (!previous?.fields.includes(field) || version === source.version || previous.consentTime?.field === field) {
    throw new Error("A revision needs a different version and a different declared time field.");
  }
  return {
    ...source,
    version,
    streams: source.streams.map((stream) =>
      stream === previous
        ? {
            ...stream,
            cursorField: field,
            cursorFormat: "date-time",
            consentTime: { field, type: "date-time" },
          }
        : stream
    ),
  };
}
