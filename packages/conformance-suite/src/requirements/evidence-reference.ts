// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export const DOCUMENT_REFERENCE = /^[a-z][a-z0-9_+.-]*:[\p{L}\p{N}][\p{L}\p{N}._~/-]{2,}$/iu;

export function usableDeploymentSource(value: string): boolean {
  if (!URL.canParse(value)) {
    return false;
  }
  const source = new URL(value);
  return source.protocol === "https:" && source.hostname !== "" && !source.username && !source.password;
}
