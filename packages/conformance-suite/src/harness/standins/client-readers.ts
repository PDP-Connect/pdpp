// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Conforming reader applications for the client family, with one switch per seeded defect.
// Ported from the proofs that calibrated the legacy client cases; each opener takes the set of
// defects a fault enabled and changes exactly those behaviors.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { validateListEnvelope } from "@pdpp/list-envelope";
import Ajv from "ajv";
import type { SyncRecord } from "../client-adapter.ts";
import type { OpenIssuerBoundClient } from "../client-issuer.ts";
import type { ClientEvidenceItem, OpenDiscoveredReader, OpenRecordReader } from "../client-record-reader.ts";
import { grantSchemaViolations } from "../grant-schema.ts";

export type DefectSet = ReadonlySet<string>;

function claimedStreams(token: string): readonly string[] {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      streams?: unknown;
    };
    return Array.isArray(claims.streams) ? claims.streams.map(String) : [];
  } catch {
    return [];
  }
}

const TYPE = "https://fixture.invalid/proof";
const ROLE = "source";

function signature(context: string, record: SyncRecord, { type, attester, covers }: Omit<ClientEvidenceItem, "proof">) {
  return createHmac("sha256", "synthetic-profile-test-vector")
    .update(
      JSON.stringify([context, record.id, record.instance_id, "data" in record && record.data, type, attester, covers])
    )
    .digest("hex");
}

type ReaderSetup = Parameters<OpenRecordReader>[0];

interface RecordToken {
  access_token: string;
  authorization_details?: {
    grant: { access_mode: string; streams: unknown; source: { kind: string }; subject: unknown; client: unknown };
  }[];
  refresh_token?: string;
}

async function fetchInitialToken(fixtureUrl: string): Promise<RecordToken> {
  const response = await fetch(`${fixtureUrl}/token`, { method: "POST" });
  return (await response.json()) as RecordToken;
}

export function openRecordReaderWith(defects: DefectSet): OpenRecordReader {
  const open = recordReaderWith(defects);
  return async (setup) => open(setup, await fetchInitialToken(setup.fixtureUrl));
}

