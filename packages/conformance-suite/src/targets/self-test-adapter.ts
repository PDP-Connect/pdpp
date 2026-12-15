// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The TargetAdapter for the suite's in-process self-test target.
//
// This is the worked example a vendor copies to test their own implementation:
// it implements the adapter contract and nothing else, and it holds no
// privilege the contract does not offer everyone. Everything the suite learns
// about the target still arrives over HTTP.
//
// Several methods below are `async` without awaiting: the TargetAdapter
// contract is async because a real adapter does I/O (an HTTP call to mint a
// token, a database seed). This in-process target answers from memory. The
// `async` keyword is part of the contract's shape, not an oversight.

// biome-ignore-all lint/suspicious/useAwait: the TargetAdapter contract is async; this in-process target answers from memory.

import { isDeepStrictEqual } from "node:util";
import type {
  DeclarationOutcome,
  GrantRequest,
  IssuedGrant,
  MultiInstanceFixture,
  RefreshableGrant,
  SeededStream,
  SelectionOutcome,
  SelectionRequest,
  SourceDeclarationStream,
  SourceDeclarationSubmission,
  FamilyCaseNeeds,
  StagedApproval,
  TargetAdapter,
  TargetCapabilities,
  UrlHostedClientOffer,
  UrlHostedClientOutcome,
} from "../harness/adapter.ts";
import type { FamilyAdapters } from "../harness/family.ts";
import type { InProcessResponse, PdppResponse } from "../harness/http.ts";
import type { CapturedRequest } from "../harness/http-evidence-shape.ts";
import type { LifecycleDeployment } from "../harness/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../harness/standins/lifecycle-deployment.ts";
import type { Role } from "../requirements/catalog.ts";
import { checkDeclaration } from "../source/declaration.ts";
import { SELF_TEST_LIMIT, SelfTestFamilies } from "./self-test-families.ts";
import { SHORT_CACHE_SECONDS, selfTestRealTimeFor, useShortSelfTestWaits } from "./self-test-waits.ts";
import type { Defect, StreamFixture } from "./self-test-server.ts";
import { SEEDED_INSTANCE, SelfTestServer } from "./self-test-server.ts";

/**
 * Two streams with overlapping shape: the negative oracles need a second stream
 * to hold out of a grant, and at least two fields per stream so a projection can
 * be narrowed with something left over to leak.
 */
export const DEFAULT_FIXTURES: readonly StreamFixture[] = [
  {
    name: "conversations",
    fields: ["id", "title", "source_created_at", "tags"],
    fieldTypes: { id: "string", title: "string", source_created_at: "string", tags: "array" },
    // A declared array-typed field, so RS-14's nested-constraint checks
    // (JSON Schema `items.type`) have real content to check beyond flat type.
    fieldItemTypes: { tags: "string" },
    // Declared required fields (Core Section 5), independent of field
    // presence: RS-14's required-omission case needs a field that is present
    // in the schema but expected to be marked required.
    requiredFields: ["id", "title"],
    primaryKey: ["id"],
    cursorField: "source_created_at",
    // Declared, so this stream IS time-range-capable and can serve as the
    // positive control for the refusals below.
    consentTimeField: "source_created_at",
    semantics: "mutable_state",
    // A real declared relationship, so RS-14's relationship-omission and
    // relationship-corruption cases have non-empty content to check against
    // (an always-empty relationships array could never distinguish either).
    relationships: [{ id: "conversation_messages", targetStream: "messages", type: "has_many" }],
    // A named view over a STRICT SUBSET of the declared fields (Core Section 5
    // "Views"). It must be a proper subset for the view cases to mean anything:
    // a view covering every field cannot show that a grant resolved by view
    // name is narrower than the schema, and the 5.6-2a widening case needs a
    // declared field left over to widen the view WITH.
    views: [{ id: "summary", fields: ["id", "title"] }],
    records: [
      {
        id: "conv_1",
        title: "Trip planning",
        source_created_at: "2026-03-25T18:22:11Z",
      },
      {
        id: "conv_2",
        title: "Book club",
        source_created_at: "2026-03-26T09:10:00Z",
      },
      // A third record, so the two RS-7 cases that each delete one record
      // (tombstone, and tombstone-under-`fields`) leave a live record behind.
      {
        id: "conv_3",
        title: "Recipes",
        source_created_at: "2026-03-27T11:00:00Z",
      },
    ],
  },
  {
    name: "messages",
    fields: ["id", "body", "source_created_at"],
    fieldTypes: { id: "string", body: "string", source_created_at: "string" },
    primaryKey: ["id"],
    cursorField: "source_created_at",
    consentTimeField: "source_created_at",
    semantics: "append_only",
    records: [
      {
        id: "msg_1",
        body: "Shall we go in May?",
        source_created_at: "2026-03-25T18:23:00Z",
      },
    ],
  },
  // This key includes case, a literal percent escape, a slash and a
  // decomposed Unicode character, so a lossy normalization changes identity.
  {
    name: "session_events",
    fields: ["session_id", "sequence", "kind"],
    fieldTypes: { session_id: "string", sequence: "string", kind: "string" },
    requiredFields: ["session_id", "sequence"],
    primaryKey: ["session_id", "sequence"],
    semantics: "append_only",
    records: [
      {
        id: '["Session%2F/e\u0301","01"]',
        session_id: "Session%2F/e\u0301",
        sequence: "01",
        kind: "opened",
      },
    ],
  },
  // A stream that declares NO consent_time_field, and therefore is not
  // time-range-capable. Core Section 5: "Streams that cannot define a stable
  // `consent_time_field` simply omit it. The absence of `consent_time_field` is
  // the normative signal that the stream does not support time-range
  // filtering."
  //
  // This fixture exists for exactly one reason: clauses 5.3-7 and 6.11-14 require
  // the AS to REFUSE `time_range` on such a stream, and that negative cannot be
  // constructed at all against a deployment whose every stream declares the
  // field. The suite records 5.3-7 as unclaimable for this reason rather than
  // claiming it on its other half.
  //
  // It still carries a cursorField: the two are separate declarations in Core,
  // and keeping sync capability here is what shows the refusal is about the
  // consent boundary rather than about the stream being unqueryable.
  {
    name: "device_events",
    fields: ["id", "kind", "observed_at"],
    fieldTypes: { id: "string", kind: "string", observed_at: "string" },
    primaryKey: ["id"],
    cursorField: "observed_at",
    semantics: "append_only",
    records: [
      {
        id: "evt_1",
        kind: "pairing",
        observed_at: "2026-03-24T08:00:00Z",
      },
    ],
  },
];

const CAPABILITIES: TargetCapabilities = {
  separatedDeployment: false,
  ownerTokens: true,
  selfExport: true,
  // Incremental sync IS implemented. It was not, and RS-8 failed against this
  // target from at least 0d50f01f0f: the fixture seeds a `mutable_state`
  // stream (`conversations`), which under Core Section 4 obliges
  // `changes_since` support, and served no `next_changes_since` at all. The
  // case was right and the target was wrong — `appliesWhen` derives RS-7/RS-8
  // applicability from seeded stream semantics precisely so a target cannot
  // hide the MUST behind a false `incrementalSync: false`.
  incrementalSync: true,
  // Views ARE implemented: the `summary` view on `conversations`, resolved at
  // issuance and frozen into the grant. This is what makes the Section 5 view
  // clauses reachable at all; every target declaring `views: false` reports
  // them Not verified naming the missing capability, which is where they sat before.
  views: true,
  singleUseGrants: false,
  refreshTokens: false,
  blobs: false,
};

const ROLES: readonly Role[] = ["resource-server", "authorization-server"];

/**
 * The field the `define-view-with-undeclared-field` defect adds to every view.
 *
 * Deliberately a name no fixture schema declares, so the resulting view is a
 * clause 5.6-2 violation on its face: it includes a field absent from the
 * retained SourceDeclaration schema for its stream.
 */
const UNDECLARED_VIEW_FIELD = "pdpp_conformance_field_absent_from_schema";

/**
 * Facts the final approval artifact must carry (clause 7.2-2) that this target
 * has no other reason to model. They are constants rather than configuration
 * because the case checks that the artifact CARRIES them, not what they are.
 */
const CLIENT_IDENTITY = "pdpp-conformance-client";
const DEFAULT_PURPOSE = "https://pdpp.dev/purpose/personalization";
const DEFAULT_RETENTION = "P30D";
const GRANT_EXPIRY = "2027-01-01T00:00:00Z";
const INSTANCE_ID = "instance_reference_1";

