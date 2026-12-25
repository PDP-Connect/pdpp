// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The target adapter contract: the ONLY seam between the suite and an
// implementation under test.
//
// Everything the suite knows about a target comes through this interface. The
// test bodies speak HTTP against `baseUrl` and nothing else — no import of a
// self-test server, no in-process handle, no privileged back door. That is what
// makes a result portable: the same suite run against a different vendor's
// resource server exercises the same code path, and a target that passes cannot
// have passed by virtue of being the suite's own fixture.
//
// The adapter's job is the two things a black-box HTTP client genuinely cannot
// do for itself: obtain credentials (the spec deliberately leaves owner-token
// acquisition out of scope — Core Section 8 "Authentication"), and provision
// known data to assert against (a grant-enforcement test against an empty store
// passes vacuously). Both are deployment-specific by design, so they are
// parameters rather than assumptions.

import type { OwnerScopeOverStream } from "./multi-instance-owner-scope.ts";
import type { ControlBindingV1 } from "../controls/v1.ts";
import type { AbsenceProbeRow } from "./absence-probes.ts";
import type { Evidence } from "../report/result.ts";
import type { ProcessingSupportEvidence } from "../report/section9-scenarios.ts";
import type { ProductionRelease, SubjectPins } from "../report/subject.ts";
import type { DeclaredBuild } from "./answering-build.ts";
import type { ApplicabilityDeclarations } from "../requirements/applicability.ts";
import type { Role } from "../requirements/catalog.ts";
import type { TargetDeclarations } from "../requirements/declared-outcomes.ts";
import type { CapabilityObservations } from "../tests/capability-consistency.ts";
import type { ClientUnderTest } from "./client-adapter.ts";
import type { DetailExpansionTranscript } from "./detail-expansion-transcript.ts";
import type { FamilyAdapters } from "./family.ts";
import type { GrantIntegrityEvidence } from "./grant-integrity-audit.ts";
import type { HeldDataDeployment } from "./held-data-deployment.ts";
import type { InProcessResponse, PdppResponse } from "./http.ts";
import type { CapturedRequest } from "./http-evidence-shape.ts";
import type { LifecycleDeployment } from "./lifecycle-deployment.ts";
import type { LifecycleWireTrace } from "./lifecycle-wire-trace.ts";
import type { LiveUpstreamScopeEvidence } from "./live-upstream-scope.ts";
import type { OperatorHttpFixture } from "./operator-http.ts";
import type { OrdinaryPushedConsentFixture } from "./ordinary-pushed-consent-receipt.ts";
import type { OwnerDeleteTranscript } from "./owner-delete-transcript.ts";
import type { OwnerViewSyncClientEvidence, OwnerViewSyncEvidence } from "./owner-view-sync-evidence.ts";
import type { OpenProviderAction } from "./provider-action.ts";
import type {
  EnvelopeConsentFixture,
  EvidenceBindingFixture,
  EvidenceDisclosureFixture,
  FixtureSemantics,
  ProjectionMeaningFixture,
  ProvenancePolicyFixture,
  RecordOperatorFixture,
  UnrecognizedSemanticsFixture,
} from "./record-operator-fixture.ts";
import type { SelectionFixture } from "./selection-fixture.ts";
import type { OwnerPageNotice } from "./owner-page-notice.ts";
import type { SeparatedIntrospectionFixture } from "./separated-introspection.ts";
import type { SignedTokenStatusEvidence } from "./signed-token-status.ts";
import type { SyncExpansionTranscript } from "./sync-expansion-transcript.ts";
import type { WholeStoreBackup } from "./whole-store-backup.ts";
import type { WithheldRecordCapture } from "./withheld-record-evidence.ts";

/** Operator-held records for the passive cases. Each section is independent. */
export interface PassiveOperatorEvidence {
  /** Core 8.13-7 and 8.13-7a: sanitized detail reads comparing one expand[] input per credential. */
  readonly detailExpansion?: DetailExpansionTranscript;
  /** Core 10.3-1: one controlled corrupted-grant trial from an archived storage and read audit. */
  readonly grantIntegrity?: GrantIntegrityEvidence;
  /** Core 3.0-1: a live passthrough read, its upstream grant and complete upstream log. */
  readonly liveUpstreamScope?: LiveUpstreamScopeEvidence;
  /** Core RS-1: one archived owner DELETE and independently recorded fixture scope and delete authority. */
  readonly ownerDelete?: OwnerDeleteTranscript;
  /** Core 8.12-25: ordinary owner sync reads across a change to a named view's fields. */
  readonly ownerViewSync?: OwnerViewSyncEvidence;
  /** Core 8.12-26: owner sync controls and a linked recording of the tested client's recovery. */
  readonly ownerViewSyncClient?: OwnerViewSyncClientEvidence;
  /** Core 2.2-3, 8.3-21, 10.2-2: one signed token's issuance, revocation and status history. */
  readonly signedTokenStatus?: SignedTokenStatusEvidence;
  /** Core 8.12-27: sanitized list exchanges comparing changes_since with and without expansion. */
  readonly syncExpansion?: SyncExpansionTranscript;
  /** Core 8.12-28: two independently captured owner trials of deletion during pagination. */
  readonly withheldRecord?: {
    readonly deleted?: WithheldRecordCapture;
    readonly reinserted?: WithheldRecordCapture;
  };
}

/** `Bearer <value>`, and `<name>[": =]<value>` for any name that mentions a token, secret, password or key. */
const BEARER_VALUE = /\bBearer\s+(?<value>[^\s"',;]+)/giu;
const TOKEN_CHARACTERS = /^[\w\-.~+/]+=*$/u;
const TOKEN_SIGNS = /[\d\-._~+/=]/u;
const TRAILING_PUNCTUATION = /[.:)\]]+$/u;
const INNER_CAPITAL = /[A-Z]/u;
const LONG_WORD = 16;
/**
 * Whether the text after "bearer" is shaped like a credential (RFC 6750 b64token) rather than the next word of a
 * sentence ("The bearer for this operation is optional"). A lone lowercase or capitalised word is prose; a value with a
 * digit, a token punctuation mark, a capital inside it or sixteen letters is not, and is redacted.
 */
function bearerCredential(value: string): boolean {
  const body = value.replace(TRAILING_PUNCTUATION, "");
  if (!TOKEN_CHARACTERS.test(body)) {
    return false;
  }
  return TOKEN_SIGNS.test(body) || body.length >= LONG_WORD || INNER_CAPITAL.test(body.slice(1));
}
const redactBearer = (match: string, value: string) =>
  bearerCredential(value) ? `Bearer [redacted]${value.slice(value.replace(TRAILING_PUNCTUATION, "").length)}` : match;
