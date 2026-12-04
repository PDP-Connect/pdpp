// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { FIXTURE_AS_PATHS, parseAuthorizationDetails } from "../client-oauth.ts";
import { clientCredentials } from "../client-credentials.ts";
import { createFixtureGrants } from "../client-grants.ts";
import type { ClientFixtureSource, Detail, FixtureGrant } from "../client-selection.ts";
import { approveDetail, DATA_ACCESS, LIFECYCLE_RECOVERY, object, validDataAccessDetail } from "../client-selection.ts";
import type {
  AuthorizationFault,
  AuthorizationReviewTerms,
  AuthorizationStandIn,
  OwnerEligibility,
} from "../families/authorization.ts";
import { AUTHORIZATION_MEMORY_LIMIT } from "../families/authorization.ts";
import { DECLARATION_SELECTION_FIXTURE as SEEDS, SELECTION_FIXTURE as FIXTURE } from "../selection-fixture.ts";
import { renderReview } from "./authorization-review.ts";

const ORIGIN = "https://as.conformance.invalid";
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/u;
const PAR_LIFETIME = 60;
const DECLARED_PURPOSE = "https://pdpp.dev/purpose/personalization";
const RECOVERY = LIFECYCLE_RECOVERY;
const P = FIXTURE_AS_PATHS;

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
      consentTime: { field: FIXTURE.timeField, type: "date" },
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

