// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionEvidence, AssertionOutcome } from "../../report/result.ts";
import { reason } from "../../report/verdict.ts";
import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";
import type { CapturedOwnerDeleteNotice, DeploymentLifetimes, LifecycleFixture } from "../lifecycle-deployment.ts";
import type { OwnerLifecycleFixture } from "../owner-lifecycle.ts";



export type TokenRoute =
  | "GET AS metadata"
  | "POST PAR endpoint"
  | "GET authorization endpoint"
  | "First answer to a two-detail authorization request"
  | "POST token endpoint (authorization code)"
  | "POST token endpoint (repeated authorization code)"
  | "POST token endpoint (refresh)"
  | "POST revocation endpoint"
  | "POST lifecycle endpoint"
  | "RS ordinary read"
  | "Token introspection"
  | "Owner approval callback"
  | "Owner erasure confirmation"
  | "Owner action ending grants"
  | "Owner connection list"
  | "Owner deletion date page before-receipt"
  | "Owner deletion date page after-receipt"
  | "Owner deletion date page after-repeat"
  | "Credential store inspection";

interface Capture {
  readonly decoded: boolean;
  readonly observation: string;
  readonly route: TokenRoute;
}

const fields = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;

const present = (condition: boolean): string => (condition ? "present" : "absent");

/** One run owns its capture buffer. Evidence projects onto fixed route names and wire shape only. */
export class TokenFamilyCapture {
  private readonly exchanges: Capture[] = [];

  response<T extends { readonly status: number; readonly headers: Headers; readonly json: unknown }>(
    route: TokenRoute,
    response: T
  ): T {
    this.record(route, response.status, response.json, response.headers);
    return response;
  }

  introspection(value: unknown): unknown {
    const raw = fields(value);
    if (raw) {
      const status = typeof raw.status === "number" && "body" in raw ? raw.status : undefined;
      this.record("Token introspection", status, status === undefined ? raw : raw.body);
    }
    return value;
  }

  async readBody(response: Response | undefined): Promise<unknown> {
    if (!response) {
      return undefined;
    }
    const body: unknown = await response
      .clone()
      .json()
      .catch(() => undefined);
    this.record("RS ordinary read", response.status, body, response.headers);
    return body;
  }

  approval(hasCode: boolean, matchesRedirect: boolean, hasExpectedState: boolean): void {
    this.exchanges.push({
      route: "Owner approval callback",
      decoded: true,
      observation:
        `Redirect endpoint matched=${matchesRedirect}; ` +
        `state matched=${hasExpectedState}; code=${present(hasCode)}.`,
    });
  }

  /** The suite's own request for the owner connection list: route, HTTP status and whether the body decoded. */
  ownerConnectionList(
    request: string,
    status: number | undefined,
    decoded: boolean,
    listed: readonly unknown[] | undefined
  ): void {
    this.exchanges.push({
      route: "Owner connection list",
      decoded,
      observation:
        `${request}, sent with the owner's token, answered ${status === undefined ? "nothing" : `status ${status}`}; ` +
        `connection list ${decoded ? "read" : "not readable"}; connection_ids ${listed === undefined ? "none" : JSON.stringify(listed)}.`,
    });
  }

  /** The owner action's own answer: only whether it decoded to a result with a per-grant list. */
  ownerEnding(status: number, body: unknown): void {
    const result = fields(fields(body)?.result);
    const listed = Array.isArray(result?.grants) ? result.grants.length : undefined;
    this.exchanges.push({
      route: "Owner action ending grants",
      decoded: listed !== undefined && typeof result?.complete === "boolean",
      observation: `HTTP ${status}; result complete=${String(result?.complete)}; grants listed=${String(listed)}.`,
    });
  }

  /** An authorized inspection of the credential store: only how many credentials were inspected and how they were kept. */
  storageInspection(storage: NonNullable<CapturedLifecycleDuties["storage"]>): void {
    this.exchanges.push({
      route: "Credential store inspection",
      decoded: Number.isSafeInteger(storage.inspected) && storage.inspected > 0,
      observation: `Credentials inspected=${storage.inspected}; representation=${storage.representation}.`,
    });
  }