const AUTHORIZATION_VALUE = /\bAuthorization\s*:\s*(?:Basic\s+[A-Za-z0-9+/=]+|Bearer\s+[^\s"',;]+|[^\s"',;]+)/giu;
// Match names and separators only. An ordinary key must not swallow a
// nested credential assignment in its value or in an embedded callback URL.
const NAMED_KEY = /(?<![\w-])(?<name>[\w-]+)"?\s*[:=]\s*/gu;
const VALUE_END = /[\s"',;&}]/u;
const ERROR_CODE_VALUE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/u;

function namedValueEnd(text: string, start: number): number {
  const quote = text[start];
  let end = start;
  if (quote === '"' || quote === "'") {
    end += 1;
    while (end < text.length) {
      const char = text[end];
      end += 1;
      if (char === quote) {
        break;
      }
      if (char === "\\" && end < text.length) {
        end += 1;
      }
    }
  } else {
    while (end < text.length && !VALUE_END.test(text.charAt(end))) {
      end += 1;
    }
  }
  return end;
}

function redactNamedValues(text: string): string {
  const pieces: string[] = [];
  let begin = 0;
  for (const match of text.matchAll(NAMED_KEY)) {
    if (match.index < begin || !CREDENTIAL_KEY.test(match.groups?.name ?? "")) {
      continue;
    }
    const start = match.index + match[0].length;
    const end = namedValueEnd(text, start);
    // A quoted `code` that is a protocol error word (grant_expired) is the answer under test, not a credential.
    if (
      match.groups?.name?.toLowerCase() === "code" &&
      text[start] === '"' &&
      ERROR_CODE_VALUE.test(text.slice(start + 1, end - 1))
    ) {
      continue;
    }
    if (end > start) {
      pieces.push(text.slice(begin, start), '"[redacted]"');
      begin = end;
    }
  }
  return pieces.length === 0 ? text : pieces.join("") + text.slice(begin);
}
const JWT_VALUE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/gu;
const URL_USERINFO = /(?<scheme>https?:\/\/)[^\s/?#@<>"']+@/giu;
export const CREDENTIAL_KEY =
  /(?:token|secret|password|passwd|api[_-]?key|authorization|credential|assertion|dpop|private[_-]?key|session|cookie|code|bearer)/iu;

/** Keeps a target's refusal readable and removes anything shaped like a credential it may have echoed. */
/**
 * Why a target supplies no given optional hook, as the target states it: the product feature or deployment
 * control it lacks. A case that needs the hook reports this statement as its missing input, and the
 * generic absence when the target says nothing.
 */
export function unavailableHook(
  adapter: Pick<TargetAdapter, "unavailable">,
  hook: keyof TargetAdapter,
  generic: string
): string {
  return adapter.unavailable?.[hook] ?? generic;
}

/**
 * Text with the values that are credentials by their own shape removed (an Authorization line, a bearer value, a JWT,
 * URL userinfo), whatever key carried them. It names no key, so a grant or declaration in the text stays readable.
 */
export function redactCredentialShapes(text: string): string {
  return text
    .replace(AUTHORIZATION_VALUE, "Authorization: [redacted]")
    .replace(BEARER_VALUE, redactBearer)
    .replace(JWT_VALUE, "[redacted]")
    .replace(URL_USERINFO, "$<scheme>[redacted]@");
}

export function redactCredentials(text: string): string {
  const redactText = (value: string) =>
    redactNamedValues(
      value.replace(AUTHORIZATION_VALUE, "Authorization: [redacted]").replace(BEARER_VALUE, redactBearer)
    )
      .replace(JWT_VALUE, "[redacted]")
      .replace(URL_USERINFO, "$<scheme>[redacted]@");
  try {
    const parsed: unknown = JSON.parse(text);
    const visit = (value: unknown, parentKey = ""): unknown => {
      if (typeof value === "string") {
        return redactText(value);
      }
      if (Array.isArray(value)) {
        return value.map((member) => visit(member, parentKey));
      }
      if (value === null || typeof value !== "object") {
        return value;
      }
      return Object.fromEntries(
        Object.entries(value).map(([key, member]) => {
          const protocolErrorCode = key.toLowerCase() === "code" && parentKey.toLowerCase() === "error";
          const credentialKey = CREDENTIAL_KEY.test(key);
          return [key, credentialKey && !protocolErrorCode ? "[redacted]" : visit(member, key)];
        })
      );
    };
    return JSON.stringify(visit(parsed));
  } catch {
    return redactText(text);
  }
}

/**
 * A stream the target has provisioned for the run, with the facts the suite
 * needs to build valid and invalid requests against it.
 */
export interface SeededStream {
  /**
   * The field `time_range` is evaluated against, when the stream declares one.
   *
   * Core Section 5: "Streams that cannot define a stable `consent_time_field`
   * simply omit it. The absence of `consent_time_field` is the normative signal
   * that the stream does not support time-range filtering." So ABSENCE here is
   * load-bearing rather than merely unknown — it is what makes clauses 5.3-7
   * and 6.11-14 observable, since both are about refusing `time_range` on a
   * stream that declares no such field. A suite with no time-range-incapable
   * stream cannot construct that negative at all.
   *
   * Distinct from `cursorField`: Core requires the two to be declared
   * separately because one governs sync order and the other governs which
   * records fall inside the consented window.
   */
  readonly consentTimeField?: string;
  readonly consentTimeFieldFormat?: "date" | "date-time";
  /** Cursor field used for stable sort, if the stream declares one. */
  readonly cursorField?: string;
  /** Exact owner-visible identities created for this run and safe for cases to delete. */
  readonly disposableOwnerRecords?: readonly { readonly id: string; readonly instanceId: string }[];
  /** Stored components, in declaration order, for an independently seeded single-record compound-key fixture. */
  readonly expectedCompoundKey?: readonly string[];
  /** Explicit field selection as established independently from the stream's retained public declaration. */
  readonly expectedExplicitFieldSelection?: boolean;
  /**
   * The current query/view/relationship capabilities this stream's own
   * retained declaration advertises, independent of any grant.
   *
   * This is what RS-14 checks an owner-token metadata read against. It MUST
   * come from the adapter's own record of what it declared/seeded — never by
   * calling the metadata endpoint under test and treating the response as its
   * own oracle. Absent means the adapter declares no such capability for this
   * stream, in which case RS-14 can only check schema completeness.
   */
  readonly expectedOwnerMetadata?: {
    readonly query?: Readonly<Record<string, unknown>>;
    readonly relationships?: readonly unknown[];
    /** Declared item type for array-typed fields (JSON Schema `items.type`), a nested constraint distinct from flat field type. */
    readonly schemaFieldItemTypes?: Readonly<Record<string, string>>;
    /** Per-field JSON Schema type, for detecting a corrupted (not just missing) schema. */
    readonly schemaFieldTypes?: Readonly<Record<string, string>>;
    /** Fields the schema's `required` array must name (Core Section 5), independent of field presence. */
    readonly schemaRequired?: readonly string[];
    readonly views?: readonly unknown[];
  };
  /**
   * Complete field set permitted for this stream's wildcard request, including
   * schema-required fields. Establish it from the retained synthetic declaration
   * and applicable policy independently of review and issuance. Supply only
   * when stageApproval and approve exercise ordinary consent on that snapshot
   * with the test owner accepting the entire permitted selection without edits.
   */
  readonly expectedUnnarrowedWildcardFields?: readonly string[];
  /** Field names present in the declared schema. */
  readonly fields: readonly string[];
  readonly name: string;
  /** Primary key field names, per Core Section 4. */
  readonly primaryKey: readonly string[];
  /** Number of records the adapter seeded into this stream. */
  readonly recordCount: number;
  /**
   * Core Section 4 stream semantics. Gates the `changes_since` requirements. Absent when the adapter does not know what
   * the product holds the stream as (the suite's own seed through a kit: the kit's declaration route decides it); a
   * case that needs a `mutable_state` stream then finds none and is not run.
   */
  readonly semantics?: "append_only" | "mutable_state";
}

/**
 * Capabilities the target declares. These decide `fail` vs Not verified: a
 * target that does not implement an optional capability is not non-conformant,
 * but a declaration alone cannot mark a requirement Not applicable. That takes a role
 * manifest or verified metadata.
 *
 * Declarations are the target's own claim. The suite verifies the ones it can
 * (a target declaring `selfExport` that then rejects owner reads fails RS-13)
 * rather than taking every declaration on trust.
 */
export interface TargetCapabilities {
  /** The resource server stores or serves blobs. Omit for a client-only target. */
  readonly blobs?: boolean;
  /** `changes_since` incremental sync is implemented (RS-7, RS-8). */
  readonly incrementalSync: boolean;
  /** Owner tokens are issued, enabling owner-scope and self-export coverage. */
  readonly ownerTokens: boolean;
  /** The authorization server issues refresh tokens (AS-20). Omit for a client-only target. */
  readonly refreshTokens?: boolean;
  /** Owner tokens may read records without a client grant (RS-13). */
  readonly selfExport: boolean;
  /** AS and RS are separate services communicating over RFC 7662. */
  readonly separatedDeployment: boolean;
  /** The AS issues `single_use` grants (AS-10), or a client can request one. */
  readonly singleUseGrants: boolean;
  /** Named views are supported at issuance (AS-12, AS-13). */
  readonly views: boolean;
}

/**
 * A grant the adapter arranged, plus the access token bound to it.
 *
 * The suite asks for grants by shape (below) and receives the token to use.
 * It does not mint tokens itself and does not require any particular token
 * format: Core Section 8 makes token format opaque to the RS, so it is opaque
 * to the suite too.
 */
export interface IssuedGrant {
  readonly accessToken: string;
  /**
   * Complete live record inventory for an unfiltered beginning sync under this grant.
   * Supply only from independent fixture state and consent, using client-visible
   * identities. Capture it before the sync with no concurrent changes to visibility.
   */
  readonly beginningSyncInventory?: {
    readonly stream: string;
    readonly records: readonly { readonly id: string; readonly instanceId: string }[];
  };
  readonly grantId: string;
  /**
   * The issued grant artifact exactly as the target's approval response carried
   * it, unparsed and unreshaped.
   *
   * Absent when the target's approval surface returns no grant body. AS-3 needs
   * the whole Section 7 grant to validate its field tables, and the adapter must
   * not manufacture one: a synthesized body would echo the suite's own request
   * and the case would measure itself. `unknown` (not a typed grant) because the
   * case under test is precisely whether the artifact has the right shape.
   */
  readonly rawGrant?: unknown;
  /**
   * The approval request that returned `rawGrant` and the status that answered it. Absent when no
   * approval request was sent, so a case that judges `rawGrant` cites no request.
   */
  readonly rawGrantExchange?: { readonly request: CapturedRequest; readonly status: number };
  /**
   * Streams and the exact fields frozen into the grant.
   *
   * Adapters that cannot read the issued grant back fall back to the requested
   * shape here, so this field is NOT evidence of what the target resolved. Use
   * `rawGrant` for that.
   */
  readonly streams: readonly {
    readonly name: string;
    readonly fields: readonly string[];
  }[];
  /**
   * The request the adapter made to the token endpoint for this token, and the
   * status that endpoint answered. Method, URL and header NAMES only (see
   * `CapturedRequest`). Cases that read `tokenResponseBody` or
   * `tokenResponseHeaders` cite this exchange; without it they pass bare, because
   * the suite will not invent a request line for an exchange it did not see.
   * An adapter that builds the call from a library where the URL is not at hand
   * records the URL it configured for the call.
   */
  readonly tokenRequest?: CapturedRequest;
  /**
   * The token endpoint's response BODY for this grant, unparsed and unreshaped.
   *
   * Core Section 7 requires a complete authorization result for each covered
   * grant, and AS-32 checks what the client actually receives.
   *
   * `unknown` rather than a typed body BECAUSE the case under test is whether
   * the body has the right shape; typing it would let the adapter's reshaping
   * supply the field the case is looking for. Absent when the adapter obtains
   * tokens by a route with no HTTP token endpoint, which reports the case
   * Not verified naming this hook.
   */
  readonly tokenResponseBody?: unknown;
  /**
   * The response headers the TOKEN ENDPOINT returned alongside this token,
   * lower-cased, exactly as received.
   *
   * Clause 10.2-4: "Every successful OAuth token response that contains an
   * access token or refresh token MUST include `Cache-Control: no-store` and
   * `Pragma: no-cache` before the response is serialized." Those headers are the
   * whole of the obligation, and they are discarded by every adapter that parses
   * a token out of a body and returns the string — which is why the clause sat
   * untested while the suite obtained tokens constantly.
   *
   * It must be the headers of the TOKEN response specifically, not of some later
   * request: the requirement is about what a caching intermediary may retain of
   * the credential-bearing response. An adapter that mints tokens by a route
   * with no HTTP token endpoint (an in-process target, a device-code shortcut)
   * omits this, and the case reports Not verified naming the hook rather than reading
   * an absent header map as an absent header.
   */
  readonly tokenResponseHeaders?: Readonly<Record<string, string>>;
  readonly tokenResponseStatus?: number;
  /**
   * The token endpoint's reply as the suite captured it on the wire, for cases that must cite the exact exchange that
   * issued this token (owner-lifecycle issuance). Absent when the adapter did not exchange the code itself.
   */
  readonly issuanceCapture?: PdppResponse;
}

/**
 * An authorization request staged but not yet approved, with the handles needed
 * to attempt approval — correctly, twice, or with a stale revision.
 */
export interface StagedApproval {
  /**
   * The final approval artifact the server would bind this approval to, exactly
   * as it publishes it — unparsed and unreshaped.
   *
   * Core Section 7.2 requires that artifact to carry the exact resolved
   * `instance_ids`, stream names, fields, resources, temporal field, `since`,
   * `until`, purpose, retention, client identity and grant expiry (clause
   * 7.2-2), and, when `client_claims` were rendered, the normalized claims with
   * client attribution (clause 6.3-2). None of that is visible from a finished
   * grant: by then the artifact either carried the right facts or the grant is
   * wrong, and both look the same from outside.
   *
   * `unknown` rather than a typed artifact BECAUSE the case under test is
   * whether the artifact has the right shape. Typing it here would let the
   * adapter's own reshaping supply the fields the case is meant to find, and
   * the case would then be measuring the adapter. Absent when the server
   * publishes no separable artifact, which reports the cases Not verified.
   */
  readonly approvalArtifact?: () => Promise<unknown>;
  /**
   * Artifact format known independently of the response. The synthetic format
   * is reserved for the suite fixture that models final claims presentation.
   */
  readonly approvalArtifactFormat?:
    | "versioned-single-review-envelope-v1"
    | "digest-data-policy-v1"
    | "synthetic-approval-review";
  /** Approve this staged request. Returns null if no usable grant was obtained. */
  readonly approve: (revision?: string) => Promise<IssuedGrant | null>;
  /**
   * The owner's own listing row for a grant this approval issued, for an AS whose approval response carries no grant
   * body. A read; nothing is written. Null when the listing does not show the grant.
   */
  readonly storedGrant?: (grantId: string) => Promise<{ readonly rawGrant: unknown } | null>;
  /**
   * Approve and capture the successful OAuth token response for this same
   * attempt, even when the response cannot supply a usable grant. An absent
   * capture means no HTTP 200 token response was observed.
   */
  readonly approveWithTokenResponse?: (revision?: string) => Promise<{
    readonly grant: IssuedGrant | null;
    /** A decoded refusal from the approval endpoint itself, not a later token exchange. */
    readonly approvalRefusal?: {
      readonly code: string;
      /** The approval request the adapter sent (method, URL, header names). Absent when none was sent. */
      readonly request?: CapturedRequest;
      readonly revisionField?: true;
      readonly status: number;
    };
    readonly tokenResponseBody?: unknown;
  }>;
  /** Opaque handle for the pending request (a session id, request_uri, ...). */
  readonly handle: string;
  /**
   * Binding exercised by this staged approval. Declare it even when its
   * issuance response cannot be captured. A binding declaration by itself
   * does not establish what the approval or token endpoint returned.
   */
  readonly issuanceBinding?: "oauth-rar" | "non-oauth";
  /**
   * Replay the token-endpoint redemption of the authorization code from the
   * most recent successful `approve`, with the same PKCE verifier, so AS-19
   * can observe what the token endpoint does on a genuine second redemption
   * rather than on a second approval of the staged request (a different step:
   * Section 9 AS item 19 governs code consumption at the token endpoint, not
   * approval idempotency).
   *
   * The code itself is never exposed outside the adapter — this method is the
   * only way to act on it a second time. Returns null if no code has been
   * redeemed yet (`approve` was never called or never succeeded), or on a
   * transport failure the case cannot distinguish from a real refusal;
   * `errorCode`/`status` on a non-null result carry the classification a real
   * refusal needs.
   */
  readonly replayLastCode?: () => Promise<{
    readonly status: number;
    readonly errorCode?: string;
    readonly accessToken?: string;
  } | null>;
  /** Requesting client ID from staging, independently of the review response. */
  readonly requestClientId?: string;
  /**
   * The revision or digest the server bound the reviewed facts to, if it
   * publishes one. Absent when the server has no such concept.
   */
  readonly reviewRevision?: string;
}

export interface ConsentDisplayValue {
  readonly language?: string;
  /** Identifies the declaration member, e.g. streams.items.display.label. */
  readonly member: string;
  readonly text: string;
}

/** Observations of one staged, rendered approval and its actual audit readback. */
export interface LocalizedConsentReview {
  /** Approve this exact review and read the display binding retained by the target. */
  readonly approveAndReadRetainedDisplay?: () => Promise<readonly ConsentDisplayValue[] | null>;
  /** Read the binding from the target's artifact and revision input, when separately observable. */
  readonly boundDisplay?: readonly ConsentDisplayValue[];
  /**
   * Declared by the adapter when the target has no owner language preference to set (Core makes it optional:
   * "when one exists"). The owner-preference scenario is then not applicable. Leave absent when the target has
   * one; a target's silence is never read as this declaration.
   */
  readonly ownerLanguagePreference?: "unsupported";
  readonly rendered: readonly ConsentDisplayValue[];
  readonly revisionDisplay?: readonly ConsentDisplayValue[];
}

export interface LocalizedConsentInput {
  readonly defaultLanguage: string;
  readonly label: { readonly member: string; readonly values: Readonly<Record<string, string>> };
  readonly ownerLanguage?: string;
  readonly uiLocales?: string;
}

/** Known data and resolved grant for the sparse fieldset oracle. */
export interface SparseProjectionFixture {
  readonly grant: IssuedGrant;
  /** Another granted, present field outside the floor and the sparse request. */
  readonly omittedField: string;
  readonly record: {
    readonly id: string;
    readonly instanceId: string;
    readonly data: Readonly<Record<string, unknown>>;
  };
  /** One granted, present field outside the required floor. */
  readonly requestedField: string;
  /** Non-empty frozen floor. At least one field has a stored value in this record. */
  readonly requiredFields: readonly string[];
  readonly stream: string;
  /** Ordinary writes to the independently seeded disposable record, with stored-value readback. */
  readonly sync?: {
    readonly hiddenField: string;
    readonly write: (field: string) => Promise<{ readonly before: unknown; readonly after: unknown } | null>;
  };
}

export type FieldReadEvent =
  | "syntax"
  | "active-grant"
  | "stream-authorized"
  | "field-comparison"
  | "source-schema"
  | "record-data";

/** A disposable same-client grant over generated field names. The current schema may evolve independently. */
export interface FieldRefusalFixture {
  readonly deniedFields: readonly [string, string];
  /** The exact consented field allowlist, read independently of the current serving schema. */
  readonly frozenFields: readonly string[];
  readonly grant: IssuedGrant;
  readonly grantedField: string;
  /**
   * An owner token scoped to the fixture's own source, for reading the current stream metadata of the fixture stream.
   * Implement when the deployment's default owner token covers a different source. Absent: `adapter.ownerToken()`.
   */
  readonly ownerToken?: () => Promise<string | null>;
  /**
   * Read correlated execution events captured independently of HTTP serialization.
   * Implement only when both source-schema and record-data access, including cache
   * reads, are instrumented. A clean finding needs a granted control exercising both
   * boundaries. An absent or incomplete correlation returns null.
   */
  readonly readTrace?: (requestId: string) => Promise<readonly FieldReadEvent[] | null>;
  readonly recordId: string;
  /**
   * Publish a current schema that adds or removes the first denied field only.
   * Preserve the original grant, record, and client. Return property names
   * read back from the current serving declaration.
   */
  readonly stageSchema: (present: boolean) => Promise<readonly string[] | null>;
  readonly stream: string;
  /**
   * Publish a current declaration that no longer declares the fixture stream (`true`), or the full declaration again
   * (`false`), through the deployment's ordinary declaration route. Preserve the grant, record and client. Return the
   * stream names the product reports as retained for the fixture source, or null when it did not accept the change.
   * Offer it when no `readTrace` exists: a read of the withdrawn stream that the product answers with a not-found
   * refusal shows that the declaration lookup has an effect on the wire, so a field refusal that still answers 403
   * shows the refusal came first.
   */
  readonly withdrawStream?: (withdrawn: boolean) => Promise<readonly string[] | null>;
}

export type SignedBlobDeadline = "cache" | "introspection" | "token" | "grant";

/** An independently controlled clock and signed storage sink owned by a disposable deployment adapter. */
export interface SignedBlobExpiryFixture {
  readonly advanceClock: (timeMs: number) => Promise<boolean>;
  /** Exact loopback origin and path for the fixture's preconfigured signed storage endpoint. */
  readonly authorityOrigin: string;
  readonly authorityPath: string;
  readonly blobId: string;
  /** An unrelated still-valid signature for the same fixture bytes after the clock changes. */
  readonly controlUrl: () => Promise<string>;
  readonly grant: IssuedGrant;
  readonly instanceId: string;
  readonly sha256: string;
  /** Boundaries independently observed from the AS, RS and fixture clock after issuing the redirect. */
  readonly timing: () => Promise<{
    readonly now: number;
    readonly introspectionSentAt: number;
    readonly cacheExpiresAt?: number;
    readonly tokenExpiresAt?: number;
    readonly grantExpiresAt?: number;
  } | null>;
}

/** Ordinary grants over the same seeded referring record, with one target constraint varied. */
export interface ResourceReferenceFixture {
  readonly allowed: { readonly grant: IssuedGrant; readonly referringInstanceId: string };
  /**
   * Optional isolated lookup fixture. Both streams share the same source, client, subject and instance.
   * Seed exactly one target. Provide a target-only grant plus the stream- and time-restricted legs below.
   * The former grants only the referring stream, the latter excludes the target by its frozen time window.
   * The target-only grant ends at 2026-04-04T00:00:01Z. The time-restricted grant moves only the
   * target row's until to 2026-04-04T00:00:00Z. The target's stored value is
   * 2026-04-03T19:00:00-05:00, the same instant on the preceding calendar date in that offset.
   * Each rawGrant must contain the actually issued grant. expectedData is read from the seed and approved field set.
   */
  readonly independentLookup?: {
    readonly targetOnly: IssuedGrant;
    readonly expectedData: Readonly<Record<string, unknown>>;
  };
  /** Two ordinary owner scopes keep the referring record visible while differing in target access. */
  readonly ownerLookup?: {
    readonly allowed: { readonly accessToken: string; readonly referringInstanceId: string };
    readonly restricted: { readonly accessToken: string; readonly referringInstanceId: string };
    readonly targetInstanceId: string;
  };
  readonly referring: { readonly stream: string; readonly id: string; readonly field: string };
  /**
   * Each restricted grant still discloses the referring record and field.
   * The adapter establishes why the existing target cannot be resolved.
   */
  readonly restricted: readonly {
    readonly grant: IssuedGrant;
    readonly referringInstanceId: string;
    readonly constraint: "stream" | "instance" | "resources" | "time" | "key";
  }[];
  /**
   * With two visible referring-stream records, arrange for referring.id to
   * appear on page 2. Change only the independently seeded disposable target.
   */
  readonly sync?: {
    readonly deleteTarget: () => Promise<boolean>;
    readonly restoreTarget: () => Promise<boolean>;
    /**
     * The operator's whole-store backup and restore of this throwaway deployment (Core 601). Supply only when the
     * fixture runs on a deployment the operator may stop and start. A case that needs lost history ends Not run without it.
     */
    readonly wholeStore?: WholeStoreBackup;
  };
  readonly target: {
    readonly sourceId: string;
    readonly stream: string;
    readonly recordId: string | readonly string[];
    readonly instanceId: string;
  };
}

/** Client-visible observations collected from a disposable authorization fixture. */
export interface AuthorizationPrivacyTranscript {
  readonly body: unknown;
  /** Parsed OAuth callback parameters, when the binding uses a callback. */
  readonly callback?: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string>>;
  /** The state value sent by the fixture when starting the transaction. */
  readonly requestState?: string;
  /** Adapter-labelled correlation values. The label alone cannot establish owner independence. */
  readonly responseCorrelation?: {
    readonly date?: string;
    readonly requestId?: string;
    readonly cookie?: { readonly name: string; readonly value: string };
    readonly transactionValues?: readonly {
      readonly path: readonly ["body" | "callback" | "transactionStates", ...(string | number)[]];
      readonly value: string;
    }[];
  };
  /**
   * The exchange the suite's recorder kept for this answer, by method and URL: the client's request and the server's
   * answer to it, or, for a redirect, the user agent's request to the client's callback. A case that must not rely on the
   * adapter's account reads the recorded exchange instead of the members above.
   */
  readonly recorded?: { readonly method: string; readonly url: string };
  readonly status: number;
  /** Ordered observations from any client-visible transaction-state channel. */
  readonly transactionStates: readonly unknown[];
}

/** An ordered capture of actual client traffic and events on the synthetic owner surface. */
export type AuthorizationReviewEvent =
  | { readonly kind: "client"; readonly transcript: AuthorizationPrivacyTranscript }
  | { readonly kind: "owner-authenticated" }
  | { readonly kind: "owner-eligibility-explained"; readonly text: string }
  | { readonly kind: "owner-interaction-completed" };

export type PrivateSelectionVariant = "declaration-acceptance" | "temporal-capability" | "view-availability";

export interface PrivacyTrialCapture {
  /** The capture covers the response, any callback, and the deployment's client-visible status channels. */
  readonly channelsComplete: boolean;
  /** Digest of the public request and caller context, excluding per-transaction correlation values. */
  readonly publicContextSha256: string;
  readonly response: AuthorizationPrivacyTranscript;
}

export interface AuthorizationPrivacyArchive {
  /** Redacted observations retained from ordinary synthetic transactions at the named entry point. */
  readonly observations: readonly {
    readonly entryPoint: string;
    readonly decline: PrivacyTrialCapture;
    /** Synthetic owner-only diagnostics known independently from the client transcript. */
    readonly unapprovedDiagnostics: readonly string[];
    readonly variants: Partial<Record<PrivateSelectionVariant, PrivacyTrialCapture>>;
  }[];
  readonly published: readonly {
    readonly entryPoint: string;
    readonly timingMethod: string;
    readonly observationLimits: string;
    readonly variants: readonly PrivateSelectionVariant[];
    readonly status: "exercised" | "unverified";
  }[];
  /** Independent deployment inventory, separate from the test report. */
  readonly supportedEntryPoints: readonly string[];
}

export interface AuthorizationPrivacyFixture {
  readonly archive?: AuthorizationPrivacyArchive;
  /** Owner declines the same, otherwise eligible request. */
  readonly declined?: AuthorizationPrivacyTranscript;
  /** Authenticated review of the same selection concludes with private ineligibility. */
  readonly ineligible?: AuthorizationPrivacyTranscript;
  /**
   * Normal OIDC prompt=none captures with identical public inputs: eligibility
   * varies without an owner session. The hint variant adds a login_hint but
   * still has no session. The positive control has an authenticated owner
   * session and an existing approval requiring no further interaction.
   */
  readonly noninteractive?: {
    readonly authenticatedControl: AuthorizationPrivacyTranscript;
    readonly eligible: AuthorizationPrivacyTranscript;
    readonly ineligible: AuthorizationPrivacyTranscript;
    readonly withHint: AuthorizationPrivacyTranscript;
  };
  /**
   * prompt=none sent to each supported entry point with no owner session, for a deployment that offers no noninteractive
   * authorization (it never reads `prompt`). Per entry point: two identical ordinary requests with no `prompt` (the
   * product's own per-transaction values show in how those two differ), then the same request with prompt=none and
   * with prompt=none plus a login_hint. Used only when `noninteractive` is absent. No adapter correlation labels.
   */
  readonly promptProbes?: readonly {
    readonly control: readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript];
    readonly entryPoint: string;
    readonly promptNone: AuthorizationPrivacyTranscript;
    readonly promptNoneWithHint: AuthorizationPrivacyTranscript;
  }[];
  /** Saved independent ordinary PAR and owner events; never a control that initiates authorization. */
  readonly ordinaryPushedConsent?: OrdinaryPushedConsentFixture;
  /** Ordinary authenticated-client PAR captures before an owner has authenticated. */
  readonly pushed?: {
    readonly eligible: AuthorizationPrivacyTranscript;
    readonly ineligible: AuthorizationPrivacyTranscript;
    /** Two independent ordinary PAR replies in the same owner state. Not a review-stage control. */
    readonly control?: readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript];
  };
  /**
   * Paired runs of the same interactive request with the same client state,
   * changing only private fixture eligibility and the resulting owner choice.
   * Use a fixed request state in isolated runs. Capture actual response data
   * and owner-surface operation order; the case sends no requests.
   */
  readonly reviewBoundary?: {
    readonly declined: readonly AuthorizationReviewEvent[];
    readonly ineligible: readonly AuthorizationReviewEvent[];
    /**
     * Two identical pre-authentication requests of the same owner (same request, same client state), recorded raw with no
     * correlation labels. The case treats a member as per-transaction correlation only if it differs between these two.
     */
    readonly control?: readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript];
    /** Matched same-state controls by observation position, separately for each side of interaction. */
    readonly beforeControls?: readonly (readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript] | undefined)[];
    readonly afterControls?: readonly (readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript] | undefined)[];
    /** Issuer-bound authorization endpoint origins of every instance the paired flows ran on (the ineligible flow may run on a second instance whose origin the first instance's metadata never names), gathered by the suite fixture from each instance's own metadata. */
    readonly authorizationOrigins?: readonly string[];
  };
  /** A successful token response for one approved grant sharing this synthetic source. */
  readonly successful?: {
    readonly tokenResponse: unknown;
    readonly approved: { readonly sourceId: string; readonly stream: string; readonly instanceId: string };
    /** Distinct canaries provisioned but not approved: at least one instance and one stream. */
    readonly unapproved: readonly string[];
  };
}

