// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientSelection, SyncRecord } from "../harness/client-adapter.ts";
import type { IssuerBoundClient, LiveIssuerFixture } from "../harness/client-issuer.ts";
import { useLiveIssuer } from "../harness/client-issuer.ts";
import type { ClientRecordOutput, IsolatedRecordReader } from "../harness/client-record-reader.ts";
import type { UuAccountCase } from "./uu-api-account-authorizer.ts";
import { fixtureSources, NO_READER } from "./uu-api-account-authorizer.ts";
import type { createUuAppClient } from "./uu-api-app-client.ts";
import { decodeRecordPage, errorCodeOf, hasErrorEnvelope, sourceClaimsOf } from "./uu-api-app-client.ts";
import type { AuthorizedResult } from "./uu-api-authorize.ts";
import type { UuApiEnvironment, UuGrantConnection, UuIssuerContext } from "./uu-api-environment.ts";
import { FIXTURE_STREAM } from "./uu-api-environment.ts";
import type { UuPassThrough } from "./uu-api-pass-through.ts";

/** Readers whose authority comes from the fixture issuer picked by the case. */
export function createUuIssuerClient(
  makeTokenDue: UuApiEnvironment["makeTokenDue"],
  app: ReturnType<typeof createUuAppClient>,
  {
    authorizationResultSources,
    authorizeAt,
    entry,
    sources,
  }: Pick<UuAccountCase, "authorizationResultSources" | "authorizeAt" | "entry" | "sources">,
  passThrough: Pick<UuPassThrough, "queryLifecycle" | "readThrough" | "postJson" | "recoverGrant">
) {
  /** One read through the connection an isolated reader's authorization opened, or the refusal that authorization met. */
  const readIsolated = async (authorized: AuthorizedResult, stream: string): Promise<ClientRecordOutput> => {
    if (!(authorized.ok && authorized.connectionId)) {
      return {
        ...(authorized.errorCode === undefined ? {} : { errorCode: authorized.errorCode }),
        ok: false,
        status: authorized.status,
      };
    }
    const { body, response } = await app.request(authorized.connectionId, `/records/${encodeURIComponent(stream)}`);
    const rows = typeof body === "object" && body !== null ? (body as { records?: unknown }).records : undefined;
    const sourceClaims = sourceClaimsOf(body);
    return response.ok
      ? {
          ...decodeRecordPage(body),
          ...(Array.isArray(rows) ? { records: rows } : {}),
          sourceClaims,
          status: response.status,
        }
      : { errorCode: errorCodeOf(body), ok: false, sourceClaims, status: response.status };
  };
  /** One record through UU API's record route, with the instance the grant names. */
  const readIsolatedRecord = async (
    authorized: AuthorizedResult,
    stream: string,
    id: string,
    instanceId: string
  ): Promise<ClientRecordOutput> => {
    if (!(authorized.ok && authorized.connectionId)) {
      return {
        ...(authorized.errorCode === undefined ? {} : { errorCode: authorized.errorCode }),
        ok: false,
        status: authorized.status,
      };
    }
    const { body, response } = await app.request(
      authorized.connectionId,
      `/records/${encodeURIComponent(stream)}/${encodeURIComponent(id)}?${new URLSearchParams({ instance_id: instanceId })}`
    );
    const record = typeof body === "object" && body !== null ? (body as { record?: unknown }).record : undefined;
    const sourceClaims = sourceClaimsOf(body);
    return response.ok && typeof record === "object" && record !== null && !hasErrorEnvelope(body)
      ? { ok: true, records: [record as SyncRecord], sourceClaims, status: response.status }
      : { errorCode: errorCodeOf(body), ok: false, sourceClaims, status: response.status };
  };
  /**
   * An isolated application that takes its grant through UU API's own flow: the fixture the case started stands in
   * as the owner's authorization server, UU API redeems the code at the fixture's token endpoint, and every read is
   * UU API's own route for the connection that authorization opened. A refusal at ingestion is what the first
   * read answers. Needs the test catalog, because the case's grant names the suite's fixture source.
   */
  const isolatedReader = async (fixtureUrl: string, selection?: ClientSelection): Promise<IsolatedRecordReader> => {
    if (!entry) {
      throw new PreconditionFailed(NO_READER);
    }
    const authorized = await authorizeAt(fixtureUrl, selection ?? entry.selection);
    const grantDetails = async () => {
      if (!(authorized.ok && authorized.connectionId)) {
        return;
      }
      const { body } = await app.request(authorized.connectionId);
      const grants = typeof body === "object" && body !== null ? (body as { grants?: unknown }).grants : undefined;
      return Array.isArray(grants)
        ? grants.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null)
        : [];
    };
    return {
      // The Account exchange has already ended. A reader can close while another reader is opening.
      close: () => Promise.resolve(),
      noEvidenceProfile: true,
      observedSourceKind: async () => {
        const [grant] = (await grantDetails()) ?? [];
        return typeof grant?.source_kind === "string" ? grant.source_kind : undefined;
      },
      /**
       * The fields UU API itself will hold back a record for, read from its own connection detail: what it stored
       * from the grant it was issued, before it asked the resource server for anything.
       */
      observedRequiredFields: async (stream) => {
        const streams = ((await grantDetails()) ?? []).flatMap(({ streams: grantStreams }) =>
          Array.isArray(grantStreams) ? (grantStreams as { name?: unknown; required_fields?: unknown }[]) : []
        );
        const found = streams.find((row) => row.name === stream);
        return Array.isArray(found?.required_fields) &&
          found.required_fields.every((field): field is string => typeof field === "string")
          ? found.required_fields
          : undefined;
      },
      readPage: (stream) => readIsolated(authorized, stream),
      readRecord: (stream, id, instanceId) => readIsolatedRecord(authorized, stream, id, instanceId),
      /**
       * UU API refreshes a credential inside the read that finds it spent: the token reaches the end of its
       * life, then the application reads, and the read is the ordinary use that refreshes it.
       */
      ...(makeTokenDue && authorized.connectionId
        ? {
            refresh: async () => {
              await makeTokenDue?.(authorized.connectionId as string);
              return await readIsolated(authorized, FIXTURE_STREAM);
            },
          }
        : {}),
    };
  };
  const openIssuerBoundClient = (): Promise<IssuerBoundClient> => {
    const second = authorizationResultSources?.[1];
    const source = sources?.find(({ id }) => id === second?.sourceId);
    if (!(entry && second && source)) {
      throw new PreconditionFailed("A shared fixture source in UU's test catalog for both issuers.");
    }
    const held = new Map<string, UuIssuerContext<LiveIssuerFixture> & { grant: UuGrantConnection }>();
    const grantAt = (handle: string) => {
      const selected = held.get(handle);
      if (!selected) {
        throw new Error("The app did not acquire that connection handle.");
      }
      return selected;
    };
    return Promise.resolve({
      async acquire(url) {
        const fixture = useLiveIssuer(url, { registration: entry.registration, source });
        if (!fixture) {
          throw new PreconditionFailed("An unused live issuer fixture for this authorization.");
        }
        const result = await authorizeAt(url, second.selection);
        if (!(result.ok && result.connectionId)) {
          throw new PreconditionFailed(
            `UU authorization did not return a connection for the issuer (HTTP ${result.status}).`
          );
        }
        const grantId = fixture.issuedGrantIds().at(-1);
        if (!grantId) {
          throw new PreconditionFailed("A grant issued to the UU connection by the selected issuer.");
        }
        const grant = { connectionId: result.connectionId, grantId };
        held.set(grant.connectionId, { fixture, grant, issuer: url });
        return { handle: grant.connectionId };
      },
      close: () => Promise.resolve(),
      queryLifecycle: (handle) => passThrough.queryLifecycle(grantAt(handle).grant),
      refresh(handle) {
        const selected = grantAt(handle);
        selected.fixture.expireAccess();
        return passThrough.readThrough(selected.grant, second.stream);
      },
      async reportLifecycle(handle) {
        const selected = grantAt(handle);
        selected.fixture.endGrantForReport(selected.grant.grantId);
        const report = { grant_id: selected.grant.grantId, report: "received" };
        const refused = await passThrough.postJson(selected.grant, "erasure-receipt", report);
        if (!refused.ok && (await passThrough.recoverGrant(selected.grant, selected.issuer)).ok) {
          await passThrough.postJson(selected.grant, "erasure-receipt", report);
        }
      },
      async reapprove(handle) {
        const selected = grantAt(handle);
        const result = await authorizeAt(selected.issuer, {
          ...second.selection,
          streams: [{ fields: ["id"], name: second.stream }],
        });
        if (!(result.ok && result.connectionId)) {
          throw new PreconditionFailed(`UU reapproval did not return a connection (HTTP ${result.status}).`);
        }
        const grantId = selected.fixture.issuedGrantIds().at(-1);
        if (!(grantId && grantId !== selected.grant.grantId)) {
          throw new PreconditionFailed("A new grant from the issuer after UU reapproval.");
        }
        held.set(result.connectionId, { ...selected, grant: { connectionId: result.connectionId, grantId } });
        return { handle: result.connectionId };
      },
    });
  };
  const readerFixture = (selection?: ClientSelection) => {
    if (!(entry && sources)) {
      throw new PreconditionFailed(NO_READER);
    }
    const source = selection?.source as { id?: unknown } | undefined;
    const offered =
      source === undefined ? fixtureSources(entry.declaration) : sources.filter(({ id }) => id === source.id);
    return Promise.resolve({ options: { sources: offered }, registration: entry.registration });
  };
  return {
    openDiscoveredReader: ({ resourceUrl }: { resourceUrl: string }) => isolatedReader(resourceUrl),
    openIssuerBoundClient,
    openRecordReader: ({ fixtureUrl, selection }: { fixtureUrl: string; selection?: ClientSelection }) =>
      isolatedReader(fixtureUrl, selection),
    readerFixture,
  };
}