  /**
   * One read of the owner's page for a grant's deletion date, kept under its own route per moment so no read replaces
   * another: when, the server's value the page rendered, and the erasure entry's visible text as the page showed it.
   */
  ownerDeletionDatePage(moment: OwnerDeletionDateMoment, view: OwnerDeletionDateView | null, entry?: string): void {
    this.exchanges.push({
      route: `Owner deletion date page ${moment}`,
      decoded: view !== null && entry !== undefined,
      observation:
        view === null
          ? `Owner page read ${moment}: no entry for the grant, or the answer it rendered was not seen.`
          : `Owner page read ${moment}; server deletion_due_by=${view.ps ?? "absent"}; erasure entry: ${
              entry === undefined ? "none" : JSON.stringify(entry.slice(0, 400))
            }.`,
    });
  }

  /** The observations kept for these routes, for an outcome attach() leaves without evidence (not-run, not-applicable). */
  evidenceFor(routes: readonly TokenRoute[]): AssertionEvidence[] {
    return this.exchanges
      .filter(({ route }) => routes.includes(route))
      .map(({ route, observation }) => ({ source: route, observation }));
  }

  ownerErasureConfirmation(capture: OwnerErasureConfirmation): void {
    this.exchanges.push({
      route: "Owner erasure confirmation",
      decoded: true,
      observation:
        `Conforming-client duties shown=${capture.clientDutiesShown}; ` +
        `remote deletion described as unproven=${capture.remoteDeletionUnproven}.`,
    });
  }

  unacknowledgedRevocation(): void {
    this.exchanges.push({
      route: "POST revocation endpoint",
      decoded: false,
      observation: "No reply captured before the exchange was interrupted.",
    });
  }

  /** Excludes setup exchanges when a particular record judges only lifecycle answers. */
  attach(
    outcome: AssertionOutcome,
    scope: "case" | "lifecycle" | "late-lifecycle" | "first-introspection" = "case",
    decisiveRoutes: readonly TokenRoute[] = []
  ): AssertionOutcome {
    if (outcome.outcome !== "pass" && outcome.outcome !== "fail") {
      return outcome;
    }
    let selected = this.exchanges;
    if (scope === "first-introspection") {
      selected = selected.filter(({ route }) => route === "Token introspection").slice(0, 1);
    } else if (scope !== "case") {
      selected = selected.filter(({ route }) => route === "POST lifecycle endpoint");
      if (scope === "late-lifecycle") {
        selected = selected.slice(-1);
      }
    }
    const scoped = selected.filter(({ route }) => !SETUP_ROUTES.has(route));
    const final = new Map(scoped.map((item) => [item.route, item]));
    const required =
      scope === "case" || scope === "first-introspection" ? decisiveRoutes : ["POST lifecycle endpoint" as const];
    if (
      outcome.outcome === "pass" &&
      (required.length === 0 || !required.every((route) => final.get(route)?.decoded))
    ) {
      return {
        outcome: "not-run",
        reason: reason.fixture(
          "decoded-token-family-reply",
          "A captured, decoded token-family reply for this assertion."
        ),
      };
    }
    const evidence: AssertionEvidence[] = scoped.map(({ route, observation }) => ({ source: route, observation }));
    return { ...outcome, evidence: [...outcome.evidence, ...evidence] };
  }

  private record(route: TokenRoute, status: number | undefined, body: unknown, headers?: Headers): void {
    const payload = fields(body);
    const parts = [
      status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599
        ? `HTTP ${status}`
        : "No HTTP status captured",
      payload ? "Decoded object reply" : "No decoded object reply",
    ];
    if (headers) {
      if (route === "GET authorization endpoint" || headers.has("location")) {
        parts.push(`redirect location=${present(headers.has("location"))}`);
      }
      if (route === "RS ordinary read") {
        parts.push(`challenge header=${present(headers.has("www-authenticate"))}`);
      }
    }
    if (payload) {
      for (const key of SAFE_FIELDS) {
        if (key in payload || (route.startsWith("POST token endpoint") && key.endsWith("_token"))) {
          parts.push(`${key}=${present(key in payload)}`);
        }
      }
    }
    this.exchanges.push({
      route,
      decoded: decisiveReply(route, status, payload),
      observation: `${parts.join("; ")}.`,
    });
  }
}