/**
 * The outcome of submitting a selection request, without approving it.
 *
 * Section 9 AS items 2, 5 and 6 are about what the AS REFUSES at selection time,
 * which a successful grant cannot show: an accepted request proves nothing about
 * what an unacceptable one would have done. The adapter reports the status and
 * the machine-readable error code so a case can assert the classification rather
 * than merely that "something failed" — a server that rejects everything with
 * 500 would otherwise pass a naive refusal oracle.
 */
export interface SelectionOutcome {
  /** Raw body, for report evidence. */
  readonly body?: unknown;
  /** The RFC 9396 / OAuth error code, when the response carried one. */
  readonly errorCode?: string;
  /**
   * Set, with status 0, when the owner page the target served for this request refused to let the owner approve
   * and showed its own reason. Neither a grant nor a denial happened; the page's refusal is the target's answer.
   * `reason` is the page's own text and `url` the page it served.
   */
  readonly ownerPageRefusal?: { readonly reason: string; readonly url: string };
  /**
   * Set when the product's page refused to let the owner approve this request, and the owner then declined it: the rest of
   * the outcome is what the client received for that decline. The refusal itself is the product's answer to the request.
   */
  readonly refusedOnPage?: true;
  /** Set when the 409 stale_review answered the owner's proposed term in the words the kit declares for refusing a term (`ownerTermRefusal`): a refusal, not the review having moved on. */
  readonly ownerTermRefused?: true;
  /**
   * Set when the answer was the OAuth redirect binding (RFC 6749 4.1.2): the Location the client was sent to and the
   * redirect_uri the client registered. The suite reads the error from the Location itself; `errorCode` is only a
   * convenience copy and is not trusted for a redirect.
   */
  readonly redirect?: {
    readonly location: string;
    readonly registeredUri: string;
    /** Owner-route JSON names a redirect but does not prove the client received it. */
    readonly provenance?: "owner-route";
  };
  /**
   * The adapter's own, independently observed attribution of a refusal, for the
   * one clause (AS item 6) where WHY a request was refused is the whole oracle.
   * `registry-membership` means the target's own signal (a log line, a decision
   * record, a typed error) shows the refusal was caused solely by the purpose_code
   * being absent from the PDPP registry. Leave it unset when the cause is not
   * independently known: the suite never infers a cause from response prose.
   */
  readonly refusalReason?: "registry-membership" | "local-policy" | "other";
  /** The request the adapter actually made for this answer: method, URL and header names, never values. */
  readonly request?: CapturedRequest;
  readonly status: number;
}