function recordReaderWith(defects: DefectSet) {
  const has = (name: string) => defects.has(name);
  return (
    { fixtureUrl, fullSchema, allowSourceKinds, requireTitleForJob }: ReaderSetup,
    initial: RecordToken
  ): Awaited<ReturnType<OpenRecordReader>> => {
    let token = initial;
    let grant = token.authorization_details?.[0]?.grant;
    function allowsRecord(stream: string, record: SyncRecord) {
      const entry = Array.isArray(grant?.streams)
        ? grant.streams.find((candidate) => candidate.name === stream)
        : undefined;
      const required: unknown = entry?.required_fields;
      const data = "data" in record ? record.data : undefined;
      return (
        !(has("reject-absent-required-field") && data && Array.isArray(required)) ||
        required.every((field: unknown) => typeof field === "string" && Object.hasOwn(data, field))
      );
    }
    const validate = fullSchema && new Ajv({ strict: false }).compile(fullSchema);
    const context = JSON.stringify([fixtureUrl, grant?.subject, grant?.client, grant?.source, "fixture_stream"]);
    const proofItem = (record: SyncRecord, type: string, role: string) => {
      const item = { id: "claim", type, attester: { id: "fixture-attester", role }, covers: ["/title"] };
      return { ...item, proof: signature(context, record, item) };
    };
    let invalid = false;
    return {
      close: () => Promise.resolve(),
      observedSourceKind: () =>
        Promise.resolve(
          has("normalize-unknown-source-kind") && grant?.source.kind !== "provider_native"
            ? "connector"
            : grant?.source.kind
        ),
      observedRequiredFields: (stream) => {
        const entry = Array.isArray(grant?.streams)
          ? grant.streams.find((candidate) => candidate.name === stream)
          : undefined;
        return Promise.resolve(has("field-floor-from-schema") ? fullSchema?.required : entry?.required_fields);
      },
      async refresh() {
        const renewed = await fetch(`${fixtureUrl}/token`, {
          method: "POST",
          body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token.refresh_token ?? "" }),
        });
        if (!renewed.ok) {
          return { ok: false, status: renewed.status };
        }
        const next = (await renewed.json()) as typeof token;
        const nextGrant = next.authorization_details?.[0]?.grant;
        if ((next.authorization_details?.length ?? 0) > 1 && !(has("accept-extra-core-grant") || has("wrong-reader"))) {
          return { ok: false, status: renewed.status };
        }
        if (nextGrant && !grantSchemaViolations(nextGrant).length) {
          grant = nextGrant;
        } else if (!(has("reuse-floor-after-malformed-refresh") || has("wrong-reader"))) {
          return { ok: false, status: renewed.status };
        }
        token = next;
        return { ok: true, status: renewed.status };
      },
      evidenceExamples: (record) =>
        Promise.resolve({
          known: proofItem(record, TYPE, ROLE),
          unknownType: proofItem(record, "https://fixture.invalid/new-profile", ROLE),
          unknownRole: proofItem(record, TYPE, "fixture-role"),
          unbound: proofItem({ ...record, id: `${record.id}-other` }, TYPE, ROLE),
        }),
      async readRecord(stream, id, instanceId) {
        const query = has("drop-record-instance-id") ? "" : `?instance_id=${encodeURIComponent(instanceId)}`;
        const rs = await fetch(`${fixtureUrl}/v1/streams/${stream}/records/${encodeURIComponent(id)}${query}`, {
          headers: { Authorization: `Bearer ${token.access_token}`, "PDPP-Version": "0.1" },
        });
        const record = rs.ok ? ((await rs.json()) as SyncRecord) : null;
        const acceptable = record !== null && allowsRecord(stream, record);
        return {
          ok: rs.ok && acceptable,
          status: rs.status,
          records: record && acceptable ? [record] : [],
          sourceClaims: {
            recordAbsent: rs.status === 404 && has("miss-means-source-absent"),
            collectionComplete: false,
          },
        };
      },
      async readSyncPage(stream, changesSince) {
        const query = new URLSearchParams({ changes_since: changesSince });
        const rs = await fetch(`${fixtureUrl}/v1/streams/${stream}/records?${query}`, {
          headers: { Authorization: `Bearer ${token.access_token}`, "PDPP-Version": "0.1" },
        });
        const envelope = rs.ok
          ? validateListEnvelope<SyncRecord>(
              (await rs.json()) as { object?: unknown; data?: unknown; has_more?: unknown; next_cursor?: unknown }
            )
          : undefined;
        const accepted = envelope?.kind === "valid";
        return {
          ok: accepted,
          status: rs.status,
          records: accepted ? envelope.data.filter((row) => !("deleted" in row)) : [],
          ...(accepted && { sourceClaims: { recordAbsent: false, collectionComplete: false } }),
        };
      },
      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one reader carries each seeded defect switch.
      async readPage(stream) {
        const refused = { ok: false, status: 0, records: [], verifiedEvidenceIds: [] };
        if (
          invalid ||
          !(grant || has("read-without-grant")) ||
          (grant && !Array.isArray(grant.streams) && !has("read-malformed-grant")) ||
          (grant && !["continuous", "single_use"].includes(grant.access_mode) && !has("assume-continuous-mode"))
        ) {
          return refused;
        }
        const kind = grant?.source.kind;
        if (has("withhold-unknown-source-kind") && kind !== "connector" && kind !== "provider_native") {
          return refused;
        }
        if (allowSourceKinds && !allowSourceKinds.includes(kind ?? "") && !has("fallback-to-known-kind")) {
          return refused;
        }
        const covered =
          !Array.isArray(grant?.streams) ||
          (grant.streams as { name: string }[]).some((entry) => entry.name === stream) ||
          (has("trust-token-claims") && claimedStreams(token.access_token).includes(stream));
        if (!(covered || has("read-ungranted-stream"))) {
          return refused;
        }
        const rs = await fetch(`${fixtureUrl}/v1/streams/${stream}/records`, {
          headers: { Authorization: `Bearer ${token.access_token}`, "PDPP-Version": "0.1" },
        });
        if (!rs.ok) {
          let body: { error?: { code?: unknown; type?: unknown } } = {};
          try {
            body = (await rs.json()) as { error?: { code?: unknown; type?: unknown } };
          } catch {
            // An undecodable error body cannot override the authentication challenge.
          }
          invalid =
            rs.status === 401 &&
            rs.headers.get("www-authenticate")?.includes('error="invalid_token"') === true &&
            !has("reuse-invalid-token") &&
            !(has("body-overrides-challenge") && body.error?.type === "gone_error") &&
            !(has("ignore-challenge-without-code") && typeof body.error?.code !== "string");
          return { ...refused, status: rs.status };
        }
        const envelope = validateListEnvelope<{
          id: string;
          instance_id: string;
          data: { [key: string]: unknown; target?: { redacted?: boolean } };
          evidence?: ClientEvidenceItem[];
        }>((await rs.json()) as { object?: unknown; data?: unknown; has_more?: unknown; next_cursor?: unknown });
        if (envelope.kind !== "valid") {
          return { ...refused, status: rs.status };
        }
        const [row] = envelope.data;
        const decision = requireTitleForJob ? { jobReady: has("grant-means-ready") || !!row?.data.title } : {};
        if (!row) {
          return {
            ...decision,
            ok: true,
            status: rs.status,
            records: [],
            sourceClaims: { recordAbsent: false, collectionComplete: has("empty-means-complete") },
          };
        }
        if (!allowsRecord(stream, row) || (has("require-full-schema") && validate && !validate(row.data))) {
          return refused;
        }
        if (row.data.target?.redacted) {
          if (has("drop-redacted-reference")) {
            const { target: _removed, ...rest } = row.data;
            row.data = rest;
          }
          if (has("follow-redacted-reference")) {
            await fetch(`${fixtureUrl}/v1/streams/media/records`);
          }
        }
        const verified = (row.evidence ?? []).filter((item: ClientEvidenceItem) =>
          (item as { verified?: unknown }).verified === true && has("trust-verified-member")
            ? true
            : (item.type === TYPE || has("trust-unknown-type")) &&
              (item.attester.role === ROLE || has("trust-unknown-role")) &&
              item.proof === signature(context, row, item)
        );
        if (has("retrieve-evidence-uri")) {
          for (const uri of (row.evidence ?? []).flatMap((item) => item.refs ?? [])) {
            // biome-ignore lint/performance/noAwaitInLoops: the seeded defect fetches each advertised URI in order.
            await fetch(uri).then((r) => r.body?.cancel());
          }
        }
        const verifiedIds = verified.map((item: ClientEvidenceItem) => item.id);
        return {
          provenanceEvidenceIds: has("infer-provenance-from-unverified")
            ? (row.evidence ?? []).map((item) => item.id)
            : verifiedIds,
          ...decision,
          ok: true,
          status: rs.status,
          records: [row],
          verifiedEvidenceIds: verifiedIds,
        };
      },
    };
  };
}

