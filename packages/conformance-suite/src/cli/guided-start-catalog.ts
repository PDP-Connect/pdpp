// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { CoreCondition, RequirementRecord, Role } from "../requirements/catalog.ts";

const AS = "authorization-server";
const RS = "resource-server";
const CLIENT = "client";
const SERVER = [AS, RS] as const;
const ALL = [AS, RS, CLIENT] as const;
const when = (coreLine: number, condition: string): CoreCondition => ({ coreLine, condition });

interface GuidedCapability {
  readonly citations: readonly { readonly line: number; readonly quote: string }[];
  readonly conditions?: readonly CoreCondition[];
  readonly optional?: readonly string[];
  readonly question: string;
  /** A shared catalog trigger is not enough if the duty still applies when the capability is absent. */
  readonly retain?: readonly string[];
  readonly roles: readonly Role[];
}

const cites = (line: number, quote: string) => ({ line, quote });

/** Only explicit, reviewed catalog trigger keys can remove a record from the preview. */
export const GUIDED_CAPABILITIES = {
  "separated-topology": {
    question: "Are the authorization server and resource server deployed separately?",
    roles: SERVER,
    citations: [
      cites(107, "When the AS and RS are deployed separately, the AS-to-RS token-resolution contract is normative"),
      cites(2581, "A co-located deployment may use a local equivalent."),
    ],
    conditions: [
      when(1991, "For separated AS/RS deployments"),
      when(2014, "A separated RS"),
      when(2534, "For a separated AS and RS"),
      when(2581, "In a separated deployment"),
      when(2603, "In a separated deployment"),
      when(2730, "For separated AS/RS deployments"),
    ],
  },
  "multi-instance": {
    question: "Can one stream cover more than one connected instance?",
    roles: SERVER,
    citations: [
      cites(1398, "Multiple handles authorize fan-in only when explicitly listed."),
      cites(2336, "It is REQUIRED when the query context covers more than one instance of the stream."),
    ],
    conditions: [
      when(1398, "Multiple handles authorize fan-in only when explicitly listed."),
      when(2336, "It is REQUIRED when the query context covers more than one instance of the stream."),
      // This catalog atom records the same condition without the final stop.
      when(2336, "It is REQUIRED when the query context covers more than one instance of the stream"),
    ],
  },
  views: {
    question: "Does your authorization server offer named sets of fields to request as views?",
    roles: [AS],
    citations: [cites(914, "Views are named field projections that the authorization server may define for a stream")],
    optional: ["authorization-server-views"],
  },
  "localized-review": {
    question: "Does your authorization server offer its approval page in more than one language?",
    roles: [AS],
    citations: [
      cites(49, "reuses the `ui_locales` authorization request parameter"),
      cites(1075, "ui_locales_supported"),
    ],
  },
  freshness: {
    question: "Can your resource server report data freshness in its responses?",
    roles: [RS],
    citations: [
      cites(
        2175,
        "A resource server MAY attach a `freshness` array to stream listings, stream metadata, and record-list responses."
      ),
    ],
    optional: [
      "freshness-metadata",
      "freshness on client-token responses",
      "it attaches `freshness`",
      "freshness",
      "owner-last-failure-at",
    ],
    conditions: [when(2040, "when the resource server attaches `freshness` to a client-token response")],
  },
  "processing-permissions": {
    question: "Does your product support a registered permission to process data beyond ordinary access?",
    roles: ALL,
    citations: [
      cites(1146, "Only this specification, or a profile registered under a Specification Required policy"),
      cites(
        143,
        "an implementation that supports a processing permission MUST conform to the permission's defining profile"
      ),
    ],
    optional: ["it supports a processing permission", "processing permission"],
    conditions: [
      when(1154, "request a processing permission"),
      when(1154, "a processing permission in its own detail"),
      when(1154, "each permission as a distinct, labeled term"),
      when(1156, "the exact permission set"),
      when(1156, "If the set changes after review, including by removal"),
      when(1172, "every grant carrying the AI training permission"),
      when(1282, "any processing permissions"),
      when(1488, "A grant that carries a processing permission"),
      when(1289, "for a grant that carries a processing permission"),
      when(1296, "for a grant that carries a processing permission"),
      when(1543, "For a grant that carries a processing permission"),
      when(1652, "For a grant that carries a processing permission"),
      when(2552, "For a detail that carries a processing permission"),
      when(2638, "data held only under a grant that carries a processing permission"),
    ],
  },
  "representative-approval": {
    question: "Can a representative approve access on someone else's behalf?",
    roles: [AS],
    citations: [
      cites(
        2539,
        "Issues a grant with `grantors` only after each listed representative approves the same immutable final review revision."
      ),
      cites(1390, "Present only when representatives approved on the subject's behalf."),
    ],
    optional: ["representative-approval"],
    conditions: [
      when(1216, "For representative approval"),
      when(1390, "when representatives approved on the subject's behalf"),
      when(1443, "An authorization server that issues a grant with `grantors`"),
      when(1446, "before showing a prospective grantor any subject-specific information or accepting their approval"),
    ],
  },
  "confidential-clients": {
    question: "Does your product use or support clients that can keep a secret and authenticate privately?",
    roles: [AS, CLIENT],
    citations: [
      cites(1714, "For a confidential client, that is client authentication as at the token endpoint."),
      cites(1717, "For a confidential client, client authentication is that path."),
    ],
    optional: ["confidential-clients"],
    conditions: [when(1713, "A confidential client")],
  },
  "refresh-tokens": {
    question: "Does your authorization server issue refresh tokens?",
    roles: [AS],
    citations: [
      cites(
        2742,
        "When an authorization server issues refresh tokens, each token MUST belong to a family and MUST rotate after successful use."
      ),
      cites(1484, "the AS SHOULD issue such a token from a refresh-token family"),
    ],
    optional: ["refresh-tokens"],
    conditions: [
      when(2736, "An access token issued with or from a refresh-token family"),
      when(2742, "When an authorization server issues refresh tokens"),
    ],
  },
  "token-revocation": {
    question: "Does your authorization server let clients revoke tokens using RFC 7009?",
    roles: [AS],
    citations: [cites(2779, "Support is OPTIONAL."), cites(2541, "if it offers client-initiated revocation")],
    optional: ["RFC 7009 token revocation", "client-initiated-revocation", "client-initiated revocation"],
  },
  "extension-profiles": {
    question: "Does your product claim support for any companion or extension profile?",
    roles: ALL,
    citations: [
      cites(143, "A profile imposes no requirement on an implementation that does not claim it."),
      cites(
        2896,
        "PDPP capabilities beyond this specification (for example, search or aggregation interfaces) are defined in companion profiles"
      ),
    ],
    optional: ["extension-profiles"],
  },
  "evidence-profiles": {
    question: "Can your product supply or verify record evidence from a supported profile?",
    roles: [RS, CLIENT],
    citations: [
      cites(416, "MAY carry an `evidence` member."),
      cites(466, "A resource server that implements no evidence type delivers no evidence and still conforms."),
    ],
    optional: ["record-evidence"],
  },
  "provider-actions": {
    question: "Does your product offer provider actions such as posting or editing alongside data access?",
    roles: [RS],
    citations: [
      cites(
        1975,
        "Provider-defined permissions continue to govern actions such as posting, sending, editing, and deleting."
      ),
      cites(1977, "the RS MUST enforce the resolved grant independently of provider action permission."),
    ],
    optional: ["action-receipt"],
    conditions: [
      when(
        1975,
        "Provider-defined permissions continue to govern actions such as posting, sending, editing, and deleting"
      ),
      when(1979, "When an operation needs both permissions"),
      when(1983, "return a minimal action receipt"),
      when(1985, "If the action response would disclose unauthorized data"),
    ],
    retain: ["8.2-1", "8.2-2", "8.2-3"],
  },
  "live-passthrough": {
    question: "Does your personal server fetch data live from the source instead of reading a stored copy?",
    roles: SERVER,
    citations: [
      cites(
        231,
        "when the personal server does not hold a copy and reads from the platform to fulfill a downstream request"
      ),
    ],
    conditions: [
      when(
        231,
        "when the personal server does not hold a copy and reads from the platform to fulfill a downstream request"
      ),
    ],
  },
  "multiple-http-contracts": {
    question: "Does your product support more than one version of the HTTP contract?",
    roles: [RS, CLIENT],
    citations: [
      cites(
        2482,
        "It MUST NOT change that selection merely because a later document or another HTTP contract becomes available."
      ),
      cites(2492, "An RS MUST reject use under another contract with HTTP 400 and error code `invalid_cursor`."),
    ],
    optional: ["multiple-http-contracts"],
  },
  "non-expiring-tokens": {
    question: "Can your deployment issue any access token that has no expiration?",
    roles: SERVER,
    citations: [cites(2000, "Omitted when the token has no expiration.")],
    optional: ["non-expiring-tokens"],
    conditions: [when(2736, "when the access token has no expiration")],
  },
  "multi-grant-credentials": {
    question: "Can one credential cover several grants?",
    roles: SERVER,
    citations: [
      cites(
        2542,
        "Ends one grant among several that share a credential without revoking that credential or ending the other grants."
      ),
    ],
    optional: ["multi-grant-credentials"],
    conditions: [
      when(1421, "For a credential that a companion binding defines to cover several grants"),
      when(2777, "Ending one grant among several that share a credential"),
    ],
  },
  par: {
    question: "Does your authorization server support pushed authorization requests (PAR)?",
    roles: [AS],
    citations: [
      cites(1232, "including pushed authorization requests and noninteractive requests"),
      cites(2751, "Production deployments SHOULD use Pushed Authorization Requests (PAR, RFC 9126)."),
    ],
  },
  expansions: {
    question: "Does your resource server expand advertised relationships in read responses?",
    roles: [RS],
    citations: [cites(2243, "it is only expandable if declared under `query.expand`.")],
    optional: ["owner-current-capability-expansion"],
  },
  "multi-resource": {
    question: "Does one resource server serve more than one source?",
    roles: [RS],
    citations: [
      cites(
        2038,
        "A resource server that serves several sources publishes one metadata document per resource identifier"
      ),
    ],
  },
  "signed-blob-redirect": {
    question: "Does your resource server redirect blob downloads to addresses that expire?",
    roles: [RS],
    citations: [cites(2597, "Gives a redirect's signed URL an expiry no later than the positive-status cache expiry")],
    optional: ["signed-url-blob-delivery"],
  },
  "owner-narrowing": {
    question: "Can owners narrow optional streams or fields before approving access?",
    roles: [AS],
    citations: [cites(1250, "The AS MAY let the owner remove optional streams and narrow retained streams")],
  },
  "declaration-retrieval": {
    question: "Does your authorization server retrieve a source declaration over the network from a declaration pointer?",
    roles: [AS],
    citations: [
      cites(
        934,
        "An authorization server accepts a source declaration only through explicit owner or operator onboarding, an installed catalog, an accepted registry entry, or explicit local provisioning."
      ),
      cites(942, "When retrieving a declaration, the authorization server MUST use HTTPS without ambient credentials."),
    ],
    optional: ["declaration-retrieval"],
    conditions: [
      when(942, "When retrieving a declaration"),
      when(942, "a declaration that requires automatic retrieval of a remote schema"),
      when(942, "when any check fails"),
      when(944, "immediately before each connection attempt, including each redirect hop"),
    ],
  },
} as const satisfies Readonly<Record<string, GuidedCapability>>;

