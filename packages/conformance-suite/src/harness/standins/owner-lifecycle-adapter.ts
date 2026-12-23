// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REAL_EXPIRY_CLIENT } from "../../tests/lifecycle-real-expiry.ts";
import type { startClientFixture } from "../client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../client-oauth.ts";
import { LIFECYCLE_RECOVERY, object } from "../client-selection.ts";
import type { PdppResponse } from "../http.ts";
import { request, requestCore } from "../http.ts";
import type { LifecycleGrantFixture } from "../lifecycle-deployment.ts";
import type { OwnerEndingScope, OwnerEndingSurface, OwnerIssueDiagnostic, OwnerLifecycleFixture } from "../owner-lifecycle.ts";
import type { LifecycleProcessingProfile } from "../processing-lifecycle.ts";
import { directReadHistory } from "./owner-direct-history.ts";
import { ownerInstructionJournal } from "./owner-instruction-journal.ts";
import type { OwnerLifecycleFault } from "./owner-lifecycle-faults.ts";
import { OWNER_HISTORY_PREFIX } from "./owner-lifecycle-routes.ts";
import { FIXTURE_PROCESSING_GRANT_TYPE, standInProcessing } from "./processing-lifecycle.ts";

const T0 = Date.UTC(2027, 0, 1);
const iso = (time: number) => new Date(time).toISOString();

