// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** What one request carries to prove which client sent it: extra form fields, extra headers, or both. */
export interface ClientProof {
  readonly fields?: Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
}

export const basicCredentials = (clientId: string, secret: string): string =>
  `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`).toString("base64")}`;

/** The form with a proof's fields in it. A field the proof names replaces the one the form held. */
export function provenForm(form: URLSearchParams, proof: ClientProof | undefined): URLSearchParams {
  const out = new URLSearchParams(form);
  for (const [name, value] of Object.entries(proof?.fields ?? {})) out.set(name, value);
  return out;
}
