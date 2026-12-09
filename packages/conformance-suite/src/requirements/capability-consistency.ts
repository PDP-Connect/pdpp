// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Suite diagnostic, not an extra Core requirement and not a selection trigger.
 * A consistency decision compares a maker answer with a bounded sign of
 * support; it does not certify the feature or change any other record.
 */
export const CAPABILITY_CONSISTENCY = {
  id: "capability-consistency",
  items: {
    "token-revocation": {
      observation: "revocation_endpoint",
      coreLines: [2541, 2779],
      basis: "Core names revocation_endpoint in the authorization-server metadata.",
    },
    "localized-review": {
      observation: "ui_locales_supported",
      coreLines: [49, 1073, 1075],
      basis: "Core names ui_locales_supported; it describes UI languages, not what a particular review rendered.",
    },
    "refresh-tokens": {
      observation: "grant_types_supported",
      coreLines: [2738, 2742],
      basis: "Core governs refresh-token use; the metadata member is defined by RFC 8414, not Core.",
    },
    freshness: {
      observation: "freshness",
      coreLines: [2040, 2175],
      basis: "Core places the freshness array on stream items, stream metadata, or record lists.",
    },
    views: {
      observation: "named view resolved to its independent field set",
      coreLines: [914, 916, 918],
      basis: "Core defines the named view and its resolved grant fields.",
    },
    par: {
      observation: "pushed_authorization_request_endpoint",
      coreLines: [1232, 2751],
      basis: "Core references PAR; the metadata member is defined by RFC 9126, not Core.",
    },
    "confidential-clients": {
      observation: "token_endpoint_auth_methods_supported",
      coreLines: [1713, 1714, 1717],
      basis: "Core references token-endpoint client authentication; RFC 8414 defines the metadata member.",
    },
  },
} as const;

export type ConsistencyItem = keyof typeof CAPABILITY_CONSISTENCY.items;
