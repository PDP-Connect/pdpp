// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** Only this in-process fixture computes a synthetic policy expiry. No request is made here. */
export function selectFixtureExpiry(
  now: number,
  options: { readonly policyExpiry?: boolean; readonly offersOwnerExpiry?: boolean },
  ownerChoice: string | undefined,
  representative = false
): { readonly expiry: string | undefined } | null {
  if (ownerChoice !== undefined && options.offersOwnerExpiry === false && !representative) {
    return null;
  }
  return { expiry: ownerChoice ?? (options.policyExpiry ? new Date(now + 3_600_000).toISOString() : undefined) };
}

/** Model the two issuance-side expiry outcomes on already selected fixture values. */
export function issueFixtureExpiry(expiry: string | undefined, fault?: string): string | undefined {
  if (expiry === undefined || fault === "7.3-4") {
    return;
  }
  const instant = Date.parse(expiry);
  return fault === "6.16-13" && Number.isFinite(instant) ? new Date(instant + 60_000).toISOString() : expiry;
}