function decisiveReply(route: TokenRoute, status: number | undefined, payload: ReturnType<typeof fields>): boolean {
  if (route === "POST revocation endpoint" && status === 200) {
    return true;
  }
  if (
    status !== undefined &&
    (status < 200 || (status >= 300 && status < 400) || status === 408 || status === 429 || status >= 500)
  ) {
    return false;
  }
  if (route === "Token introspection") {
    return typeof payload?.active === "boolean";
  }
  return status !== undefined && payload !== undefined;
}

const SETUP_ROUTES: ReadonlySet<TokenRoute> = new Set([
  "GET AS metadata",
  "POST PAR endpoint",
  "GET authorization endpoint",
  "Owner approval callback",
]);

const SAFE_FIELDS = [
  "access_token",
  "refresh_token",
  "id_token",
  "authorization_details",
  "expires_in",
  "exp",
  "request_uri",
  "active",
  "grants",
  "error",
  "data",
] as const;

export interface TokenLifecycleControls extends FamilyControls {
  /** Interrupt the next accepted RFC 7009 request after applying it and before responding. */
  crashAfterNextRevocation: () => Promise<void>;
  /** Disable one issued token for lifecycle use, as the AS does after a client-side disablement. */
  disableLifecycleToken: (token: string) => Promise<void>;
  /** Arrange an owner ending for a synthetic grant. */
  endGrant: (grantId: string, disposition: "keep" | "delete") => Promise<void>;
  /**
   * Arrange one owner action that ends several grants of one client, and return the owner action's own answer
   * unchanged: the status and the decoded body, which carries the result recorded for each grant (Core 1827).
   */
  endGrants?: (
    grantIds: readonly string[],
    disposition: "keep" | "delete"
  ) => Promise<{ readonly status: number; readonly body: unknown }>;
}

/** What the owner decides when approving a token case's authorization request. */
export interface TokenOwnerChoice {
  /** The fixture owner affirmatively selects the separate processing detail. */
  readonly approveProcessing?: true;
  /** The grant expiry the owner sets at review, as an ISO 8601 date-time. */
  readonly expiresAt?: string;
}

/** Boolean projection of the displayed confirmation; not a client report or a database assertion. */
export interface OwnerErasureConfirmation {
  readonly clientDutiesShown: boolean;
  readonly remoteDeletionUnproven: boolean;
}

/** What the owner's own view of one grant's erasure instruction shows of its receipt stage; read-only. */
export interface OwnerReceiptView {
  /** The deletion date the owner is shown, as epoch milliseconds; absent when the view shows none. */
  readonly deletionDate?: number;
  /** The receipt time the owner is shown as reported by the client, as epoch milliseconds; absent when none is shown. */
  readonly receiptAt?: number;
  /** The latest stage the owner is shown: requested, sent, receipt-reported, retained or completed. */
  readonly stage: string;
}

/**
 * What the owner's own grants page shows for one grant that ended without the owner asking, and the server's answer
 * that page rendered it from. Read-only: the page is opened and read, nothing on it is chosen.
 */
export interface OwnerEndedGrantView {
  /** The grant's entry shows the owner a control to choose whether the client keeps or deletes the data. */
  readonly choiceControl: boolean;
  /** The entry's statement of the held-data choice, as the owner sees it; null when the entry shows none. */
  readonly dispositionShown: string | null;
  /**
   * A different reader's recorded reading of the entry's exact text: does it show that access ended and why.
   * Null when no reading of this text is recorded; the case then stays Not run.
   */
  readonly endingShown: "shown" | "missing" | null;
  /** The grant's lifecycle in the server answer the page rendered: Core's read state, disposition and held-data flag. */
  readonly server: {
    readonly disposition?: string;
    readonly heldDataMayRemain?: boolean;
    readonly readState?: string;
  };
}

/** When in the run the owner's page is read: after delivery and before any receipt, after the first receipt, after a repeat. */
export type OwnerDeletionDateMoment = "before-receipt" | "after-receipt" | "after-repeat";

/**
 * The owner's own page and the server's owner answer for one grant's erasure instruction, read at the same moment.
 * Read-only: the page is opened and read, nothing on it is chosen.
 */
export interface OwnerDeletionDateView {
  /** The owner's page as rendered, for the suite to read the grant's erasure entry from. */
  readonly html: string;
  /** The grant's `deletion_due_by` in the server's owner answer, exactly as served; absent when the answer has none. */
  readonly ps?: string;
}

