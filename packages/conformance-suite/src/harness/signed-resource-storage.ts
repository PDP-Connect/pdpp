// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createPublicKey, verify } from "node:crypto";

const ED25519_SIGNATURE = /^[\w-]{86}$/u;

/** Independent storage authority configuration. The adapter supplies the public verification key only. */
export interface SignedResourceStorage {
  readonly publicKeyPem: string;
  readonly url: string;
}

/** The storage profile binds an absolute URL, including the expiry, to its signing authority. */
export function signedStorageExpiry(location: string | null, authority: SignedResourceStorage): number | undefined {
  const url = location && URL.parse(location);
  if (!url) {
    return;
  }
  const signature = url.searchParams.get("signature");
  const deadline = url.searchParams.get("expires");
  const expiry = Number(deadline);
  if (!(signature && ED25519_SIGNATURE.test(signature) && deadline && Number.isSafeInteger(expiry)) || expiry <= 0) {
    return;
  }
  url.searchParams.delete("signature");
  if (
    url.href !== `${authority.url}?expires=${expiry}` ||
    !verify(null, Buffer.from(url.href), createPublicKey(authority.publicKeyPem), Buffer.from(signature, "base64url"))
  ) {
    return;
  }
  return expiry;
}