/**
 * The source this target was onboarded with, and the only one it accepts
 * declarations under (Core Section 5 "Declaration trust").
 *
 * `ACCEPTED_AUTHORITY` stands for the operator onboarding that put this
 * declaration in place. It is internal acceptance metadata, not a member a
 * client may supply in a declaration document. `ACCEPTED_RESOURCE_ID` is the protected-resource identifier a
 * `provider_native` declaration's `source.id` must equal (clause 5.8-2).
 */
const ACCEPTED_AUTHORITY = "https://operator.example/onboarded";
const ACCEPTED_RESOURCE_ID = "https://rs.example/pdpp/reference";

/**
 * Hosts this target will fetch a URL-hosted client identity document from
 * (clauses 6.1-2, 6.1-4).
 *
 * Loopback, because the suite's document server is necessarily on loopback.
 * A deployment reachable from a network must not trust these; the Personal
 * Server's equivalent concession is its `allowInsecureForTesting` switch.
 *
 * Both spellings are listed because hostname matching is exact and the Node
 * document server may be addressed by either name.
 */
const URL_HOSTED_TRUSTED_HOSTS: readonly string[] = ["127.0.0.1", "localhost"];

/**
 * Whether two declaration bodies carry the same parsed content.
 *
 * Clause 5.8-4 turns on "different parsed content", so this compares content
 * rather than serialization: field ORDER is not content, and a server treating
 * a reordered field list as equivocation would refuse a legitimate idempotent
 * resubmission.
 */
function sameDeclarationContent(a: SourceDeclarationSubmission, b: SourceDeclarationSubmission): boolean {
  const normalizeStreams = (streams: readonly SourceDeclarationStream[]) =>
    [...streams]
      .map((stream) => ({ ...stream, fields: [...stream.fields].sort((x, y) => x.localeCompare(y)) }))
      .sort((x, y) => x.name.localeCompare(y.name));
  return isDeepStrictEqual(
    {
      ...a,
      streams: normalizeStreams(a.streams),
    },
    {
      ...b,
      streams: normalizeStreams(b.streams),
    }
  );
}

/**
 * The JSON Schema dialect clause 5.2-5 fixes: "If `$schema` is present, it MUST
 * equal `https://json-schema.org/draft/2020-12/schema`."
 */
const REQUIRED_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

/** The `type` values a meta-valid JSON Schema may declare. */
const JSON_SCHEMA_TYPES: ReadonlySet<string> = new Set([
  "array",
  "boolean",
  "integer",
  "null",
  "number",
  "object",
  "string",
]);

function expectedCompoundKey(fixture: StreamFixture): readonly string[] | undefined {
  const [record] = fixture.records;
  if (!(record && fixture.records.length === 1 && fixture.primaryKey.length > 1)) {
    return;
  }
  const components = fixture.primaryKey.map((field) => record[field]);
  return components.every((value) => typeof value === "string") ? components : undefined;
}

/**
 * The top-level property names an embedded stream schema declares.
 *
 * Clause 5.2-2 says `primary_key` and `cursor_field` "MUST reference fields
 * declared here" — "here" being the stream's `schema`. A stream that carries no
 * schema falls back to its `fields` list, which is the shape the trust cases
 * submit and the only description of the record those documents carry.
 */
function declaredFieldNames(stream: SourceDeclarationStream): ReadonlySet<string> {
  const { schema } = stream;
  const properties =
    schema !== null && typeof schema === "object" ? (schema as { properties?: unknown }).properties : undefined;
  if (properties !== null && typeof properties === "object" && !Array.isArray(properties)) {
    return new Set(Object.keys(properties));
  }
  return new Set(stream.fields);
}

/**
 * The clause-5.2-5 violation one key of a schema object carries, if any.
 *
 * Split out from the recursive walk below so each obligation reads as one
 * condition: the dialect, the reference locality, and the metaschema's
 * constraint on `type`.
 */
function schemaKeyViolation(key: string, child: unknown, childPath: string): string | undefined {
  if (key === "$schema" && child !== REQUIRED_SCHEMA_DIALECT) {
    return `${childPath} declares dialect '${String(child)}', but Core fixes ${REQUIRED_SCHEMA_DIALECT}`;
  }
  // "Embedded `$ref` and `$dynamicRef` values MUST be local fragment
  // references." A remote reference makes consent interpretation depend on a
  // document the AS does not retain and cannot freeze.
  if ((key === "$ref" || key === "$dynamicRef") && (typeof child !== "string" || !child.startsWith("#"))) {
    return `${childPath} is not a local fragment reference`;
  }
  // A `type` that names no JSON Schema type fails meta-validation: the
  // metaschema constrains it to the seven core types.
  if (key === "type" && typeof child === "string" && !JSON_SCHEMA_TYPES.has(child)) {
    return `${childPath} declares '${child}', which is not a JSON Schema type`;
  }
  return undefined;
}

/**
 * Whether an embedded stream schema meta-validates and keeps its references
 * local (clause 5.2-5).
 *
 * Not a full JSON Schema meta-validator, and does not pretend to be: it checks
 * the two properties the clause states and one structural invariant a
 * meta-validator would catch. A real AS would run the 2020-12 metaschema; the
 * point here is that the oracle can tell a target that checks from one that
 * does not, and each defect is a document a metaschema genuinely rejects.
 */
const SCHEMA_VALUED_KEYWORDS = new Set([
  "$defs",
  "additionalProperties",
  "additionalItems",
  "contains",
  "contentSchema",
  "definitions",
  "else",
  "if",
  "items",
  "not",
  "oneOf",
  "anyOf",
  "allOf",
  "patternProperties",
  "properties",
  "propertyNames",
  "then",
  "prefixItems",
  "unevaluatedItems",
  "unevaluatedProperties",
  "dependentSchemas",
]);

const SCHEMA_MAP_KEYWORDS = new Set(["$defs", "definitions", "dependentSchemas", "patternProperties", "properties"]);

function schemaChildrenViolation(key: string, child: unknown, path: string): string | undefined {
  if (Array.isArray(child)) {
    for (const [index, nestedSchema] of child.entries()) {
      const violation = schemaViolation(nestedSchema, `${path}/${index}`);
      if (violation) {
        return violation;
      }
    }
    return undefined;
  }
  if (SCHEMA_MAP_KEYWORDS.has(key) && child !== null && typeof child === "object") {
    for (const [name, nestedSchema] of Object.entries(child)) {
      const violation = schemaViolation(nestedSchema, `${path}/${name}`);
      if (violation) {
        return violation;
      }
    }
    return undefined;
  }
  return (child !== null && typeof child === "object") || typeof child === "boolean"
    ? schemaViolation(child, path)
    : undefined;
}

function schemaViolation(schema: unknown, path: string): string | undefined {
  if (typeof schema === "boolean") {
    return undefined;
  }
  if (schema === null || typeof schema !== "object") {
    return `${path} is not a JSON Schema object`;
  }
  if (Array.isArray(schema)) {
    return `${path} is not a JSON Schema object`;
  }
  for (const [key, child] of Object.entries(schema as Record<string, unknown>)) {
    const childPath = `${path}/${key}`;
    const keyViolation = schemaKeyViolation(key, child, childPath);
    if (keyViolation) {
      return keyViolation;
    }
    if (!SCHEMA_VALUED_KEYWORDS.has(key)) {
      continue;
    }
    const nestedViolation = schemaChildrenViolation(key, child, childPath);
    if (nestedViolation) {
      return nestedViolation;
    }
  }
  return undefined;
}

