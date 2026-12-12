// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";

/**
 * The reversal attempts a client could make on an identifier it received (Core 2545: pairwise identifiers "cannot be
 * reversed by a client"). A client holds its own identifier, its own registration, and a way to try the usual encodings
 * and digests. This tries them against the internal identifier the RS knows: the identifier is a reversal when it IS one
 * of those forms of the internal identifier, or carries one. It cannot show an identifier is unguessable, so a clean
 * result is a sample of known attacks, never a proof; the caller says so.
 */
export const REVERSAL_FORMS = [
  "plain",
  "reversed",
  "lowercase",
  "uppercase",
  "hex",
  "base64",
  "base64url",
  "md5",
  "sha1",
  "sha256",
  "sha512",
] as const;

const DIGESTS = ["md5", "sha1", "sha256", "sha512"] as const;
const SEPARATORS = ["", ":", "|", "/", ".", "-", "_"] as const;

function forms(secret: string): readonly (readonly [string, string])[] {
  const bytes = Buffer.from(secret, "utf8");
  const base: [string, string][] = [
    ["plain", secret],
    ["reversed", [...secret].reverse().join("")],
    ["lowercase", secret.toLowerCase()],
    ["uppercase", secret.toUpperCase()],
    ["hex", bytes.toString("hex")],
    ["base64", bytes.toString("base64")],
    ["base64url", bytes.toString("base64url")],
  ];
  for (const algorithm of DIGESTS) {
    const digest = createHash(algorithm).update(bytes).digest();
    base.push([algorithm, digest.toString("hex")], [`${algorithm}-base64url`, digest.toString("base64url")]);
  }
  return base;
}

/** The strings an attacker would hash or encode: the internal identifier alone, or joined with what the client knows. */
function secrets(internalId: string, knownToClient: readonly string[]): readonly string[] {
  return [
    internalId,
    ...knownToClient.flatMap((known) =>
      SEPARATORS.flatMap((separator) => [`${internalId}${separator}${known}`, `${known}${separator}${internalId}`])
    ),
  ];
}

/**
 * The first form of the internal identifier (alone or joined with a value the client knows) that the client-facing
 * identifier equals or carries, or null when none of the attempts reverses it. Forms shorter than 8 characters are
 * skipped: they would match by chance.
 */
export function reversalOf(
  identifier: string,
  internalId: string,
  knownToClient: readonly string[]
): string | null {
  for (const secret of secrets(internalId, knownToClient)) {
    for (const [name, form] of forms(secret)) {
      if (form.length >= 8 && identifier.includes(form)) {
        return secret === internalId ? name : `${name} of the internal identifier joined with a value the client knows`;
      }
    }
  }
  return null;
}
