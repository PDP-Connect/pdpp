// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/suspicious/useAwait: The family contract is async and this stand-in runs in process.

import type { KeyObject } from "node:crypto";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { recordProductExchange } from "../case-exchanges.ts";
import { clientCredentials } from "../client-authentication.ts";
import { createFixtureGrants } from "../client-grants.ts";
import { FIXTURE_AS_PATHS, parseAuthorizationDetails } from "../client-oauth.ts";
import type { ClientFixtureSource, ClientFixtureStream, Detail, FixtureGrant } from "../client-selection.ts";
import { approveDetail, DATA_ACCESS, LIFECYCLE_RECOVERY, object, validDataAccessDetail } from "../client-selection.ts";
import type {
  AuthorizationFault,
  AuthorizationReviewTerms,
  AuthorizationStandIn,
  CompanionAuthorization,
  CompanionDetailOutcome,
  OwnerEligibility,
  RepresentativeIdentityEvidence,
} from "../families/authorization.ts";
import { AUTHORIZATION_MEMORY_LIMIT } from "../families/authorization.ts";
import { ProductAnswer } from "../product-answer.ts";
import type { IdentifierElection, IdentityNames } from "../selection-fixture.ts";
import {
  SELECTION_FIXTURE as FIXTURE,
  DECLARATION_SELECTION_FIXTURE as SEEDS,
  identityNamesFor,
} from "../selection-fixture.ts";
import { startClientViewResource } from "./authorization-client-view.ts";
import { createDeclarationRegistry } from "./authorization-declarations.ts";
import { issueFixtureExpiry, selectFixtureExpiry } from "./authorization-expiry.ts";
import { prepareRepresentatives, REPRESENTATIVE_SESSIONS } from "./authorization-representatives.ts";
import { renderReview } from "./authorization-review.ts";
import type { FixtureBoundFormat } from "./authorization-time-bound.ts";

const ORIGIN = "https://as.conformance.invalid";
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/u;
const PAR_LIFETIME = 60;
const POSITIVE_DAYS = /^P0*[1-9]\d*D$/u;
const DECLARED_PURPOSE = "https://pdpp.dev/purpose/personalization";
/** The one processing permission this stand-in supports: advertised, and issued exactly as requested. */
const SUPPORTED_PERMISSION = "urn:conformance:processing:supported";
const LEGACY_TRAINING_PURPOSE = "https://pdpp.dev/purpose/ai_training";
/** The reserved AI-training processing identifier: never advertised, never granted (Core 6.9). */
const RESERVED_TRAINING_PERMISSION = "https://pdpp.dev/processing/ai_training";
/** A release permission this stand-in does not support: the O7 fault advertises it, and the AS refuses a request carrying it. */
const UNSUPPORTED_RELEASE_PERMISSION = "https://pdpp.dev/processing/unsupported-release";
/** The languages of this stand-in's user interface, published as ui_locales_supported (Core 6.5). */
const UI_LOCALES = ["en", "es", "fr"];
const CHOSEN_IDENTIFIER = "did:example:fixture-owner-choice";
const RECOVERY = LIFECYCLE_RECOVERY;
const P = FIXTURE_AS_PATHS;

const NARROWING_DISCLOSURES = {
  keep: {
    complete:
      "The client can keep using its existing copy on the old grant's terms, including data outside the new grant.",
    incomplete: "The client can retain only what the new grant covers.",
  },
  delete: {
    complete:
      "The client must delete its old copy subject to the erasure exclusions. Only data in the new grant can return, by reading it again.",
    incomplete: "The new grant replaces your old grant.",
  },
} as const;

const source: ClientFixtureSource = {
  id: FIXTURE.source,
  version: FIXTURE.revision,
  kind: "connector",
  streams: [
    {
      name: FIXTURE.stream,
      requiredFields: [FIXTURE.floor],
      fields: [FIXTURE.floor, FIXTURE.minimum, FIXTURE.removable, FIXTURE.outside, FIXTURE.timeField],
      instanceIds: ["instance-a"],
      consentTime: { field: FIXTURE.timeField, type: FIXTURE.timeFieldFormat },
      cursorField: FIXTURE.timeField,
      views: { summary: [FIXTURE.minimum] },
    },
    {
      name: FIXTURE.optional,
      requiredFields: [FIXTURE.floor],
      fields: [FIXTURE.floor, FIXTURE.minimum],
      instanceIds: ["instance-a"],
    },
    {
      name: FIXTURE.dateTime,
      requiredFields: [FIXTURE.floor],
      fields: [FIXTURE.floor, FIXTURE.instantField],
      instanceIds: ["instance-a"],
      consentTime: { field: FIXTURE.instantField, type: "date-time" },
      cursorField: FIXTURE.instantField,
    },
    ...[SEEDS.dates, SEEDS.instants].map(({ stream, cursor, consent, format }) => ({
      name: stream,
      requiredFields: [FIXTURE.floor],
      fields: [FIXTURE.floor, cursor, consent],
      instanceIds: ["instance-a"],
      consentTime: { field: consent, type: format },
      cursorField: cursor,
      views: { chronological: [cursor] },
    })),
    {
      name: SEEDS.compound.stream,
      requiredFields: SEEDS.compound.key,
      fields: SEEDS.compound.key,
      instanceIds: ["instance-a"],
      primaryKey: SEEDS.compound.key,
    },
    {
      name: SEEDS.period.stream,
      requiredFields: [FIXTURE.floor],
      fields: [FIXTURE.floor, SEEDS.period.field],
      instanceIds: ["instance-a"],
      consentTime: { field: SEEDS.period.field, type: "date" },
    },
  ],
  presets: { basic: [{ name: FIXTURE.stream, view: "summary" }] },
};

const undisplayedStreams = {
  source: "https://fixture.conformance.invalid/undisplayed-streams",
  described: { name: "described_notes", fields: ["id"], description: "Notes from the library" },
  bare: { name: "bare_notes", fields: ["id"] },
} as const;
const undisplayedDeclaration: ClientFixtureSource = {
  id: undisplayedStreams.source,
  version: FIXTURE.revision,
  kind: "connector",
  streams: [undisplayedStreams.described, undisplayedStreams.bare].map(({ name, fields }) => ({
    name,
    fields: [...fields],
    requiredFields: [...fields],
    instanceIds: ["instance-a"],
  })),
};

/** A stream whose declaration lets a client select only fields, added only when a case asks for it (5.3-7). */
const FIELDS_ONLY_STREAM = {
  name: "fixture_fields_only_notes",
  fields: [FIXTURE.floor, FIXTURE.minimum],
  requiredFields: [FIXTURE.floor],
  resourceSelection: false as const,
};

/** A request that uses a selection parameter the named stream's declaration does not support. */
function requestsUnsupportedParameter(detail: Detail, declaration: ClientFixtureSource): boolean {
  return (
    Array.isArray(detail.streams) &&
    detail.streams.some((entry) => {
      const stream = object(entry);
      const declared = declaration.streams.find(({ name }) => name === stream?.name);
      return declared?.resourceSelection === false && stream?.resources !== undefined;
    })
  );
}

/** A stream whose schema requires no field, added only when a case asks for it (AS-51c). */
const EMPTY_FLOOR_STREAM = { name: "fixture_unrequired_notes", fields: ["title", "note"] };

/** Public validation uses an owner-independent declaration and treats handles as opaque strings. */
function meetsPublicCapabilities(detail: Detail, declaration: ClientFixtureSource, permitUndeclared: boolean): boolean {
  const request =
    typeof detail.selection_preset === "string" ? declaration.presets?.[detail.selection_preset] : detail.streams;
  if (!Array.isArray(request)) {
    return permitUndeclared;
  }
  return request.every((value) => {
    const stream = object(value);
    if (!stream) {
      return false;
    }
    if (permitUndeclared && stream.name !== "*" && !declaration.streams.some(({ name }) => name === stream.name)) {
      return true;
    }
    const { selection_preset: _preset, ...base } = detail;
    const handles = Array.isArray(stream.instance_ids) ? stream.instance_ids : ["public-shape-control"];
    const publicShape = {
      ...declaration,
      streams: declaration.streams.map((member) => ({ ...member, instanceIds: handles })),
    };
    return approveDetail({ ...base, streams: [{ ...stream, necessity: "required" }] }, [publicShape], {}) !== undefined;
  });
}

/**
 * The declaration widened to hold whatever the request itself says about it: a stream, a field, a preset, a consent time
 * type or resource selection the request names. A request that fails the declaration but passes this widened one is
 * invalid only because of the declaration, which a server that holds acceptance per owner cannot decide in public
 * (Core 1220, 1222). A request that fails both is invalid in its own grammar: unknown members, a missing or reversed
 * bound, an impossible date, mixed bound types.
 */
function widenedToRequest(detail: Detail, declaration: ClientFixtureSource): ClientFixtureSource {
  const streams = [...declaration.streams];
  for (const entry of Array.isArray(detail.streams) ? detail.streams : []) {
    const request = object(entry);
    const name = request?.name;
    if (!request || typeof name !== "string" || name === "*") {
      continue;
    }
    const index = streams.findIndex((member) => member.name === name);
    streams.splice(index < 0 ? streams.length : index, index < 0 ? 0 : 1, widenedStream(streams[index], name, request));
  }
  const preset = detail.selection_preset;
  const undeclaredPreset = typeof preset === "string" && !declaration.presets?.[preset];
  return {
    ...declaration,
    streams,
    ...(undeclaredPreset
      ? { presets: { ...declaration.presets, [preset]: [{ name: FIXTURE.stream, fields: [FIXTURE.minimum] }] } }
      : {}),
  };
}