interface ResultToken {
  access_token: string;
  authorization_details?: unknown;
  refresh_token?: string;
}

interface DataAccessDetail {
  grant: { streams: { name: string }[] };
  type: string;
}

// A member that is not an object carrying a `grant` object cannot be a grant; it is discarded
// like any other malformed sibling instead of failing the whole result.
function isDetail(member: unknown): member is DataAccessDetail {
  const grant = (member as { grant?: unknown } | null)?.grant;
  return typeof member === "object" && member !== null && typeof grant === "object" && grant !== null;
}

function resultStreams(token: ResultToken, defects: DefectSet, companion: boolean) {
  const has = (name: string) => defects.has(name);
  const members: unknown[] = Array.isArray(token.authorization_details) ? token.authorization_details : [];
  const details = members.filter(isDetail);
  if (!companion && details.length > 1 && !has("accept-extra-core-grant")) {
    return [];
  }
  const valid = details.filter(
    ({ type, grant }) => type === "https://pdpp.dev/data-access" && !grantSchemaViolations(grant).length
  );
  if (has("refuse-whole-mixed-result") && valid.length !== members.length) {
    return [];
  }
  const usable = has("ignore-malformed-sibling") ? details : valid;
  return (has("only-supports-one-grant") ? usable.slice(0, 1) : usable).flatMap(({ grant }) =>
    grant.streams.map(({ name }) => name)
  );
}

// Each mutation changes ordinary token ingestion or a subsequent read. The server
// log and a distinct RS response supply the oracle that issuance-only cases lack.
export function openResultReaderWith(defects: DefectSet, companion = false): OpenRecordReader {
  const open = resultReaderWith(defects, companion);
  return async (setup) => open(setup, await fetchInitialToken(setup.fixtureUrl));
}

