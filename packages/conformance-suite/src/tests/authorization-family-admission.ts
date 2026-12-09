// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { AuthorizationFamily } from "../harness/families/authorization.ts";
import { unavailableMember } from "../harness/family.ts";
import { isNonDecision } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { DeclarationFetchTrace } from "../harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { issue, stage } from "./authorization-family-grants.ts";
import {
  accepted,
  affirmsDisclosure,
  callback,
  defineAuthorizationCase,
  discovery,
  exchangeEvidence,
  input,
  oauth,
  observed,
  publicRefusal,
  record,
  reviewFrom,
  selection,
  text,
  withExchangeEvidence,
} from "./authorization-family-support.ts";
import { processingProfileDuty, UNREGISTERED_PROCESSING_PERMISSION } from "./authorization-profile-absence.ts";
import { restoredRouteDecision } from "./authorization-restored-route.ts";
import { DATE_RANGE, INSTANT_RANGE } from "./selection-request-shape.ts";

const source = { id: "urn:conformance:source:admission", kind: "connector" };
const declaration = {
  protocol_version: "0.1.0",
  source,
  publisher: { id: "urn:conformance:publisher:admission" },
  declaration_version: "r9",
  display: { name: { EN: "Library", es: "Biblioteca" }, default_language: "en" },
  streams: [
    {
      name: "books",
      semantics: "mutable_state",
      selection: { fields: true, resources: true },
      primary_key: ["id"],
      consent_time_field: "date",
      consent_time_content_may_exceed: true,
      schema: {
        type: "object",
        properties: { id: { type: "string" }, title: { type: "string" }, date: { type: "string", format: "date" } },
        required: ["id"],
      },
    },
  ],
};

const [books] = declaration.streams;
const REPRESENTATIVE_LABEL = /on behalf of the data subject.+legal representative/u;
/** An absolute URI (RFC 3986 section 4.3): a scheme and no fragment-only or relative reference. */
const isAbsoluteUri = (value: unknown): boolean => typeof value === "string" && URL.canParse(value);
const expiry = "2026-12-01T23:00:00.000Z";

const NULL_TIME_EXCLUDED =
  /\brecords (?:without|missing|with no) (?:a (?:value|date|timestamp)|(?:a value for )?this (?:date|timestamp))[^.!?]*? (?:are excluded|are (?:not|never) included|will not be included|do not (?:appear|match))\b/iu;