/** The time type the request's own bounds are written in, or none when it bounds nothing. */
function askedTimeType(request: Detail): "date" | "date-time" | undefined {
  const bound = object(request.time_range) ?? object(object(request.minimum)?.time_range);
  const sample = bound?.since ?? bound?.until;
  if (typeof sample !== "string") {
    return;
  }
  return sample.includes("T") ? "date-time" : "date";
}

/** One declared stream widened to hold the fields, time type and selection the request names of it. */
function widenedStream(declared: ClientFixtureStream | undefined, name: string, request: Detail): ClientFixtureStream {
  const { resourceSelection: _resources, ...kept } = declared ?? {
    name,
    fields: [FIXTURE.floor],
    requiredFields: [FIXTURE.floor],
    instanceIds: ["instance-a"],
  };
  // A key the request names is read against the declaration's primary key, which a server that holds acceptance per owner
  // cannot consult in public: the arity, type and spelling of a resource key stay open until review.
  const { primaryKey: _key, ...withoutKey } = kept;
  const base = request.resources === undefined ? kept : withoutKey;
  const named = [request.fields, object(request.minimum)?.fields]
    .flatMap((fields) => (Array.isArray(fields) ? fields : []))
    .filter((member): member is string => typeof member === "string");
  const type = askedTimeType(request);
  const timeField = base.consentTime?.field ?? "widened_time";
  return {
    ...base,
    fields: [...new Set([...base.fields, ...named, ...(type ? [timeField] : [])])],
    ...(type ? { consentTime: { field: timeField, type } } : {}),
  };
}

function detailRequestsMinimum(detail: Detail | undefined): boolean {
  return Array.isArray(detail?.streams) && detail.streams.some((stream) => object(stream)?.minimum !== undefined);
}

/** Deliberately broken variants of the issued stream terms, used only in synthetic calibration. */
function withStreamFault<
  Stream extends { readonly required_fields: readonly string[]; readonly time_constraint?: { readonly type: string } },
>(stream: Stream, fault: AuthorizationFault | undefined): Stream {
  if (fault === "AS-27f" && stream.time_constraint?.type === "date-time") {
    return { ...stream, time_constraint: { ...stream.time_constraint, type: "date" } };
  }
  if (fault === "6.R1202-5" && stream.time_constraint?.type === "date-time") {
    // Each issued date-time bound is restated as UTC at millisecond precision, so its offset and finer digits are lost.
    const { since, until } = stream.time_constraint as { readonly since?: unknown; readonly until?: unknown };
    const utc = (bound: unknown) => (typeof bound === "string" ? new Date(bound).toISOString() : bound);
    return {
      ...stream,
      time_constraint: {
        ...stream.time_constraint,
        ...(since === undefined ? {} : { since: utc(since) }),
        ...(until === undefined ? {} : { until: utc(until) }),
      },
    };
  }
  if (fault === "AS-51c" && stream.required_fields.length === 0) {
    const { required_fields: _empty, ...withoutFloor } = stream;
    return withoutFloor as unknown as Stream;
  }
  return stream;
}

/**
 * Deliberately broken issued terms for the required stream of a request that carries a minimum, used only in
 * synthetic calibration. Each variant breaks one minimum-exchange record and leaves the others as issued.
 */
function withMinimumFault<
  Stream extends {
    readonly name: string;
    readonly fields: readonly string[];
    readonly required_fields: readonly string[];
    readonly time_constraint?: { readonly since?: string; readonly until?: string; readonly field: string };
  },
>(stream: Stream, fault: AuthorizationFault | undefined, minimumExchange: boolean): Stream {
  if (!minimumExchange || stream.name !== FIXTURE.stream) {
    return stream;
  }
  if (fault === "6.15-4") {
    return { ...stream, fields: stream.fields.filter((field) => field !== FIXTURE.minimum) };
  }
  if (fault === "6.11-9") {
    return { ...stream, required_fields: [FIXTURE.minimum] };
  }
  if (fault === "6.15-10" && stream.time_constraint) {
    // Starts after the minimum's first day, so the window no longer contains the whole minimum window.
    return { ...stream, time_constraint: { ...stream.time_constraint, since: "2026-01-11" } };
  }
  return stream;
}

/** Every stream the request names is optional, and the owner declined each one it offered. */
function declinedEveryOptionalStream(detail: Detail, streams: Record<string, unknown> | undefined): boolean {
  const offered = Array.isArray(detail.streams) ? detail.streams.map((stream) => object(stream)) : [];
  const decisions = Object.values(streams ?? {});
  return (
    offered.length > 0 &&
    offered.every((stream) => stream?.necessity !== "required") &&
    decisions.length > 0 &&
    decisions.every((decision) => decision === null)
  );
}

/** The request bounds a stream whose declaration has no consent_time_field: a failure only the declaration decides. */
function requestsRangeWithoutTimeField(detail: Detail): boolean {
  return (
    Array.isArray(detail.streams) &&
    detail.streams.some((stream) => object(stream)?.name === FIXTURE.optional && object(stream)?.time_range !== undefined)
  );
}

/** The request bounds the date-time stream, whose time capability a private eligibility state can remove. */
function requestsInstantRange(detail: Detail): boolean {
  return (
    Array.isArray(detail.streams) &&
    detail.streams.some(
      (stream) => object(stream)?.name === FIXTURE.dateTime && object(stream)?.time_range !== undefined
    )
  );
}

function requestsMinimum(params: URLSearchParams): boolean {
  return detailRequestsMinimum(object(parseAuthorizationDetails(params.get("authorization_details") ?? "")?.[0]));
}

/** The detail with each stream's time_range removed. */
function withoutTimeRanges(detail: Detail): Detail {
  if (!Array.isArray(detail.streams)) {
    return detail;
  }
  return {
    ...detail,
    streams: detail.streams.map((row) => {
      const stream = object(row);
      if (!(stream && "time_range" in stream)) {
        return row;
      }
      const { time_range: _range, ...rest } = stream;
      return rest;
    }),
  };
}

/** Deliberately broken variant of one public check, used only in synthetic calibration. */
function omitPublicCheck(detail: Detail, fault: AuthorizationFault | undefined): Detail {
  const { streams, ...members } = detail;
  if (fault === "AS-5a" && streams !== undefined && detail.selection_preset !== undefined) {
    const { selection_preset: _preset, ...remaining } = detail;
    return remaining;
  }
  const duration = object(detail.retention)?.max_duration;
  if (
    (fault === "AS-31a" && duration === "P1M") ||
    (fault === "7.24-3" && duration !== undefined && !(typeof duration === "string" && POSITIVE_DAYS.test(duration)))
  ) {
    const { retention: _retention, ...ordinary } = detail;
    return ordinary;
  }
  const asked = detail.processing_permissions;
  const isSupportedRequest = Array.isArray(asked) && asked.length > 0 && asked.every((p) => p === SUPPORTED_PERMISSION);
  // The AS-14a fault ignores a malformed or unsupported permission; a supported one is the AS-36d case's subject.
  if (fault === "AS-14a" && !isSupportedRequest) {
    const { processing_permissions: _permissions, ...ordinary } = detail;
    return ordinary;
  }
  // The 6.9-7 fault accepts the reserved AI-training identifier and issues the request without it.
  if (fault === "6.9-7" && Array.isArray(asked) && asked.includes(RESERVED_TRAINING_PERMISSION)) {
    const { processing_permissions: _permissions, ...ordinary } = detail;
    return ordinary;
  }
  // The O7-1 fault accepts an unsupported release permission and issues the request as an ordinary grant.
  if (fault === "O7-1" && Array.isArray(asked) && asked.includes(UNSUPPORTED_RELEASE_PERMISSION)) {
    const { processing_permissions: _permissions, ...ordinary } = detail;
    return ordinary;
  }
  if (fault === "6.6-6") {
    return {
      ...Object.fromEntries(
        Object.entries(members).filter(([key]) =>
          [
            "type",
            "source",
            "purpose_code",
            "purpose_description",
            "access_mode",
            "processing_permissions",
            "retention",
            "selection_preset",
            "client_claims",
          ].includes(key)
        )
      ),
      ...(streams === undefined ? {} : { streams }),
    };
  }
  if ((fault === "6.11-4" || fault === "6.11-5" || fault === "AS-27b") && Array.isArray(streams)) {
    return {
      ...members,
      streams: streams.map((row) => {
        const stream = object(row);
        if (fault === "6.11-4" && stream && Array.isArray(stream.fields) && stream.fields.includes("*")) {
          return { ...stream, fields: ["*"] };
        }
        if (fault === "6.11-5" && stream && "resources" in stream && Array.isArray(stream.instance_ids)) {
          return { ...stream, instance_ids: stream.instance_ids.slice(0, 1) };
        }
        if (
          fault === "AS-27b" &&
          stream &&
          object(stream.time_range) &&
          Object.keys(object(stream.time_range) ?? {}).length === 0
        ) {
          const { time_range: _range, ...rest } = stream;
          return rest;
        }
        return row;
      }),
    };
  }
  return detail;
}

/** The stream-request shape faults: each accepts one invalid `streams` shape that the Core text refuses. */
const STREAM_SHAPE_FAULTS: ReadonlySet<string> = new Set(["6.R1206-1", "6.R1206-2", "6.R1210-1", "6.R1187-1"]);

