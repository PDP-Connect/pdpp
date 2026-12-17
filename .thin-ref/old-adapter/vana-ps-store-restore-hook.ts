// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Operator control: stop the disposable server, put back an earlier copy of its authorization database, start it.
// Any operator of any product can do this, so it is an ordinary kit member. Nothing here touches product code.
//
// This is the declared database-only restore: "Restoring pdpp-auth.db alone from an older file copy or backup, while
// the anchor file stays current" (docs/pdpp-durability-statement.md, "Paths the mechanism detects"). A snapshot stops
// the throwaway Personal Server, copies pdpp-auth.db and whichever of its -wal and -shm files exist to a place outside
// the data directory, and starts the server again so the case goes on. A restore stops the server, puts those files
// back (a sidecar the copy did not have is removed, so no newer sidecar stays beside the older file), and starts it.
// The anchor file, the owner key and every other file are neither read nor touched. No clock moves and nothing is edited.
// A whole data directory restore is not performed here: the product lists that path as one its mechanism does not detect.
//
// The hook arranges state and observes files. It never answers for the product: every verdict rests on what the
// restarted server says over its ordinary routes.

import { openTimedWindow } from "./vana-timed-window.ts";
import { access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { CapturedRequest, LifecycleFixture } from "@pdpp/conformance-suite";
import { pdppRequest, ProductAnswer, stop } from "@pdpp/conformance-suite";
import { copyOrClear, DATABASE_FILES } from "./vana-ltr20.ts";
import { accountGrant } from "./vana-account-grant.ts";
import { inAccountEntry, ownerPageFor } from "./vana-account-routes.ts";

/**
 * No longer gates anything here. Kept only because src/vana-personal-server.ts (a file this lane may not edit)
 * still imports it; patches/K0a.patch removes that use, after which this export can go.
 */
export function testHooksEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.VANA_TEST_HOOKS === "1";
}

const STORE_FILE = "pdpp-auth.db";

/** The copy sits next to the data directory, never inside it. */
const backupDir = (stateDir: string, id: string): string => join(`${stateDir}.db-only-backup`, id);

interface StoreRestoreProcess {
  restart(whileStopped?: (stateDir: string) => Promise<void>): Promise<void>;
}

/**
 * `captureMain` and `restoreMain` for one disposable server. A snapshot is a stop, a copy of the database file and its
 * sidecars while the server is not running, and a start. A restore is a stop, those files put back, and a start. A
 * snapshot can be restored more than once.
 */
export function storeSnapshotMembers(process: StoreRestoreProcess): Pick<LifecycleFixture, "captureMain" | "restoreMain"> {
  const taken = new Set<string>();
  let counter = 0;
  return {
    captureMain: async () => {
      const id = `snapshot-${++counter}`;
      await process.restart(async (stateDir) => {
        try {
          await access(join(stateDir, STORE_FILE));
        } catch {
          throw new Error("The disposable server had no authorization store to copy");
        }
        const dir = backupDir(stateDir, id);
        await mkdir(dir, { recursive: true });
        for (const name of DATABASE_FILES) await copyOrClear(join(stateDir, name), join(dir, name));
        taken.add(id);
      });
      return id;
    },
    restoreMain: async (snapshot) => {
      if (!taken.has(snapshot)) throw new Error("That snapshot was not taken from this disposable server");
      await process.restart(async (stateDir) => {
        for (const name of DATABASE_FILES) await copyOrClear(join(backupDir(stateDir, snapshot), name), join(stateDir, name));
      });
    },
  };
}

interface StagingDeps {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly ownerToken: () => Promise<string | null>;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly pkce: { readonly verifier: string; readonly challenge: string };
  /**
   * The owner's declared recovery after a database-only restore (reestablishHistory in
   * vana-ps-lifecycle.ts): ends every still-active grant with disposition "keep" and makes the
   * history current again. Optional so a staging-only caller keeps the plain exchange.
   */
  readonly reestablish?: () => Promise<{ readonly status: number }>;
}

type IssuanceAttempt = NonNullable<Awaited<ReturnType<NonNullable<LifecycleFixture["stageSingleUseCode"]>>>>;

const JSON_BODY = { "content-type": "application/json" } as const;

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

