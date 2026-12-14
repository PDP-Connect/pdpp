// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { compareConsentTimes, isConsentTimeValue, parseRfc3339Instant } from "../source/consent-time.ts";
import type { clientCredentials } from "./client-authentication.ts";
import type { Disposition, FixtureGrant } from "./client-selection.ts";
import { DATA_ACCESS, LIFECYCLE_RECOVERY } from "./client-selection.ts";
import type { TokenLifecycleFault } from "./families/tokens.ts";
import { TOKEN_LIFECYCLE_FAULTS } from "./families/tokens.ts";
import type { JournalRecord, OwnerInstructionJournal } from "./standins/owner-instruction-journal.ts";
import type { OwnerLifecycleFault } from "./standins/owner-lifecycle-faults.ts";

const STOP_USE_MS = 48 * 60 * 60 * 1000;
const ACCESS_SECONDS = 300;
const QUERY_RETRY_SECONDS = 10;

interface Ended {
  readonly ended_at: string;
  readonly read_state: "revoked" | "expired";
}
interface Erasure {
  readonly accepted_at: string;
  readonly effective_at: string;
  readonly instruction_id: string;
  readonly stop_use_by: string;
}

export interface ClientFixtureReport {
  readonly grant_id: string;
  readonly instruction_id: string;
  readonly recorded_at: string;
  readonly report: "received" | "retained" | "completed";
  readonly reported_at: string;
  readonly retained_until?: string;
  readonly retention_basis?: string;
  readonly retention_scope?: string;
  /** Seeded fault: a receipt the AS recorded but does not show the owner. */
  readonly hidden?: true;
}

interface GrantState {
  advanceErasure?: Erasure | undefined;
  disposition?: Disposition;
  ending?: Ended | undefined;
  erasure?: Erasure | undefined;
  firstReturnedAt?: string;
  readonly grant: FixtureGrant;
  readonly readUntil: number;
  securityReason?: string;
  /** Set when the grant's own client ended it by revoking its credential. */
  clientEndReason?: string;
}

interface Family {
  current: string | undefined;
  readonly state: GrantState;
}

interface Access {
  readonly expires: number;
  readonly family?: Family;
  readonly kind: "access";
  revoked?: boolean;
  readonly state: GrantState;
}

interface Recovery {
  readonly expires: number;
  readonly grants: readonly GrantState[];
  readonly issuedAt: number;
  readonly kind: "recovery";
  revoked?: boolean;
}

interface Refresh {
  readonly family: Family;
  readonly kind: "refresh";
}

type Credential = Access | Refresh | Recovery;

export function oauthJson(response: ServerResponse, status: number, body: unknown, contentType = "application/json") {
  response.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    Pragma: "no-cache",
  });
  response.end(JSON.stringify(body));
}

export function invalidClient(response: ServerResponse, header?: string) {
  if (header?.split(" ")[0]?.toLowerCase() === "basic") {
    response.setHeader("WWW-Authenticate", 'Basic realm="PDPP fixture"');
  }
  oauthJson(response, 401, { error: "invalid_client" });
}

/** A token with the three-part shape of a self-contained JWT. Its segments carry no claims. */
function selfContainedLookingToken(): string {
  const segment = () => randomBytes(12).toString("base64url");
  return `${segment()}.${segment()}.${segment()}`;
}

function digest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function iso(instant: number) {
  return new Date(instant).toISOString();
}

export function expiryOf(expiresAt: string | undefined) {
  const instant = expiresAt === undefined ? undefined : parseRfc3339Instant(expiresAt);
  if (!instant) {
    return Number.POSITIVE_INFINITY;
  }
  const fractionalMillis = Number(`0.${instant.fraction || "0"}`) * 1000;
  return instant.unixMillis + fractionalMillis + (instant.leap ? 1000 : 0);
}

const FORGET_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

function readState(state: GrantState, now: number): Ended | { read_state: "active" | "window_closed" } {
  const expiry = expiryOf(state.grant.expires_at);
  if (state.ending) {
    return state.ending;
  }
  if (now >= expiry) {
    return { read_state: "expired", ended_at: state.grant.expires_at as string };
  }
  return { read_state: now < state.readUntil ? "active" : "window_closed" };
}

function badCardinality(form: URLSearchParams, required: readonly string[], optional: readonly string[]) {
  return (
    required.some((key) => form.getAll(key).length !== 1 || !form.get(key)) ||
    optional.some((key) => form.getAll(key).length > 1)
  );
}

function validEventTime(value: string, now: string) {
  return isConsentTimeValue(value, "date-time") && (compareConsentTimes(value, now, "date-time") ?? 1) <= 0;
}

function validRetentionEnd(end: string, event: string) {
  return (
    end === "unknown" ||
    (end.startsWith("event:") && end.slice(6).trim().length > 0) ||
    (compareConsentTimes(end, event, "date-time") ?? -1) >= 0
  );
}