/** Shape-only facts from already captured ordinary issuer observations. Never supply a bearer or raw claim. */
export interface CapturedIntrospectionState {
  readonly active?: boolean;
  readonly at: number;
  readonly status: number;
}
export interface CapturedIntrospectionEnding {
  readonly after: CapturedIntrospectionState;
  readonly before: CapturedIntrospectionState;
  /** Independently measured grant expiry/revocation on the issuer clock. */
  readonly endedAt: number;
  /** The adapter correlated both responses to the same independently observed credential. */
  readonly sameCredential: boolean;
}
export interface CapturedTokenIntrospectionLifecycle {
  readonly companion?:
    | { readonly kind: "known-absent"; readonly inventoryObserved: boolean }
    | {
        readonly kind: "declared";
        readonly coveredGrants: number;
        /** Every covered grant's ending was independently observed. */
        readonly allCoveredGrantsEnded: boolean;
        readonly status: CapturedIntrospectionEnding;
      };
  readonly expiredAccess?: CapturedIntrospectionEnding;
  readonly revokedAccess?: CapturedIntrospectionEnding;
  readonly revokedRefresh?: CapturedIntrospectionEnding;
  readonly singleUse?: {
    readonly sameCredential: boolean;
    readonly initial: CapturedIntrospectionState;
    readonly reportedExp: number;
    readonly after?: CapturedIntrospectionState;
  };
}

/** Shape-only, separately captured observations from an authorized lifecycle adapter. No credentials or raw responses. */
export interface CapturedLifecycleDuties {
  /** Other duties in the same Core 2555 sentence, previously observed by the adapter. */
  readonly advertisedAndProvided?: boolean;
  /** Access and refresh query coverage across active, expired, superseded, and revoked states. */
  readonly coveringQueryStates?: boolean;
  /** Current public and confidential write authentication, beyond the retired write observed here. */
  readonly currentWriteAuthentication?: boolean;
  readonly disablement?: {
    readonly coveredIssuedCredential: boolean;
    readonly previouslyPresented: boolean;
    readonly decision: "refused-because-disabled" | "accepted-after-disable" | "non-decision";
  };
  readonly firstReceiptReportedOnly?: boolean;
  readonly indistinguishableInvalidGrant?: boolean;
  readonly retry?: {
    readonly independentClientGrantPairs: number;
    readonly coveredFullRetryIntervals: boolean;
    /** A policy exclusion is independently established; one HTTP 429 must remain a non-decision. */
    readonly admission: "each-admitted" | "excluded-by-policy" | "non-decision";
  };
  readonly storage?: { readonly inspected: number; readonly representation: "digests-only" | "raw-token-retained" };
}

