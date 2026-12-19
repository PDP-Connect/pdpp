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

/**
 * The handle the client holds for an approved instance, read from the product's introspection of the token it issued:
 * the binding of the approved stream whose resource-server instance is the approved one (Core 1429, the client's pairwise
 * handle differs from the identifier the owner's review names). Undefined when there is not exactly one such binding.
 */
export function clientHandleOf(introspected: unknown, stream: string, resourceInstance: string): string | undefined {
  const bindings = (introspected as { pdpp_instance_bindings?: unknown } | null)?.pdpp_instance_bindings;
  const matches = (Array.isArray(bindings) ? bindings : []).filter(
    (binding): binding is { instance_id: string } =>
      typeof binding === "object" &&
      binding !== null &&
      (binding as { stream?: unknown }).stream === stream &&
      (binding as { rs_instance?: unknown }).rs_instance === resourceInstance &&
      typeof (binding as { instance_id?: unknown }).instance_id === "string"
  );
  return matches.length === 1 ? matches[0]?.instance_id : undefined;
}
