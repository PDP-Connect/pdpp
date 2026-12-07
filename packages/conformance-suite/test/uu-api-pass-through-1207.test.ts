// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The pass-through held-data cases run through the UU API adapter against a model of UU API's own routes.
// The model follows the product code at the pinned commit (src/server/pdpp/access.ts `callWithGrant` and
// `mapCallError`, src/server/pdpp/lifecycle.ts `syncGrantLifecycle`, `reportErasure`, `disconnectGrant`, and
// src/server/connect/connections.ts), so each outcome here is what the code predicts, not an observation of
// the real service. The real service is run separately.

import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { createServer } from "node:http";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import type { UuApiGrantSeed } from "../src/targets/uu-api-adapter.ts";
import { createUuApiAdapter, decryptUuApiToken } from "../src/targets/uu-api-adapter.ts";
import { HELD_DATA_RETAINED_CASES } from "../src/tests/held-data-family-held.ts";

const KEY = Buffer.alloc(32, 9).toString("base64");

interface Entry {
  erasure?: { instruction_id?: string };
  error?: string;
  read_state?: string;
}

interface Stored {
  disposition: "keep" | "delete";
  readonly seed: UuApiGrantSeed;
  status: "active" | "unknown" | "revoked" | "expired";
  readonly token: string;
}

const body = async (request: IncomingMessage): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
};

const postForm = (url: string, form: Record<string, string>) =>
  fetch(url, { body: new URLSearchParams(form), method: "POST" });

