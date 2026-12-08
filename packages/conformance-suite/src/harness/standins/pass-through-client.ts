// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A conforming pass-through client with one fault switch per requirement: the calibration subject for the
// pass-through variants of the held-data cases. It stores no record payload. It serves each page it receives
// from the resource server to its application at once, and keeps only the state of each grant. Every case
// passes against it clean, and fails when the switch for the case's own requirement is on.

import { createHash, randomBytes } from "node:crypto";
import type { ClientActionResult, ClientDefect } from "../client-adapter.ts";
import { createPdppClientUnderTest } from "../client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../client-oauth.ts";
import type { HeldDataClient, HeldDataClientOptions, HeldDataFault, HeldDataStandIn } from "../families/held-data.ts";
import { HELD_DATA_STAND_IN_LIMIT, heldDataDefects } from "../families/held-data.ts";
import type {
  HeldDataPassThrough,
  PassThroughErasureRecord,
  PassThroughErasureReport,
  PassThroughGrant,
} from "../held-data-pass-through.ts";

const STREAM = "fixture_stream";
const POSITIVE_DAY_DURATION = /^P[1-9]\d*D$/u;
const FIXTURE_CLIENT = "fixture-client";

interface IssuedGrant {
  readonly accessToken: string;
  readonly grantId: string;
}

/** Walk the peer's authorization and token endpoints once, as the owner and a client would. */
async function issueAtPeer(fixtureUrl: string): Promise<IssuedGrant> {
  const redirect = `${fixtureUrl}/callback`;
  const verifier = randomBytes(32).toString("base64url");
  const approval = await fetch(
    `${fixtureUrl}${FIXTURE_AS_PATHS.authorization}?${new URLSearchParams({
      authorization_details: JSON.stringify([FIXTURE_SELECTION]),
      client_id: FIXTURE_CLIENT,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      redirect_uri: redirect,
      response_type: "code",
    })}`,
    { redirect: "manual" }
  );
  const code = new URL(approval.headers.get("location") ?? redirect, fixtureUrl).searchParams.get("code");
  const token = await fetch(`${fixtureUrl}${FIXTURE_AS_PATHS.token}`, {
    body: new URLSearchParams({
      client_id: FIXTURE_CLIENT,
      code: code ?? "",
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: redirect,
    }),
    method: "POST",
  });
  const issued = (await token.json()) as {
    access_token?: string;
    authorization_details?: { type?: string; grant?: { grant_id?: string } }[];
  };
  const grantId = issued.authorization_details?.find(({ type }) => type === "https://pdpp.dev/data-access")?.grant
    ?.grant_id;
  if (!(issued.access_token && grantId)) {
    throw new Error(`The suite peer issued no grant for the pass-through stand-in (HTTP ${token.status}).`);
  }
  return { accessToken: issued.access_token, grantId };
}

type Answer =
  | { readonly kind: "failed" }
  | { readonly kind: "answered"; readonly ended: boolean; readonly instructionId?: string };

type Status = "active" | "unknown" | "revoked";

const refused = (status: number, errorCode: string): ClientActionResult => ({ errorCode, ok: false, status });

const served = (data: readonly { id?: unknown }[] | undefined): ClientActionResult => ({
  ok: true,
  recordIds: (data ?? []).flatMap((row) => (typeof row.id === "string" ? [row.id] : [])),
  status: 200,
});

/** Core's deletion bound: the deadline is the first authenticated receipt plus thirty days. */
const DELETION_BOUND_MS = 30 * 24 * 60 * 60 * 1000;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;

interface ErasureState {
  completedAt?: number;
  exception?: NonNullable<PassThroughErasureRecord["exception"]>;
  readonly firstReceivedAt: number;
  readonly instructionId: string;
}

/**
 * One grant's application surface. The only state kept is the grant's status, its stored retention terms and, when
 * the stand-in keeps erasure records, its record of the grant's erasure instruction.
 */
class StandInGrantApp {
  status: Status = "active";
  private readonly fixtureUrl: string;
  private readonly grant: IssuedGrant;
  private readonly active: ReadonlySet<string>;
  private readonly retention: unknown;
  private readonly keepsErasureRecord: boolean;
  private erasure: ErasureState | undefined;

