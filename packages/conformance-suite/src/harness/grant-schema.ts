// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core Section 7 grant schema validator, transcribed from the normative field
// tables in `spec-core.md` "### Grant fields" and "### StreamGrant fields".
//
// Independent by construction: this reads the spec tables, not any target's
// validator. AS-3 must not use the implementation under test as its own oracle,
// and the reference implementation's `toAuthorizationDetail` projection is a
// narrower view than the grant, so neither is usable here.
//
// Input is `unknown` because the question under test is whether the artifact has
// the right shape. Returns every violation, not the first: a report naming one
// missing field per run makes a target fix them one round trip at a time.

/** A Section 7 field-table violation, quoting the table rule it breaks. */
export interface GrantSchemaViolation {
  readonly message: string;
  /** Dotted path into the artifact, e.g. `streams[0].instance_ids`. */
  readonly path: string;
}

/** This contract requires exactly this value (Section 7 `version` row). */
export const REQUIRED_GRANT_VERSION = "0.1.0";
const ACCESS_MODES = new Set(["single_use", "continuous"]);
const ON_EXPIRY = new Set(["delete", "anonymize"]);

const PURPOSE_CODES = new Set([
  "https://pdpp.dev/purpose/personalization",
  "https://pdpp.dev/purpose/analytics",
  "https://pdpp.dev/purpose/export",
  "https://pdpp.dev/purpose/agent_context",
  "https://pdpp.dev/purpose/research",
]);
const AI_TRAINING = "https://pdpp.dev/processing/ai_training";
const ABSOLUTE_URI = /^[A-Za-z][A-Za-z0-9+.-]*:[^\s]*$/u;
export const POSITIVE_DAYS = /^P0*[1-9][0-9]*D$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isTemporalScalar(value: unknown): boolean {
  return isNonEmptyString(value);
}

const DATE_VALUE = /^(?<y>\d{4})-(?<mo>\d{2})-(?<d>\d{2})$/u;
const INSTANT_VALUE =
  /^(?<y>\d{4})-(?<mo>\d{2})-(?<d>\d{2})[Tt](?<h>\d{2}):(?<mi>\d{2}):(?<s>\d{2})(?:\.(?<frac>\d+))?(?<z>[Zz]|[+-]\d{2}:\d{2})$/u;

function calendarSeconds(parts: Record<string, string | undefined>, clock: boolean): number | undefined {
  const [y, mo, d, h, mi, s] = [parts.y, parts.mo, parts.d, parts.h ?? "0", parts.mi ?? "0", parts.s ?? "0"].map(
    Number
  );
  const at = Date.UTC(y as number, (mo as number) - 1, d as number, h, mi, s);
  const back = new Date(at);
  const sameDay = back.getUTCFullYear() === y && back.getUTCMonth() === (mo as number) - 1 && back.getUTCDate() === d;
  return sameDay && (!clock || ((h as number) < 24 && (mi as number) < 60 && (s as number) < 60))
    ? at / 1000
    : undefined;
}

/**
 * An orderable key for a bound of the stated type, or undefined when the bound is not a valid
 * value of that type. A leap second has no key, so ordering involving one is left unjudged. Lexical
 * validity stays a documented gap: this only lets a pair of valid bounds be ordered.
 */
function temporalOrderKey(type: unknown, value: unknown): readonly [number, string] | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  if (type === "date") {
    const parts = DATE_VALUE.exec(value)?.groups;
    const at = parts ? calendarSeconds(parts, false) : undefined;
    return at === undefined ? undefined : [at, ""];
  }
  const parts = INSTANT_VALUE.exec(value)?.groups;
  const zone = parts?.z;
  const at = parts ? calendarSeconds(parts, true) : undefined;
  if (!(parts && zone) || at === undefined) {
    return undefined;
  }
  const offset =
    zone.length === 1
      ? 0
      : (zone.startsWith("-") ? -1 : 1) * (Number(zone.slice(1, 3)) * 3600 + Number(zone.slice(4, 6)) * 60);
  return [at - offset, (parts.frac ?? "").padEnd(32, "0")];
}