/** Applies a stream-request shape fault to a request's `streams`; any other request, or no fault, is unchanged. */
function withStreamShapeFault(detail: Detail, fault: AuthorizationFault | undefined): Detail {
  const { streams } = detail;
  if (!(Array.isArray(streams) && STREAM_SHAPE_FAULTS.has(fault ?? ""))) {
    return detail;
  }
  return { ...detail, streams: tolerateStreamShape(streams, fault) };
}

/** Rewrites a `streams` array the way a defective server would accept it, so the record's probe is accepted. */
function tolerateStreamShape(streams: readonly unknown[], fault: AuthorizationFault | undefined): unknown[] {
  const names = (row: unknown) => object(row)?.name;
  if (fault === "6.R1206-1") {
    // A wildcard next to other entries is accepted as the wildcard alone.
    const wildcard = streams.find((row) => names(row) === "*");
    return wildcard !== undefined && streams.length > 1 ? [wildcard] : [...streams];
  }
  if (fault === "6.R1206-2") {
    // A repeated stream name is accepted; the first request for that name is kept.
    return streams.filter((row, index) => streams.findIndex((other) => names(other) === names(row)) === index);
  }
  if (fault === "6.R1210-1") {
    // A stream request with neither fields nor view takes every permitted field, as an implicit default.
    return streams.map((row) => {
      const stream = object(row);
      return stream && stream.fields === undefined && stream.view === undefined ? { ...stream, fields: ["*"] } : row;
    });
  }
  // 6.R1187-1: a stream request with both fields and view is accepted, and the view is ignored.
  return streams.map((row) => {
    const stream = object(row);
    if (stream && stream.fields !== undefined && stream.view !== undefined) {
      const { view: _view, ...rest } = stream;
      return rest;
    }
    return row;
  });
}

/**
 * The 6.12-25 fault answers a publicly invalid pushed request with the owner's sign-in, an owner-interaction answer that
 * belongs at the authorization endpoint (Core 1232).
 */
function pushedBindingFault(fault: AuthorizationFault | undefined, form: URLSearchParams): Response | undefined {
  return fault === "6.12-25" && form.get("authorization_details")?.includes("pushed-binding-probe")
    ? new Response(null, { status: 302, headers: { Location: `${ORIGIN}/owner/sign-in` } })
    : undefined;
}

