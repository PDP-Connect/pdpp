// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// biome-ignore-all lint/performance/noAwaitInLoops: Arrangement steps against the product are ordered and must run one at a time.
// biome-ignore-all lint/style/useDestructuring: Indexed lookups read clearer than destructuring here.
// biome-ignore-all lint/suspicious/noEvolvingTypes: The line list is built from heterogeneous arrangement records.
//
// The case families for data-connect's authorization server and resource server.
//
// Built from the routes the product already serves and the owner steps it offers over HTTP:
// client registration, PAR, owner review and approval, the token and introspection endpoints,
// owner revoke, owner ingest and blob upload, and manifest registration. Nothing here imports the
// product. A control the product cannot supply is left out of the family, so the case that needs
// it reads Not verified and names it. See docs/targets/data-connect.md.

import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientFixtureSource, ClientFixtureStream } from "../harness/client-selection.ts";
import { DATA_ACCESS } from "../harness/client-selection.ts";
import type {
  AuthorizationFamily,
  AuthorizationOwnerChoice,
  AuthorizationReview,
  AuthorizationReviewTerms,
} from "../harness/families/authorization.ts";
import { AUTHORIZATION_MEMORY_LIMIT } from "../harness/families/authorization.ts";
import type {
  ResourceGrant,
  ResourceStreamSelection,
  ResourcesFamily,
  ResourceTimeRevision,
  ResourceWrite,
} from "../harness/families/resources.ts";
import type { TokenLifecycleFamily, TokenOwnerChoice } from "../harness/families/tokens.ts";
import type { FamilyAdapters } from "../harness/family.ts";
import type { PdppResponse } from "../harness/http.ts";
import { request as observeRequest } from "../harness/http.ts";
import type { FixtureRecordWrite } from "../harness/record-operator-fixture.ts";
import { revisedResourceSource } from "../harness/resource-declaration-fixture.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { DisclosureStatement } from "../harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE, DECLARATION_SELECTION_FIXTURE as SEEDS } from "../harness/selection-fixture.ts";
import { resourceData } from "../harness/standins/resources-data.ts";
import type { AliasRelay } from "./data-connect-relay.ts";
import { startAliasRelay } from "./data-connect-relay.ts";

export interface DataConnectFamilyConfig {
  readonly asUrl: string;
  readonly dcrInitialAccessToken: string;
  readonly fetch?: typeof fetch;
  readonly introspectionCredentials?: { readonly clientId: string; readonly clientSecret: string };
  readonly rsUrl: string;
  /** The seeded source the token cases read (the github connector's `repositories`). */
  readonly source: { readonly id: string };
  readonly subjectId: string;
}

const CALLBACK = "http://127.0.0.1/conformance-callback";
/** The one prose line on Data Connect's rendered final review, and how prose is found there. */
const FINAL_REVIEW_INTRO = "These are the exact facts your server saved when you completed review.";
const PROSE_ELEMENT = /<(?<tag>p|li|blockquote)\b[^>]*>(?<body>[\s\S]*?)<\/\k<tag>>/giu;
const MARKUP = /<[^>]+>/gu;
const SPACES = /\s+/gu;
const PURPOSE = "https://pdpp.dev/purpose/analytics";
/** The subject the product assigns to an owner action taken without a session. */
const OPEN_OWNER = "owner_local";
/** The fixture the resource cases read: the suite's own cast, seeded into the product under a fresh source per case. */
const RESOURCES = resourceData();
const { first: FIRST_INSTANCE, second: SECOND_INSTANCE } = RESOURCES.cast.instances;
const INSTANCE_ALIASES = [FIRST_INSTANCE, SECOND_INSTANCE] as const;
const REGISTRY = "https://registry.pdpp.dev/connectors/";
const BLOB_TEXT = "PDPP resource blob\n";

/**
 * The hooks Data Connect lacks, keyed by the target or family member a case needs, each naming the product
 * feature or deployment control that is missing. See unavailableHook and unavailableMember.
 */
const RECORDER =
  "Data Connect can send its resource server's introspection calls to a recording endpoint (its rsIntrospectionEndpoint server option), but this target runs no recorder there yet, and Data Connect's resource server has no controllable clock";
