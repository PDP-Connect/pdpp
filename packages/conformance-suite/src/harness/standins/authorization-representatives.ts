// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizationReview } from "../families/authorization.ts";

/** The synthetic identity provider has two authorized sessions and one outsider. */
export const REPRESENTATIVE_SESSIONS = {
  authorized: ["fixture-representative-a", "fixture-representative-b"],
  unauthorized: "fixture-representative-outside-policy",
};

const CAPACITY = "https://as.conformance.invalid/capacities/legal-representative";
type RepresentativeReview = NonNullable<AuthorizationReview["representative"]>;
type Event = RepresentativeReview["events"][number];

export function prepareRepresentatives(
  sessions: readonly string[],
  policyAllowsDisclosure: boolean,
  identifier: (session: string) => string
) {
  const roster = [...REPRESENTATIVE_SESSIONS.authorized, REPRESENTATIVE_SESSIONS.unauthorized];
  const authenticated = sessions.filter((session) => roster.includes(session));
  const authorized =
    policyAllowsDisclosure &&
    sessions.length === REPRESENTATIVE_SESSIONS.authorized.length &&
    REPRESENTATIVE_SESSIONS.authorized.every((session) => authenticated.includes(session));
  const events: Event[] = authenticated.map((session) => ({ session, phase: "authenticated" }));
  const approved = new Set<string>();
  const grantors = authorized
    ? authenticated.map((session) => ({ id: identifier(session), capacity: CAPACITY }))
    : undefined;
  if (authorized) {
    events.push(...authenticated.map((session): Event => ({ session, phase: "verified" })));
  }
  return {
    authorized,
    grantors,
    complete: (prematureApproval: boolean) =>
      authorized && (prematureApproval ? approved.size > 0 : approved.size === sessions.length),
    bind(revision: string, reviewedSubject: string | null, isCurrent: () => boolean): RepresentativeReview {
      const surface =
        reviewedSubject && authorized
          ? `You are approving on behalf of the data subject ${reviewedSubject} in the capacity of legal representative.`
          : "";
      if (surface) {
        events.push(...authenticated.map((session): Event => ({ session, phase: "subject-review" })));
      }
      return {
        events,
        surface,
        approve(session, approvedRevision) {
          if (!(surface && isCurrent() && authenticated.includes(session)) || approvedRevision !== revision) {
            return Promise.resolve(false);
          }
          if (!approved.has(session)) {
            events.push({ session, phase: "approval" });
          }
          approved.add(session);
          return Promise.resolve(true);
        },
      };
    },
  };
}