function sinceNotBeforeUntil(tc: Record<string, unknown>): boolean {
  const since = temporalOrderKey(tc.type, tc.since);
  const until = temporalOrderKey(tc.type, tc.until);
  if (!(since && until)) {
    return false;
  }
  return since[0] > until[0] || (since[0] === until[0] && since[1] >= until[1]);
}

/**
 * A `string[]` row.
 *
 * `uniqueNonEmpty` is opt-in because only two rows carry that rule: the
 * `instance_ids` and `fields` rows say "Unique non-empty" in the table text.
 * The `resources` row says only "string[] ... Authorized record IDs in canonical
 * key string encoding. Absent means all records." — it states no cardinality or
 * uniqueness constraint, so an empty or repeating `resources` is not a violation
 * this validator has authority to report.
 */
function stringListViolation(
  value: unknown,
  path: string,
  rule: string,
  uniqueNonEmpty: boolean
): GrantSchemaViolation | null {
  if (!Array.isArray(value)) {
    return { path, message: `${rule} Got ${JSON.stringify(value)}.` };
  }
  if (!value.every((member) => typeof member === "string")) {
    return { path, message: `${rule} Got a non-string member: ${JSON.stringify(value)}.` };
  }
  if (!uniqueNonEmpty) {
    return null;
  }
  if (value.length === 0) {
    return { path, message: `${rule} Got an empty array.` };
  }
  if (!value.every(isNonEmptyString)) {
    return { path, message: `${rule} Got an empty-string member: ${JSON.stringify(value)}.` };
  }
  if (new Set(value).size !== value.length) {
    return { path, message: `${rule} Got duplicate members: ${JSON.stringify(value)}.` };
  }
  return null;
}

/** Exactly the listed keys, no more — the `subject`/`client`/`source` rows. */
function exactObjectViolation(
  value: unknown,
  path: string,
  required: readonly string[],
  optional: readonly string[],
  rule: string
): GrantSchemaViolation[] {
  if (!isRecord(value)) {
    return [{ path, message: `${rule} Got ${JSON.stringify(value)}.` }];
  }
  const violations: GrantSchemaViolation[] = [];
  for (const key of required) {
    if (!isNonEmptyString(value[key])) {
      violations.push({
        path: `${path}.${key}`,
        message: `${rule} \`${key}\` is absent or not a non-empty string (got ${JSON.stringify(value[key])}).`,
      });
    }
  }
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      violations.push({
        path: `${path}.${key}`,
        message: `${rule} \`${key}\` is not one of its permitted keys (${[...allowed].join(", ")}).`,
      });
    }
  }
  return violations;
}

const TIME_CONSTRAINT_RULE =
  "StreamGrant `time_constraint`, when present, is frozen `{ field, type, since?, until? }`: `field` and `type` are required and at least one bound is present.";

const TIME_CONSTRAINT_KEYS = new Set(["field", "type", "since", "until"]);