export const DATA_CONNECT_UNAVAILABLE = {
  lifecycleDeployment:
    "An isolated lifecycle deployment: Data Connect has no controllable clock, no backup, restore or crash hook, no grant lifecycle endpoint, and no owner ending that records a disposition or erasure instruction.",
  selectionFixture:
    "A disposable OAuth/RAR selection fixture: Data Connect serves PAR, owner review and approval, but its consent review takes no owner stream or field choices on a single request and it refuses the Core minimum and necessity request members, so this target supplies no selection fixture.",
  separatedIntrospectionFixture: `Ordinary AS/RS captures from a separated introspection fixture: ${RECORDER}.`,
} as const;
const UNAVAILABLE_TOKENS = {
  confidentialClient:
    "A registered confidential client with token-endpoint authentication. Data Connect's dynamic client registration refuses client_secret_basic, client_secret_post and private_key_jwt, so it registers only public clients.",
  openOwnerLifecycle:
    "An owner-ending and erasure-history fixture: Data Connect advertises no grant lifecycle endpoint, its owner revoke (POST /grants/{id}/revoke) takes no disposition, it records no erasure instruction, and it has no controllable clock.",
} as const;
const UNAVAILABLE_RESOURCE_CAPTURE = {
  introspection: `The resource server's RS-to-AS introspection capture: ${RECORDER}.`,
  openSeparatedResources: `A separated resource fixture with correlated AS lookups and protected HTTP captures: ${RECORDER}.`,
} as const;
const UNAVAILABLE_AUTHORIZATION = {
  representativeSessions:
    "Authorized and unauthorized representative sessions. Data Connect has no representative approval.",
  setClientIdentityNames:
    "Isolated requester metadata and trust control. Data Connect verifies a client only from the metadata document served at the client's own https client_id, which this sandboxed run cannot host, and its server reads no operator-registered names or trust.",
} as const;

export const DATA_CONNECT_LIMITS = [
  "The product is assessed over its HTTP routes, with owner steps taken through its open-owner mode (no owner password).",
  "Resource reads go through a local relay that maps the cast's instance handles to the handles the product assigned, and the product's origin to the relay's. Evidence shows the aliased handles.",
  "Owner reads through the relay carry the product's owner scope parameter (connector_id), which the cases do not know.",
  "Each resource case runs on a fresh source with two connections, so no case sees another's writes.",
  "The product has no controllable clock and no crash or restart hook; cases that need them read Not verified.",
] as const;

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;
const rows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** A manifest stream for one fixture stream. Field types follow what the fixture records carry. */
function manifestStream(stream: ClientFixtureStream, types: Readonly<Record<string, Json>> = {}): Json {
  const consent = stream.consentTime;
  const formats = new Map<string, string>(
    [
      ...(consent ? ([[consent.field, consent.type]] as const) : []),
      ...(stream.cursorField && stream.cursorField !== consent?.field
        ? ([[stream.cursorField, "date-time"]] as const)
        : []),
    ].map(([field, format]) => [field, format])
  );
  const properties = Object.fromEntries(
    stream.fields.map((field) => {
      const format = formats.get(field);
      return [field, types[field] ?? (format ? { type: ["string", "null"], format } : { type: ["string", "null"] })];
    })
  );
  const views = Object.entries(stream.views ?? {}).map(([id, fields]) => ({ id, label: id, fields: [...fields] }));
  return {
    name: stream.name,
    description: stream.name,
    semantics: "mutable_state",
    schema: { type: "object", properties, required: [...stream.requiredFields] },
    primary_key: [...(stream.primaryKey ?? ["id"])],
    ...(stream.cursorField ? { cursor_field: stream.cursorField } : {}),
    ...(consent ? { consent_time_field: consent.field } : {}),
    selection: { fields: true, resources: true },
    ...(views.length > 0 ? { views } : {}),
    coverage_strategy: "full_inventory",
    freshness_strategy: "manual_as_of",
    incremental: true,
  };
}

/** A connector manifest whose owner can open several connections (static-secret setup). */
function manifestFor(source: ClientFixtureSource, key: string, streams: readonly Json[]): Json {
  const uri = source.id;
  return {
    protocol_version: "0.1.0",
    connector_id: key,
    connector_key: key,
    manifest_uri: uri,
    version: source.version,
    display_name: key,
    runtime_requirements: { bindings: { network: { required: true } } },
    capabilities: { human_interaction: ["credentials"] },
    setup: {
      credential_capture: {
        kind: "api_key",
        label: "API key",
        fields: [
          { name: "api_key", label: "API key", type: "password", env: ["CONFORMANCE_FIXTURE_KEY"], secret: true },
        ],
      },
    },
    streams,
    source: { id: uri },
    ...(source.presets
      ? {
          profiles: Object.entries(source.presets).map(([id, members]) => ({
            id,
            label: id,
            streams: members.map((member) => ({ name: member.name, view: member.view })),
          })),
        }
      : {}),
  };
}

/** The selection-fixture source the authorization cases request, as the suite defines it. */
function selectionSource(): ClientFixtureSource {
  const stream = (
    name: string,
    fields: readonly string[],
    extra: Partial<ClientFixtureStream> = {}
  ): ClientFixtureStream => ({ name, fields, requiredFields: [FIXTURE.floor], instanceIds: [], ...extra });
  return {
    id: FIXTURE.source,
    kind: "connector",
    version: FIXTURE.revision,
    streams: [
      stream(FIXTURE.stream, [FIXTURE.floor, FIXTURE.minimum, FIXTURE.removable, FIXTURE.outside, FIXTURE.timeField], {
        consentTime: { field: FIXTURE.timeField, type: "date" },
        cursorField: FIXTURE.timeField,
        views: { summary: [FIXTURE.minimum] },
      }),
      stream(FIXTURE.optional, [FIXTURE.floor, FIXTURE.minimum]),
      stream(FIXTURE.dateTime, [FIXTURE.floor, FIXTURE.instantField], {
        consentTime: { field: FIXTURE.instantField, type: "date-time" },
        cursorField: FIXTURE.instantField,
      }),
      ...[SEEDS.dates, SEEDS.instants].map(({ stream: name, cursor, consent, format }) =>
        stream(name, [FIXTURE.floor, cursor, consent], {
          consentTime: { field: consent, type: format },
          cursorField: cursor,
          views: { chronological: [cursor] },
        })
      ),
      stream(SEEDS.compound.stream, SEEDS.compound.key, {
        requiredFields: SEEDS.compound.key,
        primaryKey: SEEDS.compound.key,
      }),
      stream(SEEDS.period.stream, [FIXTURE.floor, SEEDS.period.field], {
        consentTime: { field: SEEDS.period.field, type: "date" },
      }),
    ],
    presets: { basic: [{ name: FIXTURE.stream, view: "summary" }] },
  };
}