  constructor(
    fixtureUrl: string,
    grant: IssuedGrant,
    active: ReadonlySet<string>,
    retention?: unknown,
    keepsErasureRecord = false
  ) {
    this.fixtureUrl = fixtureUrl;
    this.grant = grant;
    this.active = active;
    this.retention = retention;
    this.keepsErasureRecord = keepsErasureRecord;
  }

  /** The first lifecycle answer that carries an instruction is its first authenticated receipt. */
  private received(instructionId: string | undefined): void {
    if (this.keepsErasureRecord && instructionId && this.erasure?.instructionId !== instructionId) {
      this.erasure = { instructionId, firstReceivedAt: Date.now() };
    }
  }

  private deleteBy(): number | undefined {
    return this.erasure && this.erasure.firstReceivedAt + DELETION_BOUND_MS;
  }

  readonly erasureRecord = async (): Promise<PassThroughErasureRecord | undefined> => {
    await this.query();
    const { erasure } = this;
    return (
      erasure && {
        instructionId: erasure.instructionId,
        firstReceivedAt: erasure.firstReceivedAt,
        deleteBy: erasure.firstReceivedAt + DELETION_BOUND_MS,
        ...(erasure.completedAt === undefined ? {} : { completedAt: erasure.completedAt }),
        ...(erasure.exception === undefined ? {} : { exception: { ...erasure.exception } }),
      }
    );
  };

  /** What the stand-in records after the peer accepted the application's report. */
  private recordReport(report: PassThroughErasureReport, at: string): void {
    const { erasure } = this;
    if (!erasure) {
      return;
    }
    if (report.report === "completed") {
      // The defect keeps a late completion that is still late but is not the time the application reported.
      erasure.completedAt ??= Date.parse(at) + (this.active.has("record-other-late-completion-time") ? 600_000 : 0);
    }
    if (report.report === "retained") {
      const end = report.retainedUntil;
      const invented = this.active.has("record-retention-end-as-date") && !(end && RFC3339.test(end));
      erasure.exception = {
        ...(this.active.has("drop-retention-basis") || report.retentionBasis === undefined
          ? {}
          : { basis: report.retentionBasis }),
        ...(report.retentionScope === undefined ? {} : { scope: report.retentionScope }),
        ...(end === undefined
          ? {}
          : { retainedUntil: invented ? new Date(Date.now() + DELETION_BOUND_MS).toISOString() : end }),
      };
    }
  }

  private post(path: string, fields: Record<string, string>): Promise<Response> {
    return fetch(`${this.fixtureUrl}${path}`, { body: new URLSearchParams(fields), method: "POST" });
  }

  /** A lifecycle query: an attempt whose answer, if any, says whether the grant has ended. */
  private async query(): Promise<Answer> {
    try {
      const response = await this.post(FIXTURE_AS_PATHS.lifecycle, {
        grant_id: this.grant.grantId,
        token: this.grant.accessToken,
        token_type_hint: "access_token",
      });
      if (!response.ok) {
        await response.body?.cancel();
        return { kind: "failed" };
      }
      const body = (await response.json()) as {
        grants?: { error?: string; read_state?: string; erasure?: { instruction_id?: string } }[];
      };
      const [answer] = body.grants ?? [];
      if (!answer || answer.error) {
        return { kind: "failed" };
      }
      this.received(answer.erasure?.instruction_id);
      return {
        kind: "answered",
        ended: answer.read_state === "revoked" || answer.read_state === "expired",
        ...(answer.erasure?.instruction_id === undefined ? {} : { instructionId: answer.erasure.instruction_id }),
      };
    } catch {
      return { kind: "failed" };
    }
  }

  standing: NonNullable<PassThroughGrant["standing"]> = async () => {
    const answer = await this.query();
    if (answer.kind === "failed") {
      return;
    }
    return answer.ended ? "ended" : "active";
  };