async function startModel() {
  const grants = new Map<string, Stored>();
  const refuse = (status: number, code: string) => ({ body: { error: { code } }, status });

  /** `queryGrantLifecycle`: a transport failure or non-2xx answer throws. */
  async function query(g: Stored) {
    const response = await postForm(g.seed.lifecycleEndpoint, {
      grant_id: g.seed.grantId,
      token: g.token,
      token_type_hint: "access_token",
    });
    if (!response.ok) {
      throw new Error(`lifecycle ${response.status}`);
    }
    const [entry] = ((await response.json()) as { grants?: Entry[] }).grants ?? [];
    return entry && !entry.error ? entry : undefined;
  }

  /** `syncGrantLifecycle` with `failClosed`: an unanswered query leaves the grant `unknown`. */
  async function sync(g: Stored) {
    try {
      const answer = await query(g);
      if (answer) {
        const next: Partial<Record<string, Stored["status"]>> = {
          active: "active",
          expired: "expired",
          revoked: "revoked",
          window_closed: "active",
        };
        g.status = next[answer.read_state ?? ""] ?? g.status;
      }
    } catch {
      g.status = "unknown";
    }
  }

  const ended = (g: Stored) =>
    g.status === "unknown"
      ? refuse(503, "lifecycle_unavailable")
      : refuse(403, g.status === "expired" ? "consent_expired" : "consent_revoked");

  async function records(g: Stored, stream: string) {
    if (g.status === "unknown") {
      await sync(g);
    }
    if (g.status !== "active") {
      return ended(g);
    }
    // No refresh token is seeded, so a refusal goes straight to `mapCallError`.
    const rs = await fetch(`${g.seed.coreQueryBaseUrl}/streams/${stream}/records`, {
      headers: { Authorization: `Bearer ${g.token}`, "PDPP-Version": "0.1" },
    });
    if (rs.status === 401) {
      await sync(g);
      return g.status === "active" ? refuse(403, "grant_invalid") : ended(g);
    }
    if (!rs.ok) {
      return refuse(502, "vana_rejected");
    }
    const page = (await rs.json()) as { data: { id: string }[] };
    return { body: { records: page.data.map(({ id }) => ({ id })) }, status: 200 };
  }

  const isDate = (value: unknown) => typeof value === "string" && !Number.isNaN(Date.parse(value));

  async function erasureReceipt(g: Stored, input: Record<string, unknown>) {
    const kind = input.report;
    if (kind !== "received" && kind !== "completed" && kind !== "retained") {
      return refuse(400, "invalid_request");
    }
    if (
      (input.reported_at !== undefined && !isDate(input.reported_at)) ||
      (kind === "retained" && !isDate(input.retained_until))
    ) {
      return refuse(400, "invalid_request");
    }
    const instruction = (await query(g).catch(() => undefined))?.erasure?.instruction_id as string | undefined;
    if (!instruction) {
      return refuse(409, "no_erasure_instruction");
    }
    const credential = typeof input.recovery_token === "string" ? input.recovery_token : g.token;
    const response = await postForm(g.seed.lifecycleEndpoint, {
      grant_id: g.seed.grantId,
      instruction_id: instruction,
      report: kind,
      reported_at: (input.reported_at as string | undefined) ?? new Date().toISOString(),
      token: credential,
      ...(kind === "retained"
        ? {
            retained_until: input.retained_until as string,
            ...(input.retention_basis ? { retention_basis: input.retention_basis as string } : {}),
            ...(input.retention_scope ? { retention_scope: input.retention_scope as string } : {}),
          }
        : {}),
    });
    const [entry] = response.ok ? (((await response.json()) as { grants?: Entry[] }).grants ?? []) : [];
    return entry && !entry.error ? { body: { grant: {} }, status: 200 } : refuse(409, "lifecycle_recovery_required");
  }

  /** `disconnectGrant`: the grant is revoked here first, whatever the AS answers. */
  async function disconnect(g: Stored, input: Record<string, unknown>) {
    if (input.disposition !== "keep" && input.disposition !== "delete") {
      return refuse(400, "disposition_required");
    }
    g.status = "revoked";
    g.disposition = input.disposition;
    const reportedAt = new Date().toISOString();
    try {
      if (input.disposition === "delete") {
        await postForm(g.seed.lifecycleEndpoint, {
          grant_id: g.seed.grantId,
          pdpp_disposition: "delete",
          reported_at: reportedAt,
          token: g.token,
          token_type_hint: "access_token",
        });
      }
      await postForm(g.seed.revocationEndpoint, {
        client_id: g.seed.clientId,
        token: g.token,
        token_type_hint: "access_token",
        ...(input.disposition === "delete" ? { pdpp_disposition: "delete", reported_at: reportedAt } : {}),
      });
    } catch {
      // The grant stays ended here.
    }
    return { body: { connection_id: "model", grants: [] }, status: 200 };
  }

  async function route_(
    g: Stored,
    route: string | undefined,
    stream: string | undefined,
    request: IncomingMessage
  ): Promise<{ body: unknown; status: number }> {
    if (route === "records") {
      return await records(g, stream ?? "");
    }
    if (route === "erasure-receipt") {
      return await erasureReceipt(g, await body(request));
    }
    if (route === "disconnect") {
      return await disconnect(g, await body(request));
    }
    return refuse(404, "not_found");
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://model.invalid");
    const [, , , , , id, route, stream] = url.pathname.split("/");
    const g = grants.get(decodeURIComponent(id ?? ""));
    const result = g ? await route_(g, route, stream, request) : refuse(404, "not_found");
    response.writeHead(result.status, { "content-type": "application/json" });
    response.end(JSON.stringify(result.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    seedGrant: (seed: UuApiGrantSeed, ciphertext: string) => {
      const connectionId = `conn_${grants.size + 1}`;
      grants.set(connectionId, {
        disposition: "keep",
        seed,
        status: "active",
        token: decryptUuApiToken(ciphertext, KEY),
      });
      return Promise.resolve({ connectionId });
    },
  };
}

/** What UU API's code does for each case the pass-through variant judges. */
const PREDICTED: readonly (readonly [string, "pass" | "fail" | "not-verified"])[] = [
  // A refused read goes to the lifecycle query inside the same request; the next read asks again before the RS.
  ["CL-9/before-use-after-token-expiry", "pass"],
  ["CL-9/before-use-after-family-loss", "pass"],
  ["CL-9/before-use-after-grant-revoked", "pass"],
  // The refusal alone never ends the grant here: `unknown` until the AS says so, then reads resume.
  ["CL-9/classification-after-token-expiry", "pass"],
  ["CL-9/classification-after-family-loss", "pass"],
  ["CL-9/classification-after-grant-revoked", "pass"],
  // After a refusal and an unanswered query the grant is `unknown`, and reads fail closed until the AS answers.
  ["CL-21/C1a-failed-query-does-not-stop-permitted-use", "fail"],
  // Authorization needs UU API's Account flow, which this model does not stand in for.
  ["CL-20/first-use-requires-a-positive-assessment", "not-verified"],
  // `reportErasure` forwards `reported_at` unchanged and relays each report kind.
  ["CL-22/C4-received-report-gives-first-receipt", "pass"],
  ["CL-22/C4-client-reports-receipt-and-deletion-completion", "pass"],
  // `disconnectGrant` saves the grant revoked before it calls the AS.
  ["CL-25/P4-client-deletion-starts-while-as-unreachable", "pass"],
  // Nothing in the read path looks at a grant's retention terms.
  ["CL-23/invalid-retention-duration-is-already-due", "fail"],
  // `dateString` refuses a `retained_until` that is not an RFC 3339 date-time, so an event end never reaches the AS.
  ["CL-23/C9-retained-report-carries-event-end", "fail"],
  ["CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition", "not-verified"],
];

for (const [caseId, expected] of PREDICTED) {
  test(`UU API pass-through ${caseId}: its code predicts ${expected}`, async () => {
    const entry = HELD_DATA_RETAINED_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(entry, caseId);
    const model = await startModel();
    const adapter = createUuApiAdapter({
      appKey: "uu_test_sk_model",
      baseUrl: model.baseUrl,
      commit: "841e880",
      encryptionKey: KEY,
      seedGrant: model.seedGrant,
    });
    try {
      const family = adapter.families?.heldData;
      assert.ok(family);
      const result = await runFamilyCase(entry, { families: { heldData: family } });
      assert.equal(result.outcome, expected, JSON.stringify(result).slice(0, 700));
    } finally {
      await adapter.teardown();
      await model.close();
    }
  });
}
