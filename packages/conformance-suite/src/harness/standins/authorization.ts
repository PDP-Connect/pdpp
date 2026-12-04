// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { FIXTURE_AS_PATHS, parseAuthorizationDetails } from "../client-oauth.ts";
import type { ClientFixtureSource, Detail } from "../client-selection.ts";
import { approveDetail, DATA_ACCESS, LIFECYCLE_RECOVERY, object, validDataAccessDetail } from "../client-selection.ts";
import type { AuthorizationFault, AuthorizationStandIn } from "../families/authorization.ts";
import { AUTHORIZATION_MEMORY_LIMIT } from "../families/authorization.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../selection-fixture.ts";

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
        if (fault === "AS-27" && stream && "time_range" in stream) {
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

export function createAuthorizationStandIn(startTime = Date.parse("2026-12-01T00:00:00Z")): AuthorizationStandIn {
  let now = startTime;
  let running = true;
  let fault: AuthorizationFault | undefined;
  const client = { id: "fixture-client", redirectUri: "https://client.conformance.invalid/callback" };
  const pushed = new Map<string, { readonly params: URLSearchParams; readonly expiresAt: number }>();

  function prepareDetails(params: URLSearchParams): Detail | undefined {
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
    if (object(checked.source)?.id === source.id && !meetsPublicCapabilities(checked, source, fault === "AS-2")) {
      return;
    }
    return checked;
  }

  return {
    kind: "authorization",
    limits: [AUTHORIZATION_MEMORY_LIMIT],
    client,
    metadataUrl: ORIGIN + P.metadata,
    fault(requirementId) {
      fault = requirementId;
    },
    controls: {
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
      if (params.get("client_id") !== client.id) {
        return json(401, { error: "invalid_client" });
      }
      if (params.get("response_type") !== "code") {
        return json(400, { error: "unsupported_response_type" });
      }
      if (!prepareDetails(params)) {
        return json(400, { error: "invalid_authorization_details" });
      }
      const handle = `urn:ietf:params:oauth:request_uri:${randomUUID()}`;
      pushed.set(handle, { params, expiresAt: now + PAR_LIFETIME * 1000 });
      return json(201, { request_uri: handle, expires_in: PAR_LIFETIME });
    },
  };
}
