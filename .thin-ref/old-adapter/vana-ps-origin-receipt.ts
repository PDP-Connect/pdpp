// SPDX-License-Identifier: Apache-2.0

const digest = /^[0-9a-f]{64}$/u;
const valid = (value: string): boolean => value.length === 64 && digest.test(value);

/** Compare two already attributed digests; a Personal Server value never substitutes for a missing Account receipt. */
export function compareOriginReceipt(
  accountDigest: string | undefined,
  personalServerDigest: string,
): "not-supplied" | "equal" | "different" {
  if (accountDigest === undefined) return "not-supplied";
  return valid(accountDigest) && valid(personalServerDigest) && accountDigest === personalServerDigest ? "equal" : "different";
}