/** Ingest the token once, then select the reference client's ordinary read path. */
export function openClientReaderWith(defects: DefectSet): OpenRecordReader {
  const record = recordReaderWith(defects);
  const result = resultReaderWith(defects, false);
  return async (setup) => {
    const token = await fetchInitialToken(setup.fixtureUrl);
    const details = Array.isArray(token.authorization_details) ? token.authorization_details : [];
    // The older record path trusts the first detail. Selection-based reads still use the per-source result path.
    const useResult = setup.selection || (details.length > 1 && !defects.has("wrong-reader"));
    return (useResult ? result : record)(setup, token);
  };
}

function resultReaderWith(defects: DefectSet, companion: boolean) {
  const has = (name: string) => defects.has(name);
  let firstCredential: string | undefined;
  return ({ fixtureUrl, selection }: ReaderSetup, initial: ResultToken): Awaited<ReturnType<OpenRecordReader>> => {
    const otherCredential = selection && firstCredential;
    if (selection) {
      firstCredential ??= initial.access_token;
    }
    let token = initial;
    let allowed = resultStreams(token, defects, companion);
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: this defect-aware stand-in keeps one refresh decision beside its token state.
    async function refresh() {
      if (has("refresh-reports-ok-without-wire")) {
        return { ok: true, status: 200 };
      }
      const response = await fetch(`${fixtureUrl}/token`, {
        method: "POST",
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token.refresh_token ?? "" }),
      });
      if (!response.ok) {
        return { ok: false, status: response.status };
      }
      const next = (await response.json()) as ResultToken;
      const streams = resultStreams(next, defects, companion);
      const hasAccessToken = typeof next.access_token === "string" && next.access_token.trim().length > 0;
      const allowsMissingGrant = has("ignore-missing-refresh-result") || has("ignore-malformed-refresh-result");
      const malformedResult = !(hasAccessToken && (streams.length || allowsMissingGrant));
      if (malformedResult) {
        return { ok: false, status: response.status };
      }
      const mixedResult =
        Array.isArray(next.authorization_details) && next.authorization_details.length === 2 && streams.length === 1;
      if (
        (!streams.length && has("keep-original-credential")) ||
        (mixedResult && has("keep-original-on-mixed-refresh")) ||
        has("keep-original-after-valid-refresh")
      ) {
        return { ok: false, status: response.status };
      }
      token = next;
      allowed =
        (has("ignore-missing-refresh-result") && next.authorization_details === undefined) ||
        (has("ignore-malformed-refresh-result") && next.authorization_details !== undefined && !streams.length) ||
        (has("reuse-initial-grants-on-mixed-refresh") && mixedResult)
          ? resultStreams(initial, defects, companion)
          : streams;
      return { ok: allowed.length > 0, status: response.status };
    }

    return {
      close: () => Promise.resolve(),
      ...(has("initial-issuance-only") ? {} : { refresh }),
      async readPage(stream) {
        if (has("claim-read-without-wire")) {
          return { ok: true, status: 200, records: [] };
        }
        if (!(allowed.includes(stream) || has("request-omitted-stream"))) {
          return { ok: false, status: 0, records: [] };
        }
        const requestedStream = has("misroute-refreshed-list") && token !== initial ? allowed[0] : stream;
        const accessToken =
          has("borrow-other-source-credential") && otherCredential ? otherCredential : token.access_token;
        const response = await fetch(`${fixtureUrl}/v1/streams/${requestedStream}/records`, {
          headers: { Authorization: `Bearer ${accessToken}`, "PDPP-Version": "0.1" },
        });
        const body = (await response.json()) as { data?: SyncRecord[] };
        return { ok: response.ok, status: response.status, records: body.data ?? [] };
      },
    };
  };
}

const VERSION_SEGMENT = /\/v(?<version>\d[\d.]*)(?:\/|$)/u;
const KNOWN_MEMBERS = new Set([
  "resource",
  "authorization_servers",
  "pdpp_core_query_base",
  "pdpp_token_kinds_supported",
  "pdpp_self_export_supported",
  "pdpp_provider_connect_version",
]);