function invalidLifecycleForm(
  form: URLSearchParams,
  now: number,
  confidential: boolean,
  acceptInvalidEnd: boolean,
  acceptBothWrites: boolean
) {
  const report = form.get("report");
  const disposition = form.get("pdpp_disposition");
  const at = form.get("reported_at");
  const hint = form.get("token_type_hint");
  const retainedUntil = form.get("retained_until");
  const ids = form.getAll("grant_id");
  return (
    !ids.length ||
    ids.some((id) => !id) ||
    (ids.length !== 1 && (!confidential || report !== null || disposition !== null)) ||
    badCardinality(form, confidential ? [] : ["token"], [
      "client_id",
      "token_type_hint",
      "report",
      "pdpp_disposition",
      "reported_at",
      "instruction_id",
      "retained_until",
      "retention_basis",
      "retention_scope",
    ]) ||
    (confidential && form.getAll("token").length > 1) ||
    (hint !== null && hint !== "access_token" && hint !== "refresh_token") ||
    (disposition !== null && (disposition !== "delete" || (report !== null && !acceptBothWrites))) ||
    (report !== null &&
      !(["received", "completed", "retained"].includes(report) && at && form.get("instruction_id"))) ||
    (report === null && form.has("instruction_id")) ||
    (at !== null && !((report || disposition) && validEventTime(at, iso(now)))) ||
    (report === "retained"
      ? !(retainedUntil && (acceptInvalidEnd || validRetentionEnd(retainedUntil, at ?? "")))
      : retainedUntil !== null || form.has("retention_basis") || form.has("retention_scope"))
  );
}

function reportFromForm(
  form: URLSearchParams,
  grantId: string,
  instructionId: string,
  report: ClientFixtureReport["report"],
  now: number
): ClientFixtureReport {
  const retained = form.get("retained_until");
  const basis = form.get("retention_basis");
  const scope = form.get("retention_scope");
  return {
    grant_id: grantId,
    instruction_id: instructionId,
    report,
    reported_at: form.get("reported_at") ?? "",
    recorded_at: iso(now),
    ...(retained === null ? {} : { retained_until: retained }),
    ...(basis === null ? {} : { retention_basis: basis }),
    ...(scope === null ? {} : { retention_scope: scope }),
  };
}

type LifecycleAnswer = { readonly grant_id: string } & (
  | { readonly error: "invalid_grant" | "invalid_instruction" | "current_authentication_required" }
  | ({ readonly assessed_at: string } & ReturnType<typeof readState> &
      ({ readonly held_data: "permitted" } | { readonly held_data: "erase"; readonly erasure: Erasure }))
);