/**
 * The owner's ordinary authorize, review and approve, stopping before the code is exchanged. The grant exists from the
 * approval (its id is in the approval's answer). The returned `exchange` is the ordinary code exchange. A refusal, an
 * error or a malformed answer at any step is thrown as the server's answer (status and body); null only when the kit
 * has no owner token.
 */
async function approveWithoutExchange(
  deps: StagingDeps,
  accessMode: "continuous" | "single_use",
): Promise<{ readonly grantId: string | undefined; readonly exchange: () => Promise<{ status: number; body: unknown; request: CapturedRequest }> } | null> {
  if (inAccountEntry()) {
    // Account entry: the app pushes the request to Account and the owner approves on Account's page, which sends the
    // browser to the app's callback with the code; the code is held here, unexchanged, until the case redeems it.
    const page = ownerPageFor(deps.baseUrl);
    if (!page) throw stop.control("account-entry.owner-page", `Vana Account's owner page in front of ${deps.baseUrl}`);
    const outcome = await accountGrant(
      { page, http: fetch, tokenEndpoint: `${deps.baseUrl}/pdpp/v1/token` },
      {
        server: deps.baseUrl,
        parameters: {
          client_id: deps.clientId,
          redirect_uri: deps.redirectUri,
          code_challenge: deps.pkce.challenge,
          code_challenge_method: "S256",
          client_display: { name: "pdpp-conformance-suite" },
          authorization_details: [{ ...deps.detail, access_mode: accessMode }],
        },
        verifier: deps.pkce.verifier,
        redeem: false,
      }
    );
    if (outcome.kind !== "granted") {
      throw stop.control("account-entry.grant", outcome.kind === "unreachable" ? outcome.reason : `Account did not give the app a code (${outcome.kind})`);
    }
    const accountCode = outcome.code;
    const exchange = async () => {
      const reply = await pdppRequest(deps.baseUrl, "/pdpp/v1/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: accountCode,
          client_id: deps.clientId,
          redirect_uri: deps.redirectUri,
          code_verifier: deps.pkce.verifier,
        }).toString(),
      });
      const request: CapturedRequest = reply.evidence.request;
      return { status: reply.status, body: reply.json, request };
    };
    return { grantId: outcome.grantId, exchange };
  }
  const owner = await deps.ownerToken();
  if (!owner) return null;
  const opened = await pdppRequest(deps.baseUrl, "/pdpp/v1/authorize", {
    method: "POST",
    token: owner,
    headers: JSON_BODY,
    body: JSON.stringify({
      client_id: deps.clientId,
      redirect_uri: deps.redirectUri,
      code_challenge: deps.pkce.challenge,
      code_challenge_method: "S256",
      client_display: { name: "pdpp-conformance-suite" },
      authorization_details: [{ ...deps.detail, access_mode: accessMode }],
    }),
  });
  // The server's own refusal, an error or a malformed answer is the product's answer to this step: it is passed
  // through with its status and body. Null is only for a gap on the kit's side (no owner token above).
  const answer = (member: "authorization.submit" | "authorization.review" | "authorization.approve", reply: typeof opened) =>
    new ProductAnswer(member, { status: reply.status, body: reply.json, request: reply.evidence.request });
  const sessionId = object(opened.json).session_id;
  if (opened.status !== 201 || typeof sessionId !== "string") throw answer("authorization.submit", opened);
  const session = encodeURIComponent(sessionId);
  const reviewed = await pdppRequest(deps.baseUrl, `/pdpp/v1/authorize/${session}/review`, { token: owner });
  if (reviewed.status !== 200) throw answer("authorization.review", reviewed);
  const review = object(reviewed.json);
  const digest = object(review.review ?? review.recovery).review_digest;
  // The approval is bound to the review the owner saw; a review without its digest is not approved.
  if (typeof digest !== "string" || digest.length === 0) throw answer("authorization.review", reviewed);
  const approved = await pdppRequest(deps.baseUrl, `/pdpp/v1/authorize/${session}/approve`, {
    method: "POST",
    token: owner,
    headers: JSON_BODY,
    body: JSON.stringify({ review_digest: digest }),
  });
  const redirect = object(approved.json).redirect_uri;
  const code = approved.status === 200 && typeof redirect === "string" ? new URL(redirect).searchParams.get("code") : null;
  const approvedGrant = object(approved.json).grant_id;
  const grantId = typeof approvedGrant === "string" && approvedGrant.length > 0 ? approvedGrant : undefined;
  if (!code) throw answer("authorization.approve", approved);
  const exchange = async () => {
    const reply = await pdppRequest(deps.baseUrl, "/pdpp/v1/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: deps.clientId,
        redirect_uri: deps.redirectUri,
        code_verifier: deps.pkce.verifier,
      }).toString(),
    });
    const request: CapturedRequest = reply.evidence.request;
    return { status: reply.status, body: reply.json, request };
  };
  return { grantId, exchange };
}