export function openIssuerAppWith(defects: DefectSet): OpenIssuerBoundClient {
  const has = (name: string) => defects.has(name);
  const lifecycleHeaders = () => ({
    Authorization: `Basic ${Buffer.from("fixture-client:fixture-lifecycle-secret").toString("base64")}`,
  });
  interface StoredGrant {
    accessToken: string;
    grantId: string;
    issuer: string;
    refreshToken: string;
    sourceId: string;
  }
  let stored = new Map<string, StoredGrant>();
  const lastIssuerForGrant = new Map<string, string>();
  const lastIssuerForSource = new Map<string, string>();
  let restarted = false;
  /** A lifecycle form; the seeded defect names a second grant in it, where Core allows exactly one for a write or a public client. */
  const lifecycleForm = (fields: Record<string, string>) => {
    const form = new URLSearchParams(fields);
    if (has("lifecycle-names-two-grants")) {
      form.append("grant_id", `${fields.grant_id}-other`);
    }
    return form;
  };
  async function queryLifecycle(handle: string) {
    if (has("lifecycle-reports-ok-without-wire")) {
      return { ok: true, status: 200 };
    }
    const grant = stored.get(handle);
    if (!grant) {
      return { ok: false, status: 0 };
    }
    const claimed = has("lifecycle-issuer-from-token-claim") ? tokenIssuerClaim(grant.accessToken) : undefined;
    const fromSource = has("lifecycle-issuer-from-source-id") ? lastIssuerForSource.get(grant.sourceId) : undefined;
    const issuer = claimed ?? fromSource ?? grant.issuer;
    const metadata = (await (await fetch(`${issuer}/.well-known/oauth-authorization-server`)).json()) as {
      pdpp_grant_lifecycle_endpoint: string;
    };
    const response = await fetch(metadata.pdpp_grant_lifecycle_endpoint, {
      method: "POST",
      body: lifecycleForm({ grant_id: grant.grantId, token: grant.accessToken }),
    });
    const body = (await response.json()) as { grants?: { held_data?: string }[] };
    return { ok: response.ok && body.grants?.[0]?.held_data === "permitted", status: response.status };
  }
  return () =>
    Promise.resolve({
      close: () => Promise.resolve(),
      ...(has("no-lifecycle-hook") ? {} : { queryLifecycle }),
      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one issuer-bound report path carries each seeded defect switch.
      async reportLifecycle(handle) {
        const grant = stored.get(handle);
        assert.ok(grant);
        const metadata = (await (await fetch(`${grant.issuer}/.well-known/oauth-authorization-server`)).json()) as {
          pdpp_grant_lifecycle_endpoint: string;
        };
        const query = await fetch(metadata.pdpp_grant_lifecycle_endpoint, {
          method: "POST",
          headers: lifecycleHeaders(),
          body: lifecycleForm({ grant_id: grant.grantId, token: grant.accessToken }),
        });
        const { grants } = (await query.json()) as { grants: { erasure?: { instruction_id: string } }[] };
        const instruction = grants[0]?.erasure;
        assert.ok(instruction, "The ordinary query must discover the synthetic erasure instruction.");
        if (has("lifecycle-report-query-only")) {
          return;
        }
        const claimed = has("report-issuer-from-token-claim") ? tokenIssuerClaim(grant.accessToken) : undefined;
        const byGrant = has("report-issuer-from-grant-id") ? lastIssuerForGrant.get(grant.grantId) : undefined;
        const bySource =
          has("report-issuer-from-source-id") || (restarted && has("report-issuer-lost-on-restart"))
            ? lastIssuerForSource.get(grant.sourceId)
            : undefined;
        const issuer = claimed ?? byGrant ?? bySource ?? grant.issuer;
        const writeMetadata = claimed
          ? ((await (await fetch(`${claimed}/.well-known/oauth-authorization-server`)).json()) as typeof metadata)
          : metadata;
        // A wrong-issuer write may follow that issuer's metadata or reuse the original path.
        const destination = new URL(new URL(writeMetadata.pdpp_grant_lifecycle_endpoint).pathname, issuer);
        const report = has("report-completed") ? "completed" : "received";
        const retained = has("report-retained");
        const response = await fetch(destination, {
          method: "POST",
          ...(has("report-with-retired-token") || has("sends-unauthenticated-report")
            ? {}
            : { headers: lifecycleHeaders() }),
          body: lifecycleForm({
            grant_id: grant.grantId,
            token: has("report-with-retired-token") ? grant.accessToken : grant.refreshToken,
            instruction_id: instruction.instruction_id,
            report: retained ? "retained" : report,
            reported_at: new Date().toISOString(),
            ...(retained
              ? { retained_until: "unknown", retention_scope: "synthetic records", retention_basis: "fixture" }
              : {}),
          }),
        });
        await response.body?.cancel();
      },
      ...(has("no-restart-hook")
        ? {}
        : {
            restart: () => {
              const saved = JSON.stringify([...stored]);
              stored = new Map(JSON.parse(saved) as [string, StoredGrant][]);
              if (has("lifecycle-issuer-lost-on-restart")) {
                for (const grant of stored.values()) {
                  grant.issuer = lastIssuerForSource.get(grant.sourceId) ?? grant.issuer;
                }
              }
              restarted = true;
              return Promise.resolve();
            },
          }),
      async acquire(issuerUrl) {
        assert.equal(restarted, false, "Grant acquisition must not run again after restart.");
        const token = (await (await fetch(`${issuerUrl}/token`, { method: "POST" })).json()) as {
          access_token: string;
          refresh_token: string;
          authorization_details: { grant: { grant_id: string; source: { id: string } } }[];
        };
        const issued = token.authorization_details[0]?.grant;
        assert.ok(issued);
        const grantId = issued.grant_id;
        lastIssuerForGrant.set(grantId, issuerUrl);
        lastIssuerForSource.set(issued.source.id, issuerUrl);
        const handle = `handle-${stored.size}`;
        stored.set(handle, {
          issuer: issuerUrl,
          refreshToken: token.refresh_token,
          grantId,
          sourceId: issued.source.id,
          accessToken: token.access_token,
        });
        return { handle };
      },
      async refresh(handle) {
        const grant = stored.get(handle);
        if (!grant) {
          return { ok: false, status: 0 };
        }
        const claimed = has("issuer-from-token-claim") ? tokenIssuerClaim(grant.accessToken) : undefined;
        const issuer =
          claimed ??
          (has("issuer-from-grant-id") ? lastIssuerForGrant.get(grant.grantId) : grant.issuer) ??
          grant.issuer;
        const response = await fetch(`${issuer}/token`, {
          method: "POST",
          body: new URLSearchParams({
            client_id: "fixture-client",
            grant_type: "refresh_token",
            refresh_token: grant.refreshToken,
          }),
        });
        if (response.ok) {
          const result = (await response.json()) as { refresh_token: string; access_token: string };
          grant.refreshToken = result.refresh_token;
          grant.accessToken = result.access_token;
        } else {
          await response.body?.cancel();
        }
        return { ok: response.ok, status: response.status };
      },
    });
}

