// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Shared expectations for the token-family tests with and without PAR: both must read the same clean outcomes and
// fail the same assertions under each seeded fault. Helper module, not a test file.

import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";

/**
 * Assertions Not verified on the clean peer, each with the input it needs: the probes AS-9, AS-10 and AS-39 need an
 * unobserved control, and the named-input cases need an adapter control the synthetic stand-in does not supply.
 * A case with no seeded fault must be one of these: a named-input case cannot pass, so it needs no fault.
 */
export const NOT_VERIFIED_CLEAN = [
  "AS-9/",
  "AS-10/",
  "AS-39/",
  "AS-26/",
  "P4-3/",
  "S10-revocation-19/",
  "AS-44a/",
  "AS-44b/",
  "AS-44g/",
  "AS-44h/",
  "D1-1/",
  "D4-2/",
  "7-1718-0/",
  "7.23-36b/",
  "7-1822-0/",
];
/** Crash atoms of the confidential interruption: the in-memory stand-in cannot crash between two durable steps. */
export const CRASH_ATOM = /^AS-25\/.*@(?:S10-revocation-16|S10-revocation-17|P4-7)$/u;

/**
 * The assertions each seeded fault fails, by assertion id. A fault fails the records it names. A case that depends on
 * the broken duty fails too, and is listed here, so each dependency is visible: an access token that survives its
 * revocation fails AS-8's case, and an advertised endpoint that does not answer fails every revocation exchange.
 */
export const EXPECTED_FAILS: Record<TokenLifecycleFault, readonly string[]> = {
  "AS-8": [
    "AS-8/token-family-immediate-introspection-revocation@AS-8",
    "AS-8/token-family-immediate-introspection-revocation@S10-revocation-20",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@S10-revocation-4",
    "S10-revocation-5/token-family-access-revocation-scope@S10-revocation-5",
  ],
  "AS-9": ["AS-9/token-family-one-grant-token-binding"],
  "AS-10": [],
  "AS-20": [
    "AS-20/token-family-no-single-use-refresh-token@AS-20",
    "AS-20/token-family-no-single-use-refresh-token@S10-token-security-18",
  ],
  "AS-25": [
    "AS-25/token-family-retired-refresh-disposition-after-interruption@AS-25",
    "AS-25/token-family-retired-refresh-disposition-after-interruption@P4-2",
    "AS-25/token-family-retired-refresh-disposition-after-interruption@P4-6",
    "AS-25/token-family-retired-refresh-disposition-after-interruption@P4-8",
    "AS-25/token-family-retired-refresh-disposition-after-interruption@P4-9",
  ],
  "AS-32": ["AS-32/token-family-refresh-returns-frozen-grant"],
  "AS-35": [],
  "AS-39": ["AS-39/token-family-retired-public-query-only"],
  "AS-40": ["AS-40/token-family-acknowledged-erasure-blocks-positive-assessment"],
  "AS-47": ["AS-47/token-family-recovery-is-lifecycle-only"],
  "AS-44c": ["AS-44c/token-family-owner-ending-yields-no-token", "AS-44c/token-family-expiry-yields-no-token"],
  "AS-44i": [
    "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed@AS-44i",
    "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed@7.23-35",
  ],
  "RS-19": ["RS-19/token-family-rejects-unknown-bearer"],
  "S10-token-security-10": ["AS-20/token-family-no-single-use-refresh-token@S10-token-security-10"],
  "S10-token-security-16": [
    "AS-20/token-family-no-single-use-refresh-token@AS-20",
    "AS-20/token-family-no-single-use-refresh-token@P8-1",
    "AS-20/token-family-no-single-use-refresh-token@S10-token-security-16",
    "AS-20/token-family-no-single-use-refresh-token@S10-token-security-17",
  ],
  "S10-token-security-17": [
    "AS-20/token-family-no-single-use-refresh-token@AS-20",
    "AS-20/token-family-no-single-use-refresh-token@P8-1",
    "AS-20/token-family-no-single-use-refresh-token@S10-token-security-16",
    "AS-20/token-family-no-single-use-refresh-token@S10-token-security-17",
  ],
  "P4-5": ["P4-5/token-family-public-superseded-revocation-records-no-disposition"],
  "P5-2": [
    "P4-5/token-family-public-superseded-revocation-records-no-disposition",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@P5-1",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@P5-2",
  ],
  "P5-4": [
    "S10-revocation-5/token-family-access-revocation-scope@P5-4",
    "S10-revocation-5/token-family-access-revocation-scope@S10-revocation-6",
  ],
  "P8-2": ["AS-20/token-family-no-single-use-refresh-token@P8-2"],
  "P8-3": ["AS-20/token-family-no-single-use-refresh-token@P8-3"],
  "S10-revocation-4": [
    "AS-20/token-family-no-single-use-refresh-token@AS-20",
    "AS-20/token-family-no-single-use-refresh-token@P8-1",
    "AS-20/token-family-no-single-use-refresh-token@S10-token-security-16",
    "AS-20/token-family-no-single-use-refresh-token@S10-token-security-17",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@S10-revocation-4",
  ],
  "S10-revocation-5": [
    "S10-revocation-5/token-family-access-revocation-scope@P5-3",
    "S10-revocation-5/token-family-access-revocation-scope@S10-revocation-5",
  ],
  "S10-revocation-6": [
    "S10-revocation-5/token-family-access-revocation-scope@P5-3",
    "S10-revocation-5/token-family-access-revocation-scope@S10-revocation-6",
  ],
  "S10-revocation-9": [
    "AS-40/token-family-acknowledged-erasure-blocks-positive-assessment",
    "P4-5/token-family-public-superseded-revocation-records-no-disposition",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@P5-1",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@S10-revocation-4",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@S10-revocation-9",
  ],
  "S10-revocation-10": [
    "P4-5/token-family-public-superseded-revocation-records-no-disposition",
    "S10-revocation-10/token-family-advertised-revocation-endpoint",
    "S10-revocation-13/token-family-disposition-parameter-values",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@P5-1",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@S10-revocation-4",
    "S10-revocation-4/token-family-refresh-revocation-ends-family-tokens@S10-revocation-9",
    "S10-revocation-5/token-family-access-revocation-scope@P5-3",
    "S10-revocation-5/token-family-access-revocation-scope@P5-4",
    "S10-revocation-5/token-family-access-revocation-scope@S10-revocation-5",
    "S10-revocation-5/token-family-access-revocation-scope@S10-revocation-6",
  ],
  "S10-revocation-12a": [
    "AS-25/token-family-retired-refresh-disposition-after-interruption@P4-8",
    "AS-25/token-family-retired-refresh-disposition-after-interruption@S10-revocation-12a",
    "AS-25/token-family-retired-refresh-disposition-after-interruption@S10-revocation-12b",
  ],
  "S10-revocation-12b": [
    "AS-25/token-family-retired-refresh-disposition-after-interruption@P4-8",
    "AS-25/token-family-retired-refresh-disposition-after-interruption@S10-revocation-12b",
  ],
  "S10-revocation-13": ["S10-revocation-13/token-family-disposition-parameter-values"],
};