export interface TokenLifecycleFamily extends ConformanceFamily<"tokens", TokenLifecycleControls> {
  /**
   * The owner's approval of a pending authorization request. It receives the authorization URL
   * the client would send the owner to and returns the callback URL the AS redirects to after the
   * owner approves, or null when the owner interaction was not reachable. A target that approves
   * without an interactive owner omits it; a case that needs an owner choice then reads Not
   * verified, naming this input.
   */
  readonly approve?: (authorizationUrl: string, choice?: TokenOwnerChoice) => Promise<string | null>;
  /** How to start the setup exchange for token probes. Defaults to using PAR when advertised. */
  readonly authorizationEntry?: "direct";
  /**
   * The target's own client entry for an authorization request, when it serves none at the advertised
   * `authorization_endpoint` (a target whose request is a JSON POST, with no pushed endpoint). The suite sends the
   * client's request through it only for the first answer to a refused request; the answer is the target's own.
   */
  readonly request?: (request: Request) => Promise<Response>;
  /** Read finished, correlated observations only; this hook must not generate a request or use a credential. */
  readonly capturedIntrospectionLifecycle?: () => Promise<CapturedTokenIntrospectionLifecycle | null>;
  /** Read completed, redacted evidence only. This must not use a credential or generate a request. */
  readonly capturedLifecycleDuties?: () => Promise<CapturedLifecycleDuties | null>;
  /** Return a previously observed ordinary delete review, never navigate or fetch a new page. */
  readonly capturedOwnerDeleteNotices?: () => Promise<readonly CapturedOwnerDeleteNotice[] | null>;
  readonly client: {
    readonly id: string;
    readonly redirectUri: string;
    readonly authentication: "public" | "confidential";
    readonly headers?: Readonly<Record<string, string>>;
  };
  /**
   * A second public client the target registers with a short real grant lifetime (about 20 s). A case that needs a grant
   * to end on its own issues on it and waits on the product's real clock; no clock is moved. Absent when the target
   * registers none.
   */
  readonly expiryClient?: TokenLifecycleFamily["client"];
  /** RFC 7662 result or the actual co-located equivalent used by the RS. */
  introspect: (token: string) => Promise<unknown>;
  /**
   * The AS's answer when the client itself asks about its token: the introspection endpoint presented with
   * the client's own credential (a public client sends its `client_id`), or the deployment's client-facing
   * equivalent. A refusal is an answer. `introspect` is the resource server's channel, where Core 2002 puts
   * `pdpp_instance_bindings`, so it cannot show what a client receives (AS-18b). Absent when the adapter has
   * no client channel to call; AS-18b then reads Not verified naming it.
   */
  readonly introspectAsClient?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
  /**
   * An owner token, its source, and the base URL of the deployment's owner routes. The suite itself asks the product
   * for the owner connection list (`GET {baseUrl}/pdpp/connections?source_id=`) with that token, records the exchange,
   * and compares the ids it decodes with the `pdpp_instance_bindings` the token's RS-channel introspection carries
   * (Core 2002). Without a 200 answer whose body decodes to a connection list, the owner records read Not run. Absent
   * when the adapter has no owner token.
   */
  readonly ownerIntrospectionScope?: () => Promise<{
    readonly token: string;
    readonly sourceId: string;
    readonly baseUrl: string;
  } | null>;
  /** Identify the issued grant from a deployment's extra token response fields for setup only. */
  readonly legacyGrantIdForSetup?: (body: Readonly<Record<string, unknown>>) => string | undefined;
  readonly metadataUrl: string;
  /** Read the owner's own grants page for a grant that ended on its own; null when the page shows no entry for it. */
  readonly observeOwnerEndedGrant?: (grantId: string) => Promise<OwnerEndedGrantView | null>;
  /**
   * Read the owner's page and the server's raw deletion date for a grant's erasure instruction; null when the page is
   * unreachable. `moment` names the read, so each capture is kept under its own name for the verdict to cite.
   */
  readonly observeOwnerDeletionDate?: (
    grantId: string,
    moment: OwnerDeletionDateMoment
  ) => Promise<OwnerDeletionDateView | null>;
  /** Read the receipt stage, receipt time and deletion date the owner is shown for a grant's erasure instruction. Null when the owner's view carries no entry for the grant. */
  readonly observeOwnerReceiptView?: (grantId: string) => Promise<OwnerReceiptView | null>;
  /** Capture the owner's displayed confirmation for the selected synthetic grant after an owner delete. */
  readonly observeOwnerErasureConfirmation?: (grantId: string) => Promise<OwnerErasureConfirmation | null>;
  /** Timestamp captured at issuance for this exact access token, on the issuer's clock, not derived from its grant. */
  readonly observeTokenIssuedAt?: (accessToken: string) => Promise<number | undefined>;
  /**
   * Open real owner actions, OAuth grants and independently captured history in a disposable namespace. A case that
   * must wait out a product lifetime asks for a short one (`lifetimes`): the deployment is started with that setting in
   * its own configuration, the case waits on the real clock, and nothing moves. A deployment that cannot start with it
   * ignores the request, and the case then waits on its ordinary lifetime.
   */
  readonly openOwnerLifecycle?: (options?: { readonly lifetimes?: DeploymentLifetimes }) => Promise<OwnerLifecycleFixture>;
  /**
   * The same owner lifecycle fixture on a throwaway server whose clock is moved forward inside its own process (for example
   * by a libfaketime preload), so `advanceTo` moves the server's clock with no restart instead of waiting. Offered only
   * where the deployment can do that on a disposable instance; the case that uses it names the control on its verdict.
   */
  readonly openOwnerLifecycleMovableClock?: (options?: {
    readonly lifetimes?: DeploymentLifetimes;
  }) => Promise<OwnerLifecycleFixture & { readonly movableClock: { readonly control: string } }>;
  /** Open an extended access profile fixture without requiring owner display or history readback. */
  readonly openPackageLifecycle?: () => Promise<LifecycleFixture & { readonly now: () => number }>;
  /** A synthetic selection the adapter can arrange through normal OAuth. */
  readonly ordinaryDetail: Readonly<Record<string, unknown>>;
  /** Ordinary read with the token under the selected 0.1 contract. */
  read: (token: string) => Promise<Response>;
}