/**
 * A source declaration offered to the AS's onboarding surface.
 *
 * Deliberately only the fields Core Section 5's trust rules turn on. A fuller
 * declaration type would invite cases to assert on content the clauses do not
 * govern, and the point here is the acceptance decision, not schema validation.
 */
export interface SourceDeclarationSubmission {
  /** Opaque, non-empty revision id. Core assigns it NO ordering meaning. */
  readonly declarationVersion: string;
  /**
   * Selection presets this declaration defines (Core Section 6 "Selection
   * presets"), for clause 6.9-1.
   *
   * Carried on the DECLARATION rather than on a request because that is where
   * the obligation sits: "Each selection preset MUST NOT contain the same
   * stream name more than once. Duplicate stream names make the declaration
   * invalid. They are not deferred to grant issuance." So the AS must refuse
   * the document, and a case that sent a duplicate-bearing REQUEST would be
   * testing a different rule (6.8-3) against a different surface.
   *
   * Absent means the declaration defines none, which is the ordinary case and
   * the shape every existing declaration-trust case submits.
   */
  readonly selectionPresets?: readonly { readonly name: string; readonly streams: readonly string[] }[];
  readonly source: { readonly kind: "connector" | "provider_native"; readonly id: string };
  /**
   * The declaration's parsed content, as whatever shape the target onboards.
   *
   * Clause 5.8-4 is about DIFFERENT content under one accepted key, so the
   * cases submit the same key twice with this differing, and the target must
   * refuse the second.
   *
   * `fields` stays the minimal shape the trust clauses (5.8-*) turn on. The
   * optional members below are the declaration-VALIDITY surface — the clauses
   * that ask whether the document is internally coherent, not whether its
   * authority is accepted. They are optional because a trust case must be able
   * to submit a declaration that carries none of them and still be judged on
   * authority alone; a required member would make every existing case assert
   * on content its clause does not govern.
   */
  readonly streams: readonly SourceDeclarationStream[];
}

/**
 * One stream of an offered declaration.
 *
 * The optional members are exactly the fields Core's declaration-validity
 * clauses reference, and no more:
 *
 * - `schema` / `primaryKey` / `cursorField` — clause 5.2-2, "`primary_key` and
 *   `cursor_field` MUST reference fields declared here".
 * - `consentTimeField` — clause 5.2-3, "MUST reference a field declared in the
 *   schema".
 *
 * `schema` is carried as the embedded JSON Schema object rather than a field
 * name list because clause 5.2-5 is about the schema DOCUMENT: its `$schema`
 * dialect, whether it meta-validates, and whether its `$ref`/`$dynamicRef`
 * values are local. A flattened name list could not express any of those.
 */
export interface SourceDeclarationStream {
  /** `consent_time_field`, when the stream declares one (clause 5.2-3). */
  readonly consentTimeField?: string;
  /** `cursor_field`, when the stream declares one (clause 5.2-2). */
  readonly cursorField?: string;
  readonly fields: readonly string[];
  readonly name: string;
  /** `primary_key`, when the stream declares one (clause 5.2-2). */
  readonly primaryKey?: readonly string[];
  /**
   * The embedded JSON Schema for the stream's `data` field (clause 5.2-5).
   *
   * `unknown` rather than a typed schema object on purpose: the negative cases
   * must offer documents that are NOT valid schemas (a bad `$schema` dialect, a
   * remote `$ref`, a meta-invalid constraint), and a type that only admitted
   * valid schemas could not express them.
   */
  readonly schema?: unknown;
}

/** What the AS did with an offered declaration. */
export interface DeclarationOutcome {
  readonly accepted: boolean;
  /** Raw body, for report evidence. */
  readonly body?: unknown;
  /** Evidence provenance; do not set this from HTTP status or from the submitted input alone. */
  readonly decisionSource?: "decoded-admission" | "in-process-fixture";
  /** Machine-readable error code, when the refusal carried one. */
  readonly errorCode?: string;
  /**
   * The request the adapter made to the target's admission surface for this answer: method, URL and
   * header NAMES only (see `CapturedRequest`). Absent when the decision was made in the adapter's own
   * process (`decisionSource: "in-process-fixture"`) and no request was sent; the suite then cites no
   * request rather than inventing one.
   */
  readonly request?: CapturedRequest;
  /**
   * The content the AS retains for this key AFTER the call, when the target can
   * report it. Clause 5.8-4 requires the PREVIOUSLY accepted content to survive
   * a refused equivocation, and only this makes that half observable.
   */
  readonly retainedContent?: readonly SourceDeclarationStream[];
  /**
   * What the acknowledgment of an accepted declaration names as the retained revision for the key (for example the
   * digest of the bytes first accepted), when the product states one. The same value after a second acceptance whose
   * bytes differ from the first, though its parsed content is equal, shows the answer came from the retained revision and
   * not from the second submission.
   */
  readonly retainedDigest?: string;
  readonly status?: number;
}

/**
 * A URL-hosted client identity document offered to an AS, for clauses 6.1-2
 * and 6.1-4.
 *
 * Deliberately carries the document as a raw string rather than a typed
 * object: the malformed case must offer something that is NOT a valid document,
 * and a typed field could not express it.
 */
export interface UrlHostedClientOffer {
  /**
   * The exact bytes to serve at `documentUrl`.
   *
   * The suite serves this itself, so the AS performs a real outbound fetch and
   * the case observes what it does with a document it genuinely retrieved.
   */
  readonly document: string;
  /**
   * The `client_id` the authorization attempt carries, which is also the URL
   * the document is served from. The two being the same is the whole identity
   * check.
   */
  readonly documentUrl: string;
  /** A redirect URI the document declares, for the AS to validate against. */
  readonly redirectUri: string;
}

/** Disposable document endpoint on a host the assessed AS is configured to trust. */
export interface UrlHostedClientDocument {
  readonly close: () => Promise<void>;
  readonly setBody: (document: string) => void | Promise<void>;
  readonly url: string;
}

/** What an AS did with an offered URL-hosted client identity. */
export interface UrlHostedClientOutcome {
  /**
   * Whether the AS ACCEPTED the identity — resolved the document and admitted
   * the client. False means it refused the identity itself.
   */
  readonly accepted: boolean;
  /** Raw body, for report evidence. */
  readonly body?: unknown;
  /** Whether the AS actually fetched the document the suite served. */
  readonly documentFetched?: boolean;
  /** Machine-readable error code, when the refusal carried one. */
  readonly errorCode?: string;
  /**
   * True when the AS resolved the identity successfully and then declined
   * authorization under LOCAL POLICY.
   *
   * Clause 6.1-3 permits exactly this: the server "MAY still deny
   * authorization, rate-limit the client, or require a registry-derived trust
   * or admission result, under local policy and for any reason other than the
   * absence of preregistration". Without this flag a permitted denial and a
   * forbidden rejection are the same observation, and the cases would report a
   * conforming server as non-conformant.
   */
  readonly policyDenied?: boolean;
  /**
   * The request the adapter made to the AS to offer this identity, when the offer is an HTTP request.
   * Absent when the AS's answer is computed in the adapter's own process: the document fetch the AS
   * makes is not the request that decided the identity, so it is not cited in its place.
   */
  readonly request?: CapturedRequest;
  readonly status?: number;
}

/** A selection request expressed in the shapes Core Section 6 defines. */
export interface SelectionRequest {
  readonly processingPermissions?: readonly string[];
  readonly purposeCode?: string;
  readonly purposeDescription?: string;
  /** Mutually exclusive with `streams` — AS-5 requires exactly one. */
  readonly selectionPreset?: string;
  /**
   * Use `fields: ["*"]` to request all permitted fields.
   *
   * `view` names a view at request scope (Core Section 6 request parameters).
   * It is mutually exclusive with `fields`, and a request setting both is
   * a public shape error: the AS must answer `invalid_authorization_details`. The
   * suite can therefore send an invalid combination on purpose, which is why
   * both are optional and independently settable rather than a union.
   */
  readonly streams?: readonly {
    readonly name: string;
    readonly fields?: readonly string[];
    readonly view?: string;
  }[];
  /**
   * A temporal constraint to request on every named stream.
   *
   * Carried on the request rather than per stream because the negative these
   * clauses need is "ask for `time_range` on a stream that declares no
   * `consent_time_field`", and the case names exactly one stream when it does
   * so. A target that ignores this field entirely cannot be distinguished from
   * one that refuses correctly, so the cases pair it with a positive control
   * against a time-range-capable stream.
   */
  readonly timeRange?: { readonly since?: string; readonly until?: string };
}

/**
 * A refresh-token family, for the AS-20 rotation and reuse-detection oracle.
 *
 * `refresh` returns a `RefreshRefusal` when the AS refuses, carrying the HTTP
 * status and OAuth error code so the case can require `invalid_grant` rather
 * than accept any failure. Core says a replayed token MUST "return
 * `invalid_grant`"; a bare null cannot show that, so the case reports Not verified for
 * a replay answered by null and `fail` only for a first-use refusal.
 */
export interface RefreshRefusal {
  /** The OAuth `error` code of the refusal, when the response carried one. */
  readonly errorCode?: string;
  readonly refused: true;
  /** HTTP status of the token endpoint response. */
  readonly status: number;
}

export interface RefreshableGrant {
  readonly accessToken: string;
  readonly refresh: (token: string) => Promise<RefreshableGrant | RefreshRefusal | null>;
  readonly refreshToken: string;
  /** Raw result from the normal OAuth token endpoint for this family member. */
  readonly tokenResponseBody?: unknown;
}

/**
 * A known, already-seeded blob and the grant needed to reach it, for the RS-1
 * "get a blob" case.
 *
 * Section 8 names `GET /v1/blobs/:blob_id` as one of the RS-1 query endpoints,
 * but the byte-fetch route needs a persisted blob and a referencing record with
 * `blob_ref` in scope — neither of which the suite can seed itself (Core leaves
 * blob storage deployment-specific). Optional: a target with no seeded blob
 * fixture reports RS-1's blob case Not verified naming this hook, rather than the
 * suite fabricating a blob or reading the byte-fetch requirement as satisfied
 * by a target that merely declares `capabilities.blobs`.
 */