/**
 * The owner choice a case asked for that Data Connect's consent review cannot take, named as the missing
 * hook. Its consent review accepts per-source narrowing only on batch approvals ("Single approval review
 * does not accept batch choices"), and it has no expiry, language or representative control.
 */
export function ownerChoiceGap(choice: AuthorizationOwnerChoice | undefined): string | undefined {
  if (choice?.representativeSessions?.length) {
    return "Representative sessions at owner review: Data Connect has no representative approval.";
  }
  if (choice?.streams && Object.keys(choice.streams).length > 0) {
    return "Owner stream and field choices on a single authorization request: Data Connect's consent review takes them only on batch approvals.";
  }
  if (choice?.expiresAt !== undefined) {
    return "An owner review control that sets the grant expiry: Data Connect's consent review has none.";
  }
  if (choice?.language !== undefined) {
    return "An owner review in a chosen language: Data Connect's consent review has no language choice.";
  }
  return undefined;
}

/** Map the product's approval review artifact onto the suite's review terms. Unobservable terms stay absent. */
export function reviewTerms(artifact: Json): AuthorizationReviewTerms {
  const client = object(artifact.client);
  const retention = artifact.retention;
  const description = text(artifact.purpose_description);
  const expiresAt = artifact.expires_at;
  return {
    accessMode: artifact.access_mode === "single_use" ? "single_use" : "continuous",
    earlierDeclarationLabels: [],
    streams: rows(artifact.resolved_streams).map((entry) => {
      const stream = object(entry);
      const window = object(stream.time_constraint);
      return {
        name: String(stream.name),
        fields: rows(stream.fields).map(String),
        instance_ids: rows(stream.instance_ids).map(String),
        required_fields: rows(stream.required_fields).map(String),
        ...(Array.isArray(stream.resources) ? { resources: stream.resources.map(String) } : {}),
        ...(text(stream.sort_field) ? { sort_field: String(stream.sort_field) } : {}),
        ...(text(window.field)
          ? {
              time_constraint: {
                field: String(window.field),
                type: window.type === "date" ? ("date" as const) : ("date-time" as const),
                ...(text(window.since) ? { since: String(window.since) } : {}),
                ...(text(window.until) ? { until: String(window.until) } : {}),
              },
            }
          : {}),
      };
    }),
    ...(text(client.client_id) ? { clientId: String(client.client_id) } : {}),
    ...(text(artifact.purpose_code) ? { purposeCode: String(artifact.purpose_code) } : {}),
    ...(description ? { purposeDescription: description } : {}),
    ...(retention === null || retention === undefined ? {} : { retention }),
    ...(text(object(artifact.subject).id) ? { subjectId: String(object(artifact.subject).id) } : {}),
    ...(typeof expiresAt === "string" || expiresAt === null ? { expiresAt } : {}),
  };
}

interface ResourceFixtureState {
  readonly aliases: Readonly<Record<string, string>>;
  readonly connectorKey: string;
  /** What the fixture holds per instance/stream/record, so a patch needs no read from the product. */
  readonly mirror: Map<string, Json>;
  source: ClientFixtureSource;
}

export class DataConnectFamilies {
  private readonly config: DataConnectFamilyConfig;
  private readonly send: typeof fetch;
  private relay: AliasRelay | null = null;
  private readonly ownerBearers = new Map<string, Promise<string>>();
  private readonly clients = new Map<string, Promise<string>>();
  private caseNumber = 0;
  private currentSourceId = "";
  private currentBlobId: string | undefined = undefined;
  private resourceFixture: Promise<ResourceFixtureState> | null = null;
  private selectionOnce: Promise<void> | null = null;
  /** The last arrangement step that failed, so a run can say why a case read Not verified. */
  lastArrangementError: string | null = null;

  constructor(config: DataConnectFamilyConfig) {
    this.config = config;
    this.send = config.fetch ?? fetch;
  }

  // ---- HTTP -------------------------------------------------------------------------------

