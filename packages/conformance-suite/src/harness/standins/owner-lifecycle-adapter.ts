// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { startClientFixture } from "../client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../client-oauth.ts";
import { LIFECYCLE_RECOVERY, object } from "../client-selection.ts";
import type { PdppResponse } from "../http.ts";
import { request, requestCore } from "../http.ts";
import type { OwnerEndingScope, OwnerEndingSurface, OwnerLifecycleFixture } from "../owner-lifecycle.ts";
import type { LifecycleProcessingProfile } from "../processing-lifecycle.ts";
import { ownerInstructionJournal } from "./owner-instruction-journal.ts";
import type { OwnerLifecycleFault } from "./owner-lifecycle-faults.ts";
import { OWNER_HISTORY_PREFIX } from "./owner-lifecycle-routes.ts";
import { FIXTURE_PROCESSING_GRANT_TYPE, standInProcessing } from "./processing-lifecycle.ts";

const T0 = Date.UTC(2027, 0, 1);
const iso = (time: number) => new Date(time).toISOString();

export async function openStandInOwnerLifecycle(
  open: typeof startClientFixture,
  fault?: OwnerLifecycleFault
): Promise<OwnerLifecycleFixture> {
  let now = T0;
  const directory = await mkdtemp(join(tmpdir(), "pdpp-owner-history-"));
  const path = join(directory, "instructions");
  const journal = ownerInstructionJournal(path);
  const ownerToken = randomBytes(24).toString("base64url");
  const processing = fault?.startsWith("processing-") ? standInProcessing(() => now, fault) : undefined;
  const registration = processing
    ? { clientId: "fixture-client", clientSecret: randomBytes(24).toString("base64url") }
    : undefined;
  let peer: Awaited<ReturnType<typeof startClientFixture>>;
  try {
    await writeFile(path, "", { mode: 0o600 });
    peer = await open(undefined, registration, undefined, undefined, {
      clock: () => now,
      ownerHistory: { journal, fault: () => fault },
      ownerHistoryToken: ownerToken,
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
  const interactive: OwnerEndingSurface = {
    kind: "interactive",
    review: (scope) => ownerRequest("ending", queryFor(scope)),
    reviewDisposition: (scope, choice) => ownerRequest("ending", { ...queryFor(scope), choice }),
    submit: (scope, choices) => ownerRequest("ending", queryFor(scope), choices),
  };
  const programmatic: OwnerEndingSurface = {
    kind: "programmatic",
    submit: (scope, choices) => ownerRequest("end-at-api", queryFor(scope), choices),
  };

  const family = peer.tokenLifecycle;
  async function exchange(
    details: Readonly<Record<string, unknown>>,
    expiry?: number,
    approveProcessing?: true
  ): Promise<PdppResponse | null> {
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(16).toString("base64url");
    const authorize = new URL(FIXTURE_AS_PATHS.authorization, peer.url);
    authorize.search = new URLSearchParams({
      client_id: family.client.id,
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
      return null;
    }
    return request(peer.url, FIXTURE_AS_PATHS.token, {
      method: "POST",
      headers: { ...family.client.headers, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: family.client.id,
        redirect_uri: family.client.redirectUri,
        code,
        code_verifier: verifier,
      }).toString(),
    });
  }

  async function issueGrant(
    { accessMode, expiresAt, retentionDays }: Parameters<OwnerLifecycleFixture["issue"]>[0],
    permission?: string
  ) {
    const response = await exchange(
      {
        ...FIXTURE_SELECTION,
        ...(accessMode && { access_mode: accessMode }),
        ...(permission && { processing_permissions: [permission] }),
        ...(retentionDays && { retention: { max_duration: `P${retentionDays}D`, on_expiry: "delete" } }),
      },
      expiresAt,
      permission ? true : undefined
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
      clientId: family.client.id,
      accessToken: token.access_token,
      expiresAt: typeof grant.expires_at === "string" ? Date.parse(grant.expires_at) : Number.POSITIVE_INFINITY,
      tokenExpiresAt: now + token.expires_in * 1000,
      issuedGrant: grant,
      ...(family.client.headers && {
        lifecycleAuthentication: () => Promise.resolve({ headers: family.client.headers ?? {} }),
      }),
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
        if (state?.active !== false || context.accessToken !== bearer || now < context.tokenExpiresAt) {
          return null;
        }
      }
      return requestCore(peer.url, `/v1/streams/fixture_stream/records/${encodeURIComponent(binding.recordId)}`, {
        token: bearer,
        query: { instance_id: "instance-a" },
      });
    },
  };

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
    issue: issueGrant,
    ...(profile && {
      openProcessingProfile: async (permission: string) =>
        profile.registration.permission === permission ? profile : null,
    }),
    async recover(_clientId, ids) {
      const reply = await exchange({ type: LIFECYCLE_RECOVERY, grant_ids: ids });
      return { status: reply?.status ?? 0, body: reply?.json };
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
      endingSurfaces: [interactive, programmatic],
      view: (view) => ownerRequest(view),
      instruction: (grantId) => ownerRequest("instruction", { grant_id: grantId }),
      securityEnd: (grantId, reason) => ownerRequest("security", { grant_id: grantId }, { reason }),
      read: ({ accessToken }) => requestCore(peer.url, "/v1/streams/fixture_stream/records", { token: accessToken }),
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