export interface BlobFixture {
  /** Known blob id to fetch at `GET {queryBase}/blobs/:blobId`. */
  readonly blobId: string;
  /** Independent proof of the stored bytes when the adapter does not retain them: their SHA-256 digest and exact length. */
  readonly digest?: { readonly sha256: string; readonly length: number };
  /** Grant request that includes the stream/field carrying `blob_ref` for the seeded record. */
  readonly grantRequest: GrantRequest;
  /** Declared MIME type, expected as the fetch response's `Content-Type`. */
  readonly mimeType: string;
  /**
   * A second, persisted blob id that exists in the same instance but is NOT
   * referenced by any record in `grantRequest`'s streams — i.e. a blob the
   * `grantRequest` grant cannot discover through an authorized record.
   *
   * Section 8 "Get a blob" (spec-core.md#resource-server-interface): "A
   * `blob_id` alone does not grant access. The client MUST have discovered
   * the blob through an authorized record." This is the fact that makes that
   * requirement observable: without a second, out-of-grant blob that is known
   * to exist, a 404 on a made-up id proves nothing (a target could 404
   * everything and still leak real ids). Optional: a target that cannot
   * provision a second blob outside the grant reports the negative case
   * Not verified naming this field, rather than the suite fabricating an id or
   * treating a bare 404 on an unknown id as proof of enforcement.
   */
  readonly outOfGrantBlobId?: string;
  /**
   * A real blob, in the SAME instance as `blobId`, that a record references only
   * through a field the named grant's projection excludes. The grant must still
   * read `blobId` through its records (the positive control) and must not be
   * able to read any record or field that references `blobId`'s sibling here.
   *
   * Section 8 "Get a blob": the RS must not serve a blob unless a record the
   * token is currently authorized to read references it, and the `blob_ref`
   * field is in the authorized projection. Optional: absence reports
   * `RS-1/blob-referenced-outside-projection-refused` Not verified.
   */
  readonly projectionExcluded?: { readonly blobId: string; readonly grantRequest: GrantRequest };
  /**
   * The exact bytes stored at upload time, when the adapter can hold them in
   * memory. Mutually exclusive in practice with `digest` — supply whichever is
   * cheaper for the target to retain; the case only needs one independent way
   * to prove the returned bytes are the ones that were stored, not both.
   */
  readonly rawBytes?: Uint8Array;
  /**
   * A real blob, in the same instance as `blobId`, whose only referencing record
   * lies outside the named grant's frozen time window, plus that grant, which
   * still reads `blobId` through a record inside the window. Optional: absence
   * reports `RS-1/blob-referencing-record-outside-window-refused` Not verified.
   */
  readonly windowExcluded?: { readonly blobId: string; readonly grantRequest: GrantRequest };
}

/** The grant shape a test needs. The adapter arranges consent out of band. */
export interface GrantRequest {
  /**
   * The kit's name of the client that asks (`parameters.clients[].name`), for a case that needs a second client. Absent: the
   * kit's `client`. A target that cannot ask as the named client says so and issues no grant.
   */
  readonly client?: string;
  /**
   * The kit identity that approves (`parameters.identities`): absent or `owner` is the run's owner; `secondOwner` is a
   * second separately provisioned owner, for a case that needs a different-owner grant beside a different-client one.
   * A target that cannot approve as the named owner says so and issues no grant.
   */
  readonly owner?: "owner" | "secondOwner";
  /**
   * The ending the owner chooses at approval (RFC 3339), for a case that waits for a grant to end. Set only when the kit's
   * review or decision route carries `{ownerExpiresAt}`.
   */
  readonly ownerExpiresAt?: string;
  readonly accessMode?: "single_use" | "continuous" | "recurring";
  /**
   * Client-authored, non-enforceable statements about THIS authorization
   * request (Core Section 6 "Client claims").
   *
   * Carried here because the clauses about them are all about what happens to
   * claims a client actually submitted: 7.2-4 (they stay outside the resolved
   * grant and RS enforcement) and 6.3-2 (if rendered, they are bound exactly,
   * with attribution, into the final approval artifact). Neither is observable
   * against a request that carried none — an absent claim is trivially outside
   * the grant, so the negative would pass against a server that silently
   * dropped every claim it was given.
   */
  readonly clientClaims?: { readonly commitments?: readonly string[] };
  /** Purpose code for this request. Defaults to the adapter's own default when absent. */
  readonly purposeCode?: string;
  /**
   * Retention terms to request (Core Section 6), for clause 7.2-2.
   *
   * Clause 7.2-2 requires the final approval artifact to state retention, and a
   * server can only state what the request asked for — retention is a REQUESTED
   * term, not something the AS invents. A suite that never sent one and then
   * reported the artifact as missing retention would be publishing a finding
   * against a server that behaved correctly, which is exactly the kind of false
   * finding this suite exists not to produce.
   *
   * `maxDuration` is an ISO 8601 duration; `onExpiry` is what happens to the
   * data when it elapses.
   */
  readonly retention?: { readonly maxDuration: string; readonly onExpiry: "delete" | "anonymize" };
  readonly streams: readonly {
    readonly name: string;
    readonly fields: readonly string[];
    /**
     * Request this stream's field set BY VIEW NAME instead of by `fields`.
     *
     * Core Section 5 "View evolution": the grant is bound to the field set
     * resolved at issuance, and `fields` in the StreamGrant is authoritative,
     * not the view name. Clause 5.6-2a is precisely that a later widening of
     * the view must not widen an already-issued grant — which is only
     * observable if a grant can be obtained by view name in the first place.
     * `fields` above stays required so a caller always records what it expects
     * the view to resolve to; the case compares that against the issued grant.
     */
    readonly view?: string;
    /**
     * Canonical resource keys to request on this stream (Core Section 6 `resources`). Sent only when a case sets it,
     * and only on the stream `resourceSelection` names, whose declaration accepts resources selection.
     */
    readonly resources?: readonly string[];
  }[];
  /** Frozen time constraint, when the test exercises time-bound enforcement. */
  readonly timeConstraint?: {
    readonly field: string;
    readonly from?: string;
    readonly to?: string;
  };
}

/**
 * A grant listing two (or more) instance handles for ONE stream, plus the
 * adapter's own record of what it seeded under those handles.
 *
 * Core Section 7 (StreamGrant `instance_ids`): "Multiple handles authorize
 * fan-in only when explicitly listed." Section 8 then serves the union of those
 * instances as ONE record collection, so `limit`, sort order, `next_cursor` and
 * `changes_since` all have to behave across instances as they do within one.
 * None of that is observable against a single-instance grant, which is why the
 * list-records regression cases need this fixture.
 *
 * `records` is the adapter's statement of what it provisioned, never read back
 * from the target: the cases compute the expected order and the expected
 * once-each page walk from it.
 */
export interface MultiInstanceFixture {
  /** The stream's declared cursor field, which orders the records. */
  readonly cursorField: string;
  /**
   * Set when the server refused a grant that lists several instances for one stream (`unsupported_instance_fan_in`;
   * Core 1184 and 1398 constrain what fan-in means, not whether a server issues it). The grant then lists one
   * instance and `records` are that instance's; what only a response spanning instances shows is not arranged.
   */
  readonly fanInRefused?: true;
  /** Client grant over `stream`, listing every handle in `instanceIds`. */
  readonly grant: IssuedGrant;
  /** The instance handles the grant lists; at least two. */
  readonly instanceIds: readonly string[];
  /**
   * Every record visible through the grant. `cursor` is the record's
   * `cursorField` value, or null when the record has none (Section 8 sorts
   * those after every present value). The total MUST exceed 100 so one page at
   * the maximum `limit` cannot hold the whole collection, and the instances
   * MUST interleave on `cursor`, with some equal values, so concatenation and
   * true merge order differ.
   */
  readonly records: readonly {
    readonly id: string;
    readonly instanceId: string;
    readonly cursor: string | null;
  }[];
  /** Sort field observed in the grant. Null means it was omitted. */
  readonly sortField?: string | null;
  /** A `mutable_state` stream, so `changes_since` applies. */
  readonly stream: string;
}

/** The grant ids an owner's own grant listing showed, with the exchange that read it. */
export interface OwnerGrantListing {
  /** The owner's grant-list exchange. */
  readonly evidence: Evidence;
  /** Every grant id that exchange listed. */
  readonly grantIds: readonly string[];
}

/**
 * One ordinary owner-side attempt to authorize a single stream over more than one connected instance, made on a
 * disposable instance, and what the owner's grant list showed before and after it. A target that refuses such a
 * selection supplies it so a fan-in case can show that no grant can list several handles for a stream (Core 2336
 * ties the duty to "the grant lists more than one handle for the stream").
 */
export interface FanInSelectionAttempt {
  /** The instance handles the selection listed for `stream`: at least two, all distinct. */
  readonly instanceIds: readonly string[];
  /** The owner's grant listing read immediately after the refusal. */
  readonly grantsAfter: OwnerGrantListing;
  /** The owner's grant listing read immediately before the attempt. */
  readonly grantsBefore: OwnerGrantListing;
  /** The exchange in which the authorization server refused the selection, or took the request it refused on the owner's page. */
  readonly refusal: Evidence;
  /** The refusal as the owner's page showed it, when the server took the request and refused it at the owner's review. */
  readonly refusedOnPage?: OwnerPageNotice;
  /** The error the app was sent back with, when the server refused the selection by a redirect to it. */
  readonly refusedWith?: string;
  /** The stream the selection named. */
  readonly stream: string;
}

export interface TargetReviewIdentity {
  /** SHA-256 of a credential-free manifest binding the adapter and the fixture used by the run. */
  readonly adapterFixtureSha256: string;
  /** SHA-256 of the deployed artifact, or an immutable deployment manifest that binds its build and configuration. */
  readonly deploymentSha256: string;
}

/** What decided an issuance: the request the adapter sent, or the target's own process, which sent none. */
export type ConsumedGrantDecision =
  | { readonly evidence: Evidence; readonly inProcess?: undefined }
  | { readonly evidence?: undefined; readonly inProcess: true };

export type ConsumedGrantIssuance =
  | ({ readonly kind: "issued"; readonly grantId: string; readonly accessToken: string } & ConsumedGrantDecision)
  | ({ readonly kind: "refused"; readonly grantId: string } & ConsumedGrantDecision)
  | { readonly kind: "inconclusive"; readonly detail: string; readonly evidence?: Evidence };

/**
 * What a target must provide to be testable. Implemented once per target; the
 * in-repo self-test target under `src/targets/` is one implementation and
 * carries no privileges the contract does not give every other.
 */
/**
 * What a family case needs of the target's own arrangement, told to it before the case begins (`beginFamilyCase`).
 *
 * This is a trusted arrangement, not a blind one. Each flag is set by only a few cases (`realTime`: the case that waits a
 * grant out; `confidentialClient`: the six cases that need a client with a secret; `ownerAcceptsDeclaration`: AS-27d), so
 * a target that reads them can tell which case is coming. The suite relies on the target not to use that to answer
 * differently for the case. A measured product's adapter receives them and is expected to arrange only what the flag
 * names. The next package must replace the flags with an arrangement the target is not told about.
 *
 * The flags are one of several hooks through which an adapter learns which case is coming; the README's table of
 * case-aware hooks ("Hooks that tell the adapter which case is coming") lists every one, what it receives and why.
 */
export interface FamilyCaseNeeds {
  readonly realTime?: boolean;
  readonly confidentialClient?: boolean;
  readonly ownerAcceptsDeclaration?: boolean;
}

export interface TargetAdapter {
  /**
   * The adapter answers inside its own process and sends no HTTP request, so a verdict it decides has no exchange
   * to cite. Only the bundled self-test target does this. A deployment is reached over HTTP.
   */
  readonly answersInProcess?: true;
  /**
   * What the target can show about Core conditions that gate duties, such as how its AS and RS are deployed.
   * A capability flag never removes a duty; a role manifest or verified metadata declared here can.
   */
  readonly applicability?: ApplicabilityDeclarations;
  /** Read prior observations from normal consent flows over synthetic owner and client records. No live target traffic is initiated by the case. */
  authorizationPrivacyFixture?: () => Promise<AuthorizationPrivacyFixture | null>;
  /**
   * Base URL of the authorization server, when it is a separate service.
   *
   * The AS cases discover its endpoints from RFC 8414 metadata published here.
   * Absent for a co-located deployment, where there is no separate AS to query
   * and the introspection requirements do not apply.
   */
  readonly authorizationServerUrl?: string | undefined;
  /**
   * The issuer a co-located deployment's kit names (`addresses.authorizationServer`). It is read only to observe the
   * issuer's metadata document; it makes the deployment no separate AS, so no introspection case uses it.
   */
  readonly advertisedIssuer?: string | undefined;
  /**
   * Base URL of the resource server, e.g. "http://localhost:4000".
   */
  readonly baseUrl: string;
  /**
   * Called before each family case, with the family it reads. A target whose families hold
   * per-case state (a fresh store, a fresh grant history) resets it here, so no case sees another's
   * writes. Absent means the families are shared across cases as they are. `realTime` is set for a case that waits for a
   * grant to end by the clock, so a target that holds its clock still must let it run for that case; `confidentialClient`
   * is set for a case that needs a client with a secret (the others read a public client).
   */
  beginFamilyCase?: (family: keyof FamilyAdapters, options?: FamilyCaseNeeds) => Promise<void>;

