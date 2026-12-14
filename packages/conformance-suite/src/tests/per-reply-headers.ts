// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * A header that names this one reply, not the product's handling of it: `Request-Id` (Core 2611), and every vendor
 * form of it, such as `X-Request-Id` or `X-Pdpp-Request-Id`. Two refusals of the same kind legitimately differ here.
 */
export function isPerReplyIdHeader(name: string): boolean {
  return /(^|-)request-id$/u.test(name.toLowerCase());
}