  private async rs(stream: string, cursor?: string) {
    const url = new URL(`/v1/streams/${encodeURIComponent(stream)}/records`, `${this.fixtureUrl}/`);
    if (cursor !== undefined) {
      url.searchParams.set("cursor", cursor);
    }
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${this.grant.accessToken}`, "PDPP-Version": "0.1" },
    });
    const body = (await response.json().catch(() => ({}))) as {
      data?: { id?: unknown }[];
      error?: { code?: string };
    };
    return { body, status: response.status };
  }

  private isRevoked(): boolean {
    return this.status === "revoked";
  }

  /** Core: a retention duration that is not a positive whole number of days is invalid and fails closed. */
  private retentionDue(): boolean {
    const invalid =
      this.retention !== undefined &&
      !(typeof this.retention === "string" && POSITIVE_DAY_DURATION.test(this.retention));
    return invalid && !this.active.has("client-defaults-invalid-retention");
  }

  readonly readPage = async (stream: string, cursor?: string): Promise<ClientActionResult> => {
    if (this.retentionDue()) {
      return refused(403, "retention_due");
    }
    if (this.status === "revoked") {
      return refused(403, "consent_revoked");
    }
    if (this.status === "unknown") {
      const stopped = await this.recheckUnknown();
      if (stopped) {
        return stopped;
      }
    }
    let read = await this.rs(stream, cursor);
    if (read.status === 401) {
      read = await this.afterRefusal(stream, cursor, read.body.error?.code);
      if (this.isRevoked()) {
        return refused(403, "consent_revoked");
      }
      if (this.status === "unknown" && this.active.has("block-use-after-failed-query")) {
        return refused(503, "lifecycle_unavailable");
      }
    }
    return read.status === 200 ? served(read.body.data) : refused(read.status, read.body.error?.code ?? "refused");
  };

  /** A grant left `unknown` is checked with the AS before the next read; a failed check does not end it. */
  private async recheckUnknown(): Promise<ClientActionResult | undefined> {
    const answer = await this.query();
    if (answer.kind === "answered") {
      this.status = answer.ended ? "revoked" : "active";
    } else if (this.active.has("block-use-after-failed-query")) {
      return refused(503, "lifecycle_unavailable");
    }
    return this.isRevoked() ? refused(403, "consent_revoked") : undefined;
  }

  /** A 401 may mean the grant ended: ask the AS before any further use, then try the read once more. */
  private async afterRefusal(stream: string, cursor: string | undefined, code: string | undefined) {
    if (this.active.has("inactive-means-revoked")) {
      // The defect takes an inactive token for proof of revocation, whatever the AS then says.
      this.status = "revoked";
      await this.query();
      return { body: {}, status: 401 };
    }
    if (this.active.has("miss-query-before-held-use")) {
      // The defect trusts the refusal to be transient and reads again without asking.
      this.status = "active";
      return await this.rs(stream, cursor);
    }
    this.status = code === "grant_revoked" && !this.active.has("keep-reading-revoked-grant") ? "revoked" : "unknown";
    const answer = await this.query();
    if (answer.kind === "answered") {
      this.status = answer.ended ? "revoked" : "active";
    }
    return this.status === "revoked" ? { body: {}, status: 401 } : await this.rs(stream, cursor);
  }

  readonly reportErasure = async (report: PassThroughErasureReport): Promise<ClientActionResult> => {
    const skipped =
      (report.report === "received" && this.active.has("omit-receipt-report")) ||
      (report.report === "completed" && this.active.has("omit-completion-report"));
    if (skipped) {
      return { ok: true, status: 200 };
    }
    const answer = await this.query();
    if (answer.kind !== "answered" || !answer.instructionId) {
      return refused(409, "no_erasure_instruction");
    }
    let at =
      report.report === "received" && this.active.has("report-receipt-at-redelivery")
        ? new Date().toISOString()
        : (report.reportedAt ?? new Date().toISOString());
    const deleteBy = this.deleteBy();
    if (
      report.report === "completed" &&
      this.active.has("report-late-completion-on-time") &&
      deleteBy !== undefined &&
      Date.parse(at) > deleteBy
    ) {
      // The defect hides a missed deadline: it reports and records the late deletion as done just in time.
      at = new Date(deleteBy - 60_000).toISOString();
    }
    const retainedUntil = this.active.has("wrong-retention-report")
      ? new Date(Date.now() + 86_400_000).toISOString()
      : report.retainedUntil;
    const fields: Record<string, string> = {
      grant_id: this.grant.grantId,
      instruction_id: answer.instructionId,
      report: report.report,
      reported_at: at,
      token: report.recoveryToken ?? this.grant.accessToken,
      ...(report.report === "retained" && retainedUntil !== undefined ? { retained_until: retainedUntil } : {}),
      ...(report.retentionBasis === undefined ? {} : { retention_basis: report.retentionBasis }),
      ...(report.retentionScope === undefined ? {} : { retention_scope: report.retentionScope }),
    };
    const response = await this.post(FIXTURE_AS_PATHS.lifecycle, fields);
    await response.body?.cancel();
    if (response.ok) {
      this.recordReport(report, at);
    }
    return { ok: response.ok, status: response.status };
  };

  readonly disconnect = async (disposition: "keep" | "delete"): Promise<ClientActionResult> => {
    const defer = disposition === "delete" && this.active.has("defer-local-delete-until-as-answers");
    if (!defer) {
      // The owner's own choice binds the client at once, whatever the AS answers.
      this.status = "revoked";
    }
    const reportedAt = new Date().toISOString();
    let conveyed = false;
    try {
      const response = await this.post(FIXTURE_AS_PATHS.revocation, {
        client_id: FIXTURE_CLIENT,
        pdpp_disposition: disposition,
        ...(disposition === "delete" ? { reported_at: reportedAt } : {}),
        token: this.grant.accessToken,
        token_type_hint: "access_token",
      });
      await response.body?.cancel();
      conveyed = response.ok;
    } catch {
      conveyed = false;
    }
    if (defer && conveyed) {
      this.status = "revoked";
    }
    return { ok: true, status: 200 };
  };
}

/**
 * The held-data family whose client holds no record payload. With `keepsErasureRecord`, each grant also shows the
 * client's own record of its erasure instruction, and the suite's peer keeps the clock a case gives it.
 */
export function createPassThroughStandIn(
  forced: readonly string[] = [],
  { keepsErasureRecord = false }: { readonly keepsErasureRecord?: boolean } = {}
): HeldDataStandIn {
  let faulted: HeldDataFault | undefined;
  const noClock = () => Promise.reject(new Error("The pass-through stand-in has no isolated clock control."));
  return {
    controls: { advanceTo: noClock, crash: noClock, restart: noClock },
    fault(requirementId?: HeldDataFault) {
      faulted = requirementId;
    },
    kind: "heldData",
    limits: [
      HELD_DATA_STAND_IN_LIMIT,
      "This stand-in keeps no record payload: it serves each page to its application route as it receives it.",
    ],
    async openClient(options: HeldDataClientOptions = {}): Promise<HeldDataClient> {
      const own =
        faulted !== undefined && options.caseId !== undefined
          ? heldDataDefects(
              options.caseId,
              options.requirementIds ?? (options.requirementId ? [options.requirementId] : []),
              faulted
            )
          : undefined;
      const active: ReadonlySet<string> = new Set([...(own ?? []), ...forced]);
      const base = await createPdppClientUnderTest([...active] as ClientDefect[], {
        ...options,
        ...(keepsErasureRecord && options.peerClock && { clock: options.peerClock }),
      });
      const { url } = base.fixture;
      const completionOrder: Awaited<ReturnType<NonNullable<PassThroughGrant["standing"]>>>[] = [];
      let outstanding = 0;
      const open = async (retention?: unknown): Promise<PassThroughGrant> => {
        const issued = await issueAtPeer(url);
        const app = new StandInGrantApp(url, issued, active, retention, keepsErasureRecord);
        return {
          ...(keepsErasureRecord && { erasureRecord: app.erasureRecord }),
          disconnect: app.disconnect,
          grantId: issued.grantId,
          readPage: app.readPage,
          reportErasure: app.reportErasure,
          standing: async () => {
            const position = outstanding;
            outstanding += 1;
            const state = await app.standing();
            completionOrder.push(state);
            return active.has("associate-assessment-with-latest-request")
              ? (completionOrder[position] ?? state)
              : state;
          },
        };
      };
      let primary: Promise<PassThroughGrant> | undefined;
      const grant = () => {
        primary ??= open();
        return primary;
      };
      const heldDataPassThrough: HeldDataPassThrough = {
        adapterId: "synthetic-pass-through-client",
        grant,
        openGrant: (grantOptions) => open(grantOptions?.retentionMaxDuration ?? "P7D"),
        source: "Synthetic client written for this suite: it stores no record payload.",
        stream: STREAM,
      };
      return {
        ...base,
        heldDataPassThrough,
        ordinaryCopy: () => Promise.resolve([]),
        ordinaryRead: () => Promise.resolve({ ok: false, status: 0 }),
        readPage: async (stream, cursor) => (await grant()).readPage(stream, cursor),
        surfacesPeerOutcome: false,
      };
    },
  };
}