export type TokenLifecycleFault =
  | "AS-8"
  | "AS-9"
  | "AS-10"
  | "AS-19a"
  | "AS-20"
  | "AS-25"
  | "AS-32"
  | "AS-35"
  | "AS-39"
  | "AS-40"
  | "AS-47"
  | "AS-44c"
  | "AS-44i"
  | "7.18-29"
  | "RS-19"
  | "S10-token-security-6"
  | "S10-token-security-7"
  | "S10-token-security-8"
  | "S10-token-security-9"
  | "S10-token-security-10"
  | "S10-token-security-12"
  | "S10-token-security-13"
  | "S10-token-security-14"
  | "S10-token-security-15"
  | "S10-token-security-16"
  | "S10-token-security-17"
  | "7-1714-3"
  | "7-1720-0"
  | "7-1720-1"
  | "7-1731-0"
  | "7-1739-0"
  | "7.21-5"
  | "7-1739-1"
  | "D3-1"
  | "7-1717-0"
  | "D3-2"
  | "D3-3"
  | "7-1748-6"
  | "8.L1995a"
  | "8.L1996a"
  | "8.L1998a"
  | "8.L2001a"
  | "8.L2028a"
  | "8.L2002a"
  | "8.L2002b"
  | "AS-18b"
  | "S10-token-security-3"
  | "P4-5"
  | "S10-revocation-19"
  | "P5-2"
  | "P5-4"
  | "P8-2"
  | "P8-3"
  | "S10-revocation-4"
  | "S10-revocation-5"
  | "S10-revocation-6"
  | "S10-revocation-9"
  | "S10-revocation-10"
  | "S10-revocation-12a"
  | "S10-revocation-12b"
  | "S10-revocation-13";
export type TokenLifecycleStandIn = StandInFamily<TokenLifecycleFamily, TokenLifecycleControls, TokenLifecycleFault>;

export const TOKEN_LIFECYCLE_FAULTS = [
  "AS-8",
  "AS-9",
  "AS-10",
  "AS-19a",
  "AS-20",
  "AS-25",
  "AS-32",
  "AS-35",
  "AS-39",
  "AS-40",
  "AS-47",
  "AS-44c",
  "AS-44i",
  "7.18-29",
  "RS-19",
  "S10-token-security-6",
  "S10-token-security-7",
  "S10-token-security-8",
  "S10-token-security-9",
  "S10-token-security-10",
  "S10-token-security-12",
  "S10-token-security-13",
  "S10-token-security-14",
  "S10-token-security-15",
  "S10-token-security-16",
  "S10-token-security-17",
  "7-1714-3",
  "7-1720-0",
  "7-1720-1",
  "7-1731-0",
  "7-1739-0",
  "7.21-5",
  "7-1739-1",
  "D3-1",
  "7-1717-0",
  "D3-2",
  "D3-3",
  "7-1748-6",
  "8.L1995a",
  "8.L1996a",
  "8.L1998a",
  "8.L2001a",
  "8.L2028a",
  "8.L2002a",
  "8.L2002b",
  "AS-18b",
  "S10-token-security-3",
  "P4-5",
  "S10-revocation-19",
  "P5-2",
  "P5-4",
  "P8-2",
  "P8-3",
  "S10-revocation-4",
  "S10-revocation-5",
  "S10-revocation-6",
  "S10-revocation-9",
  "S10-revocation-10",
  "S10-revocation-12a",
  "S10-revocation-12b",
  "S10-revocation-13",
] as const satisfies readonly TokenLifecycleFault[];

export const TOKEN_LIFECYCLE_MEMORY_LIMIT =
  "Grant state lives in memory. Listener restart and response interruption preserve it only within the same process. No durable-storage, process-crash, restore, or failover evidence.";
