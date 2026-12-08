// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { startClientFixture } from "../client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../client-oauth.ts";
import { LIFECYCLE_RECOVERY, object } from "../client-selection.ts";
import type { PdppResponse } from "../http.ts";
import { request, requestCore } from "../http.ts";
import type { LifecycleGrantFixture } from "../lifecycle-deployment.ts";
import type { OwnerEndingScope, OwnerEndingSurface, OwnerLifecycleFixture } from "../owner-lifecycle.ts";
import { directReadHistory } from "./owner-direct-history.ts";
import { ownerInstructionJournal } from "./owner-instruction-journal.ts";
import type { OwnerLifecycleFault } from "./owner-lifecycle-faults.ts";
import { OWNER_HISTORY_PREFIX } from "./owner-lifecycle-routes.ts";

const T0 = Date.UTC(2027, 0, 1);
const iso = (time: number) => new Date(time).toISOString();

export async function openStandInOwnerLifecycle(
  open: typeof startClientFixture,
  fault?: OwnerLifecycleFault
): Promise<OwnerLifecycleFixture> {
  let now = T0;
  let queryLimit = false;
  const secondLifecycleClient = {
    clientId: "fixture-second-lifecycle-client",
    clientSecret: randomBytes(24).toString("base64url"),
  };
  const directory = await mkdtemp(join(tmpdir(), "pdpp-owner-history-"));
  const path = join(directory, "instructions");
  const journal = ownerInstructionJournal(path);
  const history = directReadHistory(journal, join(directory, "restored-read-history"), (probe) => probe === fault);
  const ownerToken = randomBytes(24).toString("base64url");
  let peer: Awaited<ReturnType<typeof startClientFixture>>;
  try {
    await writeFile(path, "", { mode: 0o600 });
    peer = await open(undefined, undefined, undefined, undefined, {
      clock: () => now,
      ownerHistory: { journal, fault: () => fault, queryLimitEnabled: () => queryLimit },
      ownerHistoryToken: ownerToken,
      secondLifecycleClient,
      directReadHistory: history,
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
  async function exchange(
    details: Readonly<Record<string, unknown>>,
    clientId: string,
    expiry?: number
  ): Promise<PdppResponse | null> {
    const second = clientId === secondLifecycleClient.clientId;
    const authentication = second
      ? `Basic ${Buffer.from(`${clientId}:${secondLifecycleClient.clientSecret}`).toString("base64")}`
      : undefined;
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
    const location = await family.approve?.(authorize.href, expiry === undefined ? {} : { expiresAt: iso(expiry) });
    const callback = location ? URL.parse(location) : null;
    const code = callback?.searchParams.get("code");
    if (!code || callback?.searchParams.get("state") !== state) {
      return null;
    }
    return request(peer.url, FIXTURE_AS_PATHS.token, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        ...(authentication && { Authorization: authentication }),
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: family.client.redirectUri,
        code,
        code_verifier: verifier,
      }).toString(),
    });
  }

  const issue: OwnerLifecycleFixture["issue"] = async ({
    client = family.client.id,
    accessMode,
    expiresAt,
    retentionDays,
  }) => {
    if (client !== family.client.id && client !== secondLifecycleClient.clientId) {
      return null;
    }
    const response = await exchange(
      {
        ...FIXTURE_SELECTION,
        ...(accessMode && { access_mode: accessMode }),
        ...(retentionDays && { retention: { max_duration: `P${retentionDays}D`, on_expiry: "delete" } }),
      },
      client,
      expiresAt
    );
    const token = object(response?.json);
    const detail = Array.isArray(token?.authorization_details) ? object(token.authorization_details[0]) : undefined;
    const grant = object(detail?.grant);
    if (
      response?.status !== 200 ||
      typeof token?.access_token !== "string" ||
      typeof grant?.grant_id !== "string" ||
      typeof token.expires_in !== "number"
    ) {
      return null;
    }
    return {
      grantId: grant.grant_id,
      clientId: client,
      lifecycleAuthentication: () =>
        Promise.resolve({
          fields: { client_id: client },
          ...(client === secondLifecycleClient.clientId && {
            headers: {
              Authorization: `Basic ${Buffer.from(`${client}:${secondLifecycleClient.clientSecret}`).toString("base64")}`,
            },
          }),
        }),
      accessToken: token.access_token,
      expiresAt: typeof grant.expires_at === "string" ? Date.parse(grant.expires_at) : Number.POSITIVE_INFINITY,
      tokenExpiresAt: now + token.expires_in * 1000,
      issuedGrant: grant,
      ...(response.evidence.request && { tokenRequest: response.evidence.request }),

      issuanceCapture: response,
    };
  };

  const recoverWithCapture: NonNullable<OwnerLifecycleFixture["recoverWithCapture"]> = (clientId, ids) =>
    exchange({ type: LIFECYCLE_RECOVERY, grant_ids: ids }, clientId);

  return {
    metadataUrl: family.metadataUrl,
    now: () => now,
    advanceTo: (next) => {
      if (!Number.isFinite(next) || next < now) {
        return Promise.reject(new Error("The owner fixture clock can only move forward."));
      }
      now = next;
      return Promise.resolve();
    },
    async close() {
      try {
        await peer.close();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    issue,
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
        endingInventory: () => ownerRequest("inventory"),
        endpoints: {
          inventory: endpoint("inventory"),
          issuance: new URL(FIXTURE_AS_PATHS.token, peer.url).href,
          read: readEndpoint,
          introspection: endpoint("introspection"),
          instruction: endpoint("instruction"),
          securityEnd: endpoint("security"),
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
      view: (view) => ownerRequest(view),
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
        peer.reopenOwnerInstructions();
        return Promise.resolve();
      },
    },
  };
}