  private async step(name: string, call: () => Promise<Response>): Promise<Response> {
    let response: Response;
    try {
      response = await call();
    } catch (error) {
      throw this.refused(`${name} could not reach the product: the transport exchange did not complete.`, error);
    }
    if (!response.ok) {
      throw this.refused(`${name} answered ${response.status}; response body omitted.`);
    }
    return response;
  }

  private refused(message: string, cause?: unknown): PreconditionFailed {
    this.lastArrangementError = message;
    return new PreconditionFailed(message, { cause });
  }

  private async stepJson(name: string, call: () => Promise<Response>): Promise<Json> {
    const response = await this.step(name, call);
    try {
      return object(await response.json());
    } catch {
      // biome-ignore lint/style/useErrorCause: The refusal names the step and status; the parse error adds nothing.
      throw this.refused(`${name} answered ${response.status} with a body that is not JSON`);
    }
  }

  private json(url: string, body: unknown, token?: string, extra: Record<string, string> = {}): Promise<Response> {
    return this.send(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...extra,
      },
      body: JSON.stringify(body),
      redirect: "manual",
    });
  }

  private form(url: string, fields: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> {
    return this.send(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
      body: new URLSearchParams(fields).toString(),
      redirect: "manual",
    });
  }

  // ---- owner and client arrangement ---------------------------------------------------------

  private registerClient(name: string): Promise<string> {
    let pending = this.clients.get(name);
    if (!pending) {
      pending = this.stepJson(`client registration (${name})`, () =>
        this.json(
          `${this.config.asUrl}/oauth/register`,
          { client_name: name, redirect_uris: [CALLBACK] },
          this.config.dcrInitialAccessToken
        )
      ).then((registered) => {
        const id = text(registered.client_id);
        if (!id) {
          throw this.refused(`client registration (${name}) returned no client_id`);
        }
        return id;
      });
      pending.catch(() => this.clients.delete(name));
      this.clients.set(name, pending);
    }
    return pending;
  }

  /** An owner bearer through the RFC 8628 device flow, for one owner subject. */
  private ownerToken(subject: string): Promise<string> {
    let pending = this.ownerBearers.get(subject);
    if (!pending) {
      pending = (async () => {
        const clientId = await this.registerClient(`pdpp-conformance-families-owner-${subject}`);
        const device = await this.stepJson("owner device authorization", () =>
          this.form(`${this.config.asUrl}/oauth/device_authorization`, { client_id: clientId })
        );
        const userCode = text(device.user_code);
        const deviceCode = text(device.device_code);
        if (!(userCode && deviceCode)) {
          throw this.refused("owner device authorization returned no device_code/user_code");
        }
        await this.step("owner device approval", () =>
          this.form(`${this.config.asUrl}/device/approve`, { subject_id: subject, user_code: userCode })
        );
        const token = await this.stepJson("owner token redemption", () =>
          this.form(`${this.config.asUrl}/oauth/token`, {
            client_id: clientId,
            device_code: deviceCode,
            grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          })
        );
        const access = text(token.access_token);
        if (!access) {
          throw this.refused("owner token redemption returned no access_token");
        }
        return access;
      })();
      pending.catch(() => this.ownerBearers.delete(subject));
      this.ownerBearers.set(subject, pending);
    }
    return pending;
  }

  /** PAR, owner review and owner approval of one selection; returns the issued grant and token. */
  private async approve(details: readonly Json[], subject: string, clientId: string): Promise<ResourceGrant> {
    const par = await this.stepJson("PAR (stage selection request)", () =>
      this.json(`${this.config.asUrl}/oauth/par`, {
        client_id: clientId,
        client_display: { name: "pdpp-conformance-suite" },
        authorization_details: details,
      })
    );
    const requestUri = text(par.request_uri);
    if (!requestUri) {
      throw this.refused("PAR returned no request_uri");
    }
    const reviewed = await this.stepJson("consent review", () =>
      this.json(`${this.config.asUrl}/consent/review`, { request_uri: requestUri, subject_id: subject })
    );
    const revision = text(reviewed.approval_review_revision);
    const approval = await this.stepJson("consent approval", () =>
      this.json(`${this.config.asUrl}/consent/approve`, {
        request_uri: requestUri,
        ...(revision ? { approval_review_revision: revision } : {}),
      })
    );
    const token = text(approval.token);
    const grantId = text(approval.grant_id);
    if (!(token && grantId)) {
      throw this.refused("consent approval returned no token/grant_id");
    }
    return { grantId, token, ...(approval.grant === undefined ? {} : { issuedGrant: approval.grant }) };
  }

  private async register(manifest: Json): Promise<void> {
    await this.step(`registration of ${String(manifest.connector_key)}`, () =>
      this.json(`${this.config.asUrl}/connectors`, manifest)
    );
  }

  private async openConnection(connectorKey: string, token: string): Promise<string> {
    const draft = await this.stepJson(`draft connection for ${connectorKey}`, () =>
      this.json(`${this.config.asUrl}/_ref/connectors/${connectorKey}/draft-connection`, {}, token)
    );
    const id = text(draft.connector_instance_id);
    if (!id) {
      throw this.refused(`draft connection for ${connectorKey} returned no connector_instance_id`);
    }
    return id;
  }

  private async ingest(
    connectorKey: string,
    instanceId: string,
    stream: string,
    lines: readonly Json[],
    token: string
  ): Promise<void> {
    const body = lines
      .map((line) => JSON.stringify({ type: "RECORD", stream, emitted_at: "2026-03-01T00:00:00Z", ...line }))
      .join("\n");
    const result = await this.stepJson(`ingest into ${stream}`, () =>
      this.send(
        `${this.config.rsUrl}/v1/ingest/${encodeURIComponent(stream)}?${new URLSearchParams({ connector_id: connectorKey, connector_instance_id: instanceId })}`,
        { method: "POST", headers: { "Content-Type": "application/x-ndjson", Authorization: `Bearer ${token}` }, body }
      )
    );
    if (result.records_accepted !== lines.length) {
      const count = result.records_accepted;
      const detail =
        typeof count === "number" && Number.isFinite(count)
          ? `accepted ${count} of ${lines.length}`
          : "did not return a valid accepted-record count";
      throw this.refused(`ingest into ${stream} ${detail}`);
    }
  }

  private async submitRecord(instanceId: string, record: FixtureRecordWrite): Promise<PdppResponse> {
    const state = await this.ensureResourceFixture();
    const instance = state.aliases[instanceId];
    if (!instance) {
      throw new MissingFamilyInput("A provisioned producer connection for the requested fixture handle");
    }
    return observeRequest(this.config.rsUrl, `/v1/ingest/${encodeURIComponent(record.stream)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-ndjson" },
      token: await this.ownerToken(OPEN_OWNER),
      query: { connector_id: state.connectorKey, connector_instance_id: instance },
      body: JSON.stringify({ type: "RECORD", ...record }),
      fetch: this.send,
    });
  }

  // ---- resources ----------------------------------------------------------------------------

  /**
   * Start a case on a fresh source. FamilyControls has no reset hook, so the run asks for the resources
   * family once per case (the `resources` getter calls this) and the source builds on the case's first
   * use: a grant, a write or a read through the relay. The cast's names are fixed, so the case needs
   * no handle before then.
   */
  beginCase(): void {
    this.caseNumber += 1;
    this.resourceFixture = null;
    this.lastArrangementError = null;
    this.currentSourceId = "";
    this.currentBlobId = "";
    // The last case's aliases and owner scope must not route this case's requests while its source builds.
    this.relay?.reset();
  }

  private connectorKey(): string {
    return `conformance-res-${process.pid}-${this.caseNumber}`;
  }

  /** Register the source, open two connections, seed the stand-in's records and its blob. */
  private ensureResourceFixture(): Promise<ResourceFixtureState> {
    this.resourceFixture ??= this.buildResourceFixture().catch((error: unknown) => {
      this.resourceFixture = null;
      throw error;
    });
    return this.resourceFixture;
  }

  private async buildResourceFixture(): Promise<ResourceFixtureState> {
    const relay = this.relay;
    if (!relay) {
      throw this.refused("the relay is not running; setup() has not been called");
    }
    const key = this.connectorKey();
    const [declared] = RESOURCES.sources;
    if (!declared) {
      throw this.refused("the resource fixture declares no source");
    }
    const source: ClientFixtureSource = { ...declared, id: `${REGISTRY}${key}` };
    await this.registerResourceSource(source, key);
    const token = await this.ownerToken(OPEN_OWNER);
    const instances = [await this.openConnection(key, token), await this.openConnection(key, token)];
    return this.seedResourceStore(source, key, token, instances, relay);
  }

  private async registerResourceSource(source: ClientFixtureSource, key: string): Promise<void> {
    const types: Record<string, Json> = {
      blob_ref: {
        type: ["object", "null"],
        properties: {
          blob_id: { type: "string" },
          mime_type: { type: "string" },
          sha256: { type: "string" },
          size_bytes: { type: "integer" },
        },
        required: ["blob_id"],
      },
      folder: { type: ["object", "null"], additionalProperties: true },
    };
    await this.register(
      manifestFor(
        source,
        key,
        source.streams.map((stream) => ({
          ...manifestStream(stream, types),
          ...(stream.name === RESOURCES.cast.streams.primary && stream.consentTime
            ? { query: { range_filters: { [stream.consentTime.field]: ["gte", "lt"] } } }
            : {}),
        }))
      )
    );
  }

  private async seedResourceStore(
    source: ClientFixtureSource,
    key: string,
    token: string,
    instances: readonly string[],
    relay: AliasRelay
  ): Promise<ResourceFixtureState> {
    const aliases = Object.fromEntries(INSTANCE_ALIASES.map((alias, index) => [alias, instances[index] as string]));
    const records = RESOURCES.initialRecords();
    const mirror = new Map<string, Json>();
    for (const alias of INSTANCE_ALIASES) {
      for (const { name } of RESOURCES.streamFixtures) {
        const mine = records.filter((row) => row.instance_id === alias && row.stream === name);
        if (mine.length === 0) {
          continue;
        }
        const blobRow = mine.find(
          (row) =>
            row.id === RESOURCES.cast.records.blobbed &&
            alias === FIRST_INSTANCE &&
            name === RESOURCES.cast.streams.primary
        );
        const lines = [];
        for (const row of mine) {
          if (row === blobRow) {
            const blob = await this.uploadBlob(key, aliases[alias] as string, row.id, token, name);
            this.currentBlobId = text(blob.blob_id);
            lines.push({ key: row.id, data: { ...row.data, blob_ref: blob } });
            mirror.set(`${alias}/${name}/${row.id}`, { ...row.data, blob_ref: blob });
          } else {
            lines.push({ key: row.id, data: row.data });
            mirror.set(`${alias}/${name}/${row.id}`, { ...row.data });
          }
        }
        await this.ingest(key, aliases[alias] as string, name, lines, token);
      }
    }
    relay.setAliases(aliases);
    relay.setOwnerDefaults(token, { connector_id: key });
    this.currentSourceId = source.id;
    return { aliases, connectorKey: key, mirror, source };
  }

  private async publishTimeRevision(revision: ResourceTimeRevision): Promise<void> {
    const state = await this.ensureResourceFixture();
    const revised = revisedResourceSource(state.source, RESOURCES.cast.streams.primary, revision);
    await this.registerResourceSource(revised, state.connectorKey);
    state.source = revised;
  }

  private async uploadBlob(
    key: string,
    instanceId: string,
    recordKey: string,
    token: string,
    stream: string
  ): Promise<Json> {
    const uploaded = await this.stepJson(`blob upload for ${stream}/${recordKey}`, () =>
      this.send(
        `${this.config.rsUrl}/v1/blobs?${new URLSearchParams({ connector_id: key, connector_instance_id: instanceId, stream, record_key: recordKey, json_path: "/blob_ref", mime_type: "text/plain" })}`,
        { method: "POST", headers: { "Content-Type": "text/plain", Authorization: `Bearer ${token}` }, body: BLOB_TEXT }
      )
    );
    const blobId = text(uploaded.blob_id);
    if (!blobId) {
      throw this.refused("blob upload returned no blob_id");
    }
    return {
      blob_id: blobId,
      ...(text(uploaded.mime_type) === undefined ? {} : { mime_type: text(uploaded.mime_type) }),
      ...(typeof uploaded.size_bytes === "number" ? { size_bytes: uploaded.size_bytes } : {}),
      ...(text(uploaded.sha256) === undefined ? {} : { sha256: text(uploaded.sha256) }),
    };
  }

  private async grantFor(selections: readonly ResourceStreamSelection[]): Promise<ResourceGrant> {
    const state = await this.ensureResourceFixture();
    const clientId = await this.registerClient("pdpp-conformance-families-resources");
    const real = (alias: string) => state.aliases[alias] ?? alias;
    const detail: Json = {
      type: DATA_ACCESS,
      source: { id: state.source.id },
      purpose_code: PURPOSE,
      access_mode: "continuous",
      streams: selections.map((selection) => ({
        name: selection.name,
        fields: [...selection.fields],
        instance_ids: selection.instanceIds.map(real),
        ...(selection.resources ? { resources: [...selection.resources] } : {}),
        ...(selection.timeRange ? { time_range: { ...selection.timeRange } } : {}),
      })),
    };
    return await this.approve([detail], OPEN_OWNER, clientId);
  }

  private async write(change: ResourceWrite): Promise<void> {
    const state = await this.ensureResourceFixture();
    const instance = state.aliases[change.instanceId];
    if (!instance) {
      throw new MissingFamilyInput(`A fixture connection for ${change.instanceId}`);
    }
    const token = await this.ownerToken(OPEN_OWNER);
    const slot = `${change.instanceId}/${change.stream}/${change.id}`;
    let line: Json;
    if (change.kind === "remove") {
      line = { key: change.id, op: "delete", data: { id: change.id } };
      state.mirror.delete(slot);
    } else {
      const data =
        change.kind === "upsert"
          ? { ...change.data }
          : { ...(state.mirror.get(slot) ?? { id: change.id }), ...change.data };
      line = { key: change.id, data };
      state.mirror.set(slot, data);
    }
    await this.ingest(state.connectorKey, instance, change.stream, [line], token);
  }

  // ---- families -----------------------------------------------------------------------------

  /** Start the relay and register the clients the families use. Call once per run. */
  async start(): Promise<Partial<FamilyAdapters>> {
    this.relay = await startAliasRelay(this.config.rsUrl, this.send, async () => {
      // A request from a case builds that case's source first, so a read never meets the last case's.
      // If the build fails the relay forwards nothing; the failure is on `lastArrangementError`.
      await this.ensureResourceFixture();
    });
    const asMetadata = `${this.config.asUrl}/.well-known/oauth-authorization-server`;
    const relay = this.relay;
    const current = () => this.currentSourceId;
    const currentBlob = () => this.currentBlobId;
    const begin = () => this.beginCase();
    const ownerBearer = await this.ownerToken(OPEN_OWNER).catch(() => undefined);
    const resources: ResourcesFamily = {
      kind: "resources",
      requireCoreVersion: true,
      unavailable: UNAVAILABLE_RESOURCE_CAPTURE,
      ...(ownerBearer ? { ownerToken: ownerBearer } : {}),
      limits: DATA_CONNECT_LIMITS,
      get fixture() {
        const blob = currentBlob();
        return {
          blobs: blob
            ? [
                {
                  id: blob,
                  instanceId: FIRST_INSTANCE,
                  recordId: RESOURCES.cast.records.blobbed,
                  contentType: "text/plain",
                  bytes: Buffer.from(BLOB_TEXT),
                },
              ]
            : [],
          cast: RESOURCES.cast,
          sourceId: current(),
          streams: RESOURCES.streamFixtures,
        };
      },
      grant: (streams) => this.grantFor(streams),
      submitRecord: (instanceId, record) => this.submitRecord(instanceId, record),
      publishTimeRevision: (revision) => this.publishTimeRevision(revision),
      protectedUrl: `${relay.origin}/v1/streams/${RESOURCES.cast.streams.primary}/records`,
      queryBase: `${relay.origin}/v1`,
      resource: relay.origin,
      controls: { write: (change) => this.write(change) },
    };
    const supplied: Partial<FamilyAdapters> = {
      authorization: await this.authorizationFamily(asMetadata),
      tokens: await this.tokensFamily(asMetadata),
    };
    // Each resource case asks the adapter for this family once, which is the boundary between cases.
    return Object.defineProperty(supplied, "resources", {
      enumerable: true,
      get: () => {
        begin();
        return resources;
      },
    });
  }

  async stop(): Promise<void> {
    await this.relay?.stop();
    this.relay = null;
  }

  private readonly introspectResponse = async (token: string): Promise<{ status: number; body: unknown }> => {
    const credentials = this.config.introspectionCredentials;
    if (!credentials) {
      throw new MissingFamilyInput("Introspection caller credentials");
    }
    const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64");
    const response = await this.form(`${this.config.asUrl}/introspect`, { token }, { Authorization: `Basic ${basic}` });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    return { status: response.status, body };
  };

  private readonly introspect = async (token: string): Promise<unknown> => {
    const result = await this.introspectResponse(token);
    return result.status === 200 ? result.body : { status: result.status, body: result.body };
  };

  private readonly introspectTokenFamily = (token: string): Promise<unknown> => this.introspectResponse(token);

  private async approveTokenRequest(authorizationUrl: string, choice?: TokenOwnerChoice): Promise<string | null> {
    if (choice?.expiresAt !== undefined) {
      throw new MissingFamilyInput("An owner review control that sets the grant expiry");
    }
    const opened = await this.send(authorizationUrl, { redirect: "manual" });
    const location = opened.headers.get("location");
    const requestUri = location && new URL(location, this.config.asUrl).searchParams.get("request_uri");
    if (opened.status !== 302 || !requestUri) {
      throw this.refused(`OAuth authorization answered ${opened.status} without a pending owner review`);
    }
    const review = await this.stepJson("consent review", () =>
      this.json(`${this.config.asUrl}/consent/review`, { request_uri: requestUri, subject_id: this.config.subjectId })
    );
    const revision = text(review.approval_review_revision);
    if (!revision) {
      throw this.refused("consent review returned no approval_review_revision");
    }
    const approved = await this.json(`${this.config.asUrl}/consent/approve`, {
      request_uri: requestUri,
      approval_review_revision: revision,
    });
    if (approved.status !== 302) {
      throw this.refused(`consent approval answered ${approved.status} without an authorization callback`);
    }
    return approved.headers.get("location");
  }

  private async tokensFamily(metadataUrl: string): Promise<TokenLifecycleFamily> {
    const clientId = await this.registerClient("pdpp-conformance-families-tokens");
    return {
      kind: "tokens",
      limits: DATA_CONNECT_LIMITS,
      authorizationEntry: "direct",
      approve: (url, choice) => this.approveTokenRequest(url, choice),
      client: { id: clientId, redirectUri: CALLBACK, authentication: "public" },
      metadataUrl,
      ordinaryDetail: {
        type: DATA_ACCESS,
        source: { id: this.config.source.id },
        purpose_code: PURPOSE,
        access_mode: "continuous",
        streams: [{ name: "repositories", fields: ["id", "name"] }],
      },
      introspect: this.introspectTokenFamily,
      unavailable: UNAVAILABLE_TOKENS,
      legacyGrantIdForSetup: (body) => text(body.grant_id),
      read: (token) =>
        this.send(`${this.config.rsUrl}/v1/streams/repositories/records?limit=1`, {
          headers: { Authorization: `Bearer ${token}`, "PDPP-Version": "0.1" },
        }),
      controls: {
        endGrant: async (grantId, disposition) => {
          if (disposition === "delete") {
            throw new MissingFamilyInput("Owner revocation that records an erase disposition");
          }
          const owner = await this.ownerToken(this.config.subjectId);
          await this.step(`revoke grant ${grantId}`, () =>
            this.send(`${this.config.asUrl}/grants/${encodeURIComponent(grantId)}/revoke`, {
              method: "POST",
              headers: { Authorization: `Bearer ${owner}` },
            })
          );
        },
      },
    };
  }

  /** Register the selection fixture's source and one connection holding a record per stream. */
  private ensureSelectionFixture(): Promise<void> {
    this.selectionOnce ??= (async () => {
      const source = selectionSource();
      const key = source.id.split("/").filter(Boolean).at(-1) ?? "selection";
      await this.register(
        manifestFor(
          source,
          key,
          source.streams.map((stream) => manifestStream(stream))
        )
      );
      const token = await this.ownerToken(OPEN_OWNER);
      const instance = await this.openConnection(key, token);
      for (const stream of source.streams) {
        const data = Object.fromEntries(stream.fields.map((field) => [field, field === FIXTURE.floor ? "r1" : "x"]));
        await this.ingest(key, instance, stream.name, [{ key: "r1", data }], token);
      }
    })().catch((error: unknown) => {
      this.selectionOnce = null;
      throw error;
    });
    return this.selectionOnce;
  }

  /**
   * The disclosure statements Data Connect's rendered final review shows. That page is labelled fact rows
   * (`dl` pairs), headings and buttons, with one prose line; it carries no statement about held data after the
   * grant ends or about independent recipients. Any other prose means a statement this target cannot
   * classify, so the observation is withheld rather than read as an absence.
   */
  private async renderedStatements(requestUri: string): Promise<readonly DisclosureStatement[]> {
    const page = await this.send(`${this.config.asUrl}/consent?${new URLSearchParams({ request_uri: requestUri })}`, {
      headers: { Accept: "text/html" },
      redirect: "manual",
    });
    if (page.status !== 200) {
      throw new MissingFamilyInput(`Data Connect's rendered final review (HTTP ${page.status})`);
    }
    const prose = [...(await page.text()).matchAll(PROSE_ELEMENT)].map((match) =>
      (match.groups?.body ?? "").replace(MARKUP, " ").replace(SPACES, " ").trim()
    );
    if (prose.some((line) => line && line !== FINAL_REVIEW_INTRO)) {
      throw new MissingFamilyInput(
        "Classified disclosure statements: Data Connect's final review shows prose this target does not classify."
      );
    }
    return [];
  }

  private async authorizationFamily(metadataUrl: string): Promise<AuthorizationFamily> {
    const [first, second] = await Promise.all([
      this.registerClient("pdpp-conformance-families-authorization"),
      this.registerClient("pdpp-conformance-families-authorization-other"),
    ]);
    const review = async (location: string): Promise<AuthorizationReview | null> => {
      await this.ensureSelectionFixture();
      const requestUri = new URL(location, this.config.asUrl).searchParams.get("request_uri");
      if (!requestUri) {
        return null;
      }
      const reviewed = await this.stepJson("consent review", () =>
        this.json(`${this.config.asUrl}/consent/review`, { request_uri: requestUri, subject_id: OPEN_OWNER })
      );
      const artifact = object(reviewed.approval_review);
      const revision = text(reviewed.approval_review_revision);
      if (!revision || Object.keys(artifact).length === 0) {
        return null;
      }
      const terms = reviewTerms(artifact);
      const shown = { ...terms, disclosureStatements: await this.renderedStatements(requestUri) };
      return {
        artifact: terms,
        shown,
        revision,
        retained: () => Promise.resolve(null),
        finish: (decision, atRevision) =>
          decision === "approve"
            ? this.json(`${this.config.asUrl}/consent/approve`, {
                request_uri: requestUri,
                approval_review_revision: atRevision,
              })
            : this.json(`${this.config.asUrl}/consent/deny`, { request_uri: requestUri, subject_id: OPEN_OWNER }),
      };
    };
    return {
      kind: "authorization",
      unavailable: UNAVAILABLE_AUTHORIZATION,
      authorizationEntry: "direct",
      limits: [AUTHORIZATION_MEMORY_LIMIT.startsWith("In-process") ? "" : "", ...DATA_CONNECT_LIMITS].filter(Boolean),
      client: { id: first, redirectUri: CALLBACK },
      otherClient: { id: second, redirectUri: CALLBACK },
      metadataUrl,
      introspect: this.introspect,
      request: async (request) => {
        await this.ensureSelectionFixture();
        const copy = process.env.DC_TRACE ? request.clone() : null;
        const response = await this.send(request);
        if (copy && response.status >= 400) {
          // DC_TRACE=1: show the product's refusal, to tell it from an arrangement fault.
          process.stderr.write(
            `  ${copy.method} ${copy.url} ${await copy.text()} -> ${response.status} ${(await response.clone().text()).slice(0, 300)}\n`
          );
        }
        return response;
      },
      review: (location, choice) => {
        const missing = ownerChoiceGap(choice);
        if (missing) {
          throw new MissingFamilyInput(missing);
        }
        return review(location);
      },
    };
  }
}