/**
 * `stageSingleUseCode`: the owner's ordinary authorize, review and approve for a single-use selection, stopping
 * before the code is exchanged. The returned attempt is the ordinary code exchange.
 *
 * A second exchange after a successful first one is the D1a probe: the snapshot taken before the first
 * redemption is restored database-only, so the history is behind its anchor and the token endpoint answers
 * 503 temporarily_unavailable, issuing nothing (packages/core/src/pdpp/tokens.ts, redeemAuthorizationCode).
 * That fail-closed answer alone does not judge a second redemption. The owner's declared recovery for that
 * restore is re-establishing the history, which ends every still-active grant; the probe therefore performs
 * that recovery once and exchanges the same code again, returning the product's own answer to the retry.
 * The first exchange is never recovered or retried, and a failed recovery returns the original 503.
 */
export function stageSingleUseCode(deps: StagingDeps): NonNullable<LifecycleFixture["stageSingleUseCode"]> {
  return async (): Promise<IssuanceAttempt | null> => {
    const staged = await approveWithoutExchange(deps, "single_use");
    if (!staged) return null;
    // An unredeemed code lives 60 s: until it is exchanged, the owner's actions stay on their route.
    const closeWindow = openTimedWindow(Date.now() + CODE_LIFETIME_MS - CODE_MARGIN_MS, deps.baseUrl);
    let redeemed = false;
    return async () => {
      // The window stays open until the exchange (and any recovery) has finished: the code is in use until then.
      try {
        let reply = await staged.exchange();
        if (
          redeemed &&
          reply.status === 503 &&
          object(reply.body).error === "temporarily_unavailable" &&
          deps.reestablish
        ) {
          const recovery = await deps.reestablish();
          if (recovery.status === 200) reply = await staged.exchange();
        }
        if (reply.status === 200) redeemed = true;
        return reply;
      } finally {
        closeWindow();
      }
    };
  };
}

/** The product's authorization code lives 60 s (packages/core/src/pdpp-http/pdpp-auth.ts, approve). */
const CODE_LIFETIME_MS = 60_000;
/** Margin kept below the code's lifetime, so an exchange that reaches the server is never refused only for age. */
const CODE_MARGIN_MS = 15_000;

/**
 * `stageAuthorizationCode` (D1a): the owner's ordinary authorize, review and approve for a continuous selection,
 * stopping before the code is exchanged, with the grant the approval created. The grant is live from approval, so a
 * case can end it, restore an earlier copy of the history and then make the ordinary exchange. A code that has aged
 * past its lifetime would be refused for its age and prove nothing about the restore, so the exchange is not made then:
 * the case stops with a fixture gap instead.
 */
export function stageAuthorizationCode(deps: StagingDeps): NonNullable<LifecycleFixture["stageAuthorizationCode"]> {
  return async () => {
    const staged = await approveWithoutExchange(deps, "continuous");
    if (!staged) return null;
    // The approval's answer names the grant it created; without that id the owner cannot end it, so nothing is staged.
    if (staged.grantId === undefined) return null;
    const approvedAt = Date.now();
    // The code ages from its approval: until it is exchanged, the owner's actions stay on their route.
    const closeWindow = openTimedWindow(approvedAt + CODE_LIFETIME_MS - CODE_MARGIN_MS, deps.baseUrl);
    const attempt: IssuanceAttempt = async () => {
      try {
        if (Date.now() - approvedAt > CODE_LIFETIME_MS - CODE_MARGIN_MS) {
          throw stop.fixture(
            "unexpired-staged-authorization-code",
            "The staged authorization code was too old to be exchanged: a refusal would be for its age, not for the restore.",
          );
        }
        return await staged.exchange();
      } finally {
        closeWindow();
      }
    };
    return { grantId: staged.grantId, attempt };
  };
}