export type GuidedItem = keyof typeof GUIDED_CAPABILITIES;
export type GuidedCapabilityAnswers = Readonly<Partial<Record<GuidedItem, boolean | null>>>;

export const isGuidedItem = (item: unknown): item is GuidedItem =>
  typeof item === "string" && Object.hasOwn(GUIDED_CAPABILITIES, item);

export const GUIDED_ITEMS = Object.entries(GUIDED_CAPABILITIES) as readonly (readonly [GuidedItem, GuidedCapability])[];

/** Never drop an unconditional duty, or infer feature absence from a similar phrase. */
export function matchesGuidedCapability(capability: GuidedCapability, record: RequirementRecord): boolean {
  const { trigger } = record;
  if (
    trigger.kind === "unconditional" ||
    record.level === "should" ||
    record.level === "should-not" ||
    capability.retain?.includes(record.id)
  ) {
    return false;
  }
  return trigger.kind === "optional-capability"
    ? (capability.optional?.includes(trigger.capability) ?? false)
    : (capability.conditions?.some(
        ({ coreLine, condition }) => coreLine === trigger.coreLine && condition === trigger.condition
      ) ?? false);
}

/** A No narrows scheduling only. It never establishes a product verdict or applicability evidence. */
export function guidedDeselection(record: RequirementRecord, answers: GuidedCapabilityAnswers): GuidedItem | undefined {
  return GUIDED_ITEMS.find(
    ([item, capability]) =>
      answers[item] === false &&
      capability.roles.some((role) => role === record.role) &&
      matchesGuidedCapability(capability, record)
  )?.[0];
}