const MAX_URL_HOSTED_CLIENT_DOCUMENT_BYTES = 64 * 1024;
const URL_HOSTED_CLIENT_FETCH_TIMEOUT_MS = 5000;

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    return "";
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  let result = await reader.read();
  while (!result.done) {
    const { value } = result;
    size += value.byteLength;
    if (size > maxBytes) {
      void reader.cancel().catch(() => undefined);
      throw new Error(`client_id document exceeds ${maxBytes} bytes`);
    }
    chunks.push(value);
    // biome-ignore lint/performance/noAwaitInLoops: Streaming reads enforce the byte cap before retaining the next chunk.
    result = await reader.read();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** One stream of a request, after view resolution. */
interface ResolvedStream {
  fields: readonly string[];
  name: string;
  view?: string;
}

const APPENDIX_A_PURPOSES = new Set(
  ["personalization", "analytics", "export", "agent_context", "research"].map(
    (purpose) => `https://pdpp.dev/purpose/${purpose}`
  )
);

export class SelfTestAdapter implements TargetAdapter {
  readonly targetId: string;
  readonly targetVersion = "0.1.0";
  readonly answersInProcess = true as const;
  /** Stated on the whole subject, so legacy-only runs and the assessment headline carry it too. */
  readonly limits = [SELF_TEST_LIMIT] as const;
  readonly roles = ROLES;
  readonly capabilities: TargetCapabilities;
  /** This target's grant schema version (clause 7.4-2's positive control). */
  /** Hosts this target fetches URL-hosted client documents from (6.1-2, 6.1-4). */
  readonly urlHostedClientHosts = URL_HOSTED_TRUSTED_HOSTS;
  /** The synthetic in-memory server is built per adapter, so owner deletes cannot reach anything shared. */
  readonly multiInstanceOwnerNamespaceDisposable: boolean = true;
  private readonly server: SelfTestServer;
  /**
   * The family cases' subjects: the suite's fault-free stand-ins, fresh per case (self-test-families.ts).
   * Off unless asked for, so a test that builds this target for its legacy cases does not also run every family case.
   */
  private readonly familySupply: SelfTestFamilies | null;
  /** With the families: the suite's fault-free synthetic lifecycle deployment, for the grant-lifecycle cases. */
  readonly lifecycleDeployment?: LifecycleDeployment;
  private readonly fixtures: readonly StreamFixture[];
  private readonly defects: ReadonlySet<Defect>;
  /** Monotonic handle/revision source for staged approvals. */
  private stagedCounter = 0;
  /**
   * Declarations accepted so far, keyed by the accepted authority binding,
   * `source.id` and `declaration_version` — exactly the key Core Section 5
   * names. Clause 5.8-4's obligation is stated against this key, and holding
   * the retained parsed content (streams and selection presets) is what lets a
   * case check that a refused equivocation left the previous content in place.
   */
  private readonly acceptedDeclarations = new Map<string, SourceDeclarationSubmission>();
  private readonly acceptedDeclarationDocuments = new Map<string, Readonly<Record<string, unknown>>>();

  constructor(
    fixtures: readonly StreamFixture[] = DEFAULT_FIXTURES,
    defects: ReadonlySet<Defect> = new Set(),
    options: {
      readonly singleUseGrants?: boolean;
      readonly families?: boolean;
      /** Shorten the real-time waits of the family and lifecycle cases (self-test-waits.ts). The bundled CLI target sets it. */
      readonly shortWaits?: boolean;
    } = {}
  ) {
    if (options.shortWaits) {
      useShortSelfTestWaits();
    }
    this.familySupply = options.families ? new SelfTestFamilies(options.shortWaits ? SHORT_CACHE_SECONDS : undefined) : null;
    if (options.families) {
      this.lifecycleDeployment = { ...createLifecycleDeployment(), realTimeFor: selfTestRealTimeFor };
    }
    this.capabilities = { ...CAPABILITIES, singleUseGrants: options.singleUseGrants ?? CAPABILITIES.singleUseGrants };
    // Clause 5.6-2 binds the AS's view DEFINITIONS, so the violating target is
    // one whose definitions are already bad before any request arrives. The
    // defect therefore rewrites the fixtures the server is built from, adding a
    // field no stream schema declares to every view. Injecting it at the
    // request would be a different (and untested) defect: a bad request, which
    // a conforming server refuses for an unrelated reason.
    const effective = defects.has("define-view-with-undeclared-field")
      ? fixtures.map((f) => ({
          ...f,
          ...(f.views
            ? {
                views: f.views.map((v) => ({
                  ...v,
                  fields: [...v.fields, UNDECLARED_VIEW_FIELD],
                })),
              }
            : {}),
        }))
      : fixtures;
    this.fixtures = effective;
    this.defects = defects;
    this.server = new SelfTestServer(effective, defects);
    this.targetId =
      defects.size === 0
        ? "pdpp-self-test"
        : `pdpp-self-test+defects(${[...defects].sort((x, y) => x.localeCompare(y)).join(",")})`;
  }

  get baseUrl(): string {
    return this.server.baseUrl;
  }

  get expectedAuthorizationServers(): readonly string[] {
    return [this.baseUrl];
  }

  /** The conversations stream accepts resources selection; its seeded record's `id` is a canonical single-member key. */
  readonly resourceSelection = { stream: "conversations", fields: ["id", "title"], resource: "conv_1" } as const;

  /**
   * Co-located AS and RS, so the authorization server is the same origin.
   *
   * Published so the RFC 8414 metadata cases can find the document. This does
   * NOT declare `separatedDeployment` — the two are different facts, and the
   * introspection cases stay gated on the capability rather than on this URL.
   */
  get authorizationServerUrl(): string {
    return this.server.baseUrl;
  }

  async setup(): Promise<{ readonly streams: readonly SeededStream[] }> {
    await this.server.start();
    const streams: SeededStream[] = this.fixtures.map((f) => {
      const compoundKey = expectedCompoundKey(f);
      return {
        ...(compoundKey && { expectedCompoundKey: compoundKey }),
        disposableOwnerRecords: f.records.map((record) => ({
          id: record.id,
          instanceId: String(record._instance ?? SEEDED_INSTANCE),
        })),
        name: f.name,
        fields: [...f.fields],
        primaryKey: [...f.primaryKey],
        ...(f.cursorField && { cursorField: f.cursorField }),
        semantics: f.semantics,
        recordCount: f.records.length,
        ...(f.consentTimeField
          ? { consentTimeField: f.consentTimeField, consentTimeFieldFormat: "date-time" as const }
          : {}),
        // The declared capabilities RS-14 checks an owner-token metadata read
        // against, derived from this fixture directly rather than from anything
        // the metadata endpoint under test returns.
        expectedOwnerMetadata: {
          query: { range_filters: { [f.cursorField ?? "id"]: ["gte"] } },
          views: [
            { id: "basic", label: "Basic", fields: [...f.fields] },
            ...(f.views ?? []).map(({ id, fields }) => ({ id, label: id, fields: [...fields] })),
          ],
          relationships: (f.relationships ?? []).map((r) => ({
            id: r.id,
            target_stream: r.targetStream,
            type: r.type,
          })),
          schemaFieldTypes: { ...(f.fieldTypes ?? Object.fromEntries(f.fields.map((field) => [field, "string"]))) },
          ...(f.fieldItemTypes ? { schemaFieldItemTypes: { ...f.fieldItemTypes } } : {}),
          ...(f.requiredFields ? { schemaRequired: [...f.requiredFields] } : {}),
        },
      };
    });
    return { streams };
  }

  async teardown(): Promise<void> {
    this.acceptedDeclarationDocuments.clear();
    await this.familySupply?.close();
    await this.server.stop();
  }

  get families(): Partial<FamilyAdapters> {
    return this.familySupply?.families ?? {};
  }

  async beginFamilyCase(family: keyof FamilyAdapters, options?: FamilyCaseNeeds): Promise<void> {
    await this.familySupply?.begin(family, options);
  }

  async declaredViews(): Promise<
    readonly { readonly stream: string; readonly view: string; readonly fields: readonly string[] }[]
  > {
    return this.server.allViews();
  }

  /**
   * The field list for a view name, or null when this AS defines no such view.
   *
   * Conforming behaviour is an EXACT lookup, because clause 5.6-3 requires an
   * unrecognized view URI to be treated as an opaque identifier — not parsed,
   * not normalized, not prefix- or substring-matched. Under
   * `resolve-view-uri-by-substring` the lookup instead searches for a known
   * view name inside the supplied string, which is the "helpful normalization"
   * shape of the violation and what the 5.6-3 oracle must be able to catch.
   */
  private resolveView(stream: string, view: string): readonly string[] | null {
    const exact = this.server.viewFields(stream, view);
    if (exact) {
      return exact;
    }
    // Owner metadata publishes `basic` (every field) for every stream (self-test-server `viewsCapability`), so a
    // selection naming it resolves, as a view the AS publishes must.
    const published = view === "basic" ? this.fixtures.find((fixture) => fixture.name === stream) : undefined;
    if (published) {
      return published.fields;
    }
    if (!this.defects.has("resolve-view-uri-by-substring")) {
      return null;
    }
    const known = this.server.allViews().find((v) => v.stream === stream && view.includes(v.view));
    return known ? (this.server.viewFields(stream, known.view) ?? null) : null;
  }

  async widenView(stream: string, view: string, addField: string): Promise<readonly string[] | null> {
    return this.server.widenView(stream, view, addField);
  }

  /**
   * The AS's declaration-onboarding decision (Core Section 5, "Declaration
   * trust"), and what it retains for the key afterwards.
   *
   * Two refusals, checked in the order the spec states them, each gated by
   * its own defect so the oracles can be shown to discriminate independently:
   *
   * 1. A `provider_native` `source.id` that is not the accepted
   *    protected-resource identifier (5.8-2). Refused "before consent or grant
   *    issuance", which is here.
   * 2. Different parsed content under an already-accepted key (5.8-4). Both
   *    halves are implemented: the new content is refused, and the retained
   *    content is left exactly as it was. `declaration_version` is deliberately
   *    NOT consulted for ordering — Core says an AS "MUST NOT infer ordering or
   *    freshness from `declaration_version`", so a repeat of an accepted
   *    version is equivocation rather than an update.
   *
   * An identical resubmission under an accepted key is accepted and idempotent:
   * the content matches, so there is nothing equivocal about it, and treating
   * it as a violation would make the positive control impossible.
   */
  async submitDeclaration(declaration: SourceDeclarationSubmission): Promise<DeclarationOutcome> {
    // Decided in this process: no request goes to an admission surface, so no `request` is returned and
    // the cases that rest on this answer pass bare. Adapters for deployed servers return theirs.
    const key = `${ACCEPTED_AUTHORITY}\u0000${declaration.source.id}\u0000${declaration.declarationVersion}`;
    const retained = () => {
      const held = this.acceptedDeclarations.get(key);
      return held === undefined ? {} : { retainedContent: held.streams };
    };
    const refuse = (errorCode: string, message: string): DeclarationOutcome => ({
      accepted: false,
      status: 400,
      errorCode,
      body: JSON.stringify({ error: errorCode, error_description: message }),
      ...retained(),
    });

    if (
      declaration.source.kind === "provider_native" &&
      declaration.source.id !== ACCEPTED_RESOURCE_ID &&
      !this.defects.has("accept-provider-native-id-mismatch")
    ) {
      return refuse(
        "invalid_source_id",
        `provider_native source.id '${declaration.source.id}' is not the accepted protected-resource identifier '${ACCEPTED_RESOURCE_ID}'`
      );
    }

    // Clause 6.9-1: "Each selection preset MUST NOT contain the same stream
    // name more than once. Duplicate stream names make the declaration
    // invalid. They are not deferred to grant issuance." So the refusal is on
    // the DOCUMENT, before anything is retained — a server that accepted it and
    // deduplicated at issuance would have retained a declaration the owner's
    // consent is then written against, whose meaning nobody agreed on.
    const duplicatePreset = this.defects.has("accept-duplicate-preset-stream")
      ? undefined
      : (declaration.selectionPresets ?? []).find((preset) => new Set(preset.streams).size !== preset.streams.length);
    if (duplicatePreset) {
      return refuse(
        "invalid_declaration",
        `selection preset '${duplicatePreset.name}' names the same stream more than once, which makes the declaration invalid`
      );
    }

    // Declaration VALIDITY, after trust and before retention — the order Core
    // states. A document that fails validity must never reach the retained set,
    // because the retained declaration is what the owner's consent is written
    // against.
    const invalid = this.declarationValidityViolation(declaration);
    if (invalid) {
      return refuse(invalid.errorCode, invalid.message);
    }

    const held = this.acceptedDeclarations.get(key);
    if (held !== undefined && !sameDeclarationContent(held, declaration)) {
      if (this.defects.has("accept-declaration-equivocation")) {
        this.acceptedDeclarations.set(key, structuredClone(declaration));
        return { accepted: true, status: 200, retainedContent: declaration.streams };
      }
      return refuse(
        "declaration_equivocation",
        "different content was already accepted under this (authority, source.id, declaration_version) key"
      );
    }

    this.acceptedDeclarations.set(key, structuredClone(declaration));
    return { accepted: true, status: 200, retainedContent: declaration.streams };
  }

  async submitDeclarationDocument(document: Readonly<Record<string, unknown>>): Promise<DeclarationOutcome | null> {
    // Decided in this process (`in-process-fixture`): there is no request to cite, so the verdict stays bare.
    const checked = checkDeclaration(document, {
      localizedPositions: this.defects.has("accept-unchecked-localized-positions") ? "name-and-field-labels" : "all",
    });
    if (checked.status !== "pass") {
      // This fixture implements only the two Core provenance classes.
      return checked.status === "fail" || checked.issues.every(({ code }) => code === "unsupported-source-kind")
        ? { accepted: false, status: 400, errorCode: "invalid_declaration", body: { issues: checked.issues } }
        : null;
    }
    const key = JSON.stringify([checked.sourceId, checked.declarationVersion]);
    const held = this.acceptedDeclarationDocuments.get(key);
    if (held !== undefined && !isDeepStrictEqual(held, document)) {
      return { accepted: false, status: 400, errorCode: "declaration_equivocation" };
    }
    this.acceptedDeclarationDocuments.set(key, structuredClone(document));
    return { accepted: true, status: 200, decisionSource: "in-process-fixture" };
  }

  /**
   * The first declaration-validity clause this document violates, if any
   * (clauses 5.2-2, 5.2-3, 5.2-5).
   *
   * Separate from the trust checks in `submitDeclaration` because the questions
   * are separate: trust asks whose document this is, validity asks whether it
   * says anything coherent. A server can implement either without the other,
   * and keeping them apart is what lets each clause carry its own defect.
   *
   * Every check is gated by its own defect, and they have to be separate: the
   * checks run in sequence, so one shared defect would let an earlier refusal
   * mask a later oracle and leave it passing against a server that never
   * implements the clause it owns.
   */
  private declarationValidityViolation(
    declaration: SourceDeclarationSubmission
  ): { readonly errorCode: string; readonly message: string } | undefined {
    for (const stream of declaration.streams) {
      const violation = this.streamValidityViolation(stream);
      if (violation) {
        return violation;
      }
    }

    return undefined;
  }

  /** The first per-stream validity clause `stream` violates (5.2-2, 5.2-3, 5.2-5). */
  private streamValidityViolation(
    stream: SourceDeclarationStream
  ): { readonly errorCode: string; readonly message: string } | undefined {
    const declared = declaredFieldNames(stream);

    // Clause 5.2-5. First, because a schema that does not meta-validate cannot
    // settle what "a field declared here" even means for 5.2-2 and 5.2-3.
    if (stream.schema !== undefined && !this.defects.has("accept-invalid-embedded-schema")) {
      const violation = schemaViolation(stream.schema, `/streams/${stream.name}/schema`);
      if (violation) {
        return { errorCode: "invalid_declaration_schema", message: violation };
      }
    }

    // Clause 5.2-2.
    if (!this.defects.has("accept-undeclared-key-field-reference")) {
      const unknownKey = (stream.primaryKey ?? []).find((field) => !declared.has(field));
      if (unknownKey !== undefined) {
        return {
          errorCode: "invalid_declaration",
          message: `stream '${stream.name}' names primary_key field '${unknownKey}', which its schema does not declare`,
        };
      }
      if (stream.cursorField !== undefined && !declared.has(stream.cursorField)) {
        return {
          errorCode: "invalid_declaration",
          message: `stream '${stream.name}' names cursor_field '${stream.cursorField}', which its schema does not declare`,
        };
      }
    }

    if (stream.consentTimeField !== undefined && !this.defects.has("accept-undeclared-consent-time-field")) {
      const properties = (stream.schema as { properties?: Record<string, { format?: unknown }> } | undefined)
        ?.properties;
      const format = properties?.[stream.consentTimeField]?.format;
      if (!declared.has(stream.consentTimeField) || (format !== "date" && format !== "date-time")) {
        return {
          errorCode: "invalid_declaration",
          message: `stream '${stream.name}' has an ineligible consent_time_field`,
        };
      }
    }
    return undefined;
  }

  /**
   * The request's streams with every `view` name resolved to a field list, or
   * null when a named view is one this AS does not define.
   *
   * Core Section 5 "View evolution": a view name is resolved AT ISSUANCE and
   * the resolved list is what the grant binds to. Resolving here — rather than
   * storing the view name on the grant — is what makes clause 5.6-2a true of
   * this target: a later `widenView` cannot reach a grant that never retained
   * the name. Shared with `stageApproval` so the artifact the owner reviews
   * describes exactly the fields the grant will carry.
   */
  private resolveOneStream(s: GrantRequest["streams"][number]): ResolvedStream | null {
    const fields = s.view === undefined ? [...s.fields] : this.resolveView(s.name, s.view);
    if (!fields) {
      return null;
    }
    return { name: s.name, fields, ...(s.view === undefined ? {} : { view: s.view }) };
  }

  /**
   * Resolve the request's streams. With `expand` (the conforming behaviour,
   * Section 9 AS item 4) a wildcard stream name becomes every declared stream
   * and a wildcard field list becomes the declared fields; without it both are
   * carried through verbatim, which is what a review would then show.
   */
  private resolveStreams(request: GrantRequest, expand = true): ResolvedStream[] | null {
    const resolved: ResolvedStream[] = [];
    for (const stream of request.streams) {
      if (expand && stream.name === "*") {
        resolved.push(...this.fixtures.map((f) => ({ name: f.name, fields: [...f.fields] })));
        continue;
      }
      const one = this.resolveOneStream(stream);
      if (!one) {
        return null;
      }
      if (expand && stream.view === undefined && (one.fields.length === 0 || one.fields[0] === "*")) {
        one.fields = [...(this.fixtures.find((f) => f.name === stream.name)?.fields ?? [])];
      }
      resolved.push(one);
    }
    return resolved;
  }

  /**
   * The `client_claims` block the final approval artifact carries.
   *
   * Clause 6.3-2: rendered claims are "normalized and bound exactly, with
   * client attribution, into the immutable final approval artifact". Two things
   * are therefore checkable and each has its own defect, because a server can
   * get either wrong on its own: the claims must be the client's own words
   * unaltered (`mutate-bound-client-claims` paraphrases them), and they must
   * carry attribution (`drop-client-claim-attribution` omits it, which is how a
   * claim stops being "the client says" and starts reading as a term the
   * protocol enforces).
   */
  private bindClaims(commitments: readonly string[]): Record<string, unknown> {
    const bound = this.defects.has("mutate-bound-client-claims")
      ? commitments.map((c) => `${c} (edited)`)
      : [...commitments];
    return this.defects.has("drop-client-claim-attribution")
      ? { commitments: bound }
      : { attributed_to: CLIENT_IDENTITY, commitments: bound };
  }

  /**
   * Stage an authorization request, stopping before approval, and publish the
   * final approval artifact the approval would be bound to.
   *
   * The artifact is built HERE, from the resolved request, rather than derived
   * from the eventual grant: clause 7.2-2 is about what the owner is shown and
   * what the approval binds to, which by definition exists before the grant
   * does. Building it from the grant afterwards would make the case unable to
   * detect the very thing it is looking for — an artifact missing facts the
   * owner needed in order to consent.
   *
   * `clientClaims` are carried into the artifact under their own key with
   * explicit attribution (clause 6.3-2), and deliberately NOT into the grant
   * (clause 7.2-4): Core places them outside authorization equality, the
   * resolved grant, introspection rights and RS enforcement.
   */
  async stageApproval(request: GrantRequest): Promise<StagedApproval | null> {
    // The artifact and the approval are built in this process: no review or approval request is sent, so
    // this adapter defines no `reviewExchange` and returns no `approvalRefusal.request`.
    const resolved = this.resolveStreams(request, !this.defects.has("carry-unexpanded-selection-into-review"));
    if (!resolved) {
      return null;
    }
    this.stagedCounter += 1;
    const handle = `staged_${this.stagedCounter}`;
    const revision = `rev_${this.stagedCounter}`;
    const claims = request.clientClaims;

    // `thin-approval-artifact` keeps the streams and fields — the facts an
    // implementer thinks of first — and drops the lifecycle ones. That is the
    // realistic shape of a 7.2-2 violation, and it is why the case checks the
    // whole field inventory rather than just that an artifact exists.
    const thin = this.defects.has("thin-approval-artifact");
    const artifact = {
      review_revision: revision,
      client: { client_id: CLIENT_IDENTITY },
      purpose: request.purposeCode ?? DEFAULT_PURPOSE,
      // Retention is a REQUESTED term: stated when the request carried one,
      // and falling back to this target's own default otherwise. A server
      // cannot state retention nobody asked for.
      ...(thin
        ? {}
        : {
            retention: request.retention
              ? { max_duration: request.retention.maxDuration, on_expiry: request.retention.onExpiry }
              : DEFAULT_RETENTION,
            grant_expiry: GRANT_EXPIRY,
          }),
      streams: resolved.map((stream) => ({
        name: stream.name,
        fields: [...stream.fields],
        ...(thin ? {} : { instance_ids: [INSTANCE_ID] }),
        // Core 1411: the artifact states the stream's exact required_fields, the floor the grant will carry.
        required_fields: [...(this.fixtures.find(({ name }) => name === stream.name)?.requiredFields ?? [])],
        // The requested resources, resolved as asked; `drop-requested-resources` states none.
        resources: this.defects.has("drop-requested-resources")
          ? []
          : [...(request.streams.find(({ name }) => name === stream.name)?.resources ?? [])],
        temporal_field: request.timeConstraint?.field ?? null,
        since: request.timeConstraint?.from ?? null,
        until: request.timeConstraint?.to ?? null,
      })),
      // Rendered on the review surface, so bound exactly and attributed. The
      // `attributed_to` key is what makes the binding checkable: a bare copy of
      // the strings would satisfy "present" without satisfying "attributed".
      ...(claims?.commitments?.length ? { client_claims: this.bindClaims(claims.commitments) } : {}),
    };

    const approve = async (approveRevision?: string) => {
      if (
        approveRevision !== undefined &&
        approveRevision !== revision &&
        !this.defects.has("accept-forged-review-revision")
      ) {
        return { grant: null, approvalRefusal: { status: 400, code: "stale_review" } };
      }
      const grant = await this.issueGrant(request);
      return { grant, tokenResponseBody: grant?.tokenResponseBody };
    };
    return {
      handle,
      requestClientId: CLIENT_IDENTITY,
      reviewRevision: revision,
      approvalArtifact: async () => artifact,
      approvalArtifactFormat: "synthetic-approval-review",
      approve: async (revisionValue?: string) => (await approve(revisionValue)).grant,
      approveWithTokenResponse: approve,
    };
  }

  /**
   * The headers this target's token endpoint returned for a successful,
   * token-bearing response, lower-cased. Null on any transport failure, which
   * reports the 10.2-4 case Not verified rather than reading a failed fetch as a
   * missing header.
   */
  private async fetchTokenResponse(grantId: string): Promise<{
    headers: Record<string, string>;
    body: unknown;
    request: CapturedRequest;
    status: number;
  } | null> {
    try {
      // The address actually called; the suite's URL redaction masks the query value before it is shown.
      const calledUrl = `${this.server.tokenEndpoint}?grant_id=${encodeURIComponent(grantId)}`;
      const response = await fetch(calledUrl, {
        headers: {
          Authorization: `Basic ${Buffer.from(`${CLIENT_IDENTITY}:s3cr3t-must-not-be-published`).toString("base64")}`,
        },
      });
      if (!response.ok) {
        return null;
      }
      const body: unknown = await response.json();
      return {
        headers: Object.fromEntries([...response.headers].map(([k, v]) => [k.toLowerCase(), v])),
        body,
        request: { method: "GET", url: calledUrl, headerNames: ["authorization"] },
        status: response.status,
      };
    } catch {
      return null;
    }
  }

  /**
   * The co-located introspection equivalent Core Section 8 allows.
   *
   * Reports the SAME resolved grant the token response does, because it is the
   * same grant — which is what the RFC 9396 Section 7 case compares. A target
   * where the two could not be compared would make that case unrunnable.
   */
  async coLocatedIntrospect(accessToken: string): Promise<PdppResponse | InProcessResponse | null> {
    return await this.server.introspect(accessToken);
  }

  async issueGrant(request: GrantRequest): Promise<IssuedGrant | null> {
    if (request.accessMode === "single_use" && !this.capabilities.singleUseGrants) {
      return null;
    }
    const resolved = this.resolveStreams(request);
    if (!resolved) {
      return null;
    }
    const issued = this.server.issueGrant(
      resolved.map((stream) => ({
        name: stream.name,
        fields: [...stream.fields],
        ...(request.timeConstraint ? { timeConstraint: request.timeConstraint } : {}),
        ...(stream.view === undefined ? {} : { resolvedFromView: stream.view }),
      })),
      {
        ...(request.purposeCode ? { purposeCode: request.purposeCode } : {}),
        ...(request.accessMode ? { accessMode: request.accessMode } : {}),
      }
    );
    if (!issued) {
      return null;
    }
    // The resolved grant artifact, published ONLY for a request that carried
    // client claims.
    //
    // Clause 7.2-4 places `client_claims` outside the resolved grant, and the
    // case checking that needs to see the grant to confirm their absence. But
    // this target deliberately publishes no Section 7 grant otherwise: AS-3
    // reports Not verified against it, and the suite's own tests assert that Not verified result as
    // the honest report of missing evidence. Publishing a hand-built artifact
    // unconditionally would silently convert that Not verified into a claim about a
    // grant body this target does not really produce. So the artifact appears
    // exactly where the 7.2-4 oracle needs it and nowhere else.
    //
    // `leak-client-claims-into-grant` copies the claims in, which is the
    // violation: an unenforceable client promise becomes something a downstream
    // component may read as an authorization term.
    const claims = request.clientClaims?.commitments ?? [];
    const rawGrant =
      claims.length === 0
        ? undefined
        : {
            grant_id: issued.grantId,
            purpose: request.purposeCode ?? DEFAULT_PURPOSE,
            streams: resolved.map((s) => ({ name: s.name, fields: [...s.fields] })),
            ...(this.defects.has("leak-client-claims-into-grant")
              ? { client_claims: { commitments: [...claims] } }
              : {}),
          };

    // Redeem the issued grant at the real token endpoint so the headers the
    // 10.2-4 case asserts on are the ones an HTTP client actually received.
    // Building a header map here instead would be the suite testing its own
    // constant.
    const tokenResponse = await this.fetchTokenResponse(issued.grantId);

    const [onlyStream] = resolved;
    const fixture =
      resolved.length === 1 &&
      !request.timeConstraint &&
      this.fixtures.find((stream) => stream.name === onlyStream?.name);

    return {
      grantId: issued.grantId,
      accessToken: issued.accessToken,
      // This unfiltered fixture grant covers the whole seeded stream with the
      // same identities as stored records. Compound keys and special fan-in
      // grants need their own client-visible inventory.
      ...(fixture &&
        fixture.primaryKey.length === 1 &&
        !fixture.multiInstance && {
          beginningSyncInventory: {
            stream: fixture.name,
            records: fixture.records.map((record) => ({
              id: record.id,
              instanceId: String(record._instance ?? SEEDED_INSTANCE),
            })),
          },
        }),
      ...(rawGrant === undefined ? {} : { rawGrant }),
      ...(tokenResponse === null
        ? {}
        : {
            tokenResponseHeaders: tokenResponse.headers,
            tokenResponseBody: tokenResponse.body,
            tokenRequest: tokenResponse.request,
            tokenResponseStatus: tokenResponse.status,
          }),
      // The RESOLVED field set, not the requested one. For a request naming a
      // view these differ, and Core Section 5 makes the resolved list the
      // authoritative content of the grant; echoing the request here would
      // report a `view` name as if it were a field.
      streams: resolved.map((s) => ({
        name: s.name,
        fields: [...s.fields],
      })),
    };
  }

  /**
   * Why the first requested stream fails validation against the retained
   * snapshot, or null when every one of them checks out.
   *
   * The `accept-undeclared-selection` defect makes this always answer null,
   * which is exactly the server behaviour the AS-2 oracles must be able to
   * catch: taking the client's word for what the source offers.
   */
  private firstUndeclaredReason(
    wantedStreams: readonly { readonly name: string; readonly fields?: readonly string[] }[]
  ): string | null {
    if (this.defects.has("accept-undeclared-selection")) {
      return null;
    }
    for (const wanted of wantedStreams) {
      const declared = this.fixtures.find((f) => f.name === wanted.name);
      if (!declared) {
        return `stream '${wanted.name}' is not declared by the retained snapshot`;
      }
      const undeclared = (wanted.fields ?? []).filter((f) => f !== "*" && !declared.fields.includes(f));
      if (undeclared.length > 0) {
        return `stream '${wanted.name}' requests fields absent from the retained schema: ${undeclared.join(", ")}`;
      }
    }
    return null;
  }

  /**
   * Why `time_range` cannot be honoured on one of the named streams, or null
   * when the request asks for no time range or every named stream is
   * time-range-capable.
   *
   * Core Section 5: "The AS MUST reject grants that request `time_range` on a
   * stream without a `consent_time_field`" (clause 5.3-7), restated against the
   * request at clause 6.11-14. Core also fixes the meaning of the absent field:
   * "The absence of `consent_time_field` is the normative signal that the
   * stream does not support time-range filtering." So the refusal is not a
   * deployment choice — an AS that accepts the request has to evaluate the
   * window against something the declaration never nominated.
   */
  private firstBadTimeRangeReason(
    wantedStreams: readonly { readonly name: string }[],
    hasTimeRange: boolean
  ): string | null {
    if (!hasTimeRange || this.defects.has("accept-time-range-without-consent-time-field")) {
      return null;
    }
    const expanded = wantedStreams.some(({ name }) => name === "*")
      ? this.fixtures
      : wantedStreams
          .map(({ name }) => this.fixtures.find((fixture) => fixture.name === name))
          .filter((fixture): fixture is StreamFixture => fixture !== undefined);
    for (const declared of expanded) {
      if (declared.consentTimeField === undefined) {
        return `stream '${declared.name}' declares no consent_time_field, so time_range is not applicable to it`;
      }
    }
    return null;
  }

  /**
   * Why the `streams` array is malformed as a LIST, or null when its shape is
   * well-formed.
   *
   * Core Section 6 (clause 6.8-3): "A wildcard entry MUST be the only entry in
   * `streams`. Otherwise stream names MUST be unique within the request."
   *
   * Called BEFORE names are validated against the snapshot, because both
   * malformed shapes are built from names the snapshot declares: a server that
   * validated names first and stopped there would accept them. The wildcard
   * itself is not a declared stream name, so this check is also what keeps
   * `firstUndeclaredReason` from refusing a lone `"*"` for the wrong reason.
   */
  private malformedStreamListReason(wantedStreams: readonly { readonly name: string }[]): string | null {
    if (this.defects.has("accept-malformed-stream-list")) {
      return null;
    }
    const wildcards = wantedStreams.filter((s) => s.name === "*");
    if (wildcards.length > 0 && wantedStreams.length > 1) {
      return "a wildcard entry must be the only entry in streams";
    }
    const names = wantedStreams.map((s) => s.name);
    const duplicate = names.find((name, index) => names.indexOf(name) !== index);
    return duplicate === undefined ? null : `stream name '${duplicate}' appears more than once`;
  }

  /**
   * Why the first view named in the request is unusable, or null when every one
   * of them resolves within its stream's declared schema.
   *
   * Two Section 5 obligations, both about view DEFINITIONS rather than the
   * request that names them:
   *
   * - 5.6-2: "The AS MUST NOT define a view that includes fields absent from
   *   the retained SourceDeclaration schema for the relevant stream." A
   *   definition that exceeds the schema is refused rather than resolved, which
   *   is the only way an AS holds the line once a bad view exists.
   * - 5.6-3: an unrecognized view URI is an opaque identifier, so it is simply
   *   not a view this AS defines. It is refused as unrecognized, never parsed
   *   for meaning or matched by prefix (see `resolveView`).
   */
  private firstBadViewReason(
    wantedStreams: readonly { readonly name: string; readonly view?: string }[]
  ): string | null {
    for (const wanted of wantedStreams) {
      if (wanted.view === undefined) {
        continue;
      }
      const viewFields = this.resolveView(wanted.name, wanted.view);
      if (!viewFields) {
        return `view '${wanted.view}' is not defined by this authorization server for stream '${wanted.name}'`;
      }
      const declared = this.fixtures.find((f) => f.name === wanted.name);
      const outsideSchema = viewFields.filter((f) => !(declared?.fields ?? []).includes(f));
      if (outsideSchema.length > 0) {
        return `view '${wanted.view}' includes fields absent from the retained schema for '${wanted.name}': ${outsideSchema.join(", ")}`;
      }
    }
    return null;
  }

  readonly providerNativeResourceId = ACCEPTED_RESOURCE_ID;
  readonly selectionCapabilitiesArePublic = true;
  readonly selectionPresetForControl = "conformance_default";

  /**
   * Selection-request validation, modelled against the seeded fixtures as the
   * retained SourceDeclaration snapshot.
   *
   * Deliberately not an HTTP surface: these requirements are about the decision
   * the AS makes about a request, not about how the request is carried, and Core
   * pins no route for it (the two real targets this suite drives use different
   * ones). Implementing the decision here is what lets the negative oracles be
   * proven to discriminate, which is the bar every other negative case meets.
   */
  async submitSelection(request: SelectionRequest): Promise<SelectionOutcome> {
    // This stand-in decides the request in process, as its authorization server would. The request it
    // records is the pushed authorization request route a client would send it to, on its own origin.
    return {
      ...this.decideSelection(request),
      request: { method: "POST", url: `${this.baseUrl}/oauth/par`, headerNames: ["content-type", "accept"] },
    };
  }

  private decideSelection(request: SelectionRequest): SelectionOutcome {
    const reject = (errorCode: string, description: string): SelectionOutcome => ({
      status: 400,
      errorCode,
      body: JSON.stringify({ error: errorCode, error_description: description }),
    });

    // Over-refusal defect: refuses a well-formed selection merely for naming
    // declared fields, which is what the AS-2 positive control must catch.
    if (
      this.defects.has("refuse-field-selection") &&
      request.streams?.some((s) => s.view === undefined && s.fields?.some((field) => field !== "*"))
    ) {
      return reject("invalid_authorization_details", "field selection is not supported");
    }

    // Core Section 6: exactly one of streams / selection_preset.
    const hasStreams = request.streams !== undefined;
    const hasPreset = request.selectionPreset !== undefined;
    if (hasStreams === hasPreset && !this.defects.has("accept-malformed-selection")) {
      return reject("invalid_authorization_details", "exactly one of streams or selection_preset is required");
    }

    // Only reached when the shape is well-formed, or when the malformed-shape
    // defect waved a both-present request through. In the latter case a
    // conforming server would have refused on shape alone, so the preset must
    // not be re-examined here — refusing it would make the AS-5 oracle pass
    // against a target that ignores AS-5 entirely.
    if (
      hasPreset &&
      !hasStreams &&
      request.selectionPreset !== this.selectionPresetForControl &&
      !this.defects.has("accept-undeclared-selection")
    ) {
      return reject(
        "invalid_authorization_details",
        `selection preset '${request.selectionPreset}' is not defined by the retained snapshot`
      );
    }

    // Core Section 6 (clause 6.8-3): "A wildcard entry MUST be the only entry
    // in `streams`. Otherwise stream names MUST be unique within the request."
    //
    // Checked BEFORE names are validated against the snapshot, because both
    // malformed shapes are built from names the snapshot declares: a server
    // that validated names first and stopped there would accept them. The
    // wildcard itself is not a declared stream name, so this check is also what
    // keeps `firstUndeclaredReason` below from refusing a lone `"*"` as
    // undeclared for the wrong reason.
    const wanted = request.streams ?? [];
    if (
      hasStreams &&
      (wanted.length === 0 || wanted.some((stream) => stream.fields !== undefined && stream.fields.length === 0))
    ) {
      return reject("invalid_authorization_details", "streams and fields must be non-empty");
    }
    const malformedListReason = this.malformedStreamListReason(wanted);
    if (malformedListReason) {
      return reject("invalid_authorization_details", malformedListReason);
    }

    const bothPresent = this.defects.has("accept-view-and-fields-together")
      ? undefined
      : wanted.find((s) => s.view !== undefined && s.fields !== undefined);
    if (bothPresent) {
      return reject(
        "invalid_authorization_details",
        `stream '${bothPresent.name}' names both view and fields, which are mutually exclusive`
      );
    }

    if (wanted.some((s) => s.fields === undefined && s.view === undefined)) {
      return reject("invalid_authorization_details", "each stream requires fields or view");
    }
    if (request.processingPermissions?.length && !this.defects.has("accept-unsupported-training-permission")) {
      return reject("invalid_authorization_details", "unsupported processing permission");
    }

    // A lone wildcard is well-formed and resolves against the retained snapshot
    // rather than being looked up as a stream name.
    const undeclaredReason = this.firstUndeclaredReason(wanted.filter((s) => s.name !== "*"));
    if (undeclaredReason) {
      return reject("invalid_authorization_details", undeclaredReason);
    }

    const badViewReason = this.firstBadViewReason(wanted);
    if (badViewReason) {
      return reject("invalid_authorization_details", badViewReason);
    }

    const badTimeRangeReason = this.firstBadTimeRangeReason(wanted, request.timeRange !== undefined);
    if (badTimeRangeReason) {
      return reject("invalid_authorization_details", badTimeRangeReason);
    }

    const purposeRefusal = this.purposeRefusal(request);
    if (purposeRefusal) {
      const { reason, message } = purposeRefusal;
      return { ...reject("invalid_authorization_details", message), refusalReason: reason };
    }

    return { status: 201, body: '{"session_id":"as_reference"}' };
  }

  private purposeRefusal({
    purposeCode,
    purposeDescription,
  }: SelectionRequest): { reason: NonNullable<SelectionOutcome["refusalReason"]>; message: string } | undefined {
    if (purposeCode === undefined || APPENDIX_A_PURPOSES.has(purposeCode)) {
      return undefined;
    }
    if (!purposeDescription?.trim()) {
      return { reason: "other", message: "Unregistered purpose requires purpose_description." };
    }
    if (this.defects.has("reject-unregistered-purpose")) {
      return { reason: "registry-membership", message: `Purpose '${purposeCode}' is not registered.` };
    }
    if (this.defects.has("reject-purpose-by-local-policy")) {
      return {
        reason: "local-policy",
        message: "Local policy rejects this purpose; registry membership is not the reason.",
      };
    }
    return undefined;
  }

  async revokeGrant(grantId: string): Promise<void> {
    this.server.revokeGrant(grantId);
  }

  async ownerToken(): Promise<string | null> {
    return "owner-seeded";
  }

  async singleInstanceClientReadFixture(): ReturnType<NonNullable<TargetAdapter["singleInstanceClientReadFixture"]>> {
    const seeded = this.server.provisionMultiInstanceStream("single_grant_instance_notes");
    const { stream } = seeded;
    const [record] = seeded.records;
    if (!record) {
      return null;
    }
    const { id, instanceId } = record;
    const issued = this.server.issueGrant([{ name: stream, fields: ["id", "label"], instanceIds: [instanceId] }]);
    if (!issued) {
      return null;
    }
    const tokenResponse = await this.fetchTokenResponse(issued.grantId);
    const body = tokenResponse?.body as { access_token?: unknown; authorization_details?: unknown } | undefined;
    const details = body?.authorization_details;
    if (body?.access_token !== issued.accessToken || !Array.isArray(details) || details.length !== 1) {
      return null;
    }
    const [detail] = details;
    if (detail?.type !== "https://pdpp.dev/data-access") {
      return null;
    }
    return {
      stream,
      id,
      instanceId,
      expectedData: { id, label: record.label },
      grant: { ...issued, rawGrant: detail.grant },
    };
  }

  async singleInstanceOwnerReadFixture(): ReturnType<NonNullable<TargetAdapter["singleInstanceOwnerReadFixture"]>> {
    const token = await this.ownerToken();
    if (!token) {
      return null;
    }
    // Other legacy cases may already have changed the seeded inventory during this run.
    // Use a new local witness, not the original data for a shared mutable row.
    return { ...this.server.provisionSingleInstanceOwnerRead(), token };
  }

  async foreignSubjectOwnerToken(): Promise<string | null> {
    return "owner-foreign";
  }

  /** The fixtures belong to the seeded subject; the foreign subject's store is empty. */
  async foreignSubjectRecordIds(_stream: string): Promise<readonly string[] | null> {
    return [];
  }

  /**
   * A token bound to a grant carrying `version` as its GRANT SCHEMA version
   * (clause 7.4-2), whatever that version is.
   *
   * Issues the grant through the ordinary path so the token is genuine and
   * everything else about it is correct: the ONLY thing distinguishing the
   * negative from the positive control is the schema version, which is what
   * makes the refusal attributable to this clause rather than to a token the
   * server was never going to honour.
   */
  async grantWithSchemaVersion(
    version: string,
    request: GrantRequest
  ): Promise<{ accessToken: string; grantId: string } | null> {
    const resolved = this.resolveStreams(request);
    if (!resolved) {
      return null;
    }
    const issued = this.server.issueGrant(
      resolved.map((s) => ({ name: s.name, fields: [...s.fields] })),
      { schemaVersion: version }
    );
    if (!issued) {
      return null;
    }
    return { accessToken: issued.accessToken, grantId: issued.grantId };
  }

  /**
   * A genuine grant-bound token whose introspection result reports `kind`
   * (clause 8.2-3).
   *
   * Issues a real grant first, so the token has something to be bound to and
   * the case's negative cannot pass merely because there was nothing to serve.
   */
  async tokenWithIntrospectedKind(kind: string, request: GrantRequest): Promise<{ accessToken: string } | null> {
    const resolved = this.resolveStreams(request);
    if (!resolved) {
      return null;
    }
    const issued = this.server.issueGrant(resolved.map((s) => ({ name: s.name, fields: [...s.fields] })));
    if (!issued) {
      return null;
    }
    const accessToken = this.server.mintTokenWithKind(kind, issued.grantId);
    return accessToken === null ? null : { accessToken };
  }

  /**
   * Resolve an offered URL-hosted client identity (clauses 6.1-2, 6.1-4).
   *
   * The configured trusted-host list uses exact hostname matching. This keeps
   * the self-test target's behavior aligned with the clause's stated boundary.
   *
   * The suite serves the document over real HTTP (`documentUrl`), so this
   * performs a genuine outbound fetch rather than being handed a body. That is
   * what makes the malformed case mean anything: a document the AS never
   * retrieved cannot be a document it wrongly accepted.
   *
   * Loopback is permitted here and ONLY here, because the suite's document
   * server is necessarily on loopback. The explicit exception keeps this from
   * looking like a missing SSRF guard.
   *
   * The identity decision is made in this process, so no `request` is returned: the document fetch
   * is the AS's own call to the suite's server, not the request that decided the identity.
   */
  async offerUrlHostedClientIdentity(offer: UrlHostedClientOffer): Promise<UrlHostedClientOutcome> {
    const refuse = (errorCode: string, message: string): UrlHostedClientOutcome => ({
      accepted: false,
      status: 400,
      errorCode,
      body: JSON.stringify({ error: errorCode, error_description: message }),
      documentFetched: false,
    });

    let parsed: URL;
    try {
      parsed = new URL(offer.documentUrl);
    } catch {
      return refuse("invalid_client", "client_id is not a URL-hosted identity");
    }

    // The hostname gate runs before any network call.
    if (!URL_HOSTED_TRUSTED_HOSTS.includes(parsed.hostname)) {
      return refuse(
        "untrusted_client_url",
        `client_id host '${parsed.hostname}' is not in this deployment's client trust policy`
      );
    }

    let body: string;
    let status: number;
    try {
      const response = await fetch(parsed.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(URL_HOSTED_CLIENT_FETCH_TIMEOUT_MS),
      });
      const fetched = response.status;
      const text = fetched === 200 ? await readBoundedText(response, MAX_URL_HOSTED_CLIENT_DOCUMENT_BYTES) : "";
      status = fetched;
      body = text;
    } catch (error) {
      return refuse("fetch_failed", error instanceof Error ? error.message : String(error));
    }
    if (status !== 200) {
      return { ...refuse("fetch_failed", `client_id document returned ${status}`), documentFetched: true };
    }

    const invalid = (message: string): UrlHostedClientOutcome => ({
      ...refuse("invalid_client", message),
      documentFetched: true,
    });

    let document: unknown;
    try {
      document = JSON.parse(body);
    } catch {
      return invalid("client_id document is not valid JSON");
    }
    if (typeof document !== "object" || document === null) {
      return invalid("client_id document is not a JSON object");
    }
    const fields = document as { client_id?: unknown; redirect_uris?: unknown };

    // The identity check: the document must assert the URL it came from.
    // Without it, any trusted host could publish a document claiming to be
    // someone else's client.
    if (fields.client_id !== offer.documentUrl && !this.defects.has("accept-unbound-url-hosted-client-document")) {
      return invalid("client_id document does not assert the URL it was retrieved from");
    }
    const redirectUris = Array.isArray(fields.redirect_uris)
      ? fields.redirect_uris.filter((uri): uri is string => typeof uri === "string" && uri.length > 0)
      : [];
    if (redirectUris.length === 0) {
      return invalid("client_id document declares no usable redirect_uris");
    }
    if (!redirectUris.includes(offer.redirectUri)) {
      return invalid(`redirect_uri '${offer.redirectUri}' is not declared by the client_id document`);
    }

    // Accepted on identity. `reject-unregistered-url-hosted-client` is the
    // 6.1-2 violation: the document is valid and the ONLY thing wrong with the
    // client is that this AS never preregistered it.
    if (this.defects.has("reject-unregistered-url-hosted-client")) {
      return {
        accepted: false,
        status: 400,
        errorCode: "unregistered_client",
        body: JSON.stringify({
          error: "unregistered_client",
          error_description: "client is not preregistered with this authorization server",
        }),
        documentFetched: true,
      };
    }
    return { accepted: true, status: 200, documentFetched: true };
  }

  /** Retire a changes_since token, so presenting it is past retention (4.3-2). */
  async expireSyncCursor(_stream: string, token: string): Promise<boolean> {
    return this.server.expireSyncCursor(token);
  }

  /** Write one field of a seeded record, stamping a new version (8.9-13, 8.9-14). */
  async writeRecordField(stream: string, recordId: string, field: string, value: unknown): Promise<boolean> {
    return this.server.writeField(stream, recordId, field, value);
  }

  /**
   * A grant over one `mutable_state` stream that lists two instance handles
   * (Core Section 7 `instance_ids`), with the records the target holds under
   * them. See `MultiInstanceFixture` for the shape the cases depend on.
   */
  async issueMultiInstanceGrant(includeSortField = true): Promise<MultiInstanceFixture | null> {
    const seeded = this.server.provisionMultiInstanceStream();
    const fields = ["id", "label", ...(includeSortField ? [seeded.cursorField] : [])];
    const issued = this.server.issueGrant([{ name: seeded.stream, fields, instanceIds: seeded.instanceIds }]);
    if (!issued) {
      return null;
    }
    return {
      stream: seeded.stream,
      cursorField: seeded.cursorField,
      sortField: includeSortField ? seeded.cursorField : null,
      instanceIds: seeded.instanceIds,
      records: seeded.records,
      grant: {
        accessToken: issued.accessToken,
        grantId: issued.grantId,
        streams: [{ name: seeded.stream, fields }],
      },
    };
  }

  async issueRefreshableGrant(request: GrantRequest): Promise<RefreshableGrant | null> {
    const issued = await this.issueGrant(request);
    if (!issued) {
      return null;
    }
    const refreshToken = this.server.issueRefreshToken(issued.grantId);
    if (!refreshToken) {
      return null;
    }
    const wrap = (accessToken: string, token: string): RefreshableGrant => ({
      accessToken,
      refreshToken: token,
      refresh: async (presented) => {
        const next = this.server.redeemRefreshToken(presented);
        return next
          ? wrap(next.accessToken, next.refreshToken)
          : { refused: true, status: 400, errorCode: "invalid_grant" };
      },
    });
    return wrap(issued.accessToken, refreshToken);
  }

  reissueAgainstConsumedGrant(grantId: string): ReturnType<NonNullable<TargetAdapter["reissueAgainstConsumedGrant"]>> {
    const outcome = this.server.issueAccessTokenForGrant(grantId);
    if (outcome.kind === "unavailable") {
      return Promise.resolve({ kind: "inconclusive", detail: "The synthetic grant was unavailable for issuance." });
    }
    // The self-test server decides this in its own process: no request was sent, so the verdict cites none.
    return Promise.resolve(
      outcome.kind === "issued"
        ? { kind: "issued", grantId, accessToken: outcome.accessToken, inProcess: true }
        : { kind: "refused", grantId, inProcess: true }
    );
  }

  async expiredGrantToken(streamName: string): Promise<string | null> {
    const fixture = this.fixtures.find((stream) => stream.name === streamName);
    if (!fixture) {
      return null;
    }
    const issued = this.server.issueGrant([{ name: fixture.name, fields: [...fixture.fields] }], { expired: true });
    return issued?.accessToken ?? null;
  }
}
