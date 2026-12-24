// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionEvidence, AssertionOutcome } from "../../report/result.ts";
import { reason } from "../../report/verdict.ts";
import type { ClientProof } from "../kit/client-proof.ts";
import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";
import type { CapturedOwnerDeleteNotice, DeploymentLifetimes, LifecycleFixture } from "../lifecycle-deployment.ts";
import type { OwnerCallbackExpectation } from "../journey/authorization-journey.ts";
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

/** The rows of one owner action are the answer itself or its `result` member: Core states what they say, not where. */
export const ownerEndingResult = (body: unknown): Readonly<Record<string, unknown>> | undefined => {
  const answer = fields(body);
  return fields(answer?.result) ?? answer;
};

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

  /** The suite's own request for the owner connection list: HTTP status and shape only. Never a source or connection id. */
  ownerConnectionList(
    status: number | undefined,
    decoded: boolean,
    listed: readonly unknown[] | undefined
  ): void {
    this.exchanges.push({
      route: "Owner connection list",
      decoded,
      observation:
        `The connection list for the fixture source, read with the owner's token, answered ${status === undefined ? "nothing" : `status ${status}`}; ` +
        `connection list ${decoded ? "read" : "not readable"}; ` +
        `connections listed=${listed === undefined ? "none" : listed.length}; distinct=${listed === undefined ? "none" : new Set(listed).size}.`,
    });
  }

  /** The owner action's own answer: only whether it decoded to a result with a per-grant list. */
  ownerEnding(status: number, body: unknown): void {
    const result = ownerEndingResult(body);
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
  /**
   * A short move of the product's own clock (at most a few minutes), for a case that needs a moment to pass between two
   * requests. A product whose clock the run moves offers this, not `advanceTo`: a day-long move would change every later case.
   */
  advanceBriefly?: (time: number) => Promise<void>;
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
   * The suite's own revocation request goes through this, when the run can kill the product after it acknowledged one
   * (`crashAfterNextRevocation`): the product's answer is dropped and the send fails as a cut connection.
   */
  readonly aroundRevocation?: <T extends { readonly status: number }>(send: () => Promise<T>) => Promise<T>;
  /**
   * The owner's approval of a pending authorization request. It receives the authorization URL
   * the client would send the owner to and returns the callback URL the AS redirects to after the
   * owner approves, or null when the owner interaction was not reachable. A target that approves
   * without an interactive owner omits it; a case that needs an owner choice then reads Not
   * verified, naming this input.
   */
  readonly approve?: (authorizationUrl: string, choice?: TokenOwnerChoice, callback?: OwnerCallbackExpectation) => Promise<string | null>;
  /** How to start the setup exchange for token probes. Defaults to using PAR when advertised. */
  readonly authorizationEntry?: "direct";
  /**
   * A device code the owner has approved and the client has not exchanged yet, so that the first exchange (`redeem`) can
   * happen after its grant ended (Core 1818). `grantId` names that grant; it is absent when nothing names the grant
   * before the exchange. Absent altogether when the kit names no device authorization request.
   */
  readonly deviceGrant?: (details: readonly unknown[], clientId: string, choice?: TokenOwnerChoice) => Promise<
    | {
        readonly grantId?: string;
        /** Why `grantId` is absent, when the target knows. */
        readonly unnamed?: string;
        readonly redeem: () => Promise<{ readonly status: number; readonly body: unknown }>;
      }
    | undefined
  >;
  /**
   * The target's own client entry for an authorization request, when it serves none at the advertised
   * `authorization_endpoint` (a target whose request is a JSON POST, with no pushed endpoint). The suite sends the
   * client's request through it only for the first answer to a refused request; the answer is the target's own.
   */
  readonly request?: (request: Request) => Promise<Response>;
  /** Read finished, correlated observations only; this hook must not generate a request or use a credential. */
  readonly capturedIntrospectionLifecycle?: () => Promise<CapturedTokenIntrospectionLifecycle | null>;
  /** One request with several details, for a product whose own credential covers several grants (Core 1333). */
  readonly companionAuthorization?: import("./authorization.ts").CompanionAuthorization;
  /** Read completed, redacted evidence only. This must not use a credential or generate a request. */
  /**
   * Whether the credentials the suite itself issued are kept as digests, read from the product's stored state by the run
   * (token-storage.ts). Undefined when nothing can be concluded.
   */
  readonly inspectCredentialStorage?: (credentials: readonly string[]) => Promise<NonNullable<CapturedLifecycleDuties["storage"]> | undefined>;
  readonly capturedLifecycleDuties?: () => Promise<CapturedLifecycleDuties | null>;
  /** Return a previously observed ordinary delete review, never navigate or fetch a new page. */
  readonly capturedOwnerDeleteNotices?: () => Promise<readonly CapturedOwnerDeleteNotice[] | null>;
  readonly client: {
    readonly id: string;
    readonly redirectUri: string;
    readonly authentication: "public" | "confidential";
    /** What this client adds to one request to prove itself; asked again for every request. `headers` is a fixed form of it. */
    readonly authenticate?: () => ClientProof;
    /** A proof made with a secret or key the product does not hold for this client. Absent, a case sends a wrong HTTP Basic secret. */
    readonly misauthenticate?: () => ClientProof;
    readonly headers?: Readonly<Record<string, string>>;
  };
  /**
   * The target's registered confidential client with token-endpoint authentication, when the kit declares one. The target
   * makes it available on demand (the product registers it only when started with that configuration) and answers the
   * client the case then runs as. The cases that judge a confidential client use it; absent, they stop naming the member.
   */
  readonly confidentialClient?: () => Promise<TokenLifecycleFamily["client"]>;
  /**
   * A second public client the target registers with a short real grant lifetime (about 20 s). A case that needs a grant
   * to end on its own issues on it and waits on the product's real clock; no clock is moved. Absent when the target
   * registers none.
   */
  readonly expiryClient?: TokenLifecycleFamily["client"];
  /**
   * The end the owner sets for each grant of `expiryClient`, on a target where the owner's review sets it and not the
   * registration. Absent when the target gives that client a short lifetime by itself.
   */
  readonly expiryClientChoice?: () => TokenOwnerChoice;
  /**
   * The kit's second client (`client2`), held under the id its grants name: for a client registered by a hosted
   * metadata document that id is the document's URL, and its redirect is the one the document lists. A recovery
   * asked as this client is sent as it. Absent when the kit registers no second client the suite can act as.
   */
  readonly otherClient?: TokenLifecycleFamily["client"];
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
  /** Two selections of the same stream that differ in fields, instance and records, where the source has two instances. */
  readonly detailsApart?: readonly [Readonly<Record<string, unknown>>, Readonly<Record<string, unknown>>];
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