function timeConstraintViolations(tc: unknown, at: string): GrantSchemaViolation[] {
  if (!isRecord(tc)) {
    return [{ path: at, message: `${TIME_CONSTRAINT_RULE} Got ${JSON.stringify(tc)}.` }];
  }
  const violations: GrantSchemaViolation[] = [];
  if (!isNonEmptyString(tc.field)) {
    violations.push({ path: `${at}.field`, message: `${TIME_CONSTRAINT_RULE} \`field\` is absent.` });
  }
  if (tc.type !== "date" && tc.type !== "date-time") {
    violations.push({ path: `${at}.type`, message: `${TIME_CONSTRAINT_RULE} Type must be date or date-time.` });
  }
  if (tc.since === undefined && tc.until === undefined) {
    violations.push({ path: at, message: `${TIME_CONSTRAINT_RULE} Neither \`since\` nor \`until\` is present.` });
  }
  for (const key of Object.keys(tc)) {
    if (!TIME_CONSTRAINT_KEYS.has(key)) {
      violations.push({
        path: `${at}.${key}`,
        message: `${TIME_CONSTRAINT_RULE} \`${key}\` is not one of its members (field, type, since, until).`,
      });
    }
  }
  if (sinceNotBeforeUntil(tc)) {
    violations.push({
      path: at,
      message: `${TIME_CONSTRAINT_RULE} \`since\` (inclusive) must be before \`until\` (exclusive); Core rejects a range whose since is not before its until.`,
    });
  }
  for (const bound of ["since", "until"] as const) {
    if (tc[bound] !== undefined && !isTemporalScalar(tc[bound])) {
      violations.push({
        path: `${at}.${bound}`,
        message: `${TIME_CONSTRAINT_RULE} \`${bound}\`, when present, is an ISO 8601 string. Got ${JSON.stringify(tc[bound])}.`,
      });
    }
  }
  return violations;
}

function streamNameViolations(name: unknown, at: string): GrantSchemaViolation[] {
  if (!isNonEmptyString(name)) {
    return [{ path: at, message: `StreamGrant \`name\` is required. Got ${JSON.stringify(name)}.` }];
  }
  if (name.includes("*")) {
    return [
      {
        path: at,
        message: `StreamGrant \`name\` is "always concrete; no wildcards in issued grants". Got ${JSON.stringify(name)}.`,
      },
    ];
  }
  return [];
}

function streamFieldsViolations(fields: unknown, at: string): GrantSchemaViolation[] {
  const shape = stringListViolation(
    fields,
    at,
    "StreamGrant `fields` is required: a unique non-empty resolved allowlist of top-level field names, authoritative for RS enforcement.",
    true
  );
  if (shape) {
    return [shape];
  }
  if ((fields as string[]).includes("*")) {
    return [
      {
        path: at,
        message: "StreamGrant `fields` must be resolved before issuance; a wildcard is not a resolved allowlist.",
      },
    ];
  }
  return [];
}

/**
 * `client_display` is "the requester identity metadata resolved by the AS, not
 * unverified inline input". The row names no field layout for it, so only its
 * container type is checkable: a scalar cannot be resolved identity metadata.
 * Its INTERNAL shape, and the "resolved by the AS rather than echoed from the
 * request" obligation, are unverifiable from the artifact alone and are reported
 * as gaps on `grantSchemaViolations` rather than guessed at.
 */
function clientDisplayViolations(client: unknown): GrantSchemaViolation[] {
  if (!isRecord(client) || client.client_display === undefined || isRecord(client.client_display)) {
    return [];
  }
  return [
    {
      path: "client.client_display",
      message: `Section 7's \`client_display\`, when retained, is requester identity metadata resolved by the AS. Got ${JSON.stringify(client.client_display)}, which is not an object.`,
    },
  ];
}

const RETENTION_RULE =
  "Section 7's `retention`, when present, is `{ max_duration, on_expiry }` with `max_duration` a positive day duration of the form PnD and `on_expiry` one of `delete` or `anonymize` (`archive` is not supported in v0.1).";

function retentionViolations(retention: unknown): GrantSchemaViolation[] {
  if (!isRecord(retention)) {
    return [{ path: "retention", message: `${RETENTION_RULE} Got ${JSON.stringify(retention)}.` }];
  }
  const violations: GrantSchemaViolation[] = [];
  if (typeof retention.max_duration !== "string" || !POSITIVE_DAYS.test(retention.max_duration)) {
    violations.push({
      path: "retention.max_duration",
      message: `${RETENTION_RULE} \`max_duration\` is absent or not a string. Got ${JSON.stringify(retention.max_duration)}.`,
    });
  }
  if (!ON_EXPIRY.has(retention.on_expiry as string)) {
    violations.push({
      path: "retention.on_expiry",
      message: `${RETENTION_RULE} Got ${JSON.stringify(retention.on_expiry)}.`,
    });
  }
  for (const key of Object.keys(retention)) {
    if (key !== "max_duration" && key !== "on_expiry") {
      violations.push({
        path: `retention.${key}`,
        message: `${RETENTION_RULE} \`${key}\` is not one of its members (max_duration, on_expiry).`,
      });
    }
  }
  return violations;
}