/** Co-located AS/RS authority. Synchronous transitions make token and grant changes atomic in the peer. */
export function createFixtureGrants(
  clock: () => number,
  client: ReturnType<typeof clientCredentials>,
  accessSeconds = ACCESS_SECONDS,
  mintToken: (kind: "access" | "refresh") => string = () => randomUUID(),
  ownerHistory?: {
    readonly journal: OwnerInstructionJournal;
    readonly queryLimitEnabled?: () => boolean;
    /** Queries admitted per client and grant in one retry interval (default one). */
    readonly queriesPerInterval?: number;
    readonly fault: () => OwnerLifecycleFault | undefined;
  },
  encodeAccessToken?: (grant: FixtureGrant, expires: number) => string
) {
  if (!Number.isSafeInteger(accessSeconds) || accessSeconds <= 0) {
    throw new Error("Access-token lifetime must be a positive integer in seconds.");
  }
  const grants = new Map<string, GrantState>();
  const credentials = new Map<string, Credential>();
  const disabled = new Set<string>();
  const queriedUntil = new Map<string, { until: number; count: number }>();
  const reports: ClientFixtureReport[] = [];
  let answeredQueries = 0;
  let acceptedReports = 0;
  let fault: TokenLifecycleFault | undefined;
  let interruptRevocation: (() => void) | undefined;

  const ownerFault = (id: OwnerLifecycleFault) => ownerHistory?.fault() === id;
  const faultEnabled = (id: TokenLifecycleFault) => fault === id;

  function current(credential: Credential, key: string, now: number): boolean {
    if (disabled.has(key)) {
      return false;
    }
    if (credential.kind === "refresh") {
      return credential.family.current === key && readState(credential.family.state, now).read_state === "active";
    }
    if (
      credential.kind === "recovery" &&
      ownerFault("recovery-deadline-from-issuance") &&
      now >= credential.issuedAt + 30 * 24 * 60 * 60 * 1000
    ) {
      return false;
    }
    return (
      !credential.revoked &&
      now < credential.expires &&
      (credential.kind === "recovery" ||
        ((!credential.family || !!credential.family.current || faultEnabled("S10-token-security-17")) &&
          readState(credential.state, now).read_state === "active"))
    );
  }

  function putRefresh(family: Family) {
    const token = mintToken("refresh");
    const key = digest(token);
    credentials.set(key, { kind: "refresh", family });
    family.current = key;
    return token;
  }

  /** S10-token-security-3 issues a self-contained-looking token, so the introspection check has a JWT-shaped token to judge. */
  function mintAccessToken(grant: FixtureGrant, expires: number): string {
    return faultEnabled("S10-token-security-3")
      ? selfContainedLookingToken()
      : (encodeAccessToken?.(grant, expires) ?? mintToken("access"));
  }

  /** `presented` returns the refresh credential the caller sent instead of minting a successor. */
  function accessResult(state: GrantState, family?: Family, presented?: string) {
    const now = clock();
    const { grant, readUntil } = state;
    const tokenDeadline =
      (grant.access_mode === "continuous" && faultEnabled("AS-35")) || (family && faultEnabled("S10-token-security-6"))
        ? Number.POSITIVE_INFINITY
        : now + accessSeconds * 1000;
    const expires = Math.min(tokenDeadline, expiryOf(grant.expires_at), readUntil);
    const accessToken = mintAccessToken(grant, expires);
    credentials.set(digest(accessToken), { kind: "access", state, ...(family ? { family } : {}), expires });
    return {
      access_token: accessToken,
      token_type: "Bearer",
      // S10-token-security-9 leaves expires_in out of a family token whose expiration the introspection still reports.
      ...(Number.isFinite(expires) && !(family && faultEnabled("S10-token-security-9"))
        ? {
            // S10-token-security-7 reports an expires_in an hour away from the token's real expiration.
            expires_in: Math.floor((expires - now) / 1000) + (faultEnabled("S10-token-security-7") ? 3600 : 0),
          }
        : {}),
      ...(family ? { refresh_token: presented ?? putRefresh(family) } : {}),
      ...(state.grant.access_mode === "single_use" && faultEnabled("AS-20")
        ? { refresh_token: mintToken("refresh") }
        : {}),
      authorization_details: [{ type: DATA_ACCESS, grant }],
    };
  }

  /** Returns undefined when the grant's window has closed or leaves under a second: no positive `expires_in` exists. */
  function issue(grant: FixtureGrant) {
    const now = clock();
    if (expiryOf(grant.expires_at) - now < 1000) {
      return;
    }
    const state = {
      grant,
      readUntil: grant.access_mode === "single_use" ? now + accessSeconds * 1000 : Number.POSITIVE_INFINITY,
    };
    grants.set(grant.grant_id, state);
    const family = grant.access_mode === "continuous" ? { state, current: undefined } : undefined;
    return accessResult(state, family);
  }

  function issueRecovery(ids: readonly string[]) {
    const states = ids.map((id) => grants.get(id));
    if (!states.every((state) => state !== undefined)) {
      return;
    }
    // Recovery must stay open for a client whose tokens were disabled; the seeded fault refuses it instead.
    if (faultEnabled("7-1717-0") && disabled.size > 0) {
      return;
    }
    const accessToken = randomUUID();
    credentials.set(digest(accessToken), {
      kind: "recovery",
      grants: states,
      issuedAt: clock(),
      expires: Number.POSITIVE_INFINITY,
    });
    const recovery = { type: LIFECYCLE_RECOVERY, grant_ids: ids };
    return {
      access_token: accessToken,
      token_type: "Bearer",
      authorization_details: faultEnabled("D3-3")
        ? [recovery, ...states.map((state) => ({ type: DATA_ACCESS, grant: state?.grant }))]
        : [recovery],
      ...(faultEnabled("AS-47") ? { refresh_token: mintToken("refresh") } : {}),
    };
  }

  /**
   * The checks of a refresh exchange, then the issuance it admits. A refresh answers with both at once; the
   * S10-token-security-14 fault reads the grant at admission and issues later from that read, as a check-then-act
   * refresh does, so a family revocation sent at the same moment lands between the two and the late token still serves.
   */
  function admitRefresh(token: string, clientId = client.id) {
    const key = digest(token);
    const credential = credentials.get(key);
    if (
      credential?.kind !== "refresh" ||
      credential.family.state.grant.client.client_id !== clientId ||
      !credential.family.current ||
      disabled.has(key)
    ) {
      return;
    }
    if (key !== credential.family.current) {
      if (!faultEnabled("S10-token-security-16")) {
        credential.family.current = undefined;
      }
      // P8-2 fault: a replayed superseded token also ends the grant itself.
      if (faultEnabled("P8-2")) {
        end(credential.family.state, clock());
      }
      return;
    }
    const { family } = credential;
    if (!faultEnabled("AS-44c") && readState(family.state, clock()).read_state !== "active") {
      return;
    }
    const read = faultEnabled("S10-token-security-14") ? { ...family.state } : family.state;
    return () => {
      // The fault issues from its earlier read only when the grant ended in the gap: the late token is then not tied to the ending.
      const state = read !== family.state && family.state.ending ? read : family.state;
      // S10-token-security-13 hands back the presented credential: nothing rotates, so the family keeps the same credential.
      const { authorization_details, ...tokens } = accessResult(
        state,
        family,
        faultEnabled("S10-token-security-13") ? token : undefined
      );
      // S10-token-security-15 keeps the presented credential current, so the successor it returned is not active.
      if (faultEnabled("S10-token-security-15")) {
        family.current = key;
      }
      return faultEnabled("AS-32") ? tokens : { ...tokens, authorization_details };
    };
  }

  function refresh(token: string, clientId = client.id) {
    return admitRefresh(token, clientId)?.();
  }

  function recordReport(report: ClientFixtureReport) {
    if (
      (ownerFault("drop-first-completion") && report.report === "completed") ||
      (ownerFault("drop-exception-report") && report.report === "retained")
    ) {
      return;
    }
    if (
      (ownerFault("overwrite-retained") && report.report === "retained") ||
      (ownerFault("overwrite-first-report") && report.report !== "retained")
    ) {
      const earlier = reports.findIndex(
        (row) => row.instruction_id === report.instruction_id && row.report === report.report
      );
      if (earlier !== -1) {
        reports.splice(earlier, 1);
      }
    }
    if (
      report.report === "retained" ||
      !reports.some((row) => row.instruction_id === report.instruction_id && row.report === report.report)
    ) {
      reports.push(report);
    }
  }

  function instruction(now: number, effective = now, existing?: Erasure): Erasure {
    return {
      instruction_id: existing?.instruction_id ?? randomUUID(),
      accepted_at: existing?.accepted_at ?? iso(now),
      effective_at: iso(effective),
      stop_use_by: iso(effective + STOP_USE_MS),
    };
  }

  function persistInstruction(state: GrantState, erasure: Erasure, ending?: Ended): boolean {
    return (
      !ownerHistory ||
      ownerHistory.journal.write({
        grantId: state.grant.grant_id,
        instruction: erasure,
        disposition: "delete",
        ...(ending && { ending }),
      })
    );
  }

  function promoteAdvance(state: GrantState, now: number) {
    if (state.advanceErasure && !state.erasure && now >= Date.parse(state.advanceErasure.effective_at)) {
      state.erasure = state.advanceErasure;
    }
  }

  function publishFirstReturn(state: GrantState, now: number) {
    state.firstReturnedAt ??= ownerFault("first-return-at-acceptance")
      ? (state.erasure?.accepted_at ?? iso(now))
      : iso(now);
  }

  function recordEndingInstruction(state: GrantState, ending: Ended, now: number): boolean {
    const election = state.advanceErasure;
    const accepted = ownerFault("new-wrong-clock") && !election ? now - 1000 : now;
    const replaceElection = ownerFault("advance-restarts-clock");
    const erasure = instruction(
      accepted,
      election && !replaceElection ? Date.parse(ending.ended_at) : accepted,
      replaceElection ? undefined : election
    );
    if (!persistInstruction(state, erasure, ending)) {
      return false;
    }
    state.erasure = erasure;
    return true;
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The transition keeps the first ending and records a separately reported receipt.
  function end(state: GrantState, now: number, disposition?: Disposition, receipt?: string) {
    const at = iso(now);
    const status = readState(state, now);
    promoteAdvance(state, now);
    const ending = "ended_at" in status ? status : { read_state: "revoked" as const, ended_at: at };
    const shouldErase = disposition === "delete" || state.advanceErasure !== undefined;
    const needsInstruction = shouldErase && !state.erasure;
    if (needsInstruction && !recordEndingInstruction(state, ending, now)) {
      return ownerFault("ack-failed-write");
    }
    if (
      ownerHistory &&
      !needsInstruction &&
      !ownerHistory.journal.write({
        grantId: state.grant.grant_id,
        ending,
        ...(disposition && { disposition }),
        ...(state.erasure && { instruction: state.erasure }),
      })
    ) {
      return false;
    }
    if (state.ending === undefined && !ownerFault("immediate-keeps-active")) {
      state.ending = ending;
    } else if (state.ending && faultEnabled("7-1731-0")) {
      // The first ending is kept; the seeded fault lets a later revocation or disposition move it.
      state.ending = { read_state: "revoked", ended_at: at };
    } else if (disposition && faultEnabled("S10-revocation-12a")) {
      // S10-revocation-12a fault: recording a disposition moves the ending of a grant that had already ended.
      state.ending = { ...(state.ending ?? ending), ended_at: at };
    }
    if (disposition && (!state.erasure || disposition === "delete")) {
      state.disposition = disposition;
    }
    if (disposition !== "delete") {
      return true;
    }
    // S10-revocation-12b fault: a retry replaces the instruction an earlier request already recorded.
    if (faultEnabled("S10-revocation-12b")) {
      Reflect.deleteProperty(state, "erasure");
    }
    state.erasure ??= instruction(now);
    const receiptTime =
      ownerFault("arrival-as-receipt") || (receipt === undefined && ownerFault("infer-client-receipt")) ? at : receipt;
    if (receipt === undefined && ownerFault("hide-unreported-receipt")) {
      // The seeded fault records a receipt for a request with no reported_at, and shows the owner none.
      recordReport({
        grant_id: state.grant.grant_id,
        instruction_id: state.erasure.instruction_id,
        report: "received",
        reported_at: at,
        recorded_at: at,
        hidden: true,
      });
    }
    if (receiptTime !== undefined) {
      recordReport({
        grant_id: state.grant.grant_id,
        instruction_id: state.erasure.instruction_id,
        report: "received",
        reported_at: receiptTime,
        recorded_at: at,
      });
    }
    return true;
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Access checks and the write must precede the returned final state.
  function lifecycleAnswer(
    grantId: string,
    form: URLSearchParams,
    state: GrantState | undefined,
    mayWrite: boolean,
    now: number,
    staleAssessment: boolean
  ): LifecycleAnswer | "temporarily_unavailable" {
    const report = form.get("report") as ClientFixtureReport["report"] | null;
    const disposition = form.has("pdpp_disposition");
    if (!state) {
      return { grant_id: grantId, error: "invalid_grant" };
    }
    if ((report || disposition) && !mayWrite) {
      return { grant_id: grantId, error: "current_authentication_required" };
    }
    promoteAdvance(state, now);
    if (disposition && !end(state, now, "delete", form.get("reported_at") ?? undefined)) {
      return "temporarily_unavailable";
    }
    if (report) {
      if (!state.erasure || state.erasure.instruction_id !== form.get("instruction_id")) {
        return { grant_id: grantId, error: "invalid_instruction" };
      }
      recordReport(reportFromForm(form, grantId, state.erasure.instruction_id, report, now));
    }
    if (ownerHistory && state.erasure && !staleAssessment) {
      publishFirstReturn(state, now);
    }
    return {
      grant_id: grantId,
      assessed_at: iso(now),
      ...readState(state, now),
      ...(state.erasure && !staleAssessment
        ? { held_data: "erase", erasure: state.erasure }
        : { held_data: "permitted" }),
    };
  }

  /** The faulty AS drops an ended grant's bindings a month after the ending, whatever is still owed. */
  function lifecycleGrant(id: string, credential: Credential | undefined, clientId: string): GrantState | undefined {
    const state = boundGrant(id, credential, clientId);
    const forgotten = state?.ending && clock() - Date.parse(state.ending.ended_at) > FORGET_AFTER_MS;
    return faultEnabled("AS-44i") && forgotten ? undefined : state;
  }

  function boundGrant(id: string, credential: Credential | undefined, clientId: string): GrantState | undefined {
    if (!credential) {
      const state = grants.get(id);
      return state?.grant.client.client_id === clientId ? state : undefined;
    }
    if (credential.kind === "recovery") {
      // The seeded fault lets a recovery token answer for any grant, not only the approved ones.
      return faultEnabled("D3-2") ? grants.get(id) : credential.grants.find(({ grant }) => grant.grant_id === id);
    }
    const state = credential.kind === "refresh" ? credential.family.state : credential.state;
    return state.grant.grant_id === id ? state : undefined;
  }

  function invalidReportOrder(form: URLSearchParams, state: GrantState | undefined): boolean {
    const kind = form.get("report");
    const erasure = state?.erasure;
    const at = form.get("reported_at");
    if (!(kind && at && erasure) || erasure.instruction_id !== form.get("instruction_id")) {
      return false;
    }
    const existing = reports.filter((row) => row.instruction_id === erasure.instruction_id);
    if (kind !== "retained" && existing.some((row) => row.report === kind)) {
      return false; // The first receipt or completion is immutable; valid retries acknowledge it.
    }
    if (kind === "received") {
      // An authenticated owner choice may have been the receipt before the AS recorded the instruction.
      return existing.some((row) => (compareConsentTimes(at, row.reported_at, "date-time") ?? 1) > 0);
    }
    const receipt = existing.find((row) => row.report === "received");
    // An authenticated owner-choice receipt can be earlier than AS acceptance;
    // absent that receipt, only the recorded acceptance establishes a lower bound.
    const earliest = receipt?.reported_at ?? erasure.accepted_at;
    return (compareConsentTimes(at, earliest, "date-time") ?? -1) < 0;
  }

  /** Whether a lifecycle request may write, and whether its held-data reply is stale; the seeded faults change both. */
  function lifecycleAuthority(
    form: URLSearchParams,
    query: boolean,
    credential: Credential | undefined,
    isCurrent: boolean,
    confidential: boolean
  ) {
    // The seeded fault echoes a write's entry from before the write was applied.
    const writeEcho = form.has("pdpp_disposition") && faultEnabled("7-1748-6");
    const staleAssessment = (query && credential?.kind === "refresh" && faultEnabled("AS-40")) || writeEcho;
    // The seeded fault refuses a recovery token's writes; its queries are unaffected.
    const refusedRecovery = faultEnabled("D3-2") && credential?.kind === "recovery";
    // The seeded fault lets an ended or revoked access token authenticate a write.
    const endedWriteAccepted = faultEnabled("7-1714-3") && credential !== undefined;
    const mayWrite = (confidential || isCurrent || endedWriteAccepted) && !refusedRecovery;
    return { staleAssessment, mayWrite };
  }

  /** Faults that hide a valid lifecycle query: AS-39 hides an unexpired access token's grant, P8-3 a superseded refresh token's. */
  function faultHidesQuery(
    query: boolean,
    key: string | undefined,
    credential: Credential | undefined,
    isCurrent: boolean
  ): boolean {
    return (
      query &&
      ((faultEnabled("AS-39") && credential?.kind === "access" && !isCurrent) ||
        (faultEnabled("P8-3") && credential?.kind === "refresh" && key !== credential.family.current))
    );
  }

  function credentialClient(credential: Credential | undefined) {
    switch (credential?.kind) {
      case "access":
        return credential.state.grant.client.client_id;
      case "refresh":
        return credential.family.state.grant.client.client_id;
      case "recovery":
        return credential.grants[0]?.grant.client.client_id;
      default:
        return;
    }
  }

  function queryRetry(
    grantsAsked: readonly { id: string; state: GrantState | undefined }[],
    clientId: string,
    now: number
  ): number | undefined {
    if (!ownerHistory?.queryLimitEnabled?.()) {
      return;
    }
    const keys = grantsAsked.flatMap(({ id, state }) =>
      state ? [JSON.stringify(ownerFault("share-lifecycle-query-quota") ? [clientId] : [clientId, id])] : []
    );
    const limit = ownerHistory.queriesPerInterval ?? 1;
    // Seeded fault: a window that has run out of queries never opens again.
    const open = (key: string) => {
      const window = queriedUntil.get(key);
      return !!window && (window.until > now || (ownerFault("quota-never-resets") && window.count >= limit));
    };
    const full = keys.every((key) => open(key) && (queriedUntil.get(key)?.count ?? 0) >= limit);
    if (keys.length > 0 && full) {
      return Math.ceil((Math.min(...keys.map((key) => queriedUntil.get(key)?.until ?? now)) - now) / 1000);
    }
    for (const key of keys) {
      const window = queriedUntil.get(key);
      if (window && open(key)) {
        window.count += 1;
      } else {
        queriedUntil.set(key, { until: now + QUERY_RETRY_SECONDS * 1000, count: 1 });
      }
    }
    return undefined;
  }

  function lifecycleCredential(token: string | null, clientId: string) {
    if (token === null) {
      return {};
    }
    const key = digest(token);
    const credential = credentials.get(key);
    if (!credential || disabled.has(key)) {
      return;
    }
    if (credentialClient(credential) !== clientId) {
      return ownerFault("distinguish-foreign-lifecycle-token") ? ("foreign_token" as const) : undefined;
    }
    return { key, credential };
  }

  function lifecycleAnswers(form: URLSearchParams, now: number, registeredClient: typeof client) {
    const authentication = lifecycleCredential(form.get("token"), registeredClient.id);
    if (!authentication || authentication === "foreign_token") {
      return authentication;
    }
    const { key, credential } = authentication;
    const query = !(form.has("report") || form.has("pdpp_disposition"));
    const isCurrent = !!(credential && key !== undefined && current(credential, key, now));
    if (faultHidesQuery(query, key, credential, isCurrent)) {
      return;
    }
    const { staleAssessment, mayWrite } = lifecycleAuthority(
      form,
      query,
      credential,
      isCurrent,
      registeredClient.confidential
    );
    const grantsAsked = form
      .getAll("grant_id")
      .map((id) => ({ id, state: lifecycleGrant(id, credential, registeredClient.id) }));
    const retryAfter = query ? queryRetry(grantsAsked, registeredClient.id, now) : undefined;
    if (retryAfter !== undefined) {
      return retryAfter;
    }
    if (mayWrite && grantsAsked.some(({ state }) => invalidReportOrder(form, state))) {
      return "invalid_request" as const;
    }
    return grantsAsked.map(({ id, state }) => lifecycleAnswer(id, form, state, mayWrite, now, staleAssessment));
  }

  /** The seeded fault answers a failed client authentication as 403 rather than the RFC 6749 401. */
  function refuseLifecycleClient(response: ServerResponse, header?: string) {
    if (faultEnabled("7-1739-1")) {
      oauthJson(response, 403, { error: "invalid_client" });
      return;
    }
    invalidClient(response, header);
  }

  /** A disabled token is refused as invalid_token; the seeded fault answers it as a malformed request. */
  function refuseUnanswered(form: URLSearchParams, response: ServerResponse) {
    const disabledToken = disabled.has(digest(form.get("token") ?? ""));
    if (disabledToken && faultEnabled("D3-1")) {
      oauthJson(response, 400, { error: "invalid_request" });
      return;
    }
    oauthJson(response, 401, { error: "invalid_token" });
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The endpoint distinguishes request, authentication and persistence failures.
  function lifecycle(form: URLSearchParams, response: ServerResponse, header?: string, registeredClient = client) {
    const now = clock();
    if (
      invalidLifecycleForm(
        form,
        now,
        registeredClient.confidential,
        ownerFault("accept-invalid-retained-end"),
        faultEnabled("7.21-5")
      )
    ) {
      // The seeded fault labels the JSON error reply as text, which RFC 6749 Section 5.2 forbids.
      oauthJson(response, 400, { error: "invalid_request" }, faultEnabled("7-1739-0") ? "text/plain" : undefined);
      return;
    }
    if (!registeredClient.authenticate(form, header, true)) {
      refuseLifecycleClient(response, header);
      return;
    }
    const answers = lifecycleAnswers(form, now, registeredClient);
    if (typeof answers === "number") {
      response.setHeader("Retry-After", String(answers));
      oauthJson(response, 429, { error: "temporarily_unavailable" });
      return;
    }
    if (answers === "foreign_token") {
      oauthJson(response, 400, { error: "invalid_request" });
      return;
    }
    if (answers === "invalid_request") {
      oauthJson(response, 400, { error: "invalid_request" });
      return;
    }
    if (!answers) {
      refuseUnanswered(form, response);
      return;
    }
    if (answers.some((answer) => answer === "temporarily_unavailable")) {
      oauthJson(response, 503, { error: "temporarily_unavailable" });
      return;
    }
    const answered = answers.filter((answer) => typeof answer !== "string" && !("error" in answer)).length;
    if (form.has("report")) {
      acceptedReports += answered;
    } else if (!form.has("pdpp_disposition")) {
      answeredQueries += answered;
    }
    // The seeded fault returns the entries in reverse order and drops the no-cache Pragma header.
    const ordered = faultEnabled("7-1720-1") ? [...answers].reverse() : answers;
    if (faultEnabled("7-1720-0")) {
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ grants: ordered }));
      return;
    }
    oauthJson(response, 200, { grants: ordered });
  }

  function acknowledgeRevocation(response: ServerResponse, recognized: boolean) {
    if (recognized && interruptRevocation) {
      const interrupt = interruptRevocation;
      interruptRevocation = undefined;
      response.destroy();
      interrupt();
      return;
    }
    response.writeHead(200, { "Cache-Control": "no-store" }).end();
  }

  /** Whether a revocation authenticates the client, the condition for recording its disposition. P4-5 lets a superseded public refresh token count. */
  function revocationAuthenticated(credential: Credential, key: string, now: number, confidential: boolean): boolean {
    return (
      (confidential && !faultEnabled("AS-25")) ||
      current(credential, key, now) ||
      ((faultEnabled("P4-5") || faultEnabled("S10-revocation-19")) && credential.kind === "refresh")
    );
  }

  /** A revocation the stand-in refuses with invalid_request. The S10-revocation-13 fault lets an unknown disposition through. */
  function invalidRevocationForm(
    form: URLSearchParams,
    disposition: string | null,
    at: string | null,
    now: number
  ): boolean {
    return (
      badCardinality(form, ["token"], ["token_type_hint", "pdpp_disposition", "reported_at", "client_id"]) ||
      (!faultEnabled("S10-revocation-13") &&
        disposition !== null &&
        disposition !== "keep" &&
        disposition !== "delete") ||
      (at !== null && (disposition !== "delete" || !validEventTime(at, iso(now))))
    );
  }

  function revoke(form: URLSearchParams, response: ServerResponse, header?: string, registeredClient = client) {
    const now = clock();
    const disposition = form.get("pdpp_disposition");
    const at = form.get("reported_at");
    if (invalidRevocationForm(form, disposition, at, now)) {
      oauthJson(response, 400, { error: "invalid_request" });
      return;
    }
    if (!registeredClient.authenticate(form, header)) {
      invalidClient(response, header);
      return;
    }
    const key = digest(form.get("token") ?? "");
    const presented = credentials.get(key);
    const credential = credentialClient(presented) === registeredClient.id ? presented : undefined;
    // S10-revocation-9 fault: a family revocation is acknowledged but does nothing.
    if (credential?.kind === "refresh" && faultEnabled("S10-revocation-9")) {
      response.writeHead(200, { "Cache-Control": "no-store" }).end();
      return;
    }
    if (credential) {
      const authenticated = revocationAuthenticated(credential, key, now, registeredClient.confidential);
      const recorded = disposition === "keep" || disposition === "delete" ? disposition : undefined;
      revokeCredential(credential, now, authenticated ? recorded : undefined, at ?? undefined);
    }
    acknowledgeRevocation(response, credential !== undefined);
  }

  function revokeCredential(credential: Credential, now: number, intent?: Disposition, receipt?: string) {
    if (credential.kind === "refresh") {
      // P5-2 fault: a family revocation with no disposition records an erasure instruction anyway.
      end(credential.family.state, now, intent ?? (faultEnabled("P5-2") ? "delete" : undefined), receipt);
      credential.family.current = undefined;
    } else if (intent === "delete" && credential.kind === "recovery") {
      for (const state of credential.grants) {
        end(state, now, intent, receipt);
      }
    } else {
      // An access token ends its grant only when no refresh-token family covers the grant. Faults: P5-4 leaves an
      // uncovered grant active; S10-revocation-6 ends a covered grant too.
      const endsGrant =
        credential.kind === "access" && (credential.family ? faultEnabled("S10-revocation-6") : !faultEnabled("P5-4"));
      if (endsGrant) {
        end(credential.state, now, intent, receipt);
      }
      credential.revoked = true;
    }
  }

  /** An access token that still serves: active and unexpired, and unrevoked unless a fault keeps it live under a current family. */
  function servesActive(access: Access, readStatus: string, instant: number): boolean {
    // S10-revocation-5 fault: an access token revoked while its refresh-token family is current keeps working.
    const revokedButLive = faultEnabled("S10-revocation-5") && !!access.family && access.revoked === true;
    return (
      readStatus === "active" &&
      (!access.revoked || revokedButLive) &&
      instant < access.expires &&
      (!access.family || !!access.family.current || faultEnabled("S10-token-security-17"))
    );
  }

  function accessDecision(token: string, stateForRead: (state: GrantState) => GrantState = (state) => state) {
    const key = digest(token);
    const credential = credentials.get(key);
    const now = clock();
    if (credential?.kind !== "access" || disabled.has(key)) {
      return {};
    }
    const { read_state } = readState(stateForRead(credential.state), now);
    // S10-revocation-4 fault: an access token issued under a family survives that family's revocation.
    if (faultEnabled("S10-revocation-4") && credential.family && !credential.family.current && !credential.revoked) {
      return now < credential.expires && read_state !== "expired" ? { credential } : {};
    }
    if (servesActive(credential, read_state, now)) {
      return { credential };
    }
    if (read_state === "revoked") {
      return faultEnabled("AS-8") && now < credential.expires ? { credential } : { error: "grant_revoked" };
    }
    if (read_state === "expired") {
      return { error: "grant_expired" };
    }
    return {};
  }

  function readAccess(
    token: string,
    history?: ReadonlyMap<string, JournalRecord>
  ): {
    readonly grant?: FixtureGrant;
    readonly error?: string | undefined;
  } {
    if (ownerFault("read-with-lifecycle-recovery")) {
      const recovery = credentials.get(digest(token));
      const state = recovery?.kind === "recovery" ? recovery.grants[0] : undefined;
      if (state && readState(state, clock()).read_state === "active") {
        return { grant: state.grant };
      }
    }
    const { credential, error } = accessDecision(
      token,
      history && ((state) => ({ ...state, ending: history.get(state.grant.grant_id)?.ending }))
    );
    return credential ? { grant: credential.state.grant } : { error };
  }

  /** S10-token-security-3: a self-contained token whose introspection still reports it active after its grant is revoked. */
  function revokedStillActive(token: string) {
    const known = credentials.get(digest(token));
    if (!(faultEnabled("S10-token-security-3") && known?.kind === "access")) {
      return;
    }
    return {
      active: true,
      pdpp_token_kind: "client",
      client_id: known.state.grant.client.client_id,
      grant_id: known.state.grant.grant_id,
      authorization_details: [{ type: DATA_ACCESS, grant: known.state.grant }],
    };
  }

  /** The authorization details a client token's introspection reports: one element per authorized grant. */
  function clientAuthorizationDetails(
    grant: FixtureGrant
  ): readonly { readonly type?: string; readonly grant: FixtureGrant }[] {
    if (faultEnabled("8.L2001a")) {
      return [{ grant }];
    }
    const element = { type: DATA_ACCESS, grant };
    return faultEnabled("8.L2028a") ? [element, element] : [element];
  }

  /**
   * The answer to one introspection call. The resource server's channel carries one binding for each stream and handle
   * in the grant (Core 2002); the client's own call never does (AS-18b), unless that fault is seeded.
   */
  function introspect(token: string, asClient = false) {
    const { credential } = accessDecision(token);
    if (!credential) {
      return revokedStillActive(token) ?? { active: false };
    }
    const { grant } = credential.state;
    // S10-token-security-8 omits exp from a continuous token whose response still carries expires_in.
    const omitExpiry =
      (grant.access_mode === "single_use" && faultEnabled("AS-10")) ||
      (grant.access_mode === "continuous" && faultEnabled("S10-token-security-8"));
    return {
      ...(faultEnabled("8.L1995a") ? {} : { active: true }),
      ...(faultEnabled("8.L1996a") ? {} : { pdpp_token_kind: "client" }),
      subject_id: grant.subject.id,
      ...(faultEnabled("8.L1998a") ? {} : { client_id: grant.client.client_id }),
      ...(faultEnabled("AS-9") ? {} : { grant_id: grant.grant_id }),
      ...(Number.isFinite(credential.expires) && !omitExpiry ? { exp: Math.floor(credential.expires / 1000) } : {}),
      authorization_details: clientAuthorizationDetails(grant),
      // AS-18b: the AS must never return instance bindings to a client; this fault does.
      ...(asClient
        ? faultEnabled("AS-18b")
          ? { pdpp_instance_bindings: [] }
          : {}
        : faultEnabled("8.L2002a")
          ? {}
          : {
              pdpp_instance_bindings: grant.streams.flatMap((stream) =>
                (stream.instance_ids ?? []).map((handle) => ({
                  source_id: grant.source.id,
                  stream: stream.name,
                  instance_id: handle,
                  rs_instance: handle,
                }))
              ),
            }),
    };
  }

  const owner = {
    knownGrants() {
      const now = clock();
      return [...grants.values()].map((state) => {
        promoteAdvance(state, now);
        return { ...state, status: readState(state, now) };
      });
    },
    end(id: string, choice: Disposition) {
      const state = grants.get(id);
      return !!state && end(state, clock(), choice);
    },
    erase(id: string, timing: "now" | "at-end") {
      const state = grants.get(id);
      if (!state) {
        return null;
      }
      const now = clock();
      const expiry = expiryOf(state.grant.expires_at);
      if (timing === "now" || ownerFault("advance-ends-early")) {
        return end(state, now, "delete") ? (state.erasure ?? null) : null;
      }
      if (state.erasure || state.advanceErasure) {
        return state.erasure ?? state.advanceErasure;
      }
      if (!Number.isFinite(expiry) || readState(state, now).read_state !== "active") {
        return null;
      }
      const elected = instruction(now, expiry);
      if (!persistInstruction(state, elected)) {
        return null;
      }
      state.advanceErasure = elected;
      return elected;
    },
    securityEnd(id: string, reason: string) {
      const state = grants.get(id);
      if (!state) {
        return false;
      }
      state.securityReason = reason;
      return end(state, clock(), ownerFault("security-ending-erases") ? "delete" : undefined);
    },
    /** The grant's own client revokes its credential with no disposition: the grant ends and the owner did not ask for it. */
    clientEnd(id: string) {
      const state = grants.get(id);
      if (!state) {
        return false;
      }
      state.clientEndReason = "client_revocation";
      return end(state, clock());
    },
    storedInstruction(id: string) {
      return ownerHistory?.journal.read().get(id)?.instruction;
    },
    terminalLedger() {
      return ownerHistory?.journal.entries().map(({ grantId, ending, disposition, instruction: erasure }, index) => ({
        grantId,
        position: index + 1,
        ...(ending && { ending: ending.read_state }),
        ...(disposition && { disposition }),
        ...(erasure && { instructionId: erasure.instruction_id }),
      }));
    },
    reportsFor(id: string) {
      return reports.filter((report) => report.grant_id === id && !report.hidden);
    },
    reopenInstructions() {
      const records = ownerHistory?.journal.read();
      for (const [id, state] of grants) {
        if (!(state.erasure || state.advanceErasure)) {
          continue;
        }
        state.erasure = undefined;
        state.advanceErasure = undefined;
        state.ending = undefined;
        const persisted = records?.get(id);
        if (persisted?.instruction && !ownerFault("lose-persisted-instruction")) {
          if (persisted.ending) {
            state.erasure = persisted.instruction;
            state.ending = persisted.ending;
          } else {
            state.advanceErasure = persisted.instruction;
          }
        }
      }
    },
  };

  return {
    issue,
    owner,
    issueRecovery,
    refresh,
    admitRefresh,
    lifecycle,
    revoke,
    readAccess,
    introspect,
    faultEnabled,
    knowsToken: (token: string) => credentials.has(digest(token)),
    fault(id?: TokenLifecycleFault) {
      if (id !== undefined && !TOKEN_LIFECYCLE_FAULTS.includes(id)) {
        throw new Error(`Unknown token and lifecycle fault: ${id}`);
      }
      fault = id;
    },
    interruptNextRevocation(interrupt: () => void) {
      if (interruptRevocation) {
        throw new Error("A revocation interruption is already armed.");
      }
      interruptRevocation = interrupt;
    },
    ownsGrant: (id: string) => grants.has(id),
    ownsClientGrant: (id: string, clientId: string) => grants.get(id)?.grant.client.client_id === clientId,
    ownerErasureConfirmation(id: string) {
      if (!grants.get(id)?.erasure) {
        return null;
      }
      // This is the synthetic confirmation's displayed copy, not a projection of the
      // lifecycle record. Capture fixed shape only; never send the rendered text.
      const duty = "Conforming clients must stop use and delete covered data within the applicable limits.";
      const unproven = "The recorded request is not proof of remote deletion.";
      const rendered = [duty, faultEnabled("7.18-29") ? "The recorded request proves remote deletion." : unproven];
      return {
        clientDutiesShown: rendered.includes(duty),
        remoteDeletionUnproven: rendered.includes(unproven),
      };
    },
    endGrant(id: string, disposition: Disposition) {
      const state = grants.get(id);
      if (!state) {
        throw new Error(`Unknown fixture grant ${id}.`);
      }
      end(state, clock(), disposition);
    },
    disableLifecycleToken(token: string) {
      const key = digest(token);
      if (!credentials.has(key)) {
        throw new Error("Unknown fixture credential.");
      }
      disabled.add(key);
    },
    reports: () => structuredClone(reports),
    answeredQueries: () => answeredQueries,
    acceptedReports: () => acceptedReports,
  };
}
