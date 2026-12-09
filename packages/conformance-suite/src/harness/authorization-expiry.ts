// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { compareConsentTimes } from "../source/consent-time.ts";

type Facet = "pass" | "fail" | "not-applicable" | "unobserved";

/** Core 1282: the visible final review is the comparison point for what the grant issues. */
export function observeGrantExpiry(
  shown: string | null | undefined,
  grant: Readonly<Record<string, unknown>> | undefined
): { readonly review: Facet; readonly grant: Facet } {
  if (shown === undefined || grant === undefined) {
    return { review: "unobserved", grant: "unobserved" };
  }
  const issued = grant.expires_at;
  if (shown === null && issued === undefined) {
    return { review: "not-applicable", grant: "not-applicable" };
  }
  if (shown === null) {
    // A grant with an expiry proves disclosure was required, but does not
    // supply a second source for the AS's intended expiry.
    return typeof issued === "string" && compareConsentTimes(issued, issued, "date-time") === 0
      ? { review: "fail", grant: "unobserved" }
      : { review: "unobserved", grant: "unobserved" };
  }
  if (compareConsentTimes(shown, shown, "date-time") !== 0) {
    return { review: "fail", grant: "unobserved" };
  }
  return { review: "pass", grant: compareConsentTimes(issued, shown, "date-time") === 0 ? "pass" : "fail" };
}
