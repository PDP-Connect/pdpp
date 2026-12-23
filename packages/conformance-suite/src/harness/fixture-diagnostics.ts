// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export function fixtureSourceDescription(sources: readonly { readonly id: string }[]): string {
  return `authorization_details source.id must be one of: ${sources.map(({ id }) => id).join(", ")}`;
}

export function fixtureIssuerDescription(origin: string): string {
  return `This fixture resource server accepts tokens issued by ${origin}`;
}