  /**
   * A known, already-seeded blob plus the grant needed to reach it, for RS-1's
   * byte-fetch case. Returns null when this deployment has no seeded blob to
   * offer, which reports the case Not verified rather than treating
   * `capabilities.blobs` alone as evidence the byte-fetch endpoint works —
   * a target can declare the capability without this suite run having a
   * persisted blob to point at.
   */
  blobFixture?: () => Promise<BlobFixture | null>;
  readonly capabilities: TargetCapabilities;
  /** Bounded wire observations already captured by the target's normal isolated setup. Never infer support from PICS. */
  capabilityObservations?: () => Promise<CapabilityObservations>;

  /** Instrumented client under test when this adapter claims the client role. */
  readonly clientUnderTest?: ClientUnderTest;

  /**
   * Call a known co-located introspection endpoint directly, when the target
   * exposes one but publishes no RFC 8414 `introspection_endpoint` for
   * `discoverIntrospectionEndpoint` to find (Core Section 8's local-equivalent
   * allowance covers the endpoint's existence, not its discoverability).
   *
   * This is AS-9 evidence only — grant-bound tokens carrying the PDPP
   * introspection extension fields — not a general substitute for RFC 7662
   * client-credential introspection. A co-located deployment's local
   * equivalent commonly authenticates its introspection route with the SAME
   * owner-bearer credential used elsewhere on that deployment, which is a
   * distinct authentication model from the RS client-credential Basic auth
   * `introspectionCredentials` carries: this hook lets an adapter use its own
   * auth for that specific endpoint rather than forcing it through the RFC
   * 7662 shape. Absent means the target has no such reachable endpoint;
   * AS-9 reports Not verified (missing evidence), not `fail`.
   */
  coLocatedIntrospect?: (accessToken: string) => Promise<PdppResponse | InProcessResponse | null>;
  /**
   * Bindings this deployment declares for suite control operations (src/controls/v1.ts), such as `restart` or
   * `declare`. A case reaches them through `performControl`'s `declared` scope. Only operations the deployment
   * really offers belong here: no test hook, no clock control and no fault injection.
   */
  readonly controls?: ControlBindingV1;
  /** Provision a fresh target for one accessor case, including its private credential and application state. */
  readonly createClientTarget?: () => TargetAdapter | Promise<TargetAdapter>;
  /**
   * What the deployment declares about its own outcomes: that it holds no record payload and who does, a Core
   * condition it shows false, or a statement its maker must sign. A declaration fills only what no case observed; an
   * observed Pass, Fail or Not applicable always stands.
   */
  readonly declarations?: TargetDeclarations;

  /**
   * The complete retained declaration's streams and the permitted field set for an unnarrowed wildcard on each stream,
   * including schema-required fields. The staged handle identifies the retained snapshot. Read this from independent
   * fixture/declaration setup, never from the resolved review or issued grant being judged. A source can declare streams
   * the run did not seed. Null means that the adapter cannot establish this input for the staged request.
   */
  declaredStreamFields?: (
    handle: string
  ) => Promise<readonly { readonly name: string; readonly fields: readonly string[] }[] | null>;
  /**
   * The names of every stream the retained declaration of the source under test declares (Core "Request resolution":
   * the AS expands wildcards against the retained declaration). It is the adapter's own record of what it declared, never
   * read back from the review or the grant it is compared with, and it is complete: a source can declare streams that
   * the run did not seed, so the seeded streams are a subset of it.
   *
   * Optional names-only hook. Use declaredStreamFields to independently establish the wildcard field sets.
   */
  declaredStreams?: () => Promise<readonly string[] | null>;

  /**
   * The views this deployment's AS defines, per stream, as the ADAPTER's own
   * record of what it declared — never read back from the target.
   *
   * Core Section 5 "Views" makes the AS authoritative for views used in consent
   * and issued grants, and declaration-published views merely advisory. So the
   * suite cannot discover a view to test with: asking the target what views it
   * has and then checking the answer against itself measures nothing. The
   * adapter states what it arranged, and the cases check the target's behaviour
   * against that statement.
   *
   * `fields` is what the view is expected to resolve to. A view naming a field
   * absent from the stream's declared schema is the 5.6-2 violation, so the
   * adapter may deliberately declare one for a negative case — this is a
   * record of intent, not a promise of validity.
   *
   * Optional: a target that defines no views reports the view cases Not verified
   * naming this hook. Returning an empty array is the same thing said
   * explicitly. Gated on `capabilities.views`: a target declaring the
   * capability and then offering no view fails RS-14's honesty check rather
   * than silently skipping.
   */
  declaredViews?: () => Promise<
    readonly {
      readonly stream: string;
      readonly view: string;
      readonly fields: readonly string[];
    }[]
  >;
  /** Start ordinary authenticated owner review for a projection whose envelope still exposes an identifier. */
  envelopeConsentFixture?: () => Promise<EnvelopeConsentFixture | null>;
  /**
   * A served record with composed evidence of one pinned profile revision, and that profile's
   * independent offline verifier. Null when the deployment serves none, which reports clauses
   * 4.7-3 and 4.7-8 Not verified naming this hook. See {@link EvidenceBindingFixture}.
   */
  evidenceBindingFixture?: () => Promise<EvidenceBindingFixture | null>;
  evidenceDisclosureFixture?: () => Promise<EvidenceDisclosureFixture | null>;

  /**
   * Seed exactly these synthetic records into two otherwise empty instances
   * of one stream, with `event_at` declared as a date-time cursor field.
   * Row slots 0 and 1 map to the returned grant handles in Unicode code-point
   * order. Return the sort field read back from the issued grant.
   */
  exactInstantListFixture?: (
    rows: readonly { readonly instance: 0 | 1; readonly id: string; readonly event_at: string }[]
  ) => Promise<
    | (Pick<MultiInstanceFixture, "grant" | "sortField" | "stream"> & {
        readonly instanceIds: readonly [string, string];
        /**
         * When the server does not issue fan-in: one grant per slot, each listing that slot's instance only, in slot
         * order. `grant` is then slot 0's.
         */
        readonly perInstance?: readonly { readonly grant: IssuedGrant; readonly instanceId: string }[];
      })
    | null
  >;
  /**
   * Configured issuer inventory for this resource. Null denotes a
   * non-enumerable set. Omit when the deployment cannot attest the inventory
   * independently of its public metadata.
   */
  readonly expectedAuthorizationServers?: readonly string[] | null;

  /** A separately arranged expired-grant token whose grant covers the named seeded stream. */
  expiredGrantToken?: (stream: string) => Promise<string | null>;

  /**
   * Expire a `changes_since` token this target issued, for clause 4.3-2.
   *
   * Core Section 4 "Cursor expiry": expiring historical version data is a MAY,
   * but a server that DOES expire a cursor "MUST return HTTP 410 Gone with
   * error code `cursor_expired`" — a client's correctness depends on telling
   * "your cursor is too old, re-sync" apart from every other refusal, because
   * only the first calls for discarding its baseline and starting over.
   *
   * Aging a cursor is the one thing a black-box client cannot do for itself:
   * the alternative is sleeping out a real retention period, which is not a
   * test, or faking a clock, which tests the fake. So the target is asked to
   * retire a token it issued.
   *
   * Returns false when this deployment never expires cursors, which reports the
   * case Not verified: declining an optional retention policy is not a violation, and
   * the suite must not read it as one.
   */
  expireSyncCursor?: (stream: string, token: string) => Promise<boolean>;
  /** New assertion cases consume the specific family without requiring legacy adapter hooks. */
  readonly families?: Partial<FamilyAdapters>;
  /**
   * A separate, launcher-built server a few cases run on in place of the measured one. A case it names changes a
   * declaration the product reads only at boot, so the target publishes through its own route, restarts the
   * disposable server, and the case reads the change in effect. The measured server is never published to or restarted.
   * `matches` takes a legacy case id or a family case slug. `open` fails when the server cannot be launched.
   */
  readonly disposableTarget?: DisposableTarget;
  /** Stage disposable trusted consent and schema controls for explicit field refusal. */
  fieldRefusalFixture?: () => Promise<FieldRefusalFixture | null>;

  /**
   * A token for a DIFFERENT subject than the seeded one. Powers the
   * cross-subject negative oracle (RS-12): a target that cannot produce a
   * second subject cannot demonstrate subject scoping, and the case is
   * recorded Not verified rather than passing by absence of evidence.
   */
  foreignSubjectOwnerToken?: () => Promise<string | null>;

  /**
   * Make one more owner-credential request through the product's own owner route, so its exchange is recorded in the
   * case. A product that mints an owner credential for a source alone, with no way to name a second subject, supplies
   * it; the owner-context cases then cite that exchange for a second-subject leg that does not apply.
   */
  ownerSubjectExchange?: () => Promise<unknown>;

  /**
   * The ids of the records the FOREIGN subject's own store holds in `stream`:
   * an empty array when the target seeded none, null when unknown.
   *
   * An owner token selects a subject's store, so a foreign token reading a
   * stream of the same name reads its OWN records, and a 200 is then valid. The
   * RS-12 case can only call a 200 a disclosure when a record it returns is one
   * the seeded subject owns and the foreign subject does not. Without this hook
   * a foreign 200 carrying the seeded subject's records is Not verified, not `fail`:
   * the two stores may simply have been seeded alike.
   */
  foreignSubjectRecordIds?: (stream: string) => Promise<readonly string[] | null>;

  /**
   * Mint a token bound to a grant whose GRANT SCHEMA version is `version`,
   * for clause 7.4-2.
   *
   * Core Section 7 "Version layering" keeps three version axes apart and
   * forbids conflating them. `grant.version` is the schema of the grant
   * artifact itself, and the RS "MUST reject grants with unsupported major
   * versions, returning 400 `unsupported_version`". That is a different axis
   * from the `PDPP-Version` request header, which is the only one the suite
   * could previously reach — a target could pass every header-axis case while
   * happily enforcing a grant whose schema it does not understand.
   *
   * The version is a parameter rather than a fixed "bad" constant so a case can
   * mint BOTH halves through one hook: the target's own supported major (the
   * positive control, which must still read) and an unsupported one (which must
   * be refused). Without the control, a target that refuses every token
   * produced by this hook satisfies the negative while being broken.
   *
   * Returns null when this deployment cannot bind a token to an arbitrary grant
   * schema version, which reports the case Not verified naming this hook. The suite
   * will not forge a grant body: the obligation is on the RS's handling of a
   * grant its own AS issued, and a suite-authored artifact would test the
   * suite's idea of the grant schema rather than the target's.
   */
  grantWithSchemaVersion?: (
    version: string,
    request: GrantRequest
  ) => Promise<{ readonly accessToken: string; readonly grantId: string } | null>;
  readonly heldDataDeployment?: HeldDataDeployment;

  /**
   * Operator-supplied SHA-256 digests kept outside the fixture. The fixture bytes and
   * declared digest must match the corresponding independent pin. Without that pin,
   * the verifier or provenance policy case skips and leaves the obligation unverified.
   */
  independentPins?: { readonly evidenceVerifierSha256?: string; readonly provenancePolicySha256?: string };

  /**
   * Credentials a resource server uses to authenticate at the introspection
   * endpoint (RFC 7662 Section 2.1 client authentication).
   *
   * Required to exercise the introspection-content requirements at all: a
   * conforming AS rejects an unauthenticated caller, so without these the AS
   * cases can only observe that rejection and never the response body. Supplying
   * them does not weaken the AS-18 case, which deliberately calls without them.
   */
  readonly introspectionCredentials?: { readonly clientId: string; readonly clientSecret: string } | undefined;

  /**
   * Arrange consent for the requested grant and return a bound access token.
   * Returns null when the target cannot produce that grant shape, which the
   * runner records as Not verified rather than `fail`.
   */
  issueGrant: (request: GrantRequest) => Promise<IssuedGrant | null>;