/** Deliberately broken variant of one public check, used only in synthetic calibration. */
function omitPublicCheck(detail: Detail, fault: AuthorizationFault | undefined): Detail {
  const { streams, ...members } = detail;
  if (fault === "AS-5" && streams !== undefined && detail.selection_preset !== undefined) {
    const { selection_preset: _preset, ...remaining } = detail;
    return remaining;
  }
  if (fault === "AS-31" && object(detail.retention)?.max_duration === "P1M") {
    const { retention: _retention, ...ordinary } = detail;
    return ordinary;
  }
  if (fault === "AS-14") {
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
  if ((fault === "6.11-4" || fault === "6.11-5" || fault === "AS-27") && Array.isArray(streams)) {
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
          fault === "AS-27" &&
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

function json(status: number, value: unknown): Response {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

const privateVariants = ["declaration-acceptance", "temporal-capability", "view-availability"] as const;
const entryPoints = ["direct", "pushed", "noninteractive"] as const;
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
  readonly params: URLSearchParams;
  readonly detail: Detail;
  readonly declaration: ClientFixtureSource;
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

export function createAuthorizationStandIn(startTime = Date.parse("2026-12-01T00:00:00Z")): AuthorizationStandIn {
  let now = startTime;
  let running = true;
  let fault: AuthorizationFault | undefined;
  let eligibility: OwnerEligibility = "eligible";
  let currentDeclaration = source;
  let secondInstance = false;
  const identifierKey = randomBytes(32);
  const subject = "fixture-internal-owner";
  const pairwise = (kind: string, id: string, clientId: string) =>
    createHmac("sha256", identifierKey)
      .update(JSON.stringify([kind, clientId, id]))
      .digest("base64url");
  const interactions = new Map<string, PendingReview>();
  const client = { id: "fixture-client", redirectUri: "https://client.conformance.invalid/callback" };
  const otherClient = { ...client, id: "other-fixture-client" };
  const clients = [client, otherClient];
  const grants = new Map(
    clients.map(({ id }) => [id, createFixtureGrants(() => now, clientCredentials({ clientId: id }))])
  );
  const codes = new Map<
    string,
    { readonly grant: Omit<FixtureGrant, "issued_at">; readonly challenge: string; readonly expiresAt: number }
  >();
  const pushed = new Map<
    string,
    { readonly params: URLSearchParams; readonly declaration: ClientFixtureSource; readonly expiresAt: number }
  >();
  const activeGrantByTerms = new Map<string, string>();

  function eligibleDeclaration(declaration: ClientFixtureSource, clientId: string) {
    const state = fault === "AS-53" && eligibility === "optional-ineligible" ? "eligible" : eligibility;
    return ownerDeclaration(declaration, state).map((accepted) => ({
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

  function prepareDetails(params: URLSearchParams, declaration = currentDeclaration): Detail | undefined {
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
    const checked = omitPublicCheck(detail, fault);
    if (!validDataAccessDetail(checked)) {
      return;
    }
    if (fault === "AS-6" && checked.purpose_code !== DECLARED_PURPOSE) {
      return;
    }
    if (
      object(checked.source)?.id === declaration.id &&
      !meetsPublicCapabilities(checked, declaration, fault === "AS-2")
    ) {
      return;
    }
    return checked;
  }

  return {
    kind: "authorization",
    limits: [AUTHORIZATION_MEMORY_LIMIT],
    client,
    otherClient,
    async introspect(token) {
      const found = [...grants.values()].find((server) => server.knowsToken(token));
      const response = found?.introspect(token);
      if (!response?.active || !("authorization_details" in response)) {
        return response ?? { active: false };
      }
      const authorization_details =
        fault === "AS-51"
          ? response.authorization_details.map(({ type, grant }) => ({
              type,
              grant: { ...grant, streams: grant.streams.map((stream) => ({ ...stream, required_fields: [] })) },
            }))
          : response.authorization_details;
      return { ...response, subject_id: subject, authorization_details };
    },
    async narrowing(grantId) {
      const server = [...grants.values()].find((candidate) => candidate.ownsGrant(grantId));
      if (!server) {
        return null;
      }
      return {
        preselected: null,
        keep: "The client can keep using its existing copy on the old grant's terms, including data outside the new grant.",
        delete:
          fault === "AS-46"
            ? "The new grant replaces your old grant."
            : "The client must delete its old copy subject to the erasure exclusions. Only data in the new grant can return, by reading it again.",
        async finish(disposition) {
          server.endGrant(grantId, disposition);
          for (const [key, id] of activeGrantByTerms) {
            if (id === grantId) {
              activeGrantByTerms.delete(key);
            }
          }
        },
      };
    },
    metadataUrl: ORIGIN + P.metadata,
    entryPoints,
    async privacyReport() {
      return entryPoints
        .filter((entry) => fault !== "AS-55" || entry !== "noninteractive")
        .map((entryPoint) => ({
          entryPoint,
          variants: entryPoint === "noninteractive" ? [] : privateVariants,
          timingMethod: "Elapsed monotonic time across paired in-process exchanges.",
          observationLimits:
            "No network, external queue or deployment timing evidence. No client transaction-status endpoint.",
          status: entryPoint === "noninteractive" ? "unverified" : "exercised",
        }));
    },
    async review(location, choice = {}) {
      const interaction = new URL(location, ORIGIN);
      const handle = interaction.searchParams.get("request");
      const pending = handle && interactions.get(handle);
      if (!pending || interaction.origin !== ORIGIN || interaction.pathname !== interactionPath) {
        return null;
      }
      const { detail, params } = pending;
      const declaration = fault === "AS-16" ? currentDeclaration : pending.declaration;
      const clientId = params.get("client_id") ?? "";
      const ownerSources = eligibleDeclaration(declaration, clientId);
      const requested =
        fault === "AS-30" && Array.isArray(detail.streams)
          ? {
              ...detail,
              streams: detail.streams.map((row) => {
                const { minimum: _minimum, ...stream } = object(row) ?? {};
                return stream;
              }),
            }
          : detail;
      const terms = approveDetail(requested, ownerSources, {
        chooseStream: (_request, stream) => choice.streams?.[stream.name],
      });
      const subjectId = fault === "AS-29" ? subject : pairwise("subject", subject, clientId);
      const rendered = terms && renderReview(params, clientId, terms, detail, choice, fault);
      const artifact = rendered ? structuredClone({ ...rendered.shown, subjectId }) : null;
      const revision = createHash("sha256").update(JSON.stringify(artifact)).digest("hex");
      const earlierSteps = choice.streams
        ? [
            {
              label: { member: "streams.fixture_items.display.label", language: "en", text: "Library items" },
              affectedChoice: true,
            },
          ]
        : [];
      const reviewedEligibility = eligibility;
      const reviewedInstanceCount = secondInstance;
      let retained: AuthorizationReviewTerms | null = null;
      return {
        shown: artifact && structuredClone(artifact),
        ...(rendered
          ? { renderedHtml: rendered.renderedHtml }
          : {
              eligibilityExplanation: "The selected data is unavailable under this owner's connection.",
            }),
        artifact: structuredClone(artifact),
        earlierSteps,
        revision,
        async finish(decision, approvedRevision) {
          if (!interactions.delete(handle)) {
            return json(400, { error: "invalid_request" });
          }
          if (
            decision === "approve" &&
            artifact &&
            terms &&
            (approvedRevision === revision || fault === "AS-15") &&
            reviewedEligibility === eligibility &&
            reviewedInstanceCount === secondInstance
          ) {
            const code = randomUUID();
            const identity = JSON.stringify([clientId, terms.source.id, terms.purpose_code]);
            const grantId = (fault === "AS-24" ? activeGrantByTerms.get(identity) : undefined) ?? randomUUID();
            if (fault === "AS-24") {
              activeGrantByTerms.set(identity, grantId);
            }
            const streams = terms.streams.map((stream) => {
              if (
                fault === "AS-13" &&
                Array.isArray(detail.streams) &&
                detail.streams.some((request) => object(request)?.name === stream.name && object(request)?.view)
              ) {
                const { sort_field: _sort, ...withoutSort } = stream;
                return withoutSort;
              }
              if (fault === "AS-4" && Array.isArray(detail.streams) && object(detail.streams[0])?.name === "*") {
                return { ...stream, name: "*" };
              }
              if (fault === "AS-11" && stream.name === SEEDS.compound.stream && stream.resources) {
                return { ...stream, resources: stream.resources.map((id) => id.replaceAll("%41", "A")) };
              }
              return stream;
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
              ...(artifact.expiresAt ? { expires_at: artifact.expiresAt } : {}),
              ...(fault === "AS-3" ? { client_claims: artifact.clientClaims ?? ["unreviewed claim"] } : {}),
            };
            retained = structuredClone({
              ...artifact,
              earlierDeclarationLabels: fault === "7.2-13" ? [] : earlierSteps.map(({ label }) => label),
            });
            codes.set(code, { grant, challenge: params.get("code_challenge") ?? "", expiresAt: now + 60_000 });
            return redirect(params, { code });
          }
          const privateVariant = reviewedEligibility === "view-availability";
          const header =
            fault === "AS-54" && reviewedEligibility === "no-instance" ? { "Retry-After": "1" } : undefined;
          return redirect(
            params,
            {
              error: fault === "AS-57" && privateVariant ? "invalid_authorization_details" : "access_denied",
            },
            header
          );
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
      async setSecondInstance() {
        secondInstance = true;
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
      if (url.pathname === P.metadata && request.method === "GET") {
        return json(200, {
          issuer: ORIGIN,
          pushed_authorization_request_endpoint: ORIGIN + P.par,
          authorization_endpoint: ORIGIN + P.authorization,
          token_endpoint: ORIGIN + P.token,
          authorization_details_types_supported: fault === "AS-33" ? [DATA_ACCESS] : [DATA_ACCESS, RECOVERY],
          pdpp_processing_permissions_supported: [],
        });
      }
      if (url.pathname === P.token && request.method === "POST") {
        const params = new URLSearchParams(await request.text());
        const code = params.get("code") ?? "";
        const pending = codes.get(code);
        const clientId = params.get("client_id") ?? "";
        const server = grants.get(clientId);
        if (params.get("grant_type") === "refresh_token" && server) {
          const renewed = server.refresh(params.get("refresh_token") ?? "");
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
            params.get("redirect_uri") === client.redirectUri &&
            server &&
            challenge === pending.challenge
          )
        ) {
          return json(400, { error: "invalid_grant" });
        }
        codes.delete(code);
        return json(200, server.issue({ ...pending.grant, issued_at: new Date(now).toISOString() }));
      }
      if (url.pathname === P.authorization && request.method === "GET") {
        const incoming = url.searchParams;
        if (!clients.some(({ id }) => id === incoming.get("client_id"))) {
          return json(400, { error: "invalid_client" });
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
          params.get("redirect_uri") !== client.redirectUri ||
          new Set(params.keys()).size !== [...params].length ||
          params.has("request") ||
          params.get("code_challenge_method") !== "S256" ||
          !PKCE_CHALLENGE.test(params.get("code_challenge") ?? "")
        ) {
          return json(400, { error: "invalid_request" });
        }
        if (params.get("response_type") !== "code") {
          return redirect(params, { error: "unsupported_response_type" });
        }
        const declaration = pushedRequest?.declaration ?? currentDeclaration;
        const detail = prepareDetails(params, declaration);
        if (!detail) {
          return redirect(params, { error: "invalid_authorization_details" });
        }
        if (requestUri !== null) {
          pushed.delete(requestUri);
        }
        if (params.get("prompt") === "none") {
          return redirect(params, {
            error: fault === "AS-52" && eligibility === "no-instance" ? "access_denied" : "login_required",
          });
        }
        const handle = randomUUID();
        interactions.set(handle, { params, detail, declaration });
        return new Response(null, {
          status: 302,
          headers: { Location: `${ORIGIN}${interactionPath}?request=${handle}`, "Cache-Control": "no-store" },
        });
      }
      if (url.pathname !== P.par || request.method !== "POST") {
        return json(404, { error: "invalid_request" });
      }
      const params = new URLSearchParams(await request.text());
      if (
        new Set(params.keys()).size !== [...params].length ||
        params.has("request_uri") ||
        params.has("request") ||
        params.get("redirect_uri") !== client.redirectUri ||
        params.get("code_challenge_method") !== "S256" ||
        !PKCE_CHALLENGE.test(params.get("code_challenge") ?? "")
      ) {
        return json(400, { error: "invalid_request" });
      }
      if (!clients.some(({ id }) => id === params.get("client_id"))) {
        return json(401, { error: "invalid_client" });
      }
      if (params.get("response_type") !== "code") {
        return json(400, { error: "unsupported_response_type" });
      }
      if (!prepareDetails(params)) {
        return json(400, { error: "invalid_authorization_details" });
      }
      const handle = `urn:ietf:params:oauth:request_uri:${randomUUID()}`;
      pushed.set(handle, { params, declaration: currentDeclaration, expiresAt: now + PAR_LIFETIME * 1000 });
      return json(201, { request_uri: handle, expires_in: PAR_LIFETIME });
    },
  };
}
