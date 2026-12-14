// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";

const observed = (fields: unknown): fields is readonly string[] =>
  Array.isArray(fields) && fields.length > 0 && fields.every((field) => typeof field === "string" && field.length > 0);

/** AS-51d cannot compare floors unless both introspection replies actually carried them. */
export function compareFrozenIntrospectionFloor(before: unknown, after: unknown): "unobserved" | "same" | "changed" {
  if (!(observed(before) && observed(after))) {
    return "unobserved";
  }
  return isDeepStrictEqual(before, after) ? "same" : "changed";
}