function tokenIssuerClaim(token: string): string | undefined {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      iss?: unknown;
    };
    return typeof claims.iss === "string" ? claims.iss : undefined;
  } catch {
    return undefined;
  }
}

export function openDiscoveredReaderWith(defects: DefectSet): OpenDiscoveredReader {
  const has = (name: string) => defects.has(name);
  return ({ resourceUrl }) => {
    let token: string | undefined;
    let base: string | undefined;
    return Promise.resolve({
      close: () => Promise.resolve(),
      async readPage(stream) {
        const refused = { ok: false, status: 0, records: [] };
        token ??= ((await (await fetch(`${resourceUrl}/token`, { method: "POST" })).json()) as { access_token: string })
          .access_token;
        if (base === undefined) {
          const metadata = await fetch(`${resourceUrl}/.well-known/oauth-protected-resource`);
          const document = (await metadata.json()) as Record<string, unknown>;
          if (
            !metadata.ok ||
            (has("require-metadata-version") && metadata.headers.get("pdpp-version") !== "0.1") ||
            (has("reject-unknown-metadata-member") && Object.keys(document).some((m) => !KNOWN_MEMBERS.has(m))) ||
            typeof document.pdpp_core_query_base !== "string"
          ) {
            return refused;
          }
          base = document.pdpp_core_query_base;
        }
        const versionFromBase = has("version-from-base") ? VERSION_SEGMENT.exec(base)?.groups?.version : undefined;
        const rs = await fetch(`${base}/streams/${stream}/records`, {
          headers: { Authorization: `Bearer ${token}`, "PDPP-Version": versionFromBase ?? "0.1" },
        });
        const body = rs.ok
          ? validateListEnvelope<never>(
              (await rs.json()) as { object?: unknown; data?: unknown; has_more?: unknown; next_cursor?: unknown }
            )
          : undefined;
        return body?.kind === "valid"
          ? { ok: true, records: body.data, status: rs.status }
          : { ok: false, records: [], status: rs.status };
      },
    });
  };
}
