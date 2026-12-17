// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The archive of the Personal Server's authorization-privacy tests (Core 9, AS item 55): what the server publishes about
// those tests, beside what this kit observed when it ran them.
//
// `published` is the product's own record (vana-ps-privacy-record.ts). `observations` are the owner declining an eligible
// request and the same request under each private selection variant, each as the callback the client received. The server
// has one authorization route the kit drives (its own authorize route). Account's pushed-request route was not observed
// here, so the record's row for it is UNVERIFIED and carries no observation.

import { type PrivacyFixture, type PrivacyOwnerState, type VanaPrivacyConfig, vanaPrivacyObservations } from "./vana-ps-privacy.ts";
import { readPublishedPrivacyRecord } from "./vana-ps-privacy-record.ts";

type Fetch = typeof fetch;
type Archive = NonNullable<PrivacyFixture["archive"]>;
export type SetOwnerState = (state: PrivacyOwnerState) => Promise<void>;

/** The archive, or nothing when a state cannot be arranged or one capture cannot be completed. */
export async function vanaPrivacyArchive(
  config: VanaPrivacyConfig,
  http: Fetch,
  arrange: SetOwnerState | undefined,
  readPublished: () => Archive["published"] = readPublishedPrivacyRecord
): Promise<Archive | undefined> {
  if (!arrange) {
    return;
  }
  const published = readPublished();
  const observed = await vanaPrivacyObservations(config, http, arrange).catch((error: unknown) => {
    // A state that cannot be arranged or completed leaves no archive; the reason is kept in the run's log.
    process.stderr.write(`[privacy-archive] no archive: ${error instanceof Error ? error.message : String(error)}\n`);
    return undefined;
  });
  return observed
    ? { supportedEntryPoints: published.map((row) => row.entryPoint), published, observations: [observed] }
    : undefined;
}

/**
 * The privacy fixture with its archive added. The archive is captured once per run, on the first case that reads it: a
 * capture changes the owner's state on the disposable server and restores it, so it is not repeated.
 */
export function withPrivacyArchive(
  inner: () => Promise<PrivacyFixture | null>,
  config: VanaPrivacyConfig,
  arrange: () => SetOwnerState | undefined,
  http: Fetch = fetch
): () => Promise<PrivacyFixture | null> {
  let archive: Promise<Archive | undefined> | undefined;
  return async () => {
    const fixture = await inner();
    archive ??= vanaPrivacyArchive(config, http, arrange(), readPublishedPrivacyRecord).catch((error: unknown) => {
      // A changed record is named, never read as the old one: the archive is left out and the case says it has none.
      process.stderr.write(`[privacy-archive] record not read: ${error instanceof Error ? error.message : String(error)}\n`);
      return undefined;
    });
    const captured = await archive;
    return captured ? { ...fixture, archive: captured } : fixture;
  };
}