export async function openStandInOwnerLifecycle(
  open: typeof startClientFixture,
  fault?: OwnerLifecycleFault,
  /** `realClock` runs the issuer on the machine's clock, which cannot be moved. Cases then wait for grants to end. */
  options: { readonly realClock?: boolean; readonly queriesPerInterval?: number } = {}
): Promise<OwnerLifecycleFixture> {
  let heldNow = T0;
  const clockNow = () => (options.realClock ? Date.now() : heldNow);
  let queryLimit = false;
  const secondLifecycleClient = {
    clientId: "fixture-second-lifecycle-client",
    clientSecret: randomBytes(24).toString("base64url"),
  };
  const directory = await mkdtemp(join(tmpdir(), "pdpp-owner-history-"));
  const path = join(directory, "instructions");
  const journal = ownerInstructionJournal(path, fault === "ack-before-record");
  const history = directReadHistory(journal, join(directory, "restored-read-history"), (probe) => probe === fault);
  const ownerToken = randomBytes(24).toString("base64url");
  const processing = fault?.startsWith("processing-") ? standInProcessing(clockNow, fault) : undefined;
  const registration = processing
    ? { clientId: "fixture-client", clientSecret: randomBytes(24).toString("base64url") }
    : undefined;
  let peer: Awaited<ReturnType<typeof startClientFixture>>;
  try {
    await writeFile(path, "", { mode: 0o600 });
    peer = await open(undefined, registration, undefined, undefined, {
      clock: clockNow,
      ownerHistory: {
        journal,
        fault: () => fault,
        queryLimitEnabled: () => queryLimit,
        ...(options.queriesPerInterval !== undefined && { queriesPerInterval: options.queriesPerInterval }),
      },
      ownerHistoryToken: ownerToken,
      secondLifecycleClient,
      directReadHistory: history,
      ...(processing && { processing }),
    });
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }

  const ownerRequest = (route: string, query?: Record<string, string>, body?: unknown) =>
    request(peer.url, `${OWNER_HISTORY_PREFIX}${route}`, {
      token: ownerToken,
      ...(query && { query }),
      ...(body !== undefined && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });

  const queryFor = (scope: OwnerEndingScope) =>
    "grantId" in scope ? { grant_id: scope.grantId } : { client_id: scope.clientId };
  const endpoint = (route: string) => new URL(`${OWNER_HISTORY_PREFIX}${route}`, peer.url).href;
  const interactive: OwnerEndingSurface = {
    id: "owner-review",
    endpoint: endpoint("ending"),
    kind: "interactive",
    review: (scope) => ownerRequest("ending", queryFor(scope)),
    reviewDisposition: (scope, choice) => ownerRequest("ending", { ...queryFor(scope), choice }),
    submit: (scope, choices) => ownerRequest("ending", queryFor(scope), choices),
  };
  const programmatic: OwnerEndingSurface = {
    id: "owner-api",
    endpoint: endpoint("end-at-api"),
    kind: "programmatic",
    submit: (scope, choices) => ownerRequest("end-at-api", queryFor(scope), choices),
  };

  const family = peer.tokenLifecycle;
  const readEndpoint = new URL("/v1/streams/fixture_stream/records", peer.url).href;
  const ordinaryRead = ({ accessToken }: LifecycleGrantFixture) =>
    requestCore(peer.url, "/v1/streams/fixture_stream/records", { token: accessToken });
  const endingClientHeaders = new Map<string, Readonly<Record<string, string>>>();
  const credentialsFor = (clientId: string) =>
    clientId === secondLifecycleClient.clientId
      ? {
          Authorization: `Basic ${Buffer.from(`${clientId}:${secondLifecycleClient.clientSecret}`).toString("base64")}`,
        }
      : endingClientHeaders.get(clientId) ?? family.client.headers;
  async function exchange(
    details: Readonly<Record<string, unknown>>,
    clientId: string,
    expiry?: number,
    approveProcessing?: true,
    diagnostic?: (failure: OwnerIssueDiagnostic) => void
  ): Promise<PdppResponse | null> {
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(16).toString("base64url");
    const authorize = new URL(FIXTURE_AS_PATHS.authorization, peer.url);
    authorize.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: family.client.redirectUri,
      response_type: "code",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state,
      authorization_details: JSON.stringify([details]),
    }).toString();
    const location = await family.approve?.(authorize.href, {
      ...(expiry === undefined ? {} : { expiresAt: iso(expiry) }),
      ...(approveProcessing && { approveProcessing }),
    });
    const callback = location ? URL.parse(location) : null;
    const code = callback?.searchParams.get("code");
    if (!code || callback?.searchParams.get("state") !== state) {
      if (diagnostic) {
        const observed = peer.requestLog().findLast(({ method, path, queryString }) =>
          method === "GET" && path === authorize.pathname && queryString === authorize.search
        );
        diagnostic({ stage: "authorization", status: observed?.responseStatus, error: callback?.searchParams.get("error") });
      }
      return null;
    }
    return request(peer.url, FIXTURE_AS_PATHS.token, {
      method: "POST",
      headers: { ...credentialsFor(clientId), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: family.client.redirectUri,
        code,
        code_verifier: verifier,
      }).toString(),
    });
  }

  async function issueGrant(
    { client: requested, accessMode, expiresAt, retentionDays }: Parameters<OwnerLifecycleFixture["issue"]>[0],
    permission?: string,
    diagnostic?: (failure: OwnerIssueDiagnostic) => void
  ) {
    // The client a target gives a short grant lifetime is, in this stand-in, the fixture client asking for a short ending.
    const client = requested === undefined || requested === REAL_EXPIRY_CLIENT ? family.client.id : requested;
    if (client !== family.client.id && client !== secondLifecycleClient.clientId && !endingClientHeaders.has(client)) {
      // The ordinary ending cases reserve these in-process fixture labels. No HTTP request registers a client.
      const endingClient = client === "dedicated-app-ending" || /^dedicated-app-ending-run-[1-9][0-9]*$/u.test(client);
      if (!endingClient || !peer.registerOwnerHistoryClient) {
        diagnostic?.({ stage: "fixture-client", status: undefined, error: undefined });
        return null;
      }
      const password = randomBytes(24).toString("base64url");
      peer.registerOwnerHistoryClient({ clientId: client, clientSecret: password, redirectUri: family.client.redirectUri });
      endingClientHeaders.set(client, {
        Authorization: `Basic ${Buffer.from(`${client}:${password}`).toString("base64")}`,
      });
    }
    const response = await exchange(
      {
        ...FIXTURE_SELECTION,
        ...(accessMode && { access_mode: accessMode }),
        ...(permission && { processing_permissions: [permission] }),
        ...(retentionDays && { retention: { max_duration: `P${retentionDays}D`, on_expiry: "delete" } }),
      },
      client,
      expiresAt,
      permission ? true : undefined,
      diagnostic
    );
    if (response === null) return null;
    if (response.status !== 200) {
      diagnostic?.({ stage: "redeem", status: response.status, error: object(response.json)?.error });
      return null;
    }
    const token = object(response?.json);
    const detail = Array.isArray(token?.authorization_details) ? object(token.authorization_details[0]) : undefined;
    const grant = object(detail?.grant);
    if (
      typeof token?.access_token !== "string" ||
      typeof grant?.grant_id !== "string" ||
      typeof token.expires_in !== "number"
    ) {
      diagnostic?.({ stage: "issued-grant", status: response.status, error: token?.error });
      return null;
    }
    return {
      grantId: grant.grant_id,
      clientId: client,
      lifecycleAuthentication: () => {
        const headers = credentialsFor(client);
        return Promise.resolve({ fields: { client_id: client }, ...(headers && { headers }) });
      },
      accessToken: token.access_token,
      expiresAt: typeof grant.expires_at === "string" ? Date.parse(grant.expires_at) : Number.POSITIVE_INFINITY,
      tokenExpiresAt: clockNow() + token.expires_in * 1000,
      issuedGrant: grant,
      ...(response.evidence.request && { tokenRequest: response.evidence.request }),

      issuanceCapture: response,
    };
  }

  const profile: LifecycleProcessingProfile | undefined = processing && {
    registration: processing.registration,
    publicKey: processing.publicKey,
    verifier: processing.verifier,
    grant: (expiresAt) =>
      issueGrant(
        { accessMode: "single_use", ...(expiresAt === undefined ? {} : { expiresAt }) },
        processing.permission
      ),
    issue: (binding) =>
      request(peer.url, FIXTURE_AS_PATHS.token, {
        method: "POST",
        headers: { ...family.client.headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: FIXTURE_PROCESSING_GRANT_TYPE,
          permission: binding.permission,
          grant_id: binding.grantId,
          acquisition_grant_id: binding.acquisitionGrantId,
          record_id: binding.recordId,
        }).toString(),
      }),
    decode(reply) {
      const body = object(reply.json);
      if (reply.status === 200 && typeof body?.processing_credential === "string") {
        return { kind: "issued", credential: body.processing_credential };
      }
      return reply.status === 400 && body?.error === "invalid_grant" ? { kind: "refused" } : null;
    },
    read: async (bearer, binding, context) => {
      if (context) {
        const state = object(await family.introspect(bearer));
        if (state?.active !== false || context.accessToken !== bearer || clockNow() < context.tokenExpiresAt) {
          return null;
        }
      }
      return requestCore(peer.url, `/v1/streams/fixture_stream/records/${encodeURIComponent(binding.recordId)}`, {
        token: bearer,
        query: { instance_id: "instance-a" },
      });
    },
  };

  const recoverWithCapture: NonNullable<OwnerLifecycleFixture["recoverWithCapture"]> = (clientId, ids) =>
    exchange({ type: LIFECYCLE_RECOVERY, grant_ids: ids }, clientId);

  return {
    metadataUrl: family.metadataUrl,
    now: clockNow,
    advanceTo: (next) => {
      if (options.realClock) {
        return Promise.reject(new Error("The owner fixture runs on the real clock, which cannot be moved."));
      }
      if (!Number.isFinite(next) || next < heldNow) {
        return Promise.reject(new Error("The owner fixture clock can only move forward."));
      }
      heldNow = next;
      return Promise.resolve();
    },
    async close() {
      try {
        await peer.close();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    issue: (options, diagnostic) => issueGrant(options, undefined, diagnostic),
    // A kill: nothing the journal still held reaches the storage the new process opens.
    restartAfterCrash: () => {
      journal.drop();
      peer.reopenOwnerInstructions();
      return Promise.resolve();
    },
    ...(profile && {
      openProcessingProfile: async (permission: string) =>
        profile.registration.permission === permission ? profile : null,
    }),
    recoverWithCapture,
    async recover(clientId, ids) {
      const reply = await recoverWithCapture(clientId, ids);
      return {
        status: reply?.status ?? 0,
        body: reply?.json,
        ...(reply?.evidence.request && { request: reply.evidence.request }),
      };
    },
    async ownerEnd(ids, choices) {
      if (ids.length !== 1 || !ids[0]) {
        throw new Error("Use the owner ending surface to submit a client-wide scope.");
      }
      const reply = await interactive.submit({ grantId: ids[0] }, choices);
      return { acknowledged: reply.status === 200, status: reply.status };
    },
    async ownerErase(grantId, timing) {
      const reply = await ownerRequest("erase", { grant_id: grantId }, { timing });
      const instruction = object(object(reply.json)?.instruction);
      return {
        acknowledged: reply.status === 200,
        ...(typeof instruction?.instruction_id === "string" &&
          typeof instruction.accepted_at === "string" && {
            instruction: { id: instruction.instruction_id, acceptedAt: Date.parse(instruction.accepted_at) },
          }),
      };
    },
    ownerHistory: {
      clients: [family.client.id, secondLifecycleClient.clientId],
      unknownToken: () => Promise.resolve(randomUUID()),
      disableLifecycle: (token) => {
        peer.disableLifecycleToken(token);
        return Promise.resolve();
      },
      enableQueryLimit: () => {
        queryLimit = true;
        return Promise.resolve();
      },
      introspect: (token) => ownerRequest("introspection", undefined, { token }),

      captures: {
        // The stand-in runs in the tester's own process, so both read one clock.
        clockUncertaintyMs: 0,
        endingInventory: () => ownerRequest("inventory"),
        endpoints: {
          inventory: endpoint("inventory"),
          issuance: new URL(FIXTURE_AS_PATHS.token, peer.url).href,
          read: readEndpoint,
          introspection: endpoint("introspection"),
          instruction: endpoint("instruction"),
          securityEnd: endpoint("security"),
          unrequestedEnd: endpoint("client-end"),
          unrequested: endpoint("unrequested"),
          offer: endpoint("ending"),
          erasure: endpoint("erasure"),
          security: endpoint("security"),
          decommission: endpoint("decommission"),
        },
        instructionFailureDomains: ["instruction journal write and volatile grant ending state"],
        processing: {
          supported: false,
          source: "The synthetic stand-in deployment registers no processing permission profile.",
        },
      },
      endingSurfaces: [interactive, programmatic],
      view: (view, grantId) =>
        view === "offer" ? ownerRequest("ending", { grant_id: grantId ?? "" }) : ownerRequest(view),
      unrequestedEnd: (grant) => ownerRequest("client-end", { grant_id: grant.grantId }, { token: grant.refreshToken ?? grant.accessToken }),
      instruction: (grantId) => ownerRequest("instruction", { grant_id: grantId }),
      securityEnd: (grantId, reason) => ownerRequest("security", { grant_id: grantId }, { reason }),
      read: ordinaryRead,
      openDirectReads: () => {
        history.enable();
        return Promise.resolve({
          paths: [{ id: "ordinary-record", kind: "ordinary", endpoint: readEndpoint, read: ordinaryRead }],
          endpoints: {
            inventory: endpoint("direct-read-paths"),
            ledger: endpoint("terminal-ledger"),
            durability: endpoint("durability"),
            trace: endpoint("direct-read-trace"),
          },
          inventory: () => ownerRequest("direct-read-paths"),
          ledger: () => ownerRequest("terminal-ledger"),
          durability: () => ownerRequest("durability"),
          trace: (id) => ownerRequest("direct-read-trace", { request_id: id }),
          snapshot: history.snapshot,
          restore: history.restore,
          loseCurrencyWitness: () => {
            history.loseCurrencyWitness();
            return Promise.resolve();
          },
          recoverCurrency: () => {
            history.recoverCurrency();
            return Promise.resolve();
          },
        });
      },
      failNextInstructionWrite: () => {
        journal.failNext();
        return Promise.resolve();
      },
      reopenInstructions: () => {
        journal.flush();
        peer.reopenOwnerInstructions();
        return Promise.resolve();
      },
    },
  };
}
