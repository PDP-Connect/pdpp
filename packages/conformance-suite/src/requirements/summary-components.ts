// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Section 9 items that restate, in one sentence, duties Core states one by one elsewhere. Such an item holds only when
 * every restated duty holds, so its record passes only with each component record decided Pass (or Not applicable) in
 * the same report; a component that fails fails it, and one not decided leaves it Not run. The item's own case judges
 * only the arms it observes.
 */
export const SUMMARY_RECORD_COMPONENTS: Readonly<Record<string, readonly string[]>> = {
  // Core 2555 restates the grant lifecycle operation (Core 1688-1748) for a public client. Its own case observes the
  // retired-token query and write (7.21-6, 7-1714-0, 7-1714-3); these records hold the rest.
  "AS-39": [
    "7.21-1", // provides the operation
    "7-1692-0", // advertises pdpp_grant_lifecycle_endpoint
    "7.21-15", // can disable any token it issued
    "7.21-16", // refuses a disabled token
    "7-1718-0", // stores token digests, not tokens
    "7.21-20", // indistinguishable invalid_grant entries
    "7.21-21b", // admits one query per grant per retry interval from each client
    "7.21-23", // records the client's first receipt time when reported
    "7.21-24", // infers no receipt when none is reported
  ],
};