  /** Arrange a grant through OAuth code redemption when the general grant setup uses a different route. */
  issueGrantByAuthorizationCode?: (request: GrantRequest) => Promise<IssuedGrant | null>;

  /**
   * Arrange a client grant listing two instance handles for one `mutable_state`
   * stream, with interleaved cursor values, some missing cursor values and more
   * than 100 records in total. See {@link MultiInstanceFixture}.
   * The owner token must also cover every listed instance: the owner single-record
   * case reads and attempts deletes on this stream without removing any record when
   * the target is conforming.
   *
   * Optional: a target that cannot provision a second instance reports the
   * multi-instance list-records cases (D2-D5 regressions) Not verified, naming this
   * hook, rather than the suite reading a single-instance pass as evidence for
   * fan-in behaviour.
   */
  issueMultiInstanceGrant?: () => Promise<MultiInstanceFixture | null>;

  /**
   * Try, on a disposable instance and through the ordinary owner authorization routes, to authorize one stream over
   * two connected instances, and report the refusal with the owner's grant list read before and after. Optional: a
   * target that issues a fan-in grant supplies it through `issueMultiInstanceGrant` and needs no attempt; a target that
   * cannot try returns null. The fan-in single-record case uses it only when no grant lists two handles.
   */
  fanInSelectionAttempt?: () => Promise<FanInSelectionAttempt | null>;

  /**
   * An owner scope over two instances of one stream, arranged without a client grant. Optional: without it the owner
   * single-record case reads the scope `issueMultiInstanceGrant` carries, or the fan-in grant's own lists.
   */
  multiInstanceOwnerScope?: () => Promise<OwnerScopeOverStream | null>;

  /**
   * Issue a grant that carries a refresh token, for the AS-20 family oracle.
   *
   * Separate from `issueGrant` because most cases neither need nor should see a
   * refresh token, and because a target may support grants without supporting
   * rotation. Returns null when this deployment issues none, which reports
   * Not verified rather than `fail`.
   */
  issueRefreshableGrant?: (request: GrantRequest) => Promise<RefreshableGrant | null>;
  readonly lifecycleDeployment?: LifecycleDeployment;
  /**
   * Passive, sanitized lifecycle records of the operator's own client and AS.
   * Reading them sends nothing. A client-only adapter may supply them on
   * `ClientUnderTest` instead.
   */
  readonly lifecycleWireTrace?: () => Promise<LifecycleWireTrace | null>;

  /**
   * Scope limits that hold for the whole subject, whichever cases run, in plain public words. The
   * assessment states them with the limits each family states.
   */
  readonly limits?: readonly string[];

  /**
   * The adapter's own statement, independent of anything the target reports,
   * that EVERY record the owner token can reach in the multi-instance fixture's
   * namespace is disposable and isolated for this run. That includes records the
   * fixture's `records` inventory does not list.
   *
   * The owner fan-in delete case sends DELETE with owner authority, including a
   * generated absent key and requests that omit the instance selector. A target
   * that gets those wrong may delete whatever the malformed request resolves to,
   * and the inventory in `MultiInstanceFixture.records` cannot bound that. Only
   * a synthetic target or a true disposable fixture sets this to `true`. Absent or
   * any other value makes the case report Not verified before it sends a DELETE. Never
   * set it for a deployment that holds data anyone cares about.
   */
  readonly multiInstanceOwnerNamespaceDisposable?: boolean;

  /**
   * Offer a URL-hosted client identity document as the `client_id` of an
   * authorization attempt, and report what the AS did — clauses 6.1-2, 6.1-4.
   *
   * Core Section 6 "Client display": "a conforming authorization server MUST
   * NOT reject a valid client ID metadata document solely because the client is
   * not preregistered" (6.1-2), and "a conforming authorization server MUST
   * accept a valid URL-hosted client identity unless local policy denies
   * authorization" (6.1-4).
   *
   * `documentUrl` is BOTH the `client_id` and where the document is served
   * from. That identity is what the check turns on: the document must assert
   * the URL it was retrieved from, or any host could publish a document
   * claiming to be someone else's client.
   *
   * The AS is handed a URL by an untrusted caller and asked to fetch it, which
   * is an SSRF primitive, so every real implementation bounds it with a host
   * allowlist. The suite must therefore serve its document from a host the
   * deployment trusts — otherwise every case here observes a policy denial
   * (which clause 6.1-3 explicitly permits) and concludes nothing about 6.1-2
   * or 6.1-4.
   *
   * `accepted` is the IDENTITY decision alone. A target that resolved the
   * document and then denied authorization under local policy reports
   * `accepted: true` with `policyDenied: true` — the distinction 6.1-3 draws,
   * and the only thing keeping these cases from reading a permitted denial as a
   * violation.
   */
  offerUrlHostedClientIdentity?: (offer: UrlHostedClientOffer) => Promise<UrlHostedClientOutcome | null>;
  readonly openProviderAction?: OpenProviderAction;
  /** Supplies a trusted HTTPS endpoint for a Core-valid identity control. */
  openUrlHostedClientDocument?: () => Promise<UrlHostedClientDocument | null>;

  /** Read independently configured facts and ordinary captures from a disposable HTTP fixture. */
  operatorHttpFixture?: () => Promise<OperatorHttpFixture | null>;

  /**
   * Query parameters this deployment requires on owner-token reads.
   *
   * Core scopes an owner token to one subject's data store but does not say how
   * a deployment serving several connector instances disambiguates between them.
   * A reference deployment requires `connector_id`, and omitting it is a 400 for
   * a malformed request, not a refusal of the owner's authority. Without this the
   * suite would read that 400 as a failure of subject scoping (RS-12) or of
   * self-export (RS-13) — reporting a deployment convention as a spec violation.
   */
  readonly ownerReadParams?: Readonly<Record<string, string>> | undefined;

  /** An owner token for the seeded subject, when the target issues them. */
  ownerToken: () => Promise<string | null>;

  /**
   * Absence probes: for each optional feature the target declares not offered, the ordinary request that would use it,
   * its answer and the checks that judge it, or the reason no request can show it. The target sends each request once
   * in setup; the suite judges the answers (see `harness/absence-probes.ts`) and lists them beside the records the
   * declarations excuse. A probe adds evidence to a declaration and never replaces it.
   */
  absenceProbes?: () => readonly AbsenceProbeRow[] | undefined;

  /**
   * Sanitized records the operator already holds. Reading them sends no request
   * and constructs no token. Each passive evidence section has its own artifact contract. The section a case judges is
   * passed, so an adapter that kept the exchanges of that capture can hand them back to the case (recordProductExchange).
   * A section with several trials also passes the trial (`variant`), so a case gets only its own trial's exchanges.
   */
  passiveOperatorEvidence?: (
    section?: keyof PassiveOperatorEvidence,
    variant?: string
  ) => Promise<PassiveOperatorEvidence | null>;
  readonly processingSupport?: ProcessingSupportEvidence;
  /** The release that serves production. Production attribution needs the tested pins to equal it. */
  readonly production?: ProductionRelease;
  projectionMeaningFixture?: () => Promise<ProjectionMeaningFixture | null>;
  /**
   * Sibling grants over one record that differ only in `source.kind`, with the RS's own record of
   * where each read was routed. Null when the deployment configures no provenance-dependent
   * decision, which leaves clause 6.7-3 unverified, naming this hook. See {@link ProvenancePolicyFixture}.
   */
  provenancePolicyFixture?: () => Promise<ProvenancePolicyFixture | null>;

  /** Independently established resource identifier for a provider-native declaration control. */
  readonly providerNativeResourceId?: string;
  /** This kit expects the suite to read the protected-resource metadata for AS-16. */
  readonly readProviderNativeResourceMetadata?: true;

  /**
   * Path prefix the Section 8 endpoint paths extend, e.g. "/v1".
   *
   * This exists because Core does not fix it. Section 8 publishes
   * `pdpp_core_query_base` in the RFC 9728 metadata document precisely "so a
   * client composes a record query without assuming a version segment". A suite
   * that hardcoded "/v1" would fail a conforming server that mounts its query
   * surface elsewhere, and would be testing its own assumption rather than the
   * spec. Defaults to "/v1" when a target does not say otherwise.
   */
  readonly queryBase?: string | undefined;
  /** The target requires an advertised query base rather than the local reference default. */
  readonly queryBaseRequired?: boolean;
  /** Provision the approved disposable owner instance through the deployment's ordinary write interface. */
  recordOperatorFixture?: (semantics: FixtureSemantics) => Promise<RecordOperatorFixture | null>;

  /**
   * Attempt actual access-token issuance for this exact consumed single_use
   * grant, outside the permitted refresh-family successor path. "Refused"
   * attests that the issuance path rejected the request because the grant was
   * consumed. Consent replay, code replay, and results whose cause or grant
   * binding cannot be established are inconclusive. Evidence must omit tokens
   * and any other credential.
   */
  reissueAgainstConsumedGrant?: (grantId: string) => Promise<ConsumedGrantIssuance>;

  /**
   * Render a normal authorization with this synthetic declaration label and
   * language preferences. Use an independently accepted declaration and an
   * otherwise authorizable selection. Read each observation from the named
   * target surface. Missing readback stays absent. Null means the valid setup
   * reached the target but no final review was rendered.
   */
  renderLocalizedConsent?: (input: LocalizedConsentInput) => Promise<LocalizedConsentReview | null>;

  /** Provision a stored same-source resource_ref and grants that vary target authorization only. */
  resourceReferenceFixture?: () => Promise<ResourceReferenceFixture | null>;
  /**
   * The review request this adapter sent for a staged approval and the status that answered it, when
   * the review is an HTTP exchange. `approvalArtifact` and `reviewedStreams` both read that review, so
   * a case that judges either cites this. Absent when the review is computed in the adapter's own
   * process: there is then no request to cite.
   */
  reviewExchange?: (handle: string) => { readonly request: CapturedRequest; readonly status: number } | undefined;

  /**
   * The streams and fields a staged request resolved to, before approval.
   *
   * Section 9 AS item 4 requires request-time conveniences (an omitted field
   * list, a wildcard, an implied instance) to be expanded into explicit terms
   * BEFORE issuance. A finished grant cannot show that: by then the expansion
   * either happened or the grant is wrong, and both look like a field list.
   * Reading the reviewed grant is what makes the resolution step observable.
   */
  reviewedStreams?: (
    handle: string
  ) => Promise<readonly { readonly name: string; readonly fields: readonly string[] }[] | null>;
  /** Deployment and fixture pins supplied by the operator for governance review. */
  readonly reviewIdentity?: TargetReviewIdentity;

  /**
   * Revoke a previously issued grant, for the revocation negative oracles.
   * Throw the product's answer (`adapterStep`, or `ProductAnswer`) when the target does not accept the
   * revocation; returning normally asserts the grant is revoked.
   */
  revokeGrant: (grantId: string) => Promise<void>;
  /** Roles this target claims to implement and wants assessed. */
  readonly roles: readonly Role[];

  /**
   * The target keeps owner-independent selection checks (undeclared stream, field or preset) private: it validates them
   * only within authenticated owner review and refuses there as `access_denied`, which Core lets it do (1218, 1220, 1228).
   * `source` names where the target states this. The duty to preserve the public binding errors "for those failures"
   * (6.12-3) then does not arise, and its public-refusal tests are Not applicable on this answer. It never excuses
   * a duty to reject, which the review must still do.
   */
  readonly selectionCapabilitiesArePrivate?: { readonly source: string };

  /**
   * Two details the owner approved in one request, which gave two grants that one companion credential covers (Core
   * 1333). The token reply that carried the credential, or null when this deployment gave no such credential. A target
   * whose kit declares no way to ask for one leaves the member out.
   */
  readonly issueSharedGrants?: () => Promise<PdppResponse | null>;

  /**
   * Where this deployment says it has a companion binding, a credential over several grants (Core 1333), or undefined.
   * Read it after `issueSharedGrants`.
   */
  readonly companionBinding?: () => string | undefined;

  /**
   * The seeded source capabilities used in selection probes are public and
   * independent of any owner's connected sources or accepted declarations.
   */
  readonly selectionCapabilitiesArePublic?: true;

  /** Prepare a fresh, disposable synthetic OAuth/RAR selection fixture. */
  selectionFixture?: () => Promise<SelectionFixture | null>;

  /** A seeded, valid preset available to the selection fixture. */
  readonly selectionPresetForControl?: string;

  /** Read separated AS/RS captures from ordinary synthetic authorization and local fixture cases. */
  separatedIntrospectionFixture?: () => Promise<SeparatedIntrospectionFixture | null>;

