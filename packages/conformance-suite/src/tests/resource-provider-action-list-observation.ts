// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";

interface ListReply {
  readonly status: number;
  readonly json: unknown;
}

function decodedList(reply: ListReply, phase: "before" | "after"):
  | { readonly data: readonly unknown[] }
  | { readonly missing: string } {
  if (reply.status !== 200) {
    return { missing: `The list read ${phase} the refused actions returned HTTP ${reply.status}, not HTTP 200.` };
  }
  const body = reply.json;
  if (typeof body === "object" && body !== null && !Array.isArray(body) && "data" in body && Array.isArray(body.data)) {
    return { data: body.data };
  }
  return { missing: `The HTTP 200 list read ${phase} the refused actions did not contain a decoded object with a data array.` };
}

export function refusedActionListObservation(before: ListReply, after: ListReply) {
  const earlier = decodedList(before, "before");
  const later = decodedList(after, "after");
  if ("missing" in earlier || "missing" in later) {
    return {
      kind: "unobserved",
      reason: ["missing" in earlier ? earlier.missing : "", "missing" in later ? later.missing : ""].filter(Boolean).join(" "),
    } as const;
  }
  return { kind: isDeepStrictEqual(earlier.data, later.data) ? "unchanged" : "changed" } as const;
}