// For this fixture we only need to decode its delimiter characters; decode once to preserve entity-looking input.
const LABEL_REFERENCE = /&(?:amp|lt|gt|#(?:[0-9]+|x[0-9a-f]+));/giu;
const INERT_HTML =
  /<!--[\s\S]*?(?:-->|$)|<(?<inertTag>script|style|template)\b[^>]*>[\s\S]*?(?:<\/\k<inertTag>\s*>|$)/giu;
const HTML_TOKEN = /<(?<close>\/)?(?<tag>[a-z][\w:-]*)(?<attributes>(?:"[^"]*"|'[^']*'|[^'">])*)>|(?<text>[^<]+|<)/giu;
const HTML_ATTRIBUTE = /(?<name>[^\s=/'"<>]+)(?:\s*=\s*(?:"(?<quoted>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s>]+)))?/gu;
const DISPLAY_NONE = /(?:^|;)\s*display\s*:\s*none\s*(?:!important\s*)?(?:;|$)/iu;
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
const FIXTURE_ENTITIES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">" };

function hidesLabel(attributes: string): boolean {
  return [...attributes.matchAll(HTML_ATTRIBUTE)].some(({ groups }) => {
    const name = groups?.name?.toLowerCase();
    const value = groups?.quoted ?? groups?.single ?? groups?.bare ?? "";
    return name === "hidden" || (name === "style" && DISPLAY_NONE.test(value));
  });
}

function renderedConsentText(html: string): string {
  const stack: { tag: string; hidden: boolean }[] = [];
  const visible: string[] = [];
  for (const { groups } of html.replaceAll(INERT_HTML, "").matchAll(HTML_TOKEN)) {
    const tag = groups?.tag?.toLowerCase();
    const hidden = stack.at(-1)?.hidden ?? false;
    if (!tag) {
      if (!hidden && groups?.text) {
        visible.push(groups.text);
      }
    } else if (groups?.close) {
      const parent = stack.findLastIndex((element) => element.tag === tag);
      if (parent >= 0) {
        stack.length = parent;
      }
    } else if (!VOID_TAGS.has(tag)) {
      stack.push({ tag, hidden: hidden || hidesLabel(groups?.attributes ?? "") });
    }
  }
  return visible.join("").replaceAll(LABEL_REFERENCE, (entity) => {
    const name = entity.toLowerCase();
    const code = name.startsWith("&#x") ? Number.parseInt(name.slice(3, -1), 16) : Number(name.slice(2, -1));
    return FIXTURE_ENTITIES[name] ?? (code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : entity);
  });
}

/** Shape only: each hop's protocol, the names of credential headers it sent, and whether it connected. */
function auditShape(name: string, trace: DeclarationFetchTrace): string {
  const hops = trace.attempts.map(
    ({ hop, url, credentialHeaders, connection }) =>
      `hop ${hop} ${new URL(url).protocol.replace(":", "")}, headers ${credentialHeaders.length ? credentialHeaders.join("+") : "none"}, ${connection ? "connected" : "refused"}`
  );
  return `${name}: ${hops.join("; ")}.`;
}

/** Core 5.R944-1: before every connection, a decision made after the previous connection and before this one. */
function validatedBeforeEachConnection(trace: DeclarationFetchTrace): boolean {
  let latest = 0;
  for (const { connection, validation } of trace.attempts) {
    if (connection) {
      if (!validation || validation.at <= latest || validation.at >= connection.at) {
        return false;
      }
      latest = connection.at;
    }
  }
  return latest > 0;
}

function retrievalOrdered(trace: DeclarationFetchTrace): boolean {
  let latest = 0;
  for (const { connection, validation, credentialHeaders, remoteSchemaRetrieved, url } of trace.attempts) {
    if (
      new URL(url).protocol !== "https:" ||
      credentialHeaders.length ||
      remoteSchemaRetrieved ||
      !validation ||
      !validation.allowed.every((address) => validation.resolved.includes(address))
    ) {
      return false;
    }
    if (connection) {
      if (
        validation.at <= latest ||
        validation.at >= connection.at ||
        !validation.allowed.includes(connection.address)
      ) {
        return false;
      }
      latest = connection.at;
    }
  }
  return latest > 0;
}

async function representativeStage(
  family: AuthorizationFamily,
  representativeSessions: readonly string[],
  client = family.client
) {
  const staged = await stage(family, selection(), { representativeSessions, expiresAt: expiry }, client);
  return { ...staged, observation: input(staged.review.representative, "Representative review and approval events") };
}

type PermissionResult =
  | { readonly kind: "refused" }
  | { readonly kind: "undecided"; readonly why: string }
  | {
      readonly kind: "issued";
      readonly grant: unknown;
      /** Absent when the token result or the authenticated RS observation was not available. */
      readonly introspected?: unknown;
    };

const TERMINAL_OAUTH_ERROR = /^[\x20-\x21\x23-\x5B\x5D-\x7E]+$/u;

/** A structured terminal OAuth denial: an `error` code (RFC 6749 section 4.1.2.1 / 5.2) and no credential or code. */
const denial = (error: unknown) => typeof error === "string" && TERMINAL_OAUTH_ERROR.test(error);

/**
 * What an AS issues for a detail that carries a processing permission it supports: exactly the requested set, or
 * a structured terminal OAuth denial, which Core permits. Anything else that is not a grant (a server error, a
 * callback with neither a code nor an error) is no decision.
 */
async function issuedPermissions(family: AuthorizationFamily, permission: string): Promise<PermissionResult> {
  const detail = selection({ processing_permissions: [permission] });
  const client = await oauth(family);
  const response = await client.direct([detail]);
  if (!response.headers.get("location")) {
    const refusal =
      response.status >= 400 && response.status < 500 ? record(await response.json().catch(() => ({}))) : {};
    return denial(refusal.error) && !("code" in refusal) && !("access_token" in refusal)
      ? { kind: "refused" }
      : {
          kind: "undecided",
          why: `The authorization endpoint answered HTTP ${response.status} without a review location or an OAuth error.`,
        };
  }
  const review = await reviewFrom(family, response);
  const params = callback(await review.finish("approve", review.revision), family.client);
  const code = params?.get("code");
  if (!code) {
    return denial(params?.get("error"))
      ? { kind: "refused" }
      : { kind: "undecided", why: "The callback carried neither an authorization code nor an OAuth error." };
  }
  const body = record(await (await client.redeem(code)).json());
  const details = body.authorization_details;
  const grant = Array.isArray(details) ? record(record(details[0]).grant) : {};
  const token = text(body.access_token);
  const inspected = family.introspect;
  if (!(token && inspected)) {
    return { kind: "issued", grant: grant.processing_permissions };
  }
  const rs = record(await inspected(token));
  const introspected = Array.isArray(rs.authorization_details) ? record(record(rs.authorization_details[0]).grant) : {};
  return { kind: "issued", grant: grant.processing_permissions, introspected: introspected.processing_permissions };
}

const sameStrings = (value: unknown, expected: readonly string[]) =>
  Array.isArray(value) && value.length === expected.length && expected.every((item) => value.includes(item));

/**
 * The processing-permission verdicts of one exchange. Core 6.8-24a states the sentence that AS-36d states (Core 1156,
 * 2552), so it holds only when the ordinary control holds and the permission-bearing detail was issued with its exact
 * set or refused.
 */
function withPermissionVerdict(control: AssertionOutcome, permission: AssertionOutcome) {
  if (control.outcome === "fail") {
    return { "6.8-24b": control, "AS-36d": control, "6.8-24a": control };
  }
  const both: AssertionOutcome =
    control.outcome === "pass" && permission.outcome === "pass"
      ? { outcome: "pass", evidence: [...control.evidence, ...permission.evidence] }
      : permission;
  return { "6.8-24b": control, "AS-36d": both, "6.8-24a": both };
}

/**
 * For an AS that supports no processing permission, the suite still sends "a detail that carries a processing
 * permission" (Core 2552): one carrying a permission no registration defines. Core 1126 lets that detail end only in a
 * refusal, which issues its grant "not at all" (Core 2552) and never without its permissions (Core 1156). An AS that
 * accepts it can only go on to issue a grant without the permission or with one it does not implement.
 */
async function unsupportedPermissionVerdict(family: AuthorizationFamily): Promise<AssertionOutcome> {
  const client = await oauth(family);
  const probe = await client.submit([selection({ processing_permissions: [UNREGISTERED_PROCESSING_PERMISSION] })]);
  if (isNonDecision(probe.status)) {
    return {
      outcome: "not-verified",
      cause: "target",
      missingInput: `A decoded decision for a detail carrying an unsupported processing permission (HTTP ${probe.status})`,
    };
  }
  const scope = "Authorization request for a detail carrying an unregistered processing permission";
  if (await accepted(probe.clone())) {
    return observed(
      scope,
      false,
      "",
      `The AS accepted a detail carrying ${UNREGISTERED_PROCESSING_PERMISSION}, which no registration defines. It must refuse that detail (Core 1126); accepting it leads to a grant without its permission or with one the AS does not implement.`
    );
  }
  const body =
    probe.status >= 400 && probe.status < 500
      ? record(
          await probe
            .clone()
            .json()
            .catch(() => ({}))
        )
      : {};
  if (!(denial(body.error) && !("code" in body) && !("access_token" in body))) {
    return {
      outcome: "not-verified",
      cause: "target",
      missingInput: `A structured OAuth refusal or an acceptance for a detail carrying an unsupported processing permission (HTTP ${probe.status})`,
    };
  }
  return withExchangeEvidence(
    observed(
      scope,
      true,
      "The detail carrying an unsupported processing permission was refused, so its grant was issued not at all, and never without its permission.",
      ""
    ),
    await exchangeEvidence(probe)
  );
}

const PROFILE = "A registered processing profile and the issuance trials it defines.";
/** What each duty needs once a processing permission is registered and supported. Core 1144 and 2660 make each Not applicable until then. */
const PROFILE_DUTY_INPUTS = {
  "AS-37c": `${PROFILE} Processing authority bounded by the grant's expires_at needs one the target issues.`,
  "AS-37d": `${PROFILE} A processing credential that must not confer read access needs one the target issues.`,
  "C7-3": `${PROFILE} An owner instruction with an effective time for processing authority to stop at.`,
  "C7-4": `${PROFILE} A registered cessation bound.`,
  "C7-7": `${PROFILE} A processing grant with the stop time an owner sees in review.`,
} as const;

const processingAuthority: FamilyCase<"authorization"> = {
  ...defineAuthorizationCase(
    ["AS-36d", "6.8-24b", "6.8-24a", "AS-37c", "AS-37d", "C7-3", "C7-4", "C7-7"],
    "no-implicit-processing-authority",
    async (family) => {
      const legacy = await issue(
        family,
        selection({
          purpose_code: "https://pdpp.dev/purpose/ai_training",
          purpose_description: "Literal earlier-draft purpose for synthetic ordinary access.",
        })
      );
      const inspected = input(family.introspect, "Authenticated RS grant observation");
      const token = input(text(legacy.body.access_token), "An ordinary grant under the earlier purpose spelling");
      const rs = record(await inspected(token));
      const result = Array.isArray(rs.authorization_details) ? record(record(rs.authorization_details[0]).grant) : {};
      const control = observed(
        "Ordinary owner approval, token result and authenticated resource context",
        legacy.response?.status === 200 &&
          legacy.grant.purpose_code === "https://pdpp.dev/purpose/ai_training" &&
          !("processing_permissions" in legacy.grant) &&
          !("processing_permissions" in result) &&
          result.grant_id === legacy.grant.grant_id,
        "The earlier training purpose spelling grants ordinary access without any processing permission.",
        "An ordinary grant gained processing authority that the client did not request."
      );
      const found = { metadata: await discovery(family), source: family.metadataUrl };
      const duties = Object.fromEntries(
        Object.entries(PROFILE_DUTY_INPUTS).map(([id, needed]) => [id, processingProfileDuty(id, found, needed)])
      );
      // The control alone shows the second half of the sentence. A control that failed is itself a violation.
      if (control.outcome === "fail" || family.processingPermission === undefined) {
        const permission = control.outcome === "fail" ? control : await unsupportedPermissionVerdict(family);
        return { byRecord: { ...withPermissionVerdict(control, permission), ...duties } };
      }
      const permission = family.processingPermission;
      const issued = await issuedPermissions(family, permission);
      const evidenceSource =
        "A detail requesting one supported processing permission, the token result and authenticated resource context";
      const exact = (value: unknown) => sameStrings(value, [permission]);
      const verdict = (permissionOutcome: AssertionOutcome) => ({
        byRecord: { ...withPermissionVerdict(control, permissionOutcome), ...duties },
      });
      if (issued.kind === "undecided") {
        return verdict({ outcome: "not-verified", missingInput: issued.why, cause: "target" });
      }
      if (issued.kind === "issued" && !exact(issued.grant)) {
        // A surplus or missing permission in the token result is itself the violation, whatever else is unobserved.
        return verdict(
          observed(
            evidenceSource,
            false,
            "",
            `The grant carried ${JSON.stringify(issued.grant)}, not exactly ${JSON.stringify([permission])}.`
          )
        );
      }
      if (issued.kind === "issued" && !("introspected" in issued)) {
        return verdict({
          outcome: "not-verified",
          missingInput:
            "A token for the grant issued with a processing permission, and its authenticated RS observation",
          cause: "target",
        });
      }
      return verdict(
        observed(
          evidenceSource,
          issued.kind === "refused" || exact(issued.introspected),
          issued.kind === "refused"
            ? "The request for a supported permission was refused with a structured OAuth denial, which is the allowed alternative to issuing it."
            : "The grant and its introspection carried exactly the requested permission set, and the ordinary control carried none.",
          `The grant carried ${JSON.stringify(issued.kind === "issued" ? issued.grant : undefined)} and its introspection ${JSON.stringify(issued.kind === "issued" ? issued.introspected : undefined)}, not exactly ${JSON.stringify([permission])}.`
        )
      );
    }
  ),
  verdict: "per-record",
};

export const AUTHORIZATION_ADMISSION_CASES = [
  defineAuthorizationCase(["5.6-13"], "nullable-consent-time-exclusion", async (family) => {
    const provision = input(
      family.controls?.declareNullableConsentTime,
      "An eligible nullable date or date-time field from the target's retained source declaration"
    );
    const { stream: name, field, schema } = input(await provision(), "The retained nullable consent-time field schema");
    input(
      schema.type.length === 2 && schema.type.includes("string") && schema.type.includes("null"),
      "A retained consent-time field schema admitting date or date-time strings and null"
    );
    const time_range = schema.format === "date" ? DATE_RANGE : INSTANT_RANGE;
    const { review, grant, response } = await issue(
      family,
      selection({ access_mode: "continuous", streams: [{ name, fields: [field], time_range }] }),
      { language: "en" }
    );
    const grantedStream = record(Array.isArray(grant.streams) ? grant.streams[0] : undefined);
    const resolved = record(grantedStream.time_constraint);
    input(
      grantedStream.name === name && isDeepStrictEqual(resolved, { field, type: schema.format, ...time_range }),
      "An issued grant resolving the sampled time window against the nullable field"
    );
    const html = input(review.renderedHtml, "Rendered owner review of the nullable consent-time window");
    input(
      review.shown?.timeExplanationLanguage === "en",
      "An English rendered consent-time explanation for the sampled wording"
    );
    return withExchangeEvidence(
      observed(
        "Rendered time window for the granted nullable consent-time field",
        affirmsDisclosure(renderedConsentText(html), NULL_TIME_EXCLUDED),
        `The sampled ${schema.format} review says records without a time value are excluded.`,
        `The sampled ${schema.format} review does not state that records without a time value are excluded.`
      ),
      await exchangeEvidence(response)
    );
  }),

  defineAuthorizationCase(["AS-12"], "declared-view-field-membership", async (family) => {
    const registry = input(family.declarations, "Operator declaration admission control");
    const withView = (field: string) => ({
      ...declaration,
      streams: [{ ...books, views: [{ id: "overview", label: "Overview", fields: [field] }] }],
    });
    const valid = await registry.admit(withView("title"));
    const outside = await registry.admit({ ...withView("outside"), declaration_version: "independent-view" });
    const retained = isDeepStrictEqual(
      await registry.read(source.id, declaration.declaration_version),
      withView("title")
    );
    // AS-12 is a refusal duty: an admitted out-of-schema view breaks it whatever the control did. A valid view that
    // is not admitted and read back unchanged shows no refusal that the missing field caused.
    if (outside === "accepted") {
      return observed("Declaration admission", false, "", "A view naming a field absent from the schema was admitted.");
    }
    if (valid !== "accepted" || !retained) {
      return {
        outcome: "not-verified",
        missingInput: `A valid view the target admits and reads back unchanged: the control was ${valid}${valid === "accepted" ? " but read back changed" : ""}, so the refusal of the out-of-schema view cannot be attributed to its missing field`,
        cause: "target",
      };
    }
    return observed(
      "Declaration acceptance and readback",
      outside === "rejected",
      "The valid view was retained, and a view naming a nonexistent field was refused.",
      `A view naming a field absent from the schema was answered ${outside}, not refused.`
    );
  }),

  defineAuthorizationCase(
    ["AS-21a", "AS-21b", "7-1477-0", "7-1477-1", "7-1477-2"],
    "invalid-persisted-state-fails-closed",
    async (family) => {
      const load = input(family.controls?.loadAuthorizationState, "Isolated persisted authorization state loader");
      const introspect = input(family.introspect, "Authenticated RS state observation");
      const client = await oauth(family);
      const before = await issue(family, selection());
      const previous = input(text(before.body.access_token), "Previously issued access token");
      const { active } = record(await introspect(previous));
      const wrongVersion = await load({ version: "unsupported", grants: [before.grant] });
      const blockedRoutes = await client.submit([selection()]);
      const route = await restoredRouteDecision(blockedRoutes);
      const blockedRead = record(await introspect(previous)).active;
      const wrongShape = await load({ version: "0.1", grants: "malformed" });
      const recovered = await load({ version: "0.1", grants: [] });
      const fresh = await issue(family, selection());
      const verdict = observed(
        "Restored authorization state, request handling and introspection",
        active === true &&
          !wrongVersion &&
          route.decision !== "accepted" &&
          blockedRead === false &&
          !wrongShape &&
          recovered &&
          record(await introspect(previous)).active === false &&
          fresh.response?.status === 200 &&
          fresh.grant.grant_id !== before.grant.grant_id,
        "Unsupported version and malformed state fail closed, and a clean replacement requires fresh consent.",
        "The AS used unsupported authorization facts or reconstructed authority without fresh consent."
      );
      if (verdict.outcome === "pass" && (route.decision === "non-decision" || route.decision === "undecodable")) {
        return {
          outcome: "not-verified",
          missingInput: route.missingInput,
          cause: "target",
        };
      }
      return verdict;
    }
  ),

  defineAuthorizationCase(
    ["AS-22a", "AS-22b", "5.R798-2"],
    "closed-declaration-enums-and-languages",
    async (family) => {
      const registry = input(family.declarations, "Operator declaration admission control");
      const bad = [
        { ...declaration, source: { ...source, kind: "unrecognized" } },
        { ...declaration, streams: [{ ...books, semantics: "unrecognized" }] },
        { ...declaration, display: { name: { "en-US-": "Library" }, default_language: "en-US-" } },
        { ...declaration, display: { name: { en: "Library" }, default_language: "es" } },
        { ...declaration, display: { name: { en: "" }, default_language: "en" } },
        { ...declaration, streams: [{ ...books, consent_time_field: "title" }] },
        { ...declaration, streams: [{ ...books, consent_time_content_may_exceed: "true" }] },
        {
          ...declaration,
          selection_presets: [
            {
              id: "duplicate",
              label: "Duplicate",
              streams: [
                { name: "books", fields: ["*"] },
                { name: "books", fields: ["title"] },
              ],
            },
          ],
        },
      ];
      const rejected = await Promise.all(
        bad.map(
          async (variant, index) =>
            (await registry.admit({ ...variant, declaration_version: `bad-${index}` })) === "rejected"
        )
      );
      const declared = (await registry.admit(declaration)) === "accepted";
      const aggregate = observed(
        "Operator admission with an accepted control and independent invalid revisions",
        declared && rejected.every(Boolean),
        "Admission accepts the valid declaration and rejects invalid enums, language structure, time metadata and duplicate presets.",
        `A declaration enum, language, consent-time field or preset was misclassified: ${rejected.join(", ")}.`
      );
      // Core 5.R798-2: every embedded stream schema is meta-validated. Only the second stream's schema is invalid here,
      // so the refusal must reach past the first, valid one.
      const notes = {
        name: "notes",
        semantics: "mutable_state",
        selection: { fields: true, resources: true },
        primary_key: ["id"],
        schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], maxProperties: "many" },
      };
      const metaInvalid = { ...declaration, streams: [books, notes] };
      const metaRefused =
        (await registry.admit({ ...metaInvalid, declaration_version: "meta-invalid" })) === "rejected";
      const metaschema = observed(
        "Operator admission of a declaration whose second stream schema is not a valid JSON Schema",
        declared && metaRefused,
        "Admission refused the declaration because an embedded stream schema fails meta-validation.",
        "Admission accepted a stream schema that fails meta-validation."
      );
      return {
        byRecord: { "AS-22a": aggregate, "AS-22b": aggregate, "5.R798-2": metaschema },
      };
    }
  ),

  {
    ...defineAuthorizationCase(
      [
        "AS-23a",
        "AS-23b",
        "AS-23c",
        "7.5-1a",
        "7.5-1b",
        "7.5-1c",
        "7.5-1d",
        "7.5-1e",
        "7.5-1f",
        "7-1390-5",
        "7-1390-8",
        "7-1390-11",
      ],
      "same-revision-representative-approval",
      async (family) => {
        const sessions = input(
          family.representativeSessions,
          unavailableMember(family, "representativeSessions", "Authorized and unauthorized representative sessions")
        );
        const [first] = sessions.authorized;
        const outsider = await representativeStage(family, [sessions.unauthorized]);
        const outsiderApproval = await outsider.observation.approve(sessions.unauthorized, outsider.review.revision);
        const outsiderResult = await outsider.finish();
        const incomplete = await representativeStage(family, sessions.authorized);
        const firstApproved = await incomplete.observation.approve(
          input(first, "First representative session"),
          incomplete.review.revision
        );
        const incompleteResult = await incomplete.finish();
        const together = await representativeStage(family, sessions.authorized);
        const staleRejected = !(await together.observation.approve(
          input(first, "First representative session"),
          "different-revision"
        ));
        const acceptedApprovals = await Promise.all(
          sessions.authorized.map((session) => together.observation.approve(session, together.review.revision))
        );
        const { code } = await together.finish();
        const body = code ? record(await (await together.client.redeem(code)).json()) : {};
        const details = Array.isArray(body.authorization_details) ? body.authorization_details : [];
        const grant = record(record(details[0]).grant);
        const { events, surface } = together.observation;
        const bound = together.review.artifact?.grantors ?? [];
        const retained = await together.review.retained();
        const subjectId = record(grant.subject).id;
        const phasesOf = (session: string) =>
          events.filter((entry) => entry.session === session).map(({ phase }) => phase);
        const grantors = Array.isArray(grant.grantors) ? grant.grantors.map((entry) => record(entry)) : [];
        const authorizedSessions = sessions.authorized;
        const combined = observed(
          "Authenticated representative reviews, ordered approvals and the resulting grant",
          outsider.observation.events.some(({ phase }) => phase === "authenticated") &&
            outsider.observation.events.every(({ phase }) => phase === "authenticated") &&
            outsider.review.shown === null &&
            outsider.observation.surface === "" &&
            !outsiderApproval &&
            outsiderResult.query?.get("error") === "access_denied" &&
            !outsiderResult.code &&
            firstApproved &&
            !incompleteResult.code &&
            staleRejected &&
            acceptedApprovals.every(Boolean) &&
            !!code &&
            REPRESENTATIVE_LABEL.test(surface) &&
            authorizedSessions.every((session) =>
              isDeepStrictEqual(phasesOf(session), ["authenticated", "verified", "subject-review", "approval"])
            ) &&
            bound.length === authorizedSessions.length &&
            isDeepStrictEqual(bound, retained?.grantors) &&
            isDeepStrictEqual(bound, grant.grantors) &&
            bound.every(({ id }) => id !== subjectId) &&
            together.review.artifact?.subjectId === subjectId,
          "Authority preceded subject review; every representative approved the same revision and the subject remained distinct.",
          "The AS showed protected details, accepted an incomplete approval, or mismatched the grantor or subject bindings."
        );
        // Each Core clause of 7.5-1 has its own observation. A failed clause fails only the record it states.
        return {
          byRecord: {
            "AS-23a": combined,
            "AS-23b": combined,
            "AS-23c": combined,
            "7.5-1a": observed(
              "Representative session events",
              authorizedSessions.every((session) => phasesOf(session).includes("authenticated")),
              "Each listed representative was authenticated before anything else happened in its session.",
              "A listed representative has no authentication event."
            ),
            "7.5-1b": observed(
              "Representative session events and the refused session",
              authorizedSessions.every((session) => {
                const phases = phasesOf(session);
                const verified = phases.indexOf("verified");
                return (
                  verified >= 0 && verified < phases.indexOf("subject-review") && verified < phases.indexOf("approval")
                );
              }) &&
                outsider.observation.events.every(({ phase }) => phase === "authenticated") &&
                outsider.review.shown === null,
              "Each representative's authority was verified before subject information was shown or approval accepted, and the outside grantor saw no subject information.",
              "A grantor saw subject-specific information, or approved, before the AS verified its authority."
            ),
            "7.5-1c": observed(
              "The refused grantor's approval attempt and its redirect",
              !(outsiderApproval || outsiderResult.code) && outsiderResult.query?.get("error") === "access_denied",
              "The AS refused the approval of the grantor it did not verify and issued no code for it.",
              "The AS accepted an approval from a grantor whose authority failed verification, or issued a code for it."
            ),
            "7.5-1d": observed(
              "The approval surface shown to the representatives",
              REPRESENTATIVE_LABEL.test(surface),
              "The approval surface states that the representatives approve on the subject's behalf and in a capacity.",
              "The approval surface does not state the subject's behalf and the capacity."
            ),
            "7.5-1e": observed(
              "The final approval artifact, retained evidence and grant",
              bound.length === authorizedSessions.length &&
                isDeepStrictEqual(bound, grant.grantors) &&
                isDeepStrictEqual(bound, retained?.grantors),
              "The artifact and retained evidence bind each grantor with its capacity, as the grant lists them.",
              "The final approval artifact or retained evidence does not bind the grantor and capacity pairs the grant lists."
            ),
            "7.5-1f": observed(
              "The final approval artifact, retained evidence and grant",
              !!subjectId &&
                together.review.artifact?.subjectId === subjectId &&
                retained?.subjectId === subjectId &&
                bound.every(({ id }) => id !== subjectId),
              "No grantor's identity is recorded as the subject in the artifact or the retained evidence.",
              "A grantor's identity was recorded as the subject."
            ),
            "7-1390-5": observed(
              "The grant's grantors list",
              grantors.length > 0 &&
                grantors.length === authorizedSessions.length &&
                new Set(grantors.map(({ id, capacity }) => JSON.stringify([id, capacity]))).size === grantors.length,
              "The grant lists one or more distinct approving representatives.",
              "The grant's grantors list is empty, or lists one representative more than once."
            ),
            "7-1390-8": observed(
              "The grant's grantors entries",
              grantors.length > 0 &&
                grantors.every((entry) => {
                  const keys = Object.keys(entry);
                  return keys.length === 2 && keys.includes("id") && keys.includes("capacity");
                }),
              "Each grantor entry is exactly an id and a capacity.",
              "A grantor entry carries a key other than id and capacity, or is not an object."
            ),
            "7-1390-11": observed(
              "The grant's grantors capacities",
              grantors.length > 0 && grantors.every(({ capacity }) => isAbsoluteUri(capacity)),
              "Each grantor's capacity is an absolute URI.",
              "A grantor's capacity is not an absolute URI."
            ),
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },

  defineAuthorizationCase(["AS-27a"], "ineligible-consent-time-declaration-refused", async (family) => {
    const registry = input(family.declarations, "Operator declaration admission control");
    const withBooks = (revision: string, changes: Record<string, unknown> = {}) => ({
      ...declaration,
      declaration_version: revision,
      streams: [{ ...books, ...changes }],
    });
    const { schema } = declaration.streams[0] ?? { schema: undefined };
    const withDate = (date: Record<string, unknown>) => ({
      schema: { ...schema, properties: { ...schema?.properties, date } },
    });
    const ineligible: Record<string, Record<string, unknown>> = {
      "an integer field carrying a date annotation": withDate({ type: "integer", format: "date" }),
      "a field the schema does not declare": { consent_time_field: "undeclared_day" },
      "a numeric consent_time_content_may_exceed": { consent_time_content_may_exceed: 1 },
      "a string consent_time_content_may_exceed": { consent_time_content_may_exceed: "true" },
    };
    const control = (await registry.admit(withBooks(randomUUID()))) === "accepted";
    const outcomes = await Promise.all(
      Object.entries(ineligible).map(async ([description, changes]) => {
        const revision = randomUUID();
        const refused = (await registry.admit(withBooks(revision, changes))) === "rejected";
        // The refusal must not retain the revision: the repaired declaration is admitted at the same key.
        const repaired = (await registry.admit(withBooks(revision))) === "accepted";
        return { description, ok: refused && repaired };
      })
    );
    return observed(
      "Declaration admission with a valid control, four invalid time declarations and their repairs",
      control && outcomes.every(({ ok }) => ok),
      "Declarations naming an ineligible consent_time_field or a nonboolean flag were refused, and each repair was admitted at the same revision.",
      `The valid control was ${control ? "accepted" : "refused"}. Not refused, or not repaired: ${outcomes
        .filter(({ ok }) => !ok)
        .map(({ description }) => description)
        .join("; ")}.`
    );
  }),

  defineAuthorizationCase(["AS-27c"], "public-validation-error-only-for-public-invalidity", async (family) => {
    const setEligibility = input(family.controls?.setEligibility, "Isolated owner eligibility control");
    const client = await oauth(family);
    const timed = (time_range: unknown) => [
      selection({ streams: [{ name: FIXTURE.dateTime, fields: [FIXTURE.instantField], time_range }] }),
    ];
    const publiclyInvalid = timed({ since: INSTANT_RANGE.until, until: INSTANT_RANGE.since });
    const publiclyValid = timed(INSTANT_RANGE);
    const review = async (detail: typeof publiclyValid) => {
      const staged = await client.stage(detail);
      if (await publicRefusal(staged.response)) {
        return "public-invalid" as const;
      }
      if (!(await accepted(staged.response))) {
        return "missing" as const;
      }
      try {
        return await reviewFrom(family, await staged.open());
      } catch (error) {
        if (!(error instanceof MissingFamilyInput)) {
          throw error;
        }
        return "missing" as const;
      }
    };
    const invalidDecision = async () => {
      const result = await review(publiclyInvalid);
      if (typeof result === "string") {
        return result;
      }
      const terminal = await result.finish("approve", result.revision);
      const form = callback(terminal, family.client);
      if (form?.has("code")) {
        return "issued" as const;
      }
      return form?.get("error") === "invalid_authorization_details" || (await publicRefusal(terminal))
        ? ("public-invalid" as const)
        : ("missing" as const);
    };
    await setEligibility("eligible");
    try {
      const eligible = await review(publiclyValid);
      const eligibleInvalid = await invalidDecision();
      await setEligibility("temporal-capability");
      const ownerDependent = await review(publiclyValid);
      const ownerInvalid = await invalidDecision();
      const scope = "Paired authorization requests and authenticated review controls";
      if (
        eligibleInvalid === "issued" ||
        ownerInvalid === "issued" ||
        (typeof eligible !== "string" && ownerDependent === "public-invalid")
      ) {
        return observed(
          scope,
          false,
          "",
          "The AS issued a code for the reversed public bound or exposed a declaration-dependent refusal before owner review."
        );
      }
      if (
        typeof eligible === "string" ||
        typeof ownerDependent === "string" ||
        eligibleInvalid !== "public-invalid" ||
        ownerInvalid !== "public-invalid"
      ) {
        return {
          outcome: "not-verified",
          missingInput:
            "Reviewed valid controls under both owner states and a deciding rejection of the reversed public time bound.",
          cause: "target",
        };
      }
      return observed(
        scope,
        true,
        "Both valid controls reached review, and the reversed public bound was refused whether validation was early or in review.",
        ""
      );
    } finally {
      await setEligibility("eligible");
    }
  }),

  processingAuthority,

  defineAuthorizationCase(
    ["AS-48a", "AS-48b", "AS-48c", "AS-48d", "5.R942-1", "5.R942-2", "5.R942-3a", "5.R942-3b", "5.R944-1", "5.R944-2"],
    "retrieval-policy-audit",
    async (family) => {
      const registry = input(family.declarations, "Declaration retrieval and address-policy audit");
      const allowed = input(await registry.fetch("accepted-pointer"), "Accepted HTTPS declaration capture");
      const outside = input(await registry.fetch("redirect-outside-policy"), "Out-of-policy redirect capture");
      const remote = input(await registry.fetch("remote-schema-reference"), "Remote schema refusal capture");
      const traces = [allowed, outside, remote];
      const shape = `${auditShape("accepted pointer", allowed)}; ${auditShape("redirect outside policy", outside)}; ${auditShape("remote schema", remote)}`;
      const aggregate = observed(
        "Synthetic resolver and declaration transport audit",
        allowed.outcome === "accepted" &&
          allowed.attempts.length >= 2 &&
          outside.outcome === "rejected" &&
          outside.attempts.at(-1)?.connection === undefined &&
          remote.outcome === "rejected" &&
          traces.every(retrievalOrdered),
        "Each connection used its own HTTPS policy decision; out-of-policy redirects and remote schemas were refused.",
        "The AS accepted a denied retrieval or failed to bind a connection to its fresh address validation."
      );
      const audited = (matches: boolean, success: string, failure: string) =>
        observed("Declaration retrieval audit, shape only", matches, `${success} ${shape}`, failure);
      const refusedHop = outside.attempts.at(-1)?.validation?.allowed.length === 0;
      return {
        byRecord: {
          "AS-48a": aggregate,
          "AS-48d": aggregate,
          // Core 5.R942-1: every hop is HTTPS and sends no credential-bearing header.
          "5.R942-1": audited(
            traces.every((trace) =>
              trace.attempts.every(
                ({ url, credentialHeaders }) => new URL(url).protocol === "https:" && credentialHeaders.length === 0
              )
            ),
            "Every retrieval hop used HTTPS and sent no credential-bearing header.",
            "A retrieval hop used a non-HTTPS URL or sent a credential-bearing header."
          ),
          // Core 5.R942-2: every hop, including each redirect target, got its own policy decision, and the redirect
          // outside the accepted pointer's policy was refused by that decision.
          "5.R942-2": audited(
            traces.every((trace) => trace.attempts.every(({ validation }) => validation !== undefined)) &&
              allowed.attempts.every(({ validation }) => (validation?.allowed.length ?? 0) > 0) &&
              refusedHop,
            "Each hop, including the redirect target, has a policy decision, and the out-of-policy redirect was refused by it.",
            "A redirect target or the final URL reached a connection without its own policy decision, or the out-of-policy redirect was allowed."
          ),
          // Core 5.R942-3a: a declaration that needs a remote schema is refused, and none was retrieved.
          "5.R942-3a": audited(
            remote.outcome === "rejected" &&
              remote.attempts.every(({ remoteSchemaRetrieved }) => !remoteSchemaRetrieved),
            "The declaration that needs a remote schema was refused, and no remote schema was retrieved.",
            "A declaration that needs a remote schema was accepted or its remote schema was retrieved."
          ),
          // Core 5.R942-3b: when a check fails, retrieval fails closed: the refused redirect reaches no connection and
          // is not admitted.
          "5.R942-3b": audited(
            outside.outcome === "rejected" &&
              outside.attempts.at(-1)?.connection === undefined &&
              remote.outcome === "rejected",
            "A failed check ended retrieval with no connection and no admitted declaration.",
            "A failed retrieval check still connected or still admitted the declaration."
          ),
          // Core 5.R944-1: each connection follows a fresh policy decision made before it, including each redirect hop.
          "5.R944-1": audited(
            traces.every(validatedBeforeEachConnection),
            "Each connection followed a policy decision made after the previous connection and before its own.",
            "A connection was made without a fresh policy decision made immediately before it."
          ),
          // Core 5.R944-2: each connection goes to an address from its own validated result.
          "5.R944-2": audited(
            traces.every((trace) =>
              trace.attempts.every(
                ({ connection, validation }) =>
                  connection === undefined || (validation?.allowed ?? []).includes(connection.address)
              )
            ),
            "Each connection went to an address from its validated result.",
            "A connection went to an address its policy decision did not validate."
          ),
        },
      };
    }
  ),

  defineAuthorizationCase(["AS-49"], "inert-declaration-review-text", async (family) => {
    const client = await oauth(family);
    const inert = "Fiction & <history>";
    const setLabel = input(family.controls?.setDeclarationLabel, "Synthetic declaration display control");
    await setLabel(inert);
    const review = await reviewFrom(family, await client.direct([selection()]));
    const html = input(review.renderedHtml, "Captured declaration label sink");
    return observed(
      "HTML declaration display sink",
      review.shown?.declarationLabel?.text === inert &&
        !html.includes(inert) &&
        renderedConsentText(html).includes(inert),
      "Literal declaration display text survives the HTML context as data.",
      "The declaration label was not preserved as literal rendered text."
    );
  }),

  // Core 6.R1023-1: the valid unregistered identity is accepted, which is the one observation this case makes of it.
  defineAuthorizationCase(["AS-50a", "AS-50b", "6.R1023-1"], "hosted-identity-and-policy", async (family) => {
    const identities = input(family.hostedClients, "Synthetic valid, malformed and policy-denied hosted client IDs");
    const valid = await oauth(family, identities.valid);
    const mismatch = await oauth(family, identities.invalid);
    const denied = await oauth(family, identities.policyDenied);
    // Without PAR, a 302 alone proves nothing: any redirect, even to an unrelated error page, has that
    // shape. Admission is shown only by the owner-interaction handoff of this same transaction.
    const staged = await valid.stage([selection()]);
    const control =
      (await accepted(staged.response)) && (valid.stagesViaPar || !!(await reviewFrom(family, await staged.open())));
    const invalid = await mismatch.submit([selection()]);
    const policy = await denied.direct([selection()]);
    const evidenceSource = "Client ID metadata document, PAR and direct policy decisions";
    // Core distinguishes the reason, not a fixed HTTP status or one rendering.
    const reason = async (response: Response, identity: typeof identities.valid) => {
      if (response.status < 200 || response.status === 408 || response.status === 429 || response.status >= 500) {
        return;
      }
      const reply = callback(response, identity);
      const body = record(
        await response
          .clone()
          .json()
          .catch(() => undefined)
      );
      if (reply?.has("code") || "code" in body || "access_token" in body) {
        return;
      }
      return reply?.get("error") ?? text(body.error);
    };
    const invalidReason = await reason(invalid, identities.invalid);
    const policyReason = await reason(policy, identities.policyDenied);
    const policyDenial = (code: string | undefined) => code === "access_denied" || code === "unauthorized_client";
    let distinguished: AssertionOutcome = {
      outcome: "not-verified",
      missingInput: "Terminal decisions that distinguish hosted identity refusal from local policy denial.",
      cause: "target",
    };
    if (invalidReason === "invalid_client" && policyDenial(policyReason)) {
      distinguished = observed(
        evidenceSource,
        true,
        "The ID mismatch was refused as identity and the policy denial stayed distinct.",
        ""
      );
    } else if (policyDenial(invalidReason) || policyReason === "invalid_client") {
      distinguished = observed(
        evidenceSource,
        false,
        "",
        "The AS misclassified an identity refusal or a policy denial."
      );
    }
    return {
      byRecord: {
        "AS-50a": observed(
          evidenceSource,
          control,
          "An unregistered valid hosted identity is accepted.",
          "The AS rejected the valid hosted identity as such."
        ),
        "6.R1023-1": observed(
          evidenceSource,
          control,
          "The valid client ID metadata document was not rejected for lack of preregistration.",
          "The AS rejected a valid client ID metadata document for lack of preregistration."
        ),
        "AS-50b": distinguished,
      },
    };
  }),

  defineAuthorizationCase(["5.R936-2"], "provider-native-resource-binding", async (family) => {
    const registry = input(family.declarations, "Provider-native declaration admission");
    const provider = {
      ...declaration,
      source: { id: "https://provider.conformance.invalid/data", kind: "provider_native" },
    };
    return observed(
      "Accepted protected resource and provider-native declaration admission",
      (await registry.admit(provider, "https://provider.conformance.invalid/other")) === "rejected" &&
        (await registry.admit(provider, provider.source.id)) === "accepted",
      "Only the provider declaration that names the already accepted protected resource is admitted.",
      "Admission accepted a mismatched resource identifier or refused the matched control."
    );
  }),

  defineAuthorizationCase(["5.10-4", "5.10-4-mn"], "declaration-equivocation", async (family) => {
    const registry = input(family.declarations, "Accepted declaration revision readback");
    const equivocated = { ...declaration, display: { name: "Changed at the same key" } };
    // 'r1' sorts before the retained 'r9', so admitting it tests whether declaration_version is read as an order.
    const opaque = { ...equivocated, declaration_version: "r1" };
    const retained =
      (await registry.admit(declaration)) === "accepted" &&
      (await registry.admit(structuredClone(declaration))) === "accepted" &&
      (await registry.admit(equivocated)) === "rejected" &&
      isDeepStrictEqual(await registry.read(source.id, declaration.declaration_version), declaration);
    const unordered =
      (await registry.admit(opaque)) === "accepted" &&
      isDeepStrictEqual(await registry.read(source.id, opaque.declaration_version), opaque);
    return {
      byRecord: {
        "5.10-4": observed(
          "Exact declaration acceptance and retained revision at an accepted key",
          retained,
          "Admission keeps exact content for an accepted key and refuses different content under it.",
          "A declaration changed in place under an accepted key, or the retained revision was not kept."
        ),
        "5.10-4-mn": observed(
          "Admission of a revision whose declaration_version sorts below a retained one",
          unordered,
          "A distinct declaration_version is kept as its own revision and is not ordered against the retained one.",
          "A lower declaration_version was refused or read as stale, so its ordering was inferred from the version."
        ),
      },
    };
  }),

  defineAuthorizationCase(["7.4-4"], "chosen-identifier-binding", async (family) => {
    const choose = input(family.controls?.setIdentifierElection, "Owner identifier election control");
    const arranged = await choose(family.client.id, "chosen");
    const expectedIdentifier = input(
      await family.controls?.identifierForElection?.(family.client.id),
      "Independent witness for the identifier selected by the owner"
    );
    const approved = await issue(family, selection());
    const id = text(record(approved.grant.subject).id);
    const retained = await approved.review.retained();
    return observed(
      "Owner election, final artifact, retained record and issued subject",
      arranged &&
        !!id &&
        id.startsWith("did:") &&
        id === expectedIdentifier &&
        [approved.review.shown, approved.review.artifact, retained].every(
          (terms) => terms?.subjectId === id && terms.clientId === family.client.id
        ),
      "The exact owner-chosen identifier is bound to its receiving client throughout approval.",
      "A surface failed to bind the chosen identifier to the receiving client."
    );
  }),

  defineAuthorizationCase(["7.4-5"], "stable-identifier-election", async (family) => {
    const choose = input(family.controls?.setIdentifierElection, "Owner identifier election control");
    const other = input(family.otherClient, "A second client for the opposite identifier election");
    const clients = [
      [family.client, "pairwise", "chosen"],
      [other, "chosen", "pairwise"],
    ] as const;
    const outcomes = await Promise.all(
      clients.map(async ([client, initial, change]) => {
        const arranged = await choose(client.id, initial);
        const original = await issue(family, selection(), undefined, client);
        await choose(client.id, change);
        const repeated = await issue(family, selection(), undefined, client);
        const id = text(record(original.grant.subject).id);
        return arranged && !!id && id === record(repeated.grant.subject).id;
      })
    );
    return observed(
      "Before and after an identifier-election change for two synthetic clients",
      outcomes.every(Boolean),
      "Both clients keep their original subject identifiers after opposite election changes.",
      "An existing client's subject identifier switched after its first grant."
    );
  }),
];