function streamViolations(stream: unknown, index: number): GrantSchemaViolation[] {
  const at = `streams[${index}]`;
  if (!isRecord(stream)) {
    return [
      {
        path: at,
        message: `Section 7 requires each \`streams\` member to be a StreamGrant object. Got ${JSON.stringify(stream)}.`,
      },
    ];
  }
  const violations: GrantSchemaViolation[] = [
    ...streamNameViolations(stream.name, `${at}.name`),
    ...streamFieldsViolations(stream.fields, `${at}.fields`),
  ];

  const { required_fields: requiredFields } = stream;
  const fields = Array.isArray(stream.fields) ? stream.fields : [];
  const validRequiredFields =
    Array.isArray(requiredFields) &&
    new Set(requiredFields).size === requiredFields.length &&
    requiredFields.every((field) => isNonEmptyString(field) && field !== "*" && fields.includes(field));
  if (!validRequiredFields) {
    violations.push({
      path: `${at}.required_fields`,
      message: "Every stream requires an explicit array of unique required fields contained in fields.",
    });
  }

  if (stream.sort_field !== undefined && !(isNonEmptyString(stream.sort_field) && fields.includes(stream.sort_field))) {
    violations.push({
      path: `${at}.sort_field`,
      message: "A frozen sort_field must be a name in the fields allowlist.",
    });
  }

  const instances = stringListViolation(
    stream.instance_ids,
    `${at}.instance_ids`,
    "StreamGrant `instance_ids` is required: unique non-empty opaque instance handles. Multiple handles authorize fan-in only when explicitly listed.",
    true
  );
  if (instances) {
    violations.push(instances);
  }

  if (stream.time_constraint !== undefined) {
    violations.push(...timeConstraintViolations(stream.time_constraint, `${at}.time_constraint`));
  }

  if (stream.resources !== undefined) {
    const resources = stringListViolation(
      stream.resources,
      `${at}.resources`,
      // The row states type only. Empty is NOT forbidden here: nothing normative
      // says an empty `resources` is invalid, and reading it as "no records" is a
      // coherent reading the spec leaves open. Canonical key string encoding is
      // unchecked — the encoding is defined elsewhere and is a semantic rule, not
      // a shape one.
      "StreamGrant `resources`, when present, is a `string[]` of authorized record IDs; absent means all records.",
      false
    );
    if (resources) {
      violations.push(resources);
    }
    if (Array.isArray(stream.instance_ids) && stream.instance_ids.length !== 1) {
      violations.push({
        path: `${at}.resources`,
        message: "Resources may appear only when the stream grants exactly one instance handle.",
      });
    }
  }

  return violations;
}

function purposeViolations(code: unknown, description: unknown): GrantSchemaViolation[] {
  const violations: GrantSchemaViolation[] = [];
  if (typeof code !== "string" || !ABSOLUTE_URI.test(code)) {
    violations.push({
      path: "purpose_code",
      message: `Section 7 requires \`purpose_code\` as a URI. Got ${JSON.stringify(code)}.`,
    });
  }
  if (
    (description !== undefined && typeof description !== "string") ||
    (typeof code === "string" && !PURPOSE_CODES.has(code) && (typeof description !== "string" || !description.trim()))
  ) {
    violations.push({
      path: "purpose_description",
      message: "A grant with a purpose outside Appendix A requires a non-empty purpose_description.",
    });
  }
  return violations;
}