function json(status: number, value: unknown): Response {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

const privateVariants = ["declaration-acceptance", "temporal-capability", "view-availability"] as const;
const allEntryPoints = ["direct", "pushed", "noninteractive"] as const;
const interactionPath = "/owner/review";

function ownerDeclaration(
  declaration: ClientFixtureSource,
  eligibility: OwnerEligibility
): readonly ClientFixtureSource[] {
  if (eligibility === "declaration-acceptance") {
    return [];
  }
  return [
    {
      ...declaration,
      streams: declaration.streams.map((stream) => {
        if (
          eligibility === "no-instance" ||
          (eligibility === "optional-ineligible" && stream.name === FIXTURE.optional)
        ) {
          return { ...stream, instanceIds: [] };
        }
        if (eligibility === "temporal-capability") {
          const { consentTime: _time, ...rest } = stream;
          return rest;
        }
        if (eligibility === "view-availability") {
          const { views: _views, ...rest } = stream;
          return rest;
        }
        return stream;
      }),
    },
  ];
}

interface PendingReview {
  readonly declaration: ClientFixtureSource;
  readonly detail: Detail;
  readonly entryPoint: "direct" | "pushed";
  readonly params: URLSearchParams;
}

function redirect(params: URLSearchParams, fields: Record<string, string>, headers?: Readonly<Record<string, string>>) {
  const callback = new URL(params.get("redirect_uri") ?? "");
  for (const [key, value] of Object.entries(fields)) {
    callback.searchParams.set(key, value);
  }
  const state = params.get("state");
  if (state !== null) {
    callback.searchParams.set("state", state);
  }
  return new Response(null, {
    status: 302,
    headers: { Location: callback.href, "Cache-Control": "no-store", ...headers },
  });
}

export interface AuthorizationStandInOptions {
  /**
   * Calibration faults for `declarationAcceptance: "owner"`. `leaks-error` decides the declaration-dependent check in
   * public and tells the client `invalid_authorization_details`. `approves-in-review` defers the check and then lets the
   * owner approve what the declaration cannot support.
   */
  readonly acceptanceFault?: "leaks-error" | "approves-in-review";
  /** Apply `acceptanceFault` on this entry point only, so the stand-in behaves correctly on the other. */
  readonly acceptanceFaultEntry?: "direct" | "pushed";
  /**
   * Whose state the acceptance of the fixture source's declaration is. `public` (the default) refuses a request that
   * contradicts the declaration as `invalid_authorization_details`. `owner` keeps acceptance as private owner state, so
   * the same request is deferred to the owner's review and refused there as `access_denied` (Core 1220, 1222).
   */
  readonly declarationAcceptance?: "public" | "owner";
  /**
   * The owner review's JSON names the declaration revision it resolved against, as a product's review route does, and the
   * stand-in records that exchange. Off by default: it adds one exchange row to every case that reads a review.
   */
  readonly reportsReviewedRevision?: boolean;
  /** Issue a grant that lists a field the owner added outside the request, as a target that ignores the ceiling would. */
  readonly grantsOverCeilingFields?: boolean;
  /** What the stand-in claims about its deployment. Defaults to a production claim; `null` makes no claim. */
  readonly deploymentPurpose?: "production" | "test" | null;
  /** Offer RFC 9126 pushed requests. Core makes PAR a SHOULD, so `false` models a conformant server that has none. */
  readonly pushedRequests?: boolean;
  /** Assign an expiry by the synthetic AS policy, even with no owner choice. */
  readonly policyExpiry?: boolean;
  /** Model the ordinary owner page without an expiry control; representative sessions are separate. */
  readonly offersOwnerExpiry?: boolean;
  /** Render the synthetic consent calendar bounds without changing the underlying selected values. */
  readonly reviewBoundFormat?: FixtureBoundFormat;
  /**
   * Support one processing permission: advertise it and issue it exactly as requested. Off by default, because
   * the closed-permission case for AS-14a assumes an AS whose advertised inventory is empty.
   */
  readonly supportsProcessingPermission?: boolean;
  /**
   * `setSecondInstance` answers the fixture client's two eligible instance handles of the fixture stream, as a target's
   * owner routes list them. Off by default: the control then answers nothing, and 7-1398-4 keeps the ordinary grant.
   */
  readonly listsSecondInstance?: boolean;
}

export function createAuthorizationStandIn(
  startTime = Date.parse("2026-12-01T00:00:00Z"),
  options: AuthorizationStandInOptions = {}
): AuthorizationStandIn {
  // The S10-grant-integrity-2 fault is the same absence: the server offers no pushed requests.
  const offersPushedRequests = () => (options.pushedRequests ?? true) && fault !== "S10-grant-integrity-2";
  const supportedEntryPoints = () => allEntryPoints.filter((entry) => offersPushedRequests() || entry !== "pushed");
  let now = startTime;
  let running = true;
  let stateReadable = true;
  // Grants whose stored copy lost its client binding (loadStateMissingBindingFact); a clean load forgets them.
  const unboundGrants = new Set<string>();
  let fault: AuthorizationFault | undefined;
  let eligibility: OwnerEligibility = "eligible";
  let currentDeclaration = source;
  let secondInstance = false;
  let declarationLabel: string | undefined;
  let registeredIdentity: { readonly names: IdentityNames; readonly trusted: boolean } = { names: {}, trusted: false };
  const declarations = createDeclarationRegistry(() => fault);
  const elections = new Map<string, IdentifierElection>();
  const grantedClients = new Set<string>();
  const identifierKey = randomBytes(32);
  // Synthetic issuer only: created lazily, never installed, shared or used outside the in-process stand-in.
  let fixtureOidcKey: KeyObject | undefined;
  const representativeExchanges = new WeakMap<Response, RepresentativeIdentityEvidence>();
  const encodeClaims = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  function fixtureIdToken(clientId: string, sub: string): string {
    fixtureOidcKey ??= generateKeyPairSync("ed25519").privateKey;
    const iat = Math.floor(now / 1000);
    const claims = { iss: ORIGIN, aud: clientId, sub, iat, exp: iat + 60 };
    const contents = `${encodeClaims({ alg: "EdDSA", typ: "JWT" })}.${encodeClaims(claims)}`;
    return `${contents}.${sign(null, Buffer.from(contents), fixtureOidcKey).toString("base64url")}`;
  }
  const subject = "fixture-internal-owner";
  // The AS-29b fault derives each client's subject identifier by encoding the internal one, which a client can undo.
  const pairwise = (kind: string, id: string, clientId: string) =>
    fault === "AS-29b" && kind === "subject"
      ? Buffer.from(`${id}:${clientId}`).toString("base64url")
      : createHmac("sha256", identifierKey)
      .update(JSON.stringify([kind, clientId, id]))
      .digest("base64url");
  const interactionVariants = new Map<string, Set<(typeof privateVariants)[number]>>();
  const interactions = new Map<string, PendingReview>();
  const client = { id: "fixture-client", redirectUri: "https://client.conformance.invalid/callback" };
  const otherClient = { id: "other-fixture-client", redirectUri: "https://other-client.conformance.invalid/callback" };
  const hostedClients = {
    valid: { ...client, id: "https://clients.conformance.invalid/valid" },
    invalid: { ...client, id: "https://clients.conformance.invalid/mismatched" },
    policyDenied: { ...client, id: "https://clients.conformance.invalid/policy-denied" },
  };
  const clientDocuments = new Map([
    [hostedClients.valid.id, { client_id: hostedClients.valid.id, redirect_uris: [client.redirectUri] }],
    [hostedClients.invalid.id, { client_id: hostedClients.valid.id, redirect_uris: [client.redirectUri] }],
    [hostedClients.policyDenied.id, { client_id: hostedClients.policyDenied.id, redirect_uris: [client.redirectUri] }],
  ]);
  const clients = [client, otherClient];
  const registeredRedirect = (params: URLSearchParams) =>
    params.get("redirect_uri") === (params.get("client_id") === otherClient.id ? otherClient : client).redirectUri;
  const registrations = [
    { id: client.id, kind: "pre-registered-public", name: "Fixture app", authMethod: "none" },
    { id: "dynamic-fixture-app", kind: "dynamic", name: "Dynamically registered app", authMethod: "none" },
    { id: "owner-scoped-fixture-app", kind: "owner-scoped", name: "Owner-scoped app", authMethod: "none" },
    { id: "private-fixture-app", kind: "private", name: "Private app", authMethod: "client_secret_basic" },
  ] as const;
  const privateValues = ["fixture-private-registration-state"];

  function checkIdentity(params: URLSearchParams): "invalid_client" | "access_denied" | undefined {
    const id = params.get("client_id") ?? "";
    if ([client.id, otherClient.id].includes(id)) {
      return;
    }
    const document = clientDocuments.get(id);
    if (!(id.startsWith("https://") && document) || id !== document.client_id || fault === "AS-50a") {
      return "invalid_client";
    }
    if (!document.redirect_uris.includes(params.get("redirect_uri") ?? "") || id === hostedClients.policyDenied.id) {
      return "access_denied";
    }
    return undefined;
  }
  const clock = () => now;
  const grants = new Map(
    clients.map(({ id }) => [id, createFixtureGrants(clock, clientCredentials({ clientId: id }))])
  );
  const codes = new Map<
    string,
    {
      readonly grant: Omit<FixtureGrant, "issued_at">;
      readonly challenge: string;
      readonly expiresAt: number;
      readonly representative?: RepresentativeIdentityEvidence;
    }
  >();
  const pushed = new Map<
    string,
    { readonly params: URLSearchParams; readonly declaration: ClientFixtureSource; readonly expiresAt: number }
  >();
  const activeGrantByTerms = new Map<string, string>();
  // The declaration version each review resolved against, by review digest, and the snapshot each grant retained.
  const reviewedVersions = new Map<string, string>();
  const grantSnapshots = new Map<string, { digest: string; reviewDigest: string; sourceId: string; version: string }>();

  function eligibleDeclaration(declaration: ClientFixtureSource, clientId: string) {
    return ownerDeclaration(declaration, eligibility).map((accepted) => ({
      ...accepted,
      streams: accepted.streams.map((stream) => ({
        ...stream,
        instanceIds: (secondInstance && stream.name === FIXTURE.stream
          ? [...stream.instanceIds, "instance-b"]
          : stream.instanceIds
        ).map((id) => pairwise("instance", `${accepted.id}:${id}`, clientId)),
      })),
    }));
  }

  /** Requests whose declaration-dependent check was deferred to the owner's review. */
  const deferredToReview = new WeakSet<Detail>();
  /** Whether the acceptance fault the options name applies on this entry point. */
  const faultOn = (
    entry: PendingReview["entryPoint"],
    name: NonNullable<AuthorizationStandInOptions["acceptanceFault"]>
  ) => options.acceptanceFault === name && (options.acceptanceFaultEntry ?? entry) === entry;
  const defersToOwner = (entry: PendingReview["entryPoint"]) =>
    options.declarationAcceptance === "owner" && !faultOn(entry, "leaks-error");

  function declarationFor(params: URLSearchParams): ClientFixtureSource {
    const entries = parseAuthorizationDetails(params.get("authorization_details") ?? "") ?? [];
    return object(object(entries[0])?.source)?.id === undisplayedDeclaration.id
      ? undisplayedDeclaration
      : currentDeclaration;
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Binding envelope and selection checks return one public validity decision.
  function prepareDetails(
    params: URLSearchParams,
    declaration = currentDeclaration,
    entryPoint: PendingReview["entryPoint"] = "pushed"
  ): Detail | undefined {
    const entries = parseAuthorizationDetails(params.get("authorization_details") ?? "") ?? [];
    const detail = object(entries[0]);
    if (
      !detail ||
      (entries.length !== 1 &&
        !(
          fault === "AS-1" &&
          entries.slice(1).every((entry) => {
            const type = object(entry)?.type;
            return type !== DATA_ACCESS && type !== RECOVERY;
          })
        ))
    ) {
      return;
    }
    // The AS-1 fault accepts an unknown detail type. The probe is one entry since eb345be519 (it was an unknown entry
    // beside a valid one), so the fault accepts that lone entry too.
    if (fault === "AS-1" && detail.type !== DATA_ACCESS && detail.type !== RECOVERY) {
      return detail;
    }
    if (detail.type === RECOVERY) {
      const ids = detail.grant_ids;
      if (
        Object.keys(detail).length === 2 &&
        Array.isArray(ids) &&
        ids.length > 0 &&
        ids.every((id) => typeof id === "string" && id.length) &&
        new Set(ids).size === ids.length
      ) {
        return detail;
      }
      return;
    }
    const omitted = withStreamShapeFault(omitPublicCheck(detail, fault), fault);
    // The AS-27b fault stores a time_range that the public check would refuse, and leaves a valid one alone.
    const checked =
      fault === "AS-27b" &&
      object(omitted.source)?.id === declaration.id &&
      !meetsPublicCapabilities(omitted, declaration, false)
        ? withoutTimeRanges(omitted)
        : omitted;
    // A supported permission passes the closed-form check below only when set aside; the detail keeps it.
    const { processing_permissions: requested, ...withoutRequest } = checked;
    const supportedRequest =
      options.supportsProcessingPermission &&
      Array.isArray(requested) &&
      requested.length > 0 &&
      requested.every((permission) => permission === SUPPORTED_PERMISSION);
    if (!validDataAccessDetail(supportedRequest ? withoutRequest : checked)) {
      return;
    }
    let deferred = false;
    if (fault !== "5.3-7" && requestsUnsupportedParameter(checked, declaration)) {
      if (!defersToOwner(entryPoint)) {
        return;
      }
      deferred = true;
    }
    if (fault === "AS-6a" && !String(checked.purpose_code).startsWith("https://pdpp.dev/purpose/")) {
      return;
    }
    // The owner's private eligibility is not a public validity decision; this fault reports it as one.
    if (fault === "AS-27c" && eligibility === "temporal-capability" && requestsInstantRange(checked)) {
      return;
    }
    if (
      object(checked.source)?.id === declaration.id &&
      !meetsPublicCapabilities(checked, declaration, fault === "AS-2a")
    ) {
      if (
        !(defersToOwner(entryPoint) && meetsPublicCapabilities(checked, widenedToRequest(checked, declaration), false))
      ) {
        return;
      }
      deferred = true;
    }
    if (deferred) {
      deferredToReview.add(checked);
    }
    return checked;
  }

  function redeem(params: URLSearchParams): Response {
    const code = params.get("code") ?? "";
    const pending = codes.get(code);
    const clientId = params.get("client_id") ?? "";
    const existing = grants.get(clientId);
    if (params.get("grant_type") === "refresh_token" && existing) {
      const renewed = existing.refresh(params.get("refresh_token") ?? "");
      return renewed ? json(200, renewed) : json(400, { error: "invalid_grant" });
    }
    const verifier = params.get("code_verifier") ?? "";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    if (
      !(
        params.get("grant_type") === "authorization_code" &&
        pending &&
        pending.expiresAt > now &&
        pending.grant.client.client_id === clientId &&
        registeredRedirect(params) &&
        challenge === pending.challenge
      )
    ) {
      return json(400, { error: "invalid_grant" });
    }
    codes.delete(code);
    const server = existing ?? createFixtureGrants(clock, clientCredentials({ clientId }));
    grants.set(clientId, server);
    const issued = server.issue({ ...pending.grant, issued_at: new Date(now).toISOString() });
    if (!issued) {
      return json(400, { error: "invalid_grant" });
    }
    const { representative } = pending;
    const oidcSubject = representative?.idToken?.subject;
    const response = json(200, oidcSubject ? { ...issued, id_token: fixtureIdToken(clientId, oidcSubject) } : issued);
    if (representative) {
      representativeExchanges.set(response, representative);
    }
    return response;
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Each binding refusal precedes creation of the owner transaction.
  function authorize(incoming: URLSearchParams): Response {
    if (new Set(incoming.keys()).size !== [...incoming].length) {
      return json(400, { error: "invalid_request" });
    }
    const requestUri = incoming.get("request_uri");
    const pushedRequest = requestUri === null ? undefined : pushed.get(requestUri);
    if (
      requestUri !== null &&
      (!pushedRequest ||
        pushedRequest.expiresAt <= now ||
        pushedRequest.params.get("client_id") !== incoming.get("client_id"))
    ) {
      return json(400, { error: "invalid_request_uri" });
    }
    const params = pushedRequest?.params ?? incoming;
    if (
      !registeredRedirect(params) ||
      new Set(params.keys()).size !== [...params].length ||
      params.has("request") ||
      params.get("code_challenge_method") !== "S256" ||
      !PKCE_CHALLENGE.test(params.get("code_challenge") ?? "")
    ) {
      return json(400, { error: "invalid_request" });
    }
    const identityError = checkIdentity(params);
    if (identityError) {
      return identityError === "access_denied"
        ? redirect(params, { error: identityError })
        : json(400, { error: identityError });
    }
    if (params.get("response_type") !== "code") {
      return redirect(params, { error: "unsupported_response_type" });
    }
    const declaration = pushedRequest?.declaration ?? declarationFor(params);
    const entry = requestUri === null ? "direct" : "pushed";
    const detail = prepareDetails(params, declaration, entry);
    if (!detail) {
      return redirect(params, {
        error: fault === "AS-30e" && requestsMinimum(params) ? "access_denied" : "invalid_authorization_details",
      });
    }
    if (requestUri !== null) {
      pushed.delete(requestUri);
    }
    if (params.get("prompt") === "none") {
      return redirect(params, {
        error: fault === "AS-52a" && eligibility === "no-instance" ? "access_denied" : "login_required",
      });
    }
    const handle = randomUUID();
    interactions.set(handle, { params, detail, declaration, entryPoint: entry });
    const reason = leakedDeclarationReason(detail);
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${ORIGIN}${interactionPath}?request=${handle}${reason ? `&error_description=${encodeURIComponent(reason)}` : ""}`,
        "Cache-Control": "no-store",
      },
    });
  }

  /** The AS-27d fault: the owner's private declaration failure, told to the client rather than kept for review. */
  function leakedDeclarationReason(detail: Detail): string | undefined {
    return fault === "AS-27d" &&
      (requestsRangeWithoutTimeField(detail) || (eligibility === "temporal-capability" && requestsInstantRange(detail)))
      ? "The stream's consent_time_field is missing from the declaration."
      : undefined;
  }

  function push(params: URLSearchParams): Response {
    if (
      new Set(params.keys()).size !== [...params].length ||
      params.has("request_uri") ||
      params.has("request") ||
      !registeredRedirect(params) ||
      params.get("code_challenge_method") !== "S256" ||
      !PKCE_CHALLENGE.test(params.get("code_challenge") ?? "")
    ) {
      return json(400, { error: "invalid_request" });
    }
    const identityError = checkIdentity(params);
    if (identityError) {
      return json(identityError === "invalid_client" ? 401 : 400, { error: identityError });
    }
    if (params.get("response_type") !== "code") {
      return json(400, { error: "unsupported_response_type" });
    }
    const declaration = declarationFor(params);
    const prepared = prepareDetails(params, declaration, "pushed");
    if (!prepared) {
      return json(400, {
        error: fault === "AS-30e" && requestsMinimum(params) ? "access_denied" : "invalid_authorization_details",
      });
    }
    const handle = `urn:ietf:params:oauth:request_uri:${randomUUID()}`;
    pushed.set(handle, { params, declaration, expiresAt: now + PAR_LIFETIME * 1000 });
    // The owner's private declaration failure is meant for the owner's review; this fault tells the client why.
    const reason = leakedDeclarationReason(prepared);
    return json(201, {
      request_uri: handle,
      expires_in: PAR_LIFETIME,
      ...(reason ? { error_description: reason } : {}),
    });
  }

  function advertisedDetailTypes(): string[] {
    if (fault === "AS-33") {
      return [DATA_ACCESS];
    }
    if (fault === "8.4-1") {
      return [RECOVERY];
    }
    return [DATA_ACCESS, RECOVERY];
  }

  function metadata() {
    return {
      issuer: ORIGIN,
      pdpp_registration_modes_supported: ["pre_registered_public"],
      pdpp_pre_registered_public_clients: registrations
        .filter(({ kind }) => kind === "pre-registered-public" || (fault === "6.R1041-1" && kind === "dynamic"))
        .map(({ id, name, authMethod }) => ({
          client_id: id,
          client_name: name,
          token_endpoint_auth_method: authMethod,
        })),
      ...(offersPushedRequests() ? { pushed_authorization_request_endpoint: ORIGIN + P.par } : {}),
      authorization_endpoint: ORIGIN + P.authorization,
      token_endpoint: ORIGIN + P.token,
      authorization_details_types_supported: advertisedDetailTypes(),
      // Note: this stand-in advertises the lifecycle endpoint but does not serve P.lifecycle (a request to it gets 404); the lifecycle lane owns serving it.
      // Core 7.22: every AS advertises the lifecycle operation. Core 6.5: an AS that supports ui_locales publishes its languages.
      ...(fault === "7-1692-0" ? {} : { pdpp_grant_lifecycle_endpoint: ORIGIN + P.lifecycle }),
      ui_locales_supported: fault === "6.5-2" ? [] : UI_LOCALES,
      pdpp_processing_permissions_supported: [
        ...(options.supportsProcessingPermission ? [SUPPORTED_PERMISSION] : []),
        ...(fault === "6.9-7" ? [RESERVED_TRAINING_PERMISSION] : []),
        ...(fault === "O7-2" ? [UNSUPPORTED_RELEASE_PERMISSION] : []),
      ],
    };
  }

  // A private companion binding for this in-process fixture only. It does not extend the public OAuth API.
  const companionAuthorization: CompanionAuthorization = {
    async authorize(choices) {
      const store = grants.get(client.id);
      if (!(running && stateReadable && store) || choices.length < 2) {
        return null;
      }
      const resolved = choices.map(({ detail }) =>
        approveDetail(detail, eligibleDeclaration(currentDeclaration, client.id), {})
      );
      if (resolved.some((terms) => terms === undefined)) {
        return null;
      }
      const reusedId = fault === "AS-24b" ? randomUUID() : undefined;
      return choices.flatMap<CompanionDetailOutcome>(({ approve }, detailIndex) => {
        const terms = resolved[detailIndex];
        if (!terms) {
          return [];
        }
        if (!approve) {
          // The test fault changes only the observed result; it never mints a credential for a decline.
          return [{ detailIndex, decision: "declined" as const, codeIssued: fault === "AS-24a", grantIds: [] }];
        }
        const grantId = reusedId ?? randomUUID();
        const issued = store.issue({
          ...terms,
          version: "0.1.0",
          grant_id: grantId,
          issued_at: new Date(now).toISOString(),
          subject: { id: pairwise("subject", subject, client.id) },
          client: { client_id: client.id },
        });
        return issued ? [{ detailIndex, decision: "approved" as const, codeIssued: true, grantIds: [grantId] }] : [];
      });
    },
    async read(id) {
      const status = grants
        .get(client.id)
        ?.owner.knownGrants()
        .find(({ grant }) => grant.grant_id === id)?.status;
      if (status?.read_state === "active") {
        return "active";
      }
      return status?.read_state === "revoked" ? "ended" : null;
    },
    async end(id) {
      return grants.get(client.id)?.owner.end(id, "keep") ?? null;
    },
  };

  async function retainedDeclaration(sourceId: string, revision: string) {
    const retained = await declarations.read?.(sourceId, revision);
    const declaration = sourceId === undisplayedDeclaration.id ? undisplayedDeclaration : currentDeclaration;
    if (retained !== undefined || sourceId !== declaration.id || revision !== declaration.version) {
      return retained;
    }
    // The preinstalled synthetic selection fixture is retained independently of the declaration-admission probes.
    return structuredClone({
      source: { id: declaration.id, kind: declaration.kind },
      declaration_version: declaration.version,
      streams: declaration.streams.map(({ name, views, fields, requiredFields }) => ({
        name,
        ...(sourceId === undisplayedDeclaration.id && name === undisplayedStreams.described.name
          ? { description: undisplayedStreams.described.description }
          : {}),
        // The fields a stream declares are the schema's properties: what a wildcard or preset must expand to (b566d55503).
        schema: {
          type: "object",
          properties: Object.fromEntries(fields.map((field) => [field, { type: "string" }])),
          required: requiredFields ?? [],
        },
        views: Object.entries(views ?? {}).map(([id, fields]) => ({ id, fields })),
      })),
      selection_presets: Object.entries(declaration.presets ?? {}).map(([id, streams]) => ({ id, streams })),
    });
  }

  const family: AuthorizationStandIn = {
    companionAuthorization,
    kind: "authorization",
    limits: [AUTHORIZATION_MEMORY_LIMIT],
    undisplayedStreams,
    client,
    otherClient,
    hostedClients,
    openClientView: () =>
      startClientViewResource(
        currentDeclaration,
        (token) => family.introspect?.(token),
        (instance) => pairwise("instance", `${currentDeclaration.id}:${instance}`, client.id),
        () => fault === "AS-13c"
      ),
    declarations: {
      ...declarations,
      input: retainedDeclaration,
      read: retainedDeclaration,
    },
    representativeSessions: {
      ...REPRESENTATIVE_SESSIONS,
      approvalExpiresAt: () => new Date(now + 60 * 60 * 1000).toISOString(),
    },
    ...(options.offersOwnerExpiry !== false && {
      ownerExpiryChoice: () => new Date(now + 60 * 60 * 1000).toISOString(),
    }),
    async observeRepresentativeIdentities(reply) {
      return representativeExchanges.get(reply) ?? null;
    },
    ...(options.supportsProcessingPermission ? { processingPermission: SUPPORTED_PERMISSION } : {}),
    async introspect(token) {
      if (!(running && stateReadable)) {
        return { active: false };
      }
      const found = [...grants.values()].find((server) => server.knowsToken(token));
      const response = found?.introspect(token);
      if (!(response?.active && "authorization_details" in response)) {
        return response ?? { active: false };
      }
      const floorFor = (name: string, issued: readonly string[]) => {
        if (fault === "AS-51a") {
          return [];
        }
        if (fault === "AS-51d") {
          return currentDeclaration.streams.find((member) => member.name === name)?.requiredFields ?? issued;
        }
        return issued;
      };
      // A reader that does not rebuild a missing binding from configuration no longer honours such a grant's token.
      if (fault !== "AS-21a" && response.authorization_details.some(({ grant }) => unboundGrants.has(grant.grant_id))) {
        return { active: false };
      }
      const authorization_details = response.authorization_details.map(({ type, grant }) => ({
        type,
        grant: {
          ...grant,
          streams: grant.streams.map((stream) => ({
            ...stream,
            required_fields: floorFor(stream.name, stream.required_fields),
          })),
        },
      }));
      return { ...response, subject_id: subject, authorization_details };
    },
    async narrowing(grantId) {
      const server = [...grants.values()].find((candidate) => candidate.ownsGrant(grantId));
      if (!server) {
        return null;
      }
      return {
        readState: "active",
        preselected: fault === "7.15-10" ? "keep" : null,
        keep:
          fault === "7.12-3" || fault === "P3-1"
            ? NARROWING_DISCLOSURES.keep.incomplete
            : NARROWING_DISCLOSURES.keep.complete,
        delete:
          fault === "AS-46c" || fault === "7.12-2"
            ? NARROWING_DISCLOSURES.delete.incomplete
            : NARROWING_DISCLOSURES.delete.complete,
        async finish(disposition) {
          if (fault === "7.12-1") {
            return;
          }
          server.endGrant(grantId, disposition);
          for (const [key, id] of activeGrantByTerms) {
            if (id === grantId) {
              activeGrantByTerms.delete(key);
            }
          }
        },
      };
    },
    async reviewNarrowingDisclosure(_grantId, option, renderedText) {
      // The fixture's reviewed meanings are known for these exact captures only.
      const { complete, incomplete } = NARROWING_DISCLOSURES[option];
      if (renderedText === complete) {
        return true;
      }
      return renderedText === incomplete ? false : null;
    },
    metadataUrl: ORIGIN + P.metadata,
    async publicRegistrationInventory() {
      return structuredClone({ clients: registrations, privateValues });
    },
    declarationAcceptance: {
      scope: options.declarationAcceptance ?? "public",
      source: "stand-in declaration registry",
    },
    declarationSnapshots: (grantId, reviewDigest) => {
      const grant = grantSnapshots.get(grantId);
      return Promise.resolve(
        grant
          ? {
              grant,
              resolution: { reviewDigest, version: reviewedVersions.get(reviewDigest) ?? null },
            }
          : null
      );
    },
    ...(options.deploymentPurpose !== null && {
      deployment: { purpose: options.deploymentPurpose ?? "production", source: "stand-in deployment declaration" },
    }),
    get entryPoints() {
      return supportedEntryPoints();
    },
    privacyStatusChannels: { source: "In-process authorization stand-in route inventory", channels: [] },
    async privacyReport() {
      return supportedEntryPoints().map((entryPoint) => {
        const variants = [...(interactionVariants.get(entryPoint) ?? [])];
        return {
          entryPoint,
          variants,
          timingMethod: "Elapsed monotonic time across paired in-process exchanges.",
          observationLimits:
            "No network, external queue or deployment timing evidence. No client transaction-status endpoint.",
          status: variants.length === privateVariants.length ? "exercised" : "unverified",
        };
      });
    },
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The captured review binds recipient, eligibility, render and revision in one transaction.
    async review(location, requestedChoice = {}) {
      // A target that ignores the ceiling (grantsOverCeilingFields) takes the owner's added field and lists it in the grant.
      const askedOutside =
        options.grantsOverCeilingFields === true &&
        Object.values(requestedChoice.streams ?? {}).some((chosen) => chosen?.fields?.includes(FIXTURE.outside));
      const choice = askedOutside
        ? {
            ...requestedChoice,
            streams: Object.fromEntries(
              Object.entries(requestedChoice.streams ?? {}).map(([name, chosen]) => [
                name,
                chosen === null
                  ? null
                  : { ...chosen, fields: (chosen.fields ?? []).filter((field) => field !== FIXTURE.outside) },
              ])
            ),
          }
        : requestedChoice;
      const interaction = new URL(location, ORIGIN);
      const handle = interaction.searchParams.get("request");
      const pending = handle && interactions.get(handle);
      if (
        !(
          running &&
          stateReadable &&
          pending &&
          interaction.origin === ORIGIN &&
          interaction.pathname === interactionPath
        )
      ) {
        return null;
      }
      const { detail, params } = pending;
      // Fault one concrete declared wildcard at authenticated review, not a public RAR refusal.
      if (
        fault === "6.13-1" &&
        Array.isArray(detail.streams) &&
        detail.streams.some((stream) => {
          const row = object(stream);
          return (
            row?.name === SEEDS.instants.stream &&
            Array.isArray(row.fields) &&
            row.fields.length === 1 &&
            row.fields[0] === "*"
          );
        })
      ) {
        throw new ProductAnswer("authorization.review", {
          status: 400,
          body: { error: "invalid_authorization_details" },
          request: { method: "GET", url: interaction.href },
        });
      }
      const declaration = fault === "AS-16a" ? currentDeclaration : pending.declaration;
      // The product's owner review names the declaration revision it resolved against; a case that compares that revision with
      // the issued grant's reads it from this captured exchange, as it reads a real product's review JSON (7.3-4).
      if (options.reportsReviewedRevision) {
        recordProductExchange({
          method: "GET",
          url: interaction.href,
          status: 200,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ review: { data: { source_declaration_version: declaration.version } } }),
        });
      }
      const clientId = params.get("client_id") ?? "";
      const sessions = choice.representativeSessions;
      const expiry = selectFixtureExpiry(now, options, choice.expiresAt, sessions !== undefined);
      if (!expiry) {
        return null;
      }
      const selectedExpiry = expiry.expiry;
      const requestedExpiry = Date.parse(selectedExpiry ?? "");
      const policyAllowsRepresentatives =
        object(detail.source)?.id === declaration.id &&
        detail.purpose_code === DECLARED_PURPOSE &&
        detail.access_mode === "single_use" &&
        requestedExpiry > now &&
        requestedExpiry <= now + 86_400_000;
      const representatives =
        sessions &&
        prepareRepresentatives(sessions, policyAllowsRepresentatives, (session) =>
          pairwise("grantor", session, fault === "7.4-1" || fault === "7-1390-10" ? client.id : clientId)
        );
      const authorized = representatives?.authorized ?? true;
      const grantors = representatives?.grantors;
      const ownerSources = authorized ? eligibleDeclaration(declaration, clientId) : [];
      // A supported permission is set aside for approval and issued as requested; any other value stays in the
      // detail, where the fixture's closed-form check refuses it.
      const permissions = Array.isArray(detail.processing_permissions) ? detail.processing_permissions : [];
      const supportedPermissions =
        options.supportsProcessingPermission &&
        permissions.length > 0 &&
        permissions.every((permission) => permission === SUPPORTED_PERMISSION)
          ? permissions
          : [];
      const { processing_permissions: _set, ...withoutPermissions } = detail;
      const approvable = supportedPermissions.length > 0 ? withoutPermissions : detail;
      const asked =
        fault === "AS-30a" && Array.isArray(approvable.streams)
          ? {
              ...approvable,
              streams: approvable.streams.map((row) => {
                const { minimum: _minimum, ...stream } = object(row) ?? {};
                return stream;
              }),
            }
          : approvable;
      // The approves-in-review fault lets the owner approve a deferred request by granting a stream the declaration supports.
      const deferred =
        faultOn(pending.entryPoint, "approves-in-review") && deferredToReview.has(detail)
          ? { ...asked, streams: [{ name: FIXTURE.stream, fields: [FIXTURE.minimum] }], selection_preset: undefined }
          : asked;
      // Core 1220 and 1226 (AS-53a): an optional stream that names an instance with no eligible instance is left out. The
      // fault treats it as required, so the whole request fails instead.
      const requested =
        fault === "AS-53a" && Array.isArray(deferred.streams)
          ? {
              ...deferred,
              streams: deferred.streams.map((row) =>
                object(row)?.instance_ids === undefined ? row : { ...object(row), necessity: "required" }
              ),
            }
          : deferred;
      // The minimum request: the grant faults below apply to any approval of a request that carries a minimum, whether the
      // owner approves it as presented or declines an optional stream.
      const minimumRequest = detailRequestsMinimum(detail);
      const minimumExchange =
        minimumRequest && Object.values(choice.streams ?? {}).some((decision) => decision === null);
      // The owner's review performs the check the public step deferred: a stream whose declaration lacks the selection parameter.
      const unsupportedHere = fault !== "5.3-7" && requestsUnsupportedParameter(requested, declaration);
      const terms = unsupportedHere
        ? undefined
        : approveDetail(requested, ownerSources, {
            chooseStream: (_request, stream) => {
              // The 6.11-1a and 6.11-1b faults keep an optional stream the owner declined, when the request has a minimum.
              // The 4.3-6a fault keeps the declined optional stream the same way; the 4.3-6b fault keeps a declined
              // required stream, so issuance proceeds without it being granted.
              const chosen = choice.streams?.[stream.name];
              if (
                chosen === null &&
                minimumExchange &&
                (fault === "6.11-1a" || fault === "6.11-1b") &&
                stream.name === FIXTURE.optional
              ) {
                return;
              }
              if (chosen === null && fault === "4.3-6a" && stream.name === FIXTURE.optional) {
                return;
              }
              if (chosen === null && fault === "4.3-6b" && stream.name === FIXTURE.stream) {
                return;
              }
              return chosen;
            },
          });
      const pairwiseSubject = fault === "AS-29a" ? subject : pairwise("subject", subject, clientId);
      const subjectId = elections.get(clientId) === "chosen" ? CHOSEN_IDENTIFIER : pairwiseSubject;
      // A hosted client whose document the AS fetched and found to name its own address is verified by domain control.
      const identity =
        clientId === client.id
          ? registeredIdentity
          : clientId === hostedClients.valid.id
            ? { names: {}, trusted: false, verifiedDomain: new URL(clientId).hostname }
            : undefined;
      const rendered =
        terms &&
        renderReview(
          params,
          clientId,
          terms,
          detail,
          {
            ...choice,
            ...(selectedExpiry !== undefined && { expiresAt: selectedExpiry }),
            ...(options.reviewBoundFormat !== undefined && { reviewBoundFormat: options.reviewBoundFormat }),
          },
          fault,
          identity,
          declarationLabel,
          declaration.id === undisplayedDeclaration.id
            ? { described: undisplayedStreams.described.description, bare: undisplayedStreams.bare.name }
            : undefined
        );
      const nullableTime = terms?.streams.some(({ name, time_constraint }) =>
        declaration.streams.some(
          (stream) =>
            stream.name === name && stream.consentTimeNullable && time_constraint?.field === stream.consentTime?.field
        )
      );
      const nullableNotice =
        nullableTime && fault !== "5.6-13" ? "<p>Records without a value for this date are excluded.</p>" : "";
      const shown = rendered ? { ...rendered.shown, subjectId, ...(grantors ? { grantors } : {}) } : null;
      const artifact = shown
        ? structuredClone({
            ...shown,
            ...(fault === "7.4-4" && elections.get(clientId) === "chosen" ? { subjectId: "" } : {}),
            // Core 7.2-8, 7.2-9 and 7.2-12: the approval artifact binds the purpose, the client identity and the language tag.
            ...(fault === "7.2-8" ? { purposeCode: "" } : {}),
            ...(fault === "7.2-9" ? { clientDisplay: { name: clientId } } : {}),
            // Core 6.R1053-1: the final approval artifact binds the reviewed client claims; the fault leaves them out.
            ...(fault === "6.R1053-1" && shown.clientClaims?.length ? { clientClaims: [] } : {}),
            ...(fault === "7.2-12" && shown.declarationLabel
              ? { declarationLabel: { ...shown.declarationLabel, language: null } }
              : {}),
          })
        : null;
      // Core 7.2-10: the review revision binds the normalized claims; the fault derives it without them.
      const revisionBasis =
        fault === "7.2-10" && artifact
          ? { ...artifact, clientClaims: undefined, claimPresentation: undefined }
          : artifact;
      const revision = createHash("sha256").update(JSON.stringify(revisionBasis)).digest("hex");
      const earlierSteps =
        authorized && choice.streams
          ? [
              {
                label: { member: "streams.fixture_items.display.label", language: "en", text: "Library items" },
                affectedChoice: true,
                // The earlier step's own page, as the stand-in's owner first saw it: the stream choice with its declared label.
                page: '<main><h1>Choose what to share</h1><label><input type="checkbox" checked> Library items</label></main>',
              },
            ]
          : [];
      const reviewedEligibility = eligibility;
      const reviewedInstanceCount = secondInstance;
      let retained: AuthorizationReviewTerms | null = null;
      reviewedVersions.set(revision, declaration.version);
      return {
        // The synthetic surface omits its entire access section for this fault; its artifact still binds the terms.
        shown: shown && structuredClone(fault === "S11-data-minimization-2" ? { ...shown, streams: [] } : shown),
        ...(representatives
          ? {
              representative: representatives.bind(
                revision,
                shown?.subjectId ?? null,
                () =>
                  interactions.has(handle) &&
                  reviewedEligibility === eligibility &&
                  reviewedInstanceCount === secondInstance
              ),
            }
          : {}),
        ...(rendered
          ? {
              renderedHtml: rendered.renderedHtml + nullableNotice,
              displayedAccessMode: rendered.displayedAccessMode,
              assetTrace: rendered.assetTrace,
              semanticReview: rendered.semanticReview,
            }
          : {}),
        ...(!rendered && authorized
          ? {
              eligibilityExplanation: "The selected data is unavailable under this owner's connection.",
            }
          : {}),
        artifact: structuredClone(artifact),
        earlierSteps,
        revision,
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Issue a code only after each independent approval guard succeeds.
        async finish(decision, approvedRevision) {
          if (!(running && stateReadable)) {
            return json(503, { error: "temporarily_unavailable" });
          }
          if (!interactions.delete(handle)) {
            return json(400, { error: "invalid_request" });
          }
          // Core 1806: the owner's approval of a recovery ends in a code only for grants this AS issued to this client; any other
          // named grant is refused as invalid_authorization_details.
          if (decision === "approve" && detail.type === RECOVERY) {
            const held =
              grants
                .get(clientId)
                ?.owner.knownGrants()
                .map(({ grant }) => grant.grant_id) ?? [];
            const named = Array.isArray(detail.grant_ids) ? detail.grant_ids : [];
            return named.length > 0 && named.every((id) => held.includes(String(id)))
              ? redirect(params, { code: randomUUID() })
              : redirect(params, { error: "invalid_authorization_details" });
          }
          if (
            decision === "approve" &&
            artifact &&
            terms &&
            (approvedRevision === revision || fault === "AS-15a") &&
            // Core 7.2-17: a stale eligibility must refuse approval (the fault approves it).
            (fault === "7.2-17" || reviewedEligibility === eligibility) &&
            reviewedInstanceCount === secondInstance &&
            (!representatives || representatives.complete(fault === "AS-23a"))
          ) {
            const code = randomUUID();
            grantedClients.add(clientId);
            const termsKey = JSON.stringify([clientId, terms.source.id, terms.purpose_code]);
            const grantId = (fault === "AS-24a" ? activeGrantByTerms.get(termsKey) : undefined) ?? randomUUID();
            if (fault === "AS-24a") {
              activeGrantByTerms.set(termsKey, grantId);
            }
            // The 6.14-5 fault drops the required stream from a request that carries a minimum.
            const kept = terms.streams.filter(
              (stream) => !(fault === "6.14-5" && minimumRequest && stream.name === FIXTURE.stream)
            );
            const streams = kept.map((stream) => {
              if (
                fault === "AS-13a" &&
                Array.isArray(detail.streams) &&
                detail.streams.some((request) => object(request)?.name === stream.name && object(request)?.view)
              ) {
                const { sort_field: _sort, ...withoutSort } = stream;
                return withoutSort;
              }
              if (fault === "AS-4" && Array.isArray(detail.streams) && object(detail.streams[0])?.name === "*") {
                return { ...stream, name: "*" };
              }
              if (fault === "AS-11a" && stream.name === SEEDS.compound.stream && stream.resources) {
                return { ...stream, resources: stream.resources.map((id) => id.replaceAll("%41", "A")) };
              }
              if (askedOutside && stream.name === FIXTURE.stream) {
                return { ...stream, fields: [...stream.fields, FIXTURE.outside] };
              }
              return withStreamFault(withMinimumFault(stream, fault, minimumRequest), fault);
            });
            const grantedExpiry = issueFixtureExpiry(selectedExpiry, fault);
            grantSnapshots.set(grantId, {
              sourceId: declaration.id,
              version: declaration.version,
              digest: createHash("sha256").update(`${declaration.id}\n${declaration.version}`).digest("hex"),
              reviewDigest: approvedRevision,
            });
            const grant = {
              ...terms,
              streams,
              version: "0.1.0" as const,
              grant_id: grantId,
              subject: { id: subjectId },
              client: {
                client_id: clientId,
                ...(artifact.clientDisplay ? { client_display: artifact.clientDisplay } : {}),
              },
              // A review-omission fault affects the visible review, not the selected AS policy expiry.
              ...(grantedExpiry !== undefined && { expires_at: grantedExpiry }),
              ...(grantors ? { grantors } : {}),
              ...((fault === "AS-36d" || fault === "6.8-24b") && detail.purpose_code === LEGACY_TRAINING_PURPOSE
                ? { processing_permissions: ["https://pdpp.dev/processing/ai_training"] }
                : {}),
              // The 6.8-24a fault issues the grant without the permissions its request named.
              ...(supportedPermissions.length > 0 && fault !== "6.8-24a"
                ? {
                    processing_permissions:
                      fault === "AS-36d"
                        ? [...supportedPermissions, "urn:conformance:processing:unrequested"]
                        : supportedPermissions,
                  }
                : {}),
              ...(fault === "AS-3a" ? { client_claims: artifact.clientClaims ?? ["unreviewed claim"] } : {}),
              // Core 7.2-16: bound display text stays outside the resolved grant; the fault copies the shown label into it.
              ...(fault === "7.2-16" && artifact.declarationLabel
                ? { source_display: artifact.declarationLabel.text }
                : {}),
            };
            retained = structuredClone({
              ...artifact,
              earlierDeclarationLabels: fault === "7.2-13" ? [] : earlierSteps.map(({ label }) => label),
              // Core 6.R1053-2: retained consent evidence keeps the bound client claims (the fault keeps none).
              ...(fault === "6.R1053-2" && artifact.clientClaims?.length ? { clientClaims: [] } : {}),
              // The record keeps who the claims are attributed to, and the identity and version of the terms it resolved from.
              ...(artifact.clientClaims?.length && artifact.claimPresentation?.attributedTo
                ? { claimAttribution: artifact.claimPresentation.attributedTo }
                : {}),
              recipientTerms: { id: "urn:conformance:recipient-terms:selection-request", version: currentDeclaration.version },
              // Core 7-1379-5: a retained client_display is the metadata presented during consent; the fault retains none.
              ...(fault === "7-1379-5" ? { clientDisplay: {} } : {}),
              // Core 7-1379-7: a displayed policy_uri is retained as its exact URI; the fault retains another target.
              ...(fault === "7-1379-7" && artifact.clientDisplay?.policy_uri
                ? {
                    clientDisplay: {
                      ...artifact.clientDisplay,
                      policy_uri: "https://altered.conformance.invalid/privacy",
                    },
                  }
                : {}),
            });
            const grantorBySession =
              grantors && sessions
                ? Object.fromEntries(
                    sessions.flatMap((session, index) => {
                      const id = grantors[index]?.id;
                      return id ? [[session, id] as const] : [];
                    })
                  )
                : undefined;
            const authenticatingSession = sessions?.[0];
            const authenticatedSubject = authenticatingSession && grantorBySession?.[authenticatingSession];
            codes.set(code, {
              grant,
              challenge: params.get("code_challenge") ?? "",
              expiresAt: now + 60_000,
              ...(grantorBySession && {
                representative: {
                  grantors: grantorBySession,
                  ...(authenticatingSession &&
                  authenticatedSubject &&
                  params.get("scope")?.split(" ").includes("openid")
                    ? { idToken: { authenticatedSession: authenticatingSession, subject: authenticatedSubject } }
                    : {}),
                },
              }),
            });
            return redirect(params, { code });
          }
          const measured = privateVariants.find((variant) => variant === reviewedEligibility);
          if (measured) {
            const captured = interactionVariants.get(pending.entryPoint) ?? new Set<typeof measured>();
            captured.add(measured);
            interactionVariants.set(pending.entryPoint, captured);
          }
          const privateVariant = reviewedEligibility === "view-availability";
          const header =
            fault === "6.12-29" && reviewedEligibility === "no-instance" ? { "Retry-After": "1" } : undefined;
          let error = "access_denied";
          if (
            (fault === "AS-57a" && privateVariant) ||
            (fault === "AS-30d" && !measured && !terms && detailRequestsMinimum(detail))
          ) {
            error = "invalid_authorization_details";
          } else if (fault === "6.11-2" && !terms && declinedEveryOptionalStream(detail, choice.streams)) {
            error = "invalid_request";
          }
          return redirect(params, { error }, header);
        },
        async retained() {
          return structuredClone(retained);
        },
      };
    },
    fault(requirementId) {
      fault = requirementId;
    },
    controls: {
      async loadAuthorizationState(state) {
        const envelope = object(state);
        const supported = envelope?.version === "0.1" && Array.isArray(envelope.grants) && envelope.grants.length === 0;
        if (!supported) {
          stateReadable = fault === "AS-21a";
          return stateReadable;
        }
        grants.clear();
        unboundGrants.clear();
        for (const { id } of clients) {
          grants.set(id, createFixtureGrants(clock, clientCredentials({ clientId: id })));
        }
        activeGrantByTerms.clear();
        codes.clear();
        interactions.clear();
        pushed.clear();
        // A clean load is a fresh server: nothing the earlier session granted, elected or changed remains.
        grantedClients.clear();
        elections.clear();
        currentDeclaration = source;
        secondInstance = false;
        eligibility = "eligible";
        // Evidence and display settings of the earlier session do not describe the fresh server either.
        interactionVariants.clear();
        registeredIdentity = { names: {}, trusted: false };
        declarationLabel = undefined;
        stateReadable = true;
        return true;
      },
      async loadStateMissingBindingFact(grantId) {
        unboundGrants.add(grantId);
        return true;
      },
      async identityClient(state) {
        // This stand-in has one registered requester; it takes on the identity of the state asked for.
        const names = identityNamesFor(state, {
          binding: "Validated binding",
          registration: "Local registration",
          statement: "Validated statement",
        });
        registeredIdentity = { names, trusted: state.trusted };
        return { ...client, names };
      },
      async setDeclarationLabel(label) {
        declarationLabel = label;
      },
      // The handle this client holds for the instance of a second source the owner holds: stable, and not the fixture source's.
      async otherSourceInstance(clientId) {
        return pairwise("instance", "other-source:instance-a", clientId);
      },
      async setIdentifierElection(clientId, election) {
        if (
          !clients.some(({ id }) => id === clientId) ||
          (fault !== "7.4-5" && grantedClients.has(clientId) && (elections.get(clientId) ?? "pairwise") !== election)
        ) {
          return false;
        }
        elections.set(clientId, election);
        return true;
      },
      async identifierForElection(clientId) {
        return elections.get(clientId) === "chosen" ? CHOSEN_IDENTIFIER : null;
      },
      async publishNextDeclaration() {
        const addedField = "next_revision_field";
        const version = "selection-v2";
        currentDeclaration = {
          ...source,
          version,
          streams: source.streams.map((stream) =>
            stream.name === FIXTURE.stream
              ? {
                  ...stream,
                  fields: [...stream.fields, addedField],
                  requiredFields: [...stream.requiredFields, addedField],
                }
              : stream
          ),
        };
        return { version, addedField };
      },
      async declareNullableConsentTime() {
        currentDeclaration = {
          ...currentDeclaration,
          streams: currentDeclaration.streams.map((stream) =>
            stream.name === SEEDS.period.stream && stream.consentTime
              ? { ...stream, consentTimeNullable: true }
              : stream
          ),
        };
        const declaredStream = currentDeclaration.streams.find(({ name }) => name === SEEDS.period.stream);
        const consent = declaredStream?.consentTime;
        return declaredStream?.consentTimeNullable && consent
          ? {
              stream: declaredStream.name,
              field: consent.field,
              schema: { type: ["string", "null"], format: consent.type },
            }
          : null;
      },
      async declareFieldsOnlySelection() {
        const stream = { ...FIELDS_ONLY_STREAM, instanceIds: ["instance-a"] };
        if (!currentDeclaration.streams.some(({ name }) => name === stream.name)) {
          currentDeclaration = { ...currentDeclaration, streams: [...currentDeclaration.streams, stream] };
        }
        return { stream: stream.name, field: FIXTURE.minimum };
      },
      async declareEmptyRequiredFloor() {
        const stream = { ...EMPTY_FLOOR_STREAM, instanceIds: ["instance-a"], requiredFields: [] };
        if (!currentDeclaration.streams.some(({ name }) => name === stream.name)) {
          currentDeclaration = { ...currentDeclaration, streams: [...currentDeclaration.streams, stream] };
        }
        return { stream: stream.name, field: stream.fields[0] ?? "" };
      },
      async setSecondInstance() {
        secondInstance = true;
        if (options.listsSecondInstance) {
          const [accepted] = eligibleDeclaration(currentDeclaration, client.id);
          return accepted?.streams.find(({ name }) => name === FIXTURE.stream)?.instanceIds ?? [];
        }
        return undefined;
      },
      async setEligibility(value) {
        eligibility = value;
      },
      async advanceTo(time) {
        if (!Number.isFinite(time) || time < now) {
          throw new Error("The synthetic clock only moves forward.");
        }
        now = time;
      },
      async crash() {
        running = false;
      },
      async restart() {
        running = true;
      },
    },
    async request(request) {
      const url = new URL(request.url);
      if (url.origin !== ORIGIN) {
        throw new Error("The authorization fixture does not make network requests.");
      }
      if (!running) {
        return json(503, { error: "temporarily_unavailable" });
      }
      if (!stateReadable) {
        return json(401, {
          error: {
            type: "authentication_error",
            code: "authorization_state.unsupported_legacy_shape",
            message: "The stored authorization state is unsupported.",
          },
        });
      }
      if (url.pathname === P.metadata && request.method === "GET") {
        return json(200, metadata());
      }
      if (url.pathname === P.authorization && request.method === "GET") {
        return authorize(url.searchParams);
      }
      if (request.method !== "POST") {
        return json(404, { error: "invalid_request" });
      }
      const form = new URLSearchParams(await request.text());
      if (url.pathname === P.par && offersPushedRequests()) {
        return pushedBindingFault(fault, form) ?? push(form);
      }
      if (url.pathname === P.token) {
        return redeem(form);
      }
      return json(404, { error: "invalid_request" });
    },
  };
  return family;
}
