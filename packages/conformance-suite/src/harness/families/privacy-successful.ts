// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The successful arm of the authorization privacy fixture (AS-32), built only from a token answer the
// product gave for the approval the owner took.

import type { AuthorizationPrivacyFixture } from "../adapter.ts";

export function successfulOf(
  token: { readonly status: number; readonly body: unknown },
  approved: { readonly sourceId: string; readonly stream: string; readonly instanceId: string },
  unapproved: readonly string[]
): AuthorizationPrivacyFixture["successful"] {
  return token.status === 200 && approved.instanceId !== "" && unapproved.length >= 2
    ? { tokenResponse: token.body, approved, unapproved }
    : undefined;
}