function processingPermissionViolations(
  permissions: unknown,
  description: unknown,
  expiresAt: unknown
): GrantSchemaViolation[] {
  const violations: GrantSchemaViolation[] = [];
  if (permissions !== undefined) {
    if (
      !Array.isArray(permissions) ||
      permissions.length === 0 ||
      !permissions.every((permission) => typeof permission === "string" && ABSOLUTE_URI.test(permission)) ||
      new Set(permissions).size !== permissions.length
    ) {
      violations.push({
        path: "processing_permissions",
        message: "Processing permissions must be absent or a non-empty array of unique absolute URIs.",
      });
    } else if (permissions.includes(AI_TRAINING)) {
      if (temporalOrderKey("date-time", expiresAt) === undefined) {
        violations.push({ path: "expires_at", message: "The AI training permission requires a grant expiry." });
      }
      if (typeof description !== "string" || !description.trim()) {
        violations.push({
          path: "purpose_description",
          message: "The AI training permission requires a non-empty purpose_description.",
        });
      }
    }
  }
  return violations;
}

function grantorViolations(grantors: unknown): GrantSchemaViolation[] {
  const violations: GrantSchemaViolation[] = [];
  if (grantors !== undefined) {
    if (!Array.isArray(grantors) || grantors.length === 0) {
      violations.push({ path: "grantors", message: "Grantors, when present, must list approving representatives." });
    } else {
      const ids = new Set<string>();
      for (const [index, grantor] of grantors.entries()) {
        const path = `grantors[${index}]`;
        violations.push(
          ...exactObjectViolation(grantor, path, ["id", "capacity"], [], "Each grantor is exactly { id, capacity }.")
        );
        if (isRecord(grantor) && typeof grantor.id === "string" && typeof grantor.capacity === "string") {
          if (ids.has(grantor.id) || !ABSOLUTE_URI.test(grantor.capacity)) {
            violations.push({ path, message: "Each grantor must have a distinct id and an absolute URI capacity." });
          }
          ids.add(grantor.id);
        }
      }
    }
  }
  return violations;
}

/**
 * Shape violations of Section 7's grant field tables that `artifact` exhibits.
 *
 * An empty result means the artifact passes THESE checks — required rows
 * present, declared types, enum membership, exact-key objects, the two rows that
 * state uniqueness/non-emptiness, no wildcards, and `client_claims` excluded from
 * the grant. It does NOT mean the grant is Section 7 conforming.
 *
 * Known gaps, each because the constraint is semantic or the table states no
 * rule to enforce:
 * - ISO 8601 lexical form of `issued_at`, `expires_at`
 *   and the `time_constraint` bounds (see `isTemporalScalar`).
 * - Whether each field was DERIVED from the selection request, client
 *   registration, or AS policy, as AS-3's statement requires.
 * - Registry validation of permission and extension definitions.
 * - `resources` canonical key string encoding.
 * - The internal layout of `client_display`, and whether it was resolved by the
 *   AS rather than echoed from unverified inline input.
 * - `source_declaration.version` naming the snapshot actually consented to, and
 *   `source.id` being the accepted SourceDeclaration.
 * - Cross-field rules, e.g. `time_constraint.field` naming a declared
 *   `consent_time_field`.
 *
 * Callers must report these as unverified rather than implying full coverage;
 * AS-3's case comment and assertion do so.
 */