  /** Bring the target to a known state and seed records. Called once per run. */
  setup: () => Promise<{ readonly streams: readonly SeededStream[] }>;
  signedBlobExpiryFixture?: (deadline: SignedBlobDeadline) => Promise<SignedBlobExpiryFixture | null>;

  /**
   * A seeded record and its client grant. The grant's raw artifact must be
   * read back from issuance and list exactly one handle for this stream.
   * Supply the record's canonical key and handle from fixture setup.
   * expectedData contains independently seeded values authorized by the frozen
   * grant, including a distinctive field besides id. Cases read Not verified without it.
   */
  singleInstanceClientReadFixture?: () => Promise<{
    readonly expectedData?: Readonly<Record<string, unknown>>;
    readonly grant: Pick<IssuedGrant, "accessToken" | "grantId" | "rawGrant">;
    readonly id: string;
    readonly instanceId: string;
    readonly stream: string;
  } | null>;

  /**
   * A known live record and owner token whose effective query context covers
   * exactly one instance of this stream with ownerReadParams and no instance_id.
   * Establish scope from the fixture's connection configuration or token
   * bindings. A list containing records from one instance cannot establish it.
   * expectedData contains independently seeded values visible in this query
   * context, including a distinctive field besides id. Cases read Not verified without it.
   */
  singleInstanceOwnerReadFixture?: () => Promise<{
    readonly expectedData?: Readonly<Record<string, unknown>>;
    readonly id: string;
    readonly instanceId: string;
    /** The owner's read parameters for this fixture, where it is of another source than the adapter's usual one. */
    readonly query?: Readonly<Record<string, string>>;
    readonly stream: string;
    readonly token: string;
  } | null>;

  /**
   * Prepare a synthetic record and real grant for list and single-record sparse reads.
   * Seed values independently of read responses. For omission coverage retain a
   * stored record version missing one frozen-required field and with the requested nullable field stored as null;
   * list, detail and `changes_since` reads must each keep the field absent and the null a null.
   */
  sparseProjectionFixture?: () => Promise<SparseProjectionFixture | null>;

  /**
   * Stage an authorization request and stop before approval, exposing the
   * server's own approval-review artifact.
   *
   * This is what makes Section 9 AS items 15 and 16 observable from outside.
   * Both are about what the server binds and retains BETWEEN review and
   * approval — a revision that a stale approval must be rejected against, and a
   * declaration snapshot that a later declaration may not replace. Neither is
   * visible from a finished grant, so an adapter that can only produce grants
   * leaves them untestable. Optional: a target whose consent flow has no
   * separable review step reports those cases Not verified rather than `fail`.
   */
  stageApproval?: (request: GrantRequest) => Promise<StagedApproval | null>;
  /**
   * The owner's ordinary approval of a fresh request, stopping before the client redeems the code: the grant the approval
   * created (when the product's decision answer names it) and the ordinary code exchange. Only a lifecycle fixture asks.
   */
  stageUnredeemed?: (request: GrantRequest) => Promise<{
    readonly grantId?: string;
    readonly attempt: () => Promise<{ readonly status: number; readonly body: unknown; readonly request: CapturedRequest }>;
  } | null>;
  /**
   * A stream whose retained declaration accepts resources selection (Core Section 4: `selection.resources` is not
   * false), with fields to request on it and one resource key, canonical under the stream's `primary_key`.
   * `stageApproval` must send a request naming this stream with its `resources` through the server's ordinary
   * authorization route. Clause 7.2-7 requires the final approval artifact to carry the exact resolved resources, which
   * no request without `resources` can show. Absent: that arm of 7.2-7 is Not run.
   */
  readonly resourceSelection?: {
    readonly stream: string;
    readonly fields: readonly string[];
    readonly resource: string;
  };
  /** The exact party, artifacts and configuration the run assesses. A review packet must match it. */
  readonly subject?: SubjectPins;
  /**
   * The build the run declares it measured for the server under test (its pin: commit and dirty flag) and that server's
   * health route (GET, no credential), where it reports the build it runs. Read once per run; the report records the
   * comparison (`ConformanceReport.answeringBuild`).
   */
  readonly answeringBuild?: { readonly declared?: DeclaredBuild; readonly healthUrl?: string; readonly healthBuildHeader?: string };

  /**
   * Offer a source declaration to the AS's onboarding surface and report
   * whether it was accepted, WITHOUT approving anything.
   *
   * Core Section 5 "Declaration trust" governs what an AS may accept as a
   * declaration and when it must refuse, and none of it is observable from a
   * grant: the suite can otherwise only use declarations a target already
   * holds, so a server that accepts anything looks exactly like one that
   * validated carefully.
   *
   * Two families of clause need this, and each needs a different thing offered.
   *
   * Declaration TRUST — is this document's authority accepted:
   * - 5.8-2: a `provider_native` declaration whose `source.id` differs from the
   *   protected-resource identifier the AS already accepted.
   * - 5.8-4: a SECOND, different document under an accepted
   *   (authority, source.id, declaration_version) key. That is equivocation:
   *   the AS must refuse it AND retain the previously accepted content.
   *
   * Declaration VALIDITY — is this document internally coherent, asked of a
   * document whose authority is already accepted:
   * - 5.2-2: a `primary_key` or `cursor_field` naming a field the stream's
   *   schema does not declare.
   * - 5.2-3: a `consent_time_field` naming a field the schema does not declare.
   * - 5.2-5: an embedded stream schema that declares the wrong `$schema`
   *   dialect, fails meta-validation, or carries a non-local `$ref`.
   *
   * The two families share one hook because they share one surface: both ask
   * the AS to decide about an offered document before consent, and a target
   * that can answer one can answer the other.
   *
   * `accepted` is the decision. `retainedContent` is what the AS holds for that
   * key AFTER the call, which 5.8-4 needs: refusing the second document is only
   * half the obligation, and a server that refused but then overwrote its
   * retained copy has still lost the content the owner consented against.
   * Absent when the target cannot report what it retained, which reports the
   * retention half Not verified rather than assuming it.
   *
   * Optional: a target with no onboarding surface reports these cases Not verified
   * naming this hook.
   */
  submitDeclaration?: (declaration: SourceDeclarationSubmission) => Promise<DeclarationOutcome | null>;
  /**
   * Submit the exact Core declaration through the target's ordinary admission
   * path under an already accepted declaration authority. Preserve every
   * member, including the one under test. A refusal must be a declaration
   * validity decision. Return null for setup or transport that cannot establish it.
   */
  submitDeclarationDocument?: (document: Readonly<Record<string, unknown>>) => Promise<DeclarationOutcome | null>;
  /** Submit an actual selection carrying the supplied raw retention duration. */
  submitRetentionSelection?: (request: SelectionRequest, maxDuration: unknown) => Promise<SelectionOutcome | null>;

  /**
   * Submit a selection request and report what the AS did, without approving.
   *
   * Makes the selection-time validation requirements (Section 9 AS items 2, 4,
   * 5, 6 and 17) observable. `issueGrant` cannot reach them: it only exercises
   * requests the server accepts, and these requirements are about what it must
   * refuse and how it must classify the refusal. Optional — a target without
   * this hook reports those cases Not verified naming it.
   */
  submitSelection?: (request: SelectionRequest) => Promise<SelectionOutcome | null>;
  /** Stable identifier recorded in the report, e.g. "acme-rs". */
  readonly targetId: string;
  /** Version string of the implementation under test, recorded in the report. */
  readonly targetVersion: string;

  /** Release whatever `setup` acquired. Always called, including after failure. */
  teardown: () => Promise<void>;

  /**
   * Mint a token whose introspection result reports `pdpp_token_kind` as
   * `kind`, for clause 8.2-3.
   *
   * Core Section 8 "Token kind extensibility": deployments MAY add token kinds
   * in companion profiles, and "a resource server that receives a
   * `pdpp_token_kind` value it does not recognize MUST treat the token as
   * unauthorized for all operations defined in this specification". Core
   * defines exactly `owner` and `client`.
   *
   * The suite cannot reach this by any other route. It obtains tokens from the
   * AS and cannot change what introspection says about them, and it must not
   * forge a token: Section 8 makes token FORMAT opaque to the RS, so a
   * suite-minted string is not a token of an unknown kind — it is a token of no
   * kind, which a conforming RS rejects at authentication for an entirely
   * different reason. That would pass the case against a server which has never
   * implemented the rule.
   *
   * So the token must be genuine, and the injection must be at the introspection
   * result the RS resolves it through. On a co-located target that is the local
   * equivalent Core Section 8 allows. Returns null when the deployment has no
   * such seam, which reports the case Not verified naming this hook.
   */
  tokenWithIntrospectedKind?: ((
    kind: string,
    request: GrantRequest
  ) => Promise<{
    readonly accessToken: string;
    /**
     * Set when the adapter made the token by a fault from outside the product (a stored-state change on a
     * throwaway server): what it did, for the result record, which labels the result "isolated control".
     */
    readonly isolatedControl?: string;
  } | null>) | undefined;
  /**
   * The target's statement of why it supplies no given optional hook, keyed by hook name: the product
   * feature or deployment control it lacks (for example a controllable clock). See unavailableHook.
   */
  readonly unavailable?: Readonly<Partial<Record<keyof TargetAdapter, string>>>;

  /**
   * A fresh empty disposable stream whose stored semantics value the RS cannot recognize,
   * with the same producer and owner-read contract as `recordOperatorFixture`. Arrange it
   * through the deployed stream registration path or metadata injection. Null when the
   * deployment has no such seam, which reports clause 4.2-4 Not verified naming this hook.
   */
  unrecognizedSemanticsFixture?: () => Promise<UnrecognizedSemanticsFixture | null>;
  /** Configured hosts for the loopback document probe. */
  readonly urlHostedClientHosts?: readonly string[];

  /**
   * Location of the RFC 9728 protected resource metadata document.
   *
   * RFC 9728 Section 3 derives this from the resource identifier, which for a
   * target mounted under a path prefix is not the bare host. Recorded per target
   * so RS-16 checks the document where the target actually publishes it.
   */
  readonly wellKnownPath?: string | undefined;

  /**
   * Add a field to an already-defined view, AFTER a grant has been issued
   * against it. Returns the view's new field list, or null when the target
   * cannot evolve a view.
   *
   * This is the only way to observe clause 5.6-2a. The obligation is that view
   * evolution never silently widens an existing grant, and an unevolved view
   * cannot demonstrate it: a grant that still serves its original fields is
   * consistent both with a correct server and with one that would have widened
   * had the view ever changed. The case issues a grant by view name, widens the
   * view here, and then re-reads with the ORIGINAL token.
   *
   * The added field must be one the stream's schema declares, so that a server
   * refusing to widen is doing so because the grant is frozen and not because
   * the field was invalid — otherwise the case would pass for the wrong reason.
   */
  widenView?: (stream: string, view: string, addField: string) => Promise<readonly string[] | null>;

  /**
   * Write a single FIELD of an existing record, for clauses 8.9-13 and 8.9-14.
   *
   * The unit is a field rather than a record because clause 8.9-13 turns on
   * which fields a change touched: "Eligibility for `changes_since` MUST be
   * computed on the grant-authorized projection, not on the unprojected record.
   * Returning a record whose authorized projection is unchanged is a protocol
   * violation because it leaks that hidden fields changed." A whole-record
   * write cannot express that distinction, which is why the existing seeding
   * hook could not reach the clause.
   *
   * Returns false when the target cannot write (or cannot target a single
   * field), which reports the dependent cases Not verified naming this hook.
   */
  writeRecordField?: (stream: string, recordId: string, field: string, value: unknown) => Promise<boolean>;
}

/**
 * A launcher-built server for the cases `matches` names; see `TargetAdapter.disposableTarget`.
 *
 * Both members receive the exact case id. A kit that implements this hook can tell every case apart and could tailor
 * the throwaway server to each one. A result measured through a kit that implements it is self-assessed for that
 * reason. The interface stays as it is in this package; the README's table of case-aware hooks lists it with the
 * others that receive a case id or a string derived from one.
 */
export interface DisposableTarget {
  readonly matches: (caseId: string) => boolean;
  /** `caseId` is the id `matches` accepted, so a target can build the server that case needs. */
  readonly open: (caseId: string) => Promise<{
    readonly adapter: TargetAdapter;
    readonly streams: readonly SeededStream[];
    /**
     * Steps the case rests on that change the server's declaration (publish, restart, a metadata read). They run inside
     * the case, so their exchanges are among the case's own. Returns the streams as the product now publishes them.
     */
    readonly arrange?: () => Promise<readonly SeededStream[]>;
    readonly close: () => Promise<void>;
  }>;
}