export function grantSchemaViolations(artifact: unknown): readonly GrantSchemaViolation[] {
  if (!isRecord(artifact)) {
    return [
      { path: "", message: `Section 7 requires the grant to be a JSON object. Got ${JSON.stringify(artifact)}.` },
    ];
  }
  const violations: GrantSchemaViolation[] = [];

  if (artifact.version !== REQUIRED_GRANT_VERSION) {
    violations.push({
      path: "version",
      message: `Section 7 requires \`version\` to be exactly "${REQUIRED_GRANT_VERSION}". Got ${JSON.stringify(artifact.version)}.`,
    });
  }
  if (!isNonEmptyString(artifact.grant_id)) {
    violations.push({
      path: "grant_id",
      message: `Section 7 requires \`grant_id\`. Got ${JSON.stringify(artifact.grant_id)}.`,
    });
  }
  if (!isTemporalScalar(artifact.issued_at)) {
    violations.push({
      path: "issued_at",
      message: `Section 7 requires \`issued_at\` as an ISO 8601 string. Got ${JSON.stringify(artifact.issued_at)}.`,
    });
  }

  violations.push(
    ...exactObjectViolation(
      artifact.subject,
      "subject",
      ["id"],
      [],
      "Section 7 requires `subject` to be exactly `{ id }`."
    )
  );
  violations.push(
    ...exactObjectViolation(
      artifact.client,
      "client",
      ["client_id"],
      ["client_display"],
      "Section 7 requires `client` to be exactly `{ client_id }` or `{ client_id, client_display }`."
    )
  );
  violations.push(...clientDisplayViolations(artifact.client));
  violations.push(
    ...exactObjectViolation(
      artifact.source,
      "source",
      ["kind", "id"],
      [],
      "Section 7 requires `source` to be exactly `{ kind, id }` retained from the accepted SourceDeclaration."
    )
  );
  violations.push(
    ...exactObjectViolation(
      artifact.source_declaration,
      "source_declaration",
      ["version"],
      [],
      "Section 7 requires `source_declaration` to be `{ version }` recording the opaque revision of the declaration snapshot used for consent and issuance."
    )
  );

  violations.push(...purposeViolations(artifact.purpose_code, artifact.purpose_description));
  violations.push(
    ...processingPermissionViolations(
      artifact.processing_permissions,
      artifact.purpose_description,
      artifact.expires_at
    )
  );
  violations.push(...grantorViolations(artifact.grantors));
  if (
    artifact.extensions !== undefined &&
    (!isRecord(artifact.extensions) || Object.keys(artifact.extensions).some((key) => !ABSOLUTE_URI.test(key)))
  ) {
    violations.push({
      path: "extensions",
      message: "Grant extensions must be an object keyed by absolute profile URIs.",
    });
  }
  if (!ACCESS_MODES.has(artifact.access_mode as string)) {
    violations.push({
      path: "access_mode",
      message: `Section 7 requires \`access_mode\` to be exactly "single_use" or "continuous". Got ${JSON.stringify(artifact.access_mode)}.`,
    });
  }

  if (!Array.isArray(artifact.streams) || artifact.streams.length === 0) {
    violations.push({
      path: "streams",
      message: `Section 7 requires \`streams\` as a non-empty StreamGrant array, always expanded, no wildcards. Got ${JSON.stringify(artifact.streams)}.`,
    });
  } else {
    artifact.streams.forEach((stream, index) => {
      violations.push(...streamViolations(stream, index));
    });
    const names = artifact.streams.map((s) => (isRecord(s) ? s.name : undefined));
    if (new Set(names).size !== names.length) {
      violations.push({
        path: "streams",
        message: "Section 7 requires each stream `name` to be unique within the grant.",
      });
    }
  }

  // Type only, as with `purpose_description`: the row is `string | no`.
  if (artifact.selection_preset !== undefined && typeof artifact.selection_preset !== "string") {
    violations.push({
      path: "selection_preset",
      message: `Section 7's optional \`selection_preset\` is a string when present. Got ${JSON.stringify(artifact.selection_preset)}.`,
    });
  }

  if (artifact.retention !== undefined) {
    violations.push(...retentionViolations(artifact.retention));
  }

  if (artifact.expires_at !== undefined && !isTemporalScalar(artifact.expires_at)) {
    violations.push({
      path: "expires_at",
      message: `Section 7's optional \`expires_at\` is an ISO 8601 string when present; absent means no expiry. Got ${JSON.stringify(artifact.expires_at)}.`,
    });
  }

  if (artifact.client_claims !== undefined) {
    violations.push({
      path: "client_claims",
      message: "Section 7 requires `client_claims` to remain outside the resolved grant and RS enforcement context.",
    });
  }

  return violations;
}
